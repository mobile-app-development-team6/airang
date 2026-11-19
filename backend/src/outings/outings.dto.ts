import { ApiProperty, OmitType, PickType } from '@nestjs/swagger';
import { FavoritesQueryDto } from '../profile/profile.dto.js';
import { IsUUID } from 'class-validator';
import { CatalogQueryDto } from '../content/content.dto.js';
import { CreateActivityDto } from '../activities/activities.dto.js';
export class FamilyFavoritesQueryDto extends PickType(FavoritesQueryDto, [
  'limit',
  'cursor',
] as const) {}
export class PlaceRecommendationQueryDto extends OmitType(CatalogQueryDto, [
  'ageMonths',
] as const) {
  @ApiProperty({ format: 'uuid' }) @IsUUID() childId: string;
}
export class CreateOutingDto extends OmitType(CreateActivityDto, [
  'kind',
] as const) {}
