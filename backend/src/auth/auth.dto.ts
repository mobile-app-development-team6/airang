import { Transform, Type } from 'class-transformer';
import {
  IsEmail,
  IsString,
  Length,
  Matches,
  MaxLength,
  ArrayMaxSize,
  ArrayUnique,
  IsArray,
  ValidateIf,
  ValidateNested,
} from 'class-validator';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { PolicyConsentDto } from './recovery.dto.js';

export class LoginDto {
  @ApiProperty({ example: 'parent@example.com' })
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim().toLowerCase() : value,
  )
  @IsEmail()
  @MaxLength(254)
  email: string;
  @ApiProperty({ minLength: 12, maxLength: 128, writeOnly: true })
  @IsString()
  @Length(12, 128)
  password: string;
}
export class RegisterDto extends LoginDto {
  @ApiPropertyOptional({ type: [PolicyConsentDto] })
  @ValidateIf((_o, v) => v !== undefined)
  @IsArray()
  @ArrayMaxSize(10)
  @ArrayUnique((c: PolicyConsentDto | null) => c?.policyId)
  @ValidateNested({ each: true })
  @Type(() => PolicyConsentDto)
  consents?: PolicyConsentDto[];
  @ApiProperty({ maxLength: 80 })
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim() : value,
  )
  @IsString()
  @Length(1, 80)
  displayName: string;
}
export class RefreshDto {
  @ApiProperty({ writeOnly: true })
  @IsString()
  @Matches(/^[A-Za-z0-9_-]{43}$/)
  refreshToken: string;
}
export class UserResponse {
  @ApiProperty({ format: 'uuid' }) id: string;
  @ApiProperty() email: string;
  @ApiProperty() displayName: string;
}
export class TokenResponse {
  @ApiProperty() accessToken: string;
  @ApiProperty() refreshToken: string;
  @ApiProperty({ example: 900 }) expiresIn: number;
  @ApiProperty({ type: UserResponse }) user: UserResponse;
}
