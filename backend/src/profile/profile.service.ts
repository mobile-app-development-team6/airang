import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { catalogColumns } from '../content/content.service.js';
import type {
  ExtendedProfileDto,
  FavoritesQueryDto,
  UpdateSettingsDto,
} from './profile.dto.js';
const settingsColumns =
  'notifications_enabled AS "notificationsEnabled",weekly_report_enabled AS "weeklyReportEnabled",locale';
const missing = () =>
  new NotFoundException({
    code: 'CONTENT_NOT_FOUND',
    message: 'Published content not found',
  });
@Injectable()
export class ProfileService {
  constructor(@InjectDataSource() private readonly db: DataSource) {}
  async profile(userId: string, input?: ExtendedProfileDto) {
    if (input) {
      if (Object.values(input).every((v) => v === undefined))
        throw new BadRequestException({
          code: 'EMPTY_UPDATE',
          message: 'At least one profile field required',
        });
      const name = input.displayName?.trim();
      if (name !== undefined && !name) throw new BadRequestException();
      await this.db.query(
        'UPDATE users SET display_name=coalesce($2,display_name),address_as=coalesce($3,address_as),neighborhood=coalesce($4,neighborhood),updated_at=now() WHERE id=$1',
        [userId, name, input.addressAs?.trim(), input.neighborhood?.trim()],
      );
    }
    const [row] = await this.db.query(
      'SELECT id,email,display_name AS "displayName",coalesce(address_as,\'\') AS "addressAs",coalesce(neighborhood,\'\') AS neighborhood FROM users WHERE id=$1',
      [userId],
    );
    if (!row) throw new NotFoundException();
    return row;
  }
  async update(userId: string, displayName: string) {
    const [user] = await this.db.query(
      'WITH changed AS (UPDATE users SET display_name=$1,updated_at=now() WHERE id=$2 RETURNING id,email,display_name AS "displayName") SELECT * FROM changed',
      [displayName, userId],
    );
    if (!user) throw new NotFoundException();
    return user;
  }
  async settings(userId: string) {
    const [settings] = await this.db.query(
      `SELECT ${settingsColumns} FROM user_settings WHERE user_id=$1`,
      [userId],
    );
    return (
      settings ?? {
        notificationsEnabled: true,
        weeklyReportEnabled: true,
        locale: 'ko',
      }
    );
  }
  async updateSettings(userId: string, input: UpdateSettingsDto) {
    if (
      input.notificationsEnabled === undefined &&
      input.weeklyReportEnabled === undefined &&
      input.locale === undefined
    )
      throw new BadRequestException({
        code: 'EMPTY_UPDATE',
        message: 'At least one setting required',
      });
    const [settings] = await this.db.query(
      `INSERT INTO user_settings(user_id,notifications_enabled,weekly_report_enabled,locale) VALUES($1,coalesce($2,true),coalesce($3,true),coalesce($4,'ko')) ON CONFLICT(user_id) DO UPDATE SET notifications_enabled=coalesce($2,user_settings.notifications_enabled),weekly_report_enabled=coalesce($3,user_settings.weekly_report_enabled),locale=coalesce($4,user_settings.locale) RETURNING ${settingsColumns}`,
      [
        userId,
        input.notificationsEnabled,
        input.weeklyReportEnabled,
        input.locale,
      ],
    );
    return settings;
  }
  async addFavorite(userId: string, contentId: string) {
    await this.db.transaction(async (manager) => {
      const rows = await manager.query(
        'SELECT id FROM catalog_items WHERE id=$1 AND published=true FOR SHARE',
        [contentId],
      );
      if (!rows.length) throw missing();
      await manager.query(
        'INSERT INTO user_favorites(user_id,content_id) VALUES($1,$2) ON CONFLICT DO NOTHING',
        [userId, contentId],
      );
    });
  }
  async favoriteStatus(userId: string, contentId: string) {
    const [row] = await this.db.query(
      `SELECT c.id AS "contentId",EXISTS(SELECT 1 FROM user_favorites f WHERE f.user_id=$1 AND f.content_id=c.id) AS favorite
       FROM catalog_items c WHERE c.id=$2 AND c.published=true`,
      [userId, contentId],
    );
    if (!row) throw missing();
    return row;
  }
  async removeFavorite(userId: string, contentId: string) {
    await this.db.query(
      'DELETE FROM user_favorites WHERE user_id=$1 AND content_id=$2',
      [userId, contentId],
    );
  }
  async favorites(userId: string, query: FavoritesQueryDto) {
    const values: unknown[] = [userId];
    const where = ['f.user_id=$1', 'c.published=true'];
    if (query.cursor) {
      values.push(query.cursor);
      where.push(`c.id>$${values.length}::uuid`);
    }
    if (query.kind) {
      values.push(query.kind);
      where.push(`c.kind=$${values.length}`);
    }
    values.push(query.limit + 1);
    const rows = await this.db.query(
      `SELECT ${catalogColumns} FROM user_favorites f JOIN catalog_items c ON c.id=f.content_id WHERE ${where.join(' AND ')} ORDER BY c.id LIMIT $${values.length}`,
      values,
    );
    const items = rows.slice(0, query.limit);
    return {
      items,
      nextCursor: rows.length > query.limit ? items.at(-1).id : null,
    };
  }
}
