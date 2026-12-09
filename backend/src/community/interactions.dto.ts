import { ApiProperty, PickType } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { Equals, IsInt, IsString, Length, Max, Min } from 'class-validator';
import { ReviewFeedDto } from './feed.dto.js';
export class EditReviewDto {
  @ApiProperty({ minimum: 1 })
  @IsInt()
  @Min(1)
  @Max(2147483647)
  version!: number;
  @ApiProperty({ maxLength: 120 }) @IsString() @Length(1, 120) title!: string;
  @ApiProperty({ maxLength: 1000 }) @IsString() @Length(1, 1000) body!: string;
  @ApiProperty() @IsString() @Length(1, 80) neighborhood!: string;
  @ApiProperty({ enum: [true] }) @Equals(true) consent!: boolean;
}
export class DeleteReviewDto {
  @ApiProperty({ minimum: 1 })
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(2147483647)
  version!: number;
}
export class MyReviewsDto extends PickType(ReviewFeedDto, [
  'limit',
  'cursor',
] as const) {}
