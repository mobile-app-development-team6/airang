import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  Equals,
  IsInt,
  IsString,
  IsUUID,
  Length,
  Max,
  MaxLength,
  Min,
  IsIn,
} from 'class-validator';
export class ReadingSessionDto {
  @ApiProperty({ format: 'uuid' }) @IsUUID() childId!: string;
  @ApiProperty({ format: 'uuid' }) @IsUUID('4') idempotencyKey!: string;
}
export class ReadingProgressDto {
  @ApiProperty({ minimum: 1 })
  @IsInt()
  @Min(1)
  @Max(2147483647)
  version!: number;
  @ApiProperty({ minimum: 0, maximum: 499 })
  @IsInt()
  @Min(0)
  @Max(499)
  position!: number;
  @ApiProperty({ minimum: 0, maximum: 86400 })
  @IsInt()
  @Min(0)
  @Max(86400)
  elapsedSeconds!: number;
  @ApiProperty({ format: 'uuid' }) @IsUUID('4') idempotencyKey!: string;
}
export class StoryRecordingDto {
  @ApiProperty() @IsString() @Length(1, 64) sentenceId!: string;
  @ApiProperty({ format: 'uuid' }) @IsUUID() mediaId!: string;
  @ApiProperty({ enum: [true] }) @Equals(true) shareWithFamily!: boolean;
  @ApiProperty({ format: 'uuid' }) @IsUUID('4') idempotencyKey!: string;
}
export class ReadingCompletionDto {
  @ApiProperty({ enum: ['즐거워요', '괜찮아요', '아쉬워요'] })
  @IsIn(['즐거워요', '괜찮아요', '아쉬워요'])
  reaction!: string;
  @ApiPropertyOptional({ maxLength: 200 })
  @IsString()
  @MaxLength(200)
  memo: string = '';
}
