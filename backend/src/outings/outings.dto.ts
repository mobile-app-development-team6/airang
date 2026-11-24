import {
  ApiProperty,
  ApiPropertyOptional,
  OmitType,
  PickType,
} from '@nestjs/swagger';
import { FavoritesQueryDto } from '../profile/profile.dto.js';
import {
  IsUUID,
  ArrayUnique,
  IsArray,
  ValidateIf,
  IsString,
  IsOptional,
  Length,
  IsIn,
  IsInt,
  IsNumber,
  Max,
  Min,
  Matches,
} from 'class-validator';
import { Transform, Type } from 'class-transformer';
import type { TransitMode } from '../transit/transit.types.js';
import { STATION_ID_PATTERN } from '../transit/transit.types.js';
import { CatalogQueryDto } from '../content/content.dto.js';
import { CreateActivityDto } from '../activities/activities.dto.js';
export class FamilyFavoritesQueryDto extends PickType(FavoritesQueryDto, [
  'limit',
  'cursor',
] as const) {}
// Do not turn blank query values into the valid coordinate zero.
function coordinateValue({ value }: { value: unknown }) {
  return typeof value === 'string' && value.trim() !== ''
    ? Number(value)
    : value;
}
export class PlaceQueryDto extends CatalogQueryDto {
  @ApiPropertyOptional({
    example: 'krrail:20c8c8884578bb97a67509a6',
    description: '역 검색에서 선택한 ID. maxTravelMinutes와 함께 전달',
  })
  @IsOptional()
  @IsString()
  @Matches(STATION_ID_PATTERN)
  originStationId?: string;
  @ApiPropertyOptional({ type: Number, minimum: -90, maximum: 90 })
  @IsOptional()
  @Transform(coordinateValue)
  @IsNumber()
  @Min(-90)
  @Max(90)
  originLatitude?: number;
  @ApiPropertyOptional({ type: Number, minimum: -180, maximum: 180 })
  @IsOptional()
  @Transform(coordinateValue)
  @IsNumber()
  @Min(-180)
  @Max(180)
  originLongitude?: number;
  @ApiPropertyOptional({ enum: ['transit', 'car', 'walk'] })
  @IsOptional()
  @IsIn(['transit', 'car', 'walk'])
  travelMode?: TransitMode;
  @ApiPropertyOptional({
    enum: [30, 60, 90],
    description: '선택한 이동수단으로 장소까지 이동하는 시간 상한(분)',
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @IsIn([30, 60, 90])
  maxTravelMinutes?: number;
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
  @Transform(({ value }) =>
    typeof value === 'string' ? value.split(',') : value,
  )
  @ApiPropertyOptional({
    type: [String],
    description: '함께 참여한 다른 아이 ID',
  })
  @ValidateIf((_o, v) => v !== undefined)
  @IsArray()
  @ArrayUnique()
  @IsUUID(undefined, { each: true })
  additionalChildIds?: string[];
}
export class CreateOutingDto extends OmitType(CreateActivityDto, [
  'kind',
] as const) {}
