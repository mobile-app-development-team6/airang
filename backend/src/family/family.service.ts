import {
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import type { EntityManager } from 'typeorm';
import { randomBytes } from 'node:crypto';
import { tokenHash } from '../auth/auth.service.js';
import type { CreateFamilyDto, InviteQueryDto } from './family.dto.js';
import { decodeCursor, encodeCursor } from '../common/cursor.js';
const missing = () =>
  new NotFoundException({
    code: 'FAMILY_NOT_FOUND',
    message: 'Family or resource not found',
  });
const conflict = (code: string) =>
  new ConflictException({ code, message: code });
/** An invitation is only as good as its issuer: it works while that person is still an owner. */
const issuedByOwner =
  "SELECT 1 FROM family_members WHERE family_id=$1 AND user_id=$2 AND role='owner'";
const inviteStatusColumns = `id,role,expires_at AS "expiresAt",used_at AS "usedAt",revoked_at AS "revokedAt",
  CASE WHEN used_at IS NOT NULL THEN 'used' WHEN revoked_at IS NOT NULL THEN 'revoked' WHEN expires_at<=now() THEN 'expired' ELSE 'active' END AS state`;

@Injectable()
export class FamilyService {
  constructor(@InjectDataSource() private readonly db: DataSource) {}
  async requireMember(
    familyId: string,
    userId: string,
    owner = false,
    manager: EntityManager = this.db.manager,
  ): Promise<void> {
    const [member] = (await manager.query(
      'SELECT role FROM family_members WHERE family_id=$1 AND user_id=$2',
      [familyId, userId],
    )) as { role: string }[];
    if (!member) throw missing();
    if (owner && member.role !== 'owner')
      throw new ForbiddenException({
        code: 'OWNER_REQUIRED',
        message: 'Family owner permission required',
      });
  }
  async create(userId: string, input: CreateFamilyDto) {
    return this.db.transaction(async (manager) => {
      const inserted = (await manager.query(
        `INSERT INTO families(name,created_by,creation_key) VALUES ($1,$2,$3)
        ON CONFLICT(created_by,creation_key) DO NOTHING RETURNING id,name`,
        [input.name, userId, input.idempotencyKey],
      )) as { id: string; name: string }[];
      if (!inserted.length) {
        const [existing] = await manager.query(
          'SELECT id,name FROM families WHERE created_by=$1 AND creation_key=$2',
          [userId, input.idempotencyKey],
        );
        if (existing.name !== input.name)
          throw conflict('IDEMPOTENCY_CONFLICT');
        await this.requireMember(existing.id, userId, false, manager);
        return existing;
      }
      const family = inserted[0]!;
      await manager.query(
        "INSERT INTO family_members(family_id,user_id,role) VALUES ($1,$2,'owner') ON CONFLICT DO NOTHING",
        [family!.id, userId],
      );
      return family;
    });
  }
  list(userId: string) {
    return this.db.query(
      'SELECT f.id,f.name,m.role FROM families f JOIN family_members m ON m.family_id=f.id WHERE m.user_id=$1 ORDER BY f.created_at,f.id',
      [userId],
    );
  }
  async get(familyId: string, userId: string) {
    await this.requireMember(familyId, userId);
    const [family] = await this.db.query(
      'SELECT id,name FROM families WHERE id=$1',
      [familyId],
    );
    const members = await this.db.query(
      'SELECT m.user_id AS "userId",u.display_name AS "displayName",m.role FROM family_members m JOIN users u ON u.id=m.user_id WHERE m.family_id=$1 ORDER BY m.joined_at,m.user_id',
      [familyId],
    );
    return { ...family, members };
  }
  async invite(familyId: string, userId: string, key: string, role = 'member') {
    return this.db.transaction(async (manager) => {
      await manager.query('SELECT id FROM families WHERE id=$1 FOR UPDATE', [
        familyId,
      ]);
      await this.requireMember(familyId, userId, true, manager);
      const token = randomBytes(32).toString('base64url');
      const rows = await manager.query(
        `INSERT INTO family_invites(family_id,created_by,creation_key,token_hash,role) VALUES ($1,$2,$3,$4,$5)
        ON CONFLICT(family_id,creation_key) DO NOTHING RETURNING id,expires_at AS "expiresAt"`,
        [familyId, userId, key, tokenHash(token), role],
      );
      if (!rows.length) throw conflict('INVITE_ALREADY_CREATED');
      return { ...rows[0], token };
    });
  }
  async preview(userId: string, token: string) {
    const [row] = await this.db.query(
      `SELECT f.id AS "familyId",f.name AS "familyName",i.role,i.expires_at AS "expiresAt",
      EXISTS(SELECT 1 FROM family_members m WHERE m.family_id=f.id AND m.user_id=$2) AS "alreadyMember"
      FROM family_invites i JOIN families f ON f.id=i.family_id
      WHERE i.token_hash=$1 AND i.revoked_at IS NULL AND i.used_at IS NULL AND i.expires_at>now()
      AND EXISTS(SELECT 1 FROM family_members o WHERE o.family_id=i.family_id AND o.user_id=i.created_by AND o.role='owner')`,
      [tokenHash(token), userId],
    );
    if (!row) throw missing();
    return row;
  }
  async invites(familyId: string, userId: string, q: InviteQueryDto) {
    await this.requireMember(familyId, userId, true);
    const values: unknown[] = [familyId];
    let cursor = '';
    if (q.cursor) {
      const c = decodeCursor(q.cursor);
      values.push(c.time, c.id);
      cursor =
        "AND (date_trunc('milliseconds',expires_at),id)<($2::timestamptz,$3::uuid)";
    }
    values.push(q.limit + 1);
    const rows = await this.db.query(
      `SELECT ${inviteStatusColumns} FROM family_invites WHERE family_id=$1 ${cursor} ORDER BY date_trunc('milliseconds',expires_at) DESC,id DESC LIMIT $${values.length}`,
      values,
    );
    const items = rows.slice(0, q.limit);
    return {
      items,
      nextCursor:
        rows.length > q.limit
          ? encodeCursor(items.at(-1).expiresAt, items.at(-1).id)
          : null,
    };
  }
  async inviteStatus(familyId: string, inviteId: string, userId: string) {
    await this.requireMember(familyId, userId, true);
    const [row] = await this.db.query(
      `SELECT ${inviteStatusColumns} FROM family_invites WHERE family_id=$1 AND id=$2`,
      [familyId, inviteId],
    );
    if (!row) throw missing();
    return row;
  }
  async accept(userId: string, token: string) {
    return this.db.transaction(async (manager) => {
      const [reference] = await manager.query(
        'SELECT family_id FROM family_invites WHERE token_hash=$1',
        [tokenHash(token)],
      );
      if (!reference) throw missing();
      await manager.query('SELECT id FROM families WHERE id=$1 FOR UPDATE', [
        reference.family_id,
      ]);
      const [invite] = (await manager.query(
        `SELECT i.id,i.family_id,i.created_by,i.used_by,i.used_at,i.revoked_at,i.expires_at,i.role FROM family_invites i WHERE token_hash=$1 FOR UPDATE`,
        [tokenHash(token)],
      )) as {
        id: string;
        family_id: string;
        created_by: string;
        used_by: string | null;
        used_at: Date | null;
        revoked_at: Date | null;
        expires_at: Date;
        role: string;
      }[];
      if (!invite || invite.revoked_at) throw missing();
      if (invite.used_at) {
        if (invite.used_by === userId) {
          await this.requireMember(invite.family_id, userId, false, manager);
          return { familyId: invite.family_id };
        }
        throw conflict('INVITE_USED');
      }
      if (invite.expires_at <= new Date()) throw conflict('INVITE_EXPIRED');
      // Also covers invitations issued before removal started revoking them.
      const issuer = await manager.query(issuedByOwner, [
        invite.family_id,
        invite.created_by,
      ]);
      if (!issuer.length) throw missing();
      const [count] = await manager.query(
        'SELECT count(*)::int AS count FROM family_members WHERE family_id=$1',
        [invite.family_id],
      );
      const existing = await manager.query(
        'SELECT 1 FROM family_members WHERE family_id=$1 AND user_id=$2',
        [invite.family_id, userId],
      );
      if (count.count >= 20 && !existing.length)
        throw conflict('FAMILY_MEMBER_LIMIT');
      await manager.query(
        'INSERT INTO family_members(family_id,user_id,role) VALUES ($1,$2,$3) ON CONFLICT DO NOTHING',
        [invite.family_id, userId, invite.role],
      );
      await manager.query(
        'UPDATE family_invites SET used_by=$1,used_at=now() WHERE id=$2',
        [userId, invite.id],
      );
      return { familyId: invite.family_id };
    });
  }
  async revoke(familyId: string, inviteId: string, userId: string) {
    await this.requireMember(familyId, userId, true);
    const rows = await this.db.query(
      'WITH changed AS (UPDATE family_invites SET revoked_at=coalesce(revoked_at,now()) WHERE id=$1 AND family_id=$2 RETURNING id) SELECT * FROM changed',
      [inviteId, familyId],
    );
    if (!rows.length) throw missing();
  }
  async changeMember(
    familyId: string,
    targetId: string,
    userId: string,
    role: 'owner' | 'member' | null,
  ) {
    return this.db.transaction(async (manager) => {
      await manager.query('SELECT id FROM families WHERE id=$1 FOR UPDATE', [
        familyId,
      ]);
      // Anyone may leave on their own; every other change needs an owner.
      const leaving = role === null && targetId === userId;
      await this.requireMember(familyId, userId, !leaving, manager);
      const [target] = await manager.query(
        'SELECT role FROM family_members WHERE family_id=$1 AND user_id=$2',
        [familyId, targetId],
      );
      if (!target) throw missing();
      if (target.role === 'owner' && role !== 'owner') {
        const [count] = await manager.query(
          "SELECT count(*)::int AS count FROM family_members WHERE family_id=$1 AND role='owner'",
          [familyId],
        );
        if (count.count <= 1) throw conflict('LAST_OWNER');
      }
      if (role)
        await manager.query(
          'UPDATE family_members SET role=$1 WHERE family_id=$2 AND user_id=$3',
          [role, familyId, targetId],
        );
      else
        await manager.query(
          'DELETE FROM family_members WHERE family_id=$1 AND user_id=$2',
          [familyId, targetId],
        );
      // An invitation carries its issuer's authority. Left valid, a removed
      // or demoted owner could accept their own owner invitation and return.
      if (role !== 'owner')
        await manager.query(
          'UPDATE family_invites SET revoked_at=now() WHERE family_id=$1 AND created_by=$2 AND used_at IS NULL AND revoked_at IS NULL',
          [familyId, targetId],
        );
      if (!role) {
        // Voice profiles are revoked by a trigger. The sentences this person
        // read aloud, and the recordings behind them and behind their voice,
        // must not keep playing either; the files are removed by the sweep.
        await manager.query(
          'UPDATE story_recordings SET deleted_at=now() WHERE family_id=$1 AND user_id=$2 AND deleted_at IS NULL',
          [familyId, targetId],
        );
        await manager.query(
          "UPDATE media SET state='deleting' WHERE family_id=$1 AND uploaded_by=$2 AND purpose IN ('recording','voice') AND state='ready'",
          [familyId, targetId],
        );
      }
    });
  }
}
