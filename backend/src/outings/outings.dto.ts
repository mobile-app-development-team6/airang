import {
  ApiProperty,
  ApiPropertyOptional,
  OmitType,
  PickType,
} from '@nestjs/swagger';
import { FavoritesQueryDto } from '../profile/profile.dto.js';
import { IsUUID, IsString, IsOptional, Length } from 'class-validator';
import { Transform } from 'class-transformer';
import { CatalogQueryDto } from '../content/content.dto.js';
import { CreateActivityDto } from '../activities/activities.dto.js';
export class FamilyFavoritesQueryDto extends PickType(FavoritesQueryDto, [
  'limit',
  'cursor',
] as const) {}
export class PlaceQueryDto extends CatalogQueryDto {
  @ApiPropertyOptional({
    maxLength: 80,
    description: '주소에서 확인된 구/군 정확 일치. /places/areas에서 선택',
  })
  @IsOptional()
  @IsString()
  @Length(1, 80)
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim() : value,
  )
  district?: string;
}
export class PlaceRecommendationQueryDto extends OmitType(PlaceQueryDto, [
  'ageMonths',
] as const) {
  @ApiProperty({ format: 'uuid' }) @IsUUID() childId: string;
}
export class CreateOutingDto extends OmitType(CreateActivityDto, [
  'kind',
] as const) {}
