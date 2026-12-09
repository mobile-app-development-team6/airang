import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  ArrayMaxSize,
  ArrayUnique,
  IsArray,
  IsIn,
  IsInt,
  ValidateIf,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
export class RecommendPlayDto {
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

  @ApiProperty({ minimum: 1, maximum: 240 })
  @IsInt()
  @Min(1)
  @Max(240)
  minutes: number;
  @ApiPropertyOptional({ enum: ['보통', '활발', '차분'], default: '보통' })
  @IsIn(['보통', '활발', '차분'])
  mood = '보통';
  @ApiPropertyOptional({ enum: ['실내', '실외'], default: '실내' })
  @IsIn(['실내', '실외'])
  space = '실내';
  @ApiPropertyOptional({ type: [String] })
  @ValidateIf((_object, value) => value !== undefined)
  @IsArray()
  @ArrayMaxSize(50)
  @IsString({ each: true })
  @MaxLength(80, { each: true })
  materials?: string[];
  @ApiPropertyOptional({ default: 0 })
  @IsInt()
  @Min(0)
  @Max(10000)
  variation: number = 0;
  @ApiProperty({ format: 'uuid' }) @IsUUID() idempotencyKey: string;
}
