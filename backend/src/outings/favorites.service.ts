import { Inject, Injectable, NotFoundException } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { FamilyService } from '../family/family.service.js';
import { catalogColumns } from '../content/content.service.js';
import type { FamilyFavoritesQueryDto } from './outings.dto.js';
@Injectable()
export class FamilyFavoritesService {
  constructor(
    @InjectDataSource() private readonly db: DataSource,
    @Inject(FamilyService) private readonly families: FamilyService,
  ) {}
  async list(f: string, u: string, q: FamilyFavoritesQueryDto) {
    await this.families.requireMember(f, u);
    const rows = await this.db.query(
      `SELECT ${catalogColumns} FROM family_place_favorites f JOIN catalog_items c ON c.id=f.content_id WHERE f.family_id=$1 AND c.kind='place' AND c.published=true AND ($2::uuid IS NULL OR c.id>$2) ORDER BY c.id LIMIT $3`,
      [f, q.cursor ?? null, q.limit + 1],
    );
    const items = rows.slice(0, q.limit);
    return {
      items,
      nextCursor: rows.length > q.limit ? items.at(-1).id : null,
    };
  }
  async change(f: string, u: string, id: string, add: boolean) {
    return this.db.transaction(async (m) => {
      await m.query('SELECT id FROM families WHERE id=$1 FOR SHARE', [f]);
      await this.families.requireMember(f, u, false, m);
      if (add) {
        const rows = await m.query(
          "SELECT id FROM catalog_items WHERE id=$1 AND kind='place' AND published=true FOR SHARE",
          [id],
        );
        if (!rows.length)
          throw new NotFoundException({
            code: 'CONTENT_NOT_FOUND',
            message: 'Published place not found',
          });
        await m.query(
          'INSERT INTO family_place_favorites(family_id,content_id,created_by) VALUES($1,$2,$3) ON CONFLICT DO NOTHING',
          [f, id, u],
        );
      } else
        await m.query(
          'DELETE FROM family_place_favorites WHERE family_id=$1 AND content_id=$2',
          [f, id],
        );
    });
  }
  async status(familyId: string, userId: string, contentId: string) {
    await this.families.requireMember(familyId, userId);
    const [row] = await this.db.query(
      `SELECT c.id AS "contentId",EXISTS(SELECT 1 FROM family_place_favorites f WHERE f.family_id=$1 AND f.content_id=c.id) AS favorite
       FROM catalog_items c WHERE c.id=$2 AND c.kind='place' AND c.published=true`,
      [familyId, contentId],
    );
    if (!row)
      throw new NotFoundException({
        code: 'CONTENT_NOT_FOUND',
        message: 'Published place not found',
      });
    return row;
  }
}
