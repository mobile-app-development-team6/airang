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
import { FamilyService } from '../family/family.service.js';
import { catalogColumns } from '../content/content.service.js';
import type { UpdateCastingDto } from './stories.dto.js';
@Injectable()
export class StoriesService {
  constructor(
    @InjectDataSource() private readonly db: DataSource,
    @Inject(FamilyService) private readonly families: FamilyService,
  ) {}
  async load(manager: EntityManager, id: string) {
    const [story] = await manager.query(
      `SELECT ${catalogColumns} FROM catalog_items WHERE id=$1 AND kind='story' AND published=true`,
      [id],
    );
    if (!story)
      throw new NotFoundException({
        code: 'STORY_NOT_FOUND',
        message: 'Published story not found',
      });
    const roles = await manager.query(
      'SELECT role_id AS "roleId",name FROM story_roles WHERE story_id=$1 ORDER BY role_id',
      [id],
    );
    const sentences = await manager.query(
      'SELECT sentence_id AS "sentenceId",role_id AS "roleId",position,text FROM story_sentences WHERE story_id=$1 ORDER BY position',
      [id],
    );
    const { details: _legacy, ...metadata } = story;
    return { ...metadata, roles, sentences };
  }
  get(id: string) {
    return this.load(this.db.manager, id);
  }
  private async readCasting(
    manager: EntityManager,
    familyId: string,
    storyId: string,
  ) {
    const [casting] = await manager.query(
      'SELECT version,updated_at AS "updatedAt" FROM family_story_castings WHERE family_id=$1 AND story_id=$2',
      [familyId, storyId],
    );
    const assignments = await manager.query(
      'SELECT role_id AS "roleId",member_id AS "memberId" FROM story_casting_assignments WHERE family_id=$1 AND story_id=$2 ORDER BY role_id',
      [familyId, storyId],
    );
    return {
      storyId,
      version: casting?.version ?? 0,
      updatedAt: casting?.updatedAt ?? null,
      assignments,
    };
  }
  async casting(familyId: string, storyId: string, userId: string) {
    await this.families.requireMember(familyId, userId);
    await this.get(storyId);
    return this.readCasting(this.db.manager, familyId, storyId);
  }
  async updateCasting(
    familyId: string,
    storyId: string,
    userId: string,
    input: UpdateCastingDto,
  ) {
    return this.db.transaction(async (manager) => {
      await manager.query('SELECT id FROM families WHERE id=$1 FOR UPDATE', [
        familyId,
      ]);
      await this.families.requireMember(familyId, userId, false, manager);
      const story = await this.load(manager, storyId);
      const [current] = await manager.query(
        'SELECT version FROM family_story_castings WHERE family_id=$1 AND story_id=$2',
        [familyId, storyId],
      );
      if ((current?.version ?? 0) !== input.version)
        throw new ConflictException({
          code: 'VERSION_CONFLICT',
          message: 'Casting changed; reload before editing',
        });
      const roleIds = new Set(
        story.roles.map((role: { roleId: string }) => role.roleId),
      );
      if (
        !roleIds.size ||
        roleIds.size !== input.assignments.length ||
        input.assignments.some((assignment) => !roleIds.has(assignment.roleId))
      )
        throw new BadRequestException({
          code: 'INVALID_CASTING_ROLES',
          message: 'Assign each story role exactly once',
        });
      const members = [
        ...new Set(input.assignments.map((assignment) => assignment.memberId)),
      ];
      const found = await manager.query(
        'SELECT user_id FROM family_members WHERE family_id=$1 AND user_id=ANY($2::uuid[])',
        [familyId, members],
      );
      if (found.length !== members.length)
        throw new BadRequestException({
          code: 'INVALID_CASTING_MEMBER',
          message: 'Cast members must belong to this family',
        });
      await manager.query(
        'INSERT INTO family_story_castings(family_id,story_id,version) VALUES($1,$2,1) ON CONFLICT(family_id,story_id) DO UPDATE SET version=family_story_castings.version+1,updated_at=now()',
        [familyId, storyId],
      );
      await manager.query(
        'DELETE FROM story_casting_assignments WHERE family_id=$1 AND story_id=$2',
        [familyId, storyId],
      );
      await manager.query(
        'INSERT INTO story_casting_assignments(family_id,story_id,role_id,member_id) SELECT $1,$2,role_id,member_id FROM jsonb_to_recordset($3::jsonb) AS assignment(role_id varchar(64),member_id uuid)',
        [
          familyId,
          storyId,
          JSON.stringify(
            input.assignments.map((assignment) => ({
              role_id: assignment.roleId,
              member_id: assignment.memberId,
            })),
          ),
        ],
      );
      return this.readCasting(manager, familyId, storyId);
    });
  }
}
