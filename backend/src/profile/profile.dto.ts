import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import {
  IsBoolean,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Length,
  Max,
  Min,
  ValidateIf,
} from 'class-validator';
export class UpdateProfileDto {
  @ApiProperty({ maxLength: 80 })
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim() : value,
  )
  @IsString()
  @Length(1, 80)
  displayName: string;
}
export class ExtendedProfileDto {
  @ApiPropertyOptional({ maxLength: 80 })
  @ValidateIf((_o, v) => v !== undefined)
  @IsString()
  @Length(1, 80)
  displayName?: string;
  @ApiPropertyOptional({ maxLength: 20 })
  @ValidateIf((_o, v) => v !== undefined)
  @IsString()
  @Length(0, 20)
  addressAs?: string;
  @ApiPropertyOptional({ maxLength: 80 })
  @ValidateIf((_o, v) => v !== undefined)
  @IsString()
  @Length(0, 80)
  neighborhood?: string;
}
export class UpdateSettingsDto {
  @ApiPropertyOptional()
  @ValidateIf((_object, value) => value !== undefined)
  @IsBoolean()
  notificationsEnabled?: boolean;
  @ApiPropertyOptional()
  @ValidateIf((_object, value) => value !== undefined)
  @IsBoolean()
  weeklyReportEnabled?: boolean;
  @ApiPropertyOptional({ enum: ['ko', 'en'] })
  @ValidateIf((_object, value) => value !== undefined)
  @IsIn(['ko', 'en'])
  locale?: 'ko' | 'en';
}
export class FavoritesQueryDto {
  @ApiPropertyOptional({ default: 20, maximum: 100 })
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  limit: number = 20;
  @ApiPropertyOptional({ format: 'uuid' })
  @IsOptional()
  @IsUUID()
  cursor?: string;
  @ApiPropertyOptional({ enum: ['play', 'story', 'place'] })
  @IsOptional()
  @IsIn(['play', 'story', 'place'])
  kind?: string;
}
