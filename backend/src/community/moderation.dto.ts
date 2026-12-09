import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  Length,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import { MyReviewsDto } from './interactions.dto.js';
import { Transform } from 'class-transformer';
const trim = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim() : value;
export class ReportReviewDto {
  @ApiProperty({ enum: ['spam', 'privacy', 'abuse', 'unsafe', 'other'] })
  @IsIn(['spam', 'privacy', 'abuse', 'unsafe', 'other'])
  reason!: string;
  @ApiPropertyOptional({ maxLength: 500 })
  @IsString()
  @MaxLength(500)
  details: string = '';
}
export class ModerationDto {
  @ApiProperty({ enum: ['hide', 'restore'] })
  @IsIn(['hide', 'restore'])
  action!: string;
  @ApiProperty({ minimum: 1 })
  @IsInt()
  @Min(1)
  @Max(2147483647)
  version!: number;
  @ApiProperty({ maxLength: 500 })
  @Transform(trim)
  @IsString()
  @Length(1, 500)
  reason!: string;
}
export class ReportResolutionDto {
  @ApiProperty({ enum: ['resolved', 'dismissed'] })
  @IsIn(['resolved', 'dismissed'])
  state!: string;
  @ApiProperty({ minimum: 1 })
  @IsInt()
  @Min(1)
  @Max(2147483647)
  version!: number;
  @ApiProperty({ maxLength: 500 })
  @Transform(trim)
  @IsString()
  @Length(1, 500)
  note!: string;
}
export class ReportQueryDto extends MyReviewsDto {
  @ApiPropertyOptional({ enum: ['open', 'resolved', 'dismissed'] })
  @IsOptional()
  @IsIn(['open', 'resolved', 'dismissed'])
  state?: string;
}
