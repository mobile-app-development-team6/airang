import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import type { EntityManager } from 'typeorm';
import { createHash } from 'node:crypto';
import { FamilyService } from '../family/family.service.js';
import type {
  CreateChildDto,
  CreateSupplyDto,
  UpdateChildDto,
  UpdateSupplyDto,
} from './children.dto.js';
const missing = () =>
  new NotFoundException({
    code: 'RESOURCE_NOT_FOUND',
    message: 'Family resource not found',
  });
const childColumns = 'id,nickname,birth_date::text AS "birthDate"';
const supplyColumns = 'id,name,available';
@Injectable()
export class ChildrenService {
  constructor(
    @InjectDataSource() private readonly db: DataSource,
    @Inject(FamilyService) private readonly families: FamilyService,
  ) {}
  private async date(manager: EntityManager, value?: string) {
    if (value) {
      const [valid] = await manager.query(
        "SELECT $1::date BETWEEN '1900-01-01'::date AND (now() AT TIME ZONE 'Asia/Seoul')::date AS valid",
        [value],
      );
      if (!valid.valid)
        throw new BadRequestException({
          code: 'INVALID_BIRTH_DATE',
          message: 'Birth date must be a valid past date',
        });
    }
  }
  private async mutate<T>(
    familyId: string,
    userId: string,
    owner: boolean,
    action: (manager: EntityManager) => Promise<T>,
  ): Promise<T> {
    return this.db.transaction(async (manager) => {
      await manager.query('SELECT id FROM families WHERE id=$1 FOR UPDATE', [
        familyId,
      ]);
      await this.families.requireMember(familyId, userId, owner, manager);
      return action(manager);
    });
  }
  async listChildren(familyId: string, userId: string) {
    await this.families.requireMember(familyId, userId);
    return this.db.query(
      `SELECT ${childColumns} FROM children WHERE family_id=$1 AND deleted_at IS NULL ORDER BY created_at,id`,
      [familyId],
    );
  }
  async getChild(familyId: string, id: string, userId: string) {
    await this.families.requireMember(familyId, userId);
    const [child] = await this.db.query(
      `SELECT ${childColumns} FROM children WHERE id=$1 AND family_id=$2 AND deleted_at IS NULL`,
      [id, familyId],
    );
    if (!child) throw missing();
    return child;
  }
  async createChild(familyId: string, userId: string, input: CreateChildDto) {
    return this.mutate(familyId, userId, true, async (manager) => {
      await this.date(manager, input.birthDate);
      const hash = createHash('sha256')
        .update(JSON.stringify([input.nickname, input.birthDate]))
        .digest('hex');
      const [existing] = await manager.query(
        `SELECT ${childColumns},creation_hash,deleted_at FROM children WHERE family_id=$1 AND creation_key=$2`,
        [familyId, input.idempotencyKey],
      );
      if (existing) {
        if (existing.creation_hash !== hash || existing.deleted_at)
          throw new ConflictException({
            code: 'IDEMPOTENCY_CONFLICT',
            message: 'Creation request cannot be reused',
          });
        return {
          id: existing.id,
          nickname: existing.nickname,
          birthDate: existing.birthDate,
        };
      }
      const [count] = await manager.query(
        'SELECT count(*)::int AS count FROM children WHERE family_id=$1 AND deleted_at IS NULL',
        [familyId],
      );
      if (count.count >= 20)
        throw new ConflictException({
          code: 'CHILD_LIMIT',
          message: 'Family child limit reached',
        });
      const [child] = await manager.query(
        `INSERT INTO children(family_id,nickname,birth_date,creation_key,creation_hash) VALUES ($1,$2,$3,$4,$5) RETURNING ${childColumns}`,
        [familyId, input.nickname, input.birthDate, input.idempotencyKey, hash],
      );
      return child;
    });
  }
  async updateChild(
    familyId: string,
    id: string,
    userId: string,
    input: UpdateChildDto,
  ) {
    return this.mutate(familyId, userId, true, async (manager) => {
      if (!Object.keys(input).length)
        throw new BadRequestException({
          code: 'EMPTY_UPDATE',
          message: 'At least one field required',
        });
      await this.date(manager, input.birthDate);
      const [child] = await manager.query(
        `WITH changed AS (UPDATE children SET nickname=coalesce($1,nickname),birth_date=coalesce($2::date,birth_date) WHERE id=$3 AND family_id=$4 AND deleted_at IS NULL RETURNING ${childColumns}) SELECT * FROM changed`,
        [input.nickname, input.birthDate, id, familyId],
      );
      if (!child) throw missing();
      return child;
    });
  }
  async deleteChild(familyId: string, id: string, userId: string) {
    await this.mutate(familyId, userId, true, async (manager) => {
      const rows = await manager.query(
        'WITH changed AS (UPDATE children SET deleted_at=coalesce(deleted_at,now()) WHERE id=$1 AND family_id=$2 RETURNING id) SELECT * FROM changed',
        [id, familyId],
      );
      if (!rows.length) throw missing();
    });
  }
  async listSupplies(familyId: string, userId: string) {
    await this.families.requireMember(familyId, userId);
    return this.db.query(
      `SELECT ${supplyColumns} FROM supplies WHERE family_id=$1 AND deleted_at IS NULL ORDER BY name_key,id`,
      [familyId],
    );
  }
  async createSupply(familyId: string, userId: string, input: CreateSupplyDto) {
    try {
      return await this.mutate(familyId, userId, false, async (manager) => {
        const hash = createHash('sha256')
          .update(JSON.stringify([input.name, input.available]))
          .digest('hex');
        const [existing] = await manager.query(
          `SELECT ${supplyColumns},creation_hash,deleted_at FROM supplies WHERE family_id=$1 AND creation_key=$2`,
          [familyId, input.idempotencyKey],
        );
        if (existing) {
          if (existing.creation_hash !== hash || existing.deleted_at)
            throw new ConflictException({
              code: 'IDEMPOTENCY_CONFLICT',
              message: 'Creation request changed',
            });
          return {
            id: existing.id,
            name: existing.name,
            available: existing.available,
          };
        }
        const [count] = await manager.query(
          'SELECT count(*)::int AS count FROM supplies WHERE family_id=$1 AND deleted_at IS NULL',
          [familyId],
        );
        if (count.count >= 100)
          throw new ConflictException({
            code: 'SUPPLY_LIMIT',
            message: 'Supply limit reached',
          });
        const [supply] = await manager.query(
          `INSERT INTO supplies(family_id,name,available,creation_key,creation_hash) VALUES ($1,$2,$3,$4,$5) RETURNING ${supplyColumns}`,
          [familyId, input.name, input.available, input.idempotencyKey, hash],
        );
        return supply;
      });
    } catch (error) {
      if ((error as { code?: string }).code === '23505')
        throw new ConflictException({
          code: 'SUPPLY_EXISTS',
          message: 'Supply already exists',
        });
      throw error;
    }
  }
  async updateSupply(
    familyId: string,
    id: string,
    userId: string,
    input: UpdateSupplyDto,
  ) {
    try {
      return await this.mutate(familyId, userId, false, async (manager) => {
        if (!Object.keys(input).length)
          throw new BadRequestException({
            code: 'EMPTY_UPDATE',
            message: 'At least one field required',
          });
        const [supply] = await manager.query(
          `WITH changed AS (UPDATE supplies SET name=coalesce($1,name),available=coalesce($2,available) WHERE id=$3 AND family_id=$4 AND deleted_at IS NULL RETURNING ${supplyColumns}) SELECT * FROM changed`,
          [input.name, input.available, id, familyId],
        );
        if (!supply) throw missing();
        return supply;
      });
    } catch (error) {
      if ((error as { code?: string }).code === '23505')
        throw new ConflictException({
          code: 'SUPPLY_EXISTS',
          message: 'Supply already exists',
        });
      throw error;
    }
  }
  async deleteSupply(familyId: string, id: string, userId: string) {
    await this.mutate(familyId, userId, false, async (manager) => {
      const rows = await manager.query(
        'WITH changed AS (UPDATE supplies SET deleted_at=coalesce(deleted_at,now()) WHERE id=$1 AND family_id=$2 RETURNING id) SELECT * FROM changed',
        [id, familyId],
      );
      if (!rows.length) throw missing();
    });
  }
}
