import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayUnique,
  Equals,
  IsArray,
  IsBoolean,
  IsInt,
  IsString,
  IsUUID,
  Length,
  Max,
  Min,
} from 'class-validator';
const trim = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.normalize('NFC').trim() : value;
export class ReviewDraftDto {
  @ApiProperty({ format: 'uuid' }) @IsUUID() activityId!: string;
  @ApiProperty({ maxLength: 120 })
  @Transform(trim)
  @IsString()
  @Length(1, 120)
  title!: string;
  @ApiProperty({ maxLength: 1000 })
  @Transform(trim)
  @IsString()
  @Length(1, 1000)
  body!: string;
  @ApiProperty({ example: '서교동' })
  @Transform(trim)
  @IsString()
  @Length(1, 80)
  neighborhood!: string;
  @ApiPropertyOptional({ type: [String], maxItems: 5 })
  @IsArray()
  @ArrayMaxSize(5)
  @ArrayUnique()
  @IsUUID(undefined, { each: true })
  photoMediaIds: string[] = [];
  @ApiProperty({ format: 'uuid' }) @IsUUID('4') idempotencyKey!: string;
}
export class PublishReviewDto {
  @ApiProperty({ minimum: 1 })
  @IsInt()
  @Min(1)
  @Max(2147483647)
  version!: number;
  @ApiProperty({ enum: [true] }) @Equals(true) consent!: boolean;
  @ApiPropertyOptional({ default: false }) @IsBoolean() imageConsent: boolean =
    false;
}
