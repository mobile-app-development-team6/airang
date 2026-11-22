import {
  ApiProperty,
  ApiPropertyOptional,
  OmitType,
  PickType,
} from '@nestjs/swagger';
import { FavoritesQueryDto } from '../profile/profile.dto.js';
import {
  IsUUID,
  IsString,
  IsOptional,
  Length,
  IsIn,
  IsInt,
  Matches,
  ValidateIf,
} from 'class-validator';
import { Transform, Type } from 'class-transformer';
import { STATION_ID_PATTERN } from '../transit/transit.types.js';
import { CatalogQueryDto } from '../content/content.dto.js';
import { CreateActivityDto } from '../activities/activities.dto.js';
export class FamilyFavoritesQueryDto extends PickType(FavoritesQueryDto, [
  'limit',
  'cursor',
] as const) {}
export class PlaceQueryDto extends CatalogQueryDto {
  @ApiPropertyOptional({
    example: 'krrail:20c8c8884578bb97a67509a6',
    description: '역 검색에서 선택한 ID. maxTravelMinutes와 함께 전달',
  })
  @ValidateIf(
    (o: PlaceQueryDto) =>
      o.originStationId !== undefined || o.maxTravelMinutes !== undefined,
  )
  @IsString()
  @Matches(STATION_ID_PATTERN)
  originStationId?: string;
  @ApiPropertyOptional({
    enum: [30, 60, 90],
    description: '도보 포함 대중교통 이동시간 상한. 체류시간과 별개',
  })
  @ValidateIf(
    (o: PlaceQueryDto) =>
      o.originStationId !== undefined || o.maxTravelMinutes !== undefined,
  )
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
}
export class CreateOutingDto extends OmitType(CreateActivityDto, [
  'kind',
] as const) {}
