import { Transform, Type } from 'class-transformer';
import {
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Length,
  Matches,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
export class CreateFamilyDto {
  @ApiProperty({ maxLength: 80 })
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim() : value,
  )
  @IsString()
  @Length(1, 80)
  name: string;
  @ApiProperty({ format: 'uuid' }) @IsUUID() idempotencyKey: string;
}
export class CreateInviteDto {
  @ApiProperty({ format: 'uuid' }) @IsUUID() idempotencyKey: string;
  @ApiPropertyOptional({ enum: ['owner', 'member'], default: 'member' })
  @IsIn(['owner', 'member'])
  role: string = 'member';
}
export class AcceptInviteDto {
  @ApiProperty({ writeOnly: true })
  @IsString()
  @Matches(/^[A-Za-z0-9_-]{43}$/)
  token: string;
}
export class MemberRoleDto {
  @ApiProperty({ enum: ['owner', 'member'] }) @IsIn(['owner', 'member']) role:
    'owner' | 'member';
}
export class InviteQueryDto {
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
}
