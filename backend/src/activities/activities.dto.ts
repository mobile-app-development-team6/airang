import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type, Transform } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayUnique,
  IsArray,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Length,
  Max,
  MaxLength,
  Min,
  ValidateIf,
} from 'class-validator';
import { IsTimestamp } from '../common/validators.js';
export class CreateActivityDto {
  @ApiProperty({ format: 'uuid' }) @IsUUID() childId: string;
  @ApiPropertyOptional({
    type: [String],
    description: '함께 참여한 다른 아이 ID',
  })
  @ValidateIf((_o, v) => v !== undefined)
  @IsArray()
  @ArrayUnique()
  @IsUUID(undefined, { each: true })
  additionalChildIds?: string[];

  @ApiProperty({ enum: ['play', 'outing', 'story', 'memory'] })
  @IsIn(['play', 'outing', 'story', 'memory'])
  kind: string;
  @ApiPropertyOptional({ format: 'uuid' })
  @ValidateIf((_o, v) => v !== undefined)
  @IsUUID()
  contentId?: string;
  @ApiPropertyOptional({ maxLength: 120 })
  @ValidateIf((_o, v) => v !== undefined)
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim() : value,
  )
  @IsString()
  @Length(1, 120)
  title?: string;
  @ApiProperty({ minimum: 1, maximum: 86400 })
  @IsInt()
  @Min(1)
  @Max(86400)
  durationSeconds: number;
  @ApiProperty({ enum: ['즐거워요', '괜찮아요', '아쉬워요'] })
  @IsIn(['즐거워요', '괜찮아요', '아쉬워요'])
  reaction: string;
  @ApiPropertyOptional({ maxLength: 200 })
  @IsString()
  @MaxLength(200)
  memo: string = '';
  @ApiPropertyOptional({ maxLength: 80 })
  @ValidateIf((_o, v) => v !== undefined)
  @IsString()
  @Length(1, 80)
  neighborhood?: string;
  @ApiPropertyOptional({ format: 'date-time' })
  @ValidateIf((_o, v) => v !== undefined)
  @IsTimestamp()
  happenedAt?: string;
  @ApiPropertyOptional({ type: [String] })
  @IsArray()
  @ArrayMaxSize(5)
  @ArrayUnique()
  @IsUUID(undefined, { each: true })
  photoMediaIds: string[] = [];
  @ApiProperty({ format: 'uuid' }) @IsUUID() idempotencyKey: string;
}
export class UpdateActivityDto {
  @ApiProperty({ minimum: 1 })
  @IsInt()
  @Min(1)
  @Max(2147483647)
  version: number;
  @ApiPropertyOptional({ maximum: 86400 })
  @ValidateIf((_o, v) => v !== undefined)
  @IsInt()
  @Min(1)
  @Max(86400)
  durationSeconds?: number;
  @ApiPropertyOptional({ enum: ['즐거워요', '괜찮아요', '아쉬워요'] })
  @ValidateIf((_o, v) => v !== undefined)
  @IsIn(['즐거워요', '괜찮아요', '아쉬워요'])
  reaction?: string;
  @ApiPropertyOptional({ maxLength: 200 })
  @ValidateIf((_o, v) => v !== undefined)
  @IsString()
  @MaxLength(200)
  memo?: string;
  @ApiPropertyOptional({ type: [String] })
  @ValidateIf((_o, v) => v !== undefined)
  @IsArray()
  @ArrayMaxSize(5)
  @ArrayUnique()
  @IsUUID(undefined, { each: true })
  photoMediaIds?: string[];
}
export class ActivityQueryDto {
  @ApiPropertyOptional({ default: 20, maximum: 100 })
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  limit: number = 20;
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(256)
  cursor?: string;
  @ApiPropertyOptional({ enum: ['play', 'outing', 'story', 'memory'] })
  @IsOptional()
  @IsIn(['play', 'outing', 'story', 'memory'])
  kind?: string;
  @ApiPropertyOptional({ format: 'uuid' })
  @IsOptional()
  @IsUUID()
  childId?: string;
  @ApiPropertyOptional({ format: 'date-time' })
  @IsOptional()
  @IsTimestamp()
  from?: string;
  @ApiPropertyOptional({ format: 'date-time' })
  @IsOptional()
  @IsTimestamp()
  to?: string;
}
