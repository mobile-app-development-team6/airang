import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayUnique,
  IsArray,
  IsBoolean,
  IsIn,
  IsString,
  IsUUID,
  Length,
  Matches,
  ValidateIf,
  ValidateNested,
  IsEmail,
  MaxLength,
} from 'class-validator';
import { Transform } from 'class-transformer';
export class PolicyConsentDto {
  @ApiProperty({ enum: ['terms', 'privacy', 'marketing'] })
  @IsIn(['terms', 'privacy', 'marketing'])
  policyId!: string;
  @ApiProperty({ maxLength: 80 })
  @IsString()
  @Matches(/^[A-Za-z0-9._-]{1,80}$/)
  version!: string;
  @ApiProperty() @IsBoolean() accepted!: boolean;
}
export class ConsentSubmissionDto {
  @ApiProperty({ type: [PolicyConsentDto] })
  @IsArray()
  @ArrayMaxSize(10)
  @ArrayUnique((c: PolicyConsentDto | null) => c?.policyId)
  @ValidateNested({ each: true })
  @Type(() => PolicyConsentDto)
  consents!: PolicyConsentDto[];
}
export class GoogleCredentialDto {
  @ApiProperty({ writeOnly: true, maxLength: 8192 })
  @IsString()
  @Length(1, 8192)
  idToken!: string;
  @ApiProperty({ format: 'uuid' }) @IsUUID('4') challengeId!: string;
}
export class GoogleLoginDto extends GoogleCredentialDto {
  @ApiPropertyOptional({ type: [PolicyConsentDto] })
  @ValidateIf((_o, v) => v !== undefined)
  @IsArray()
  @ArrayMaxSize(10)
  @ArrayUnique((c: PolicyConsentDto | null) => c?.policyId)
  @ValidateNested({ each: true })
  @Type(() => PolicyConsentDto)
  consents?: PolicyConsentDto[];
}
export class GoogleLinkDto extends GoogleCredentialDto {
  @ApiProperty({ writeOnly: true, minLength: 12, maxLength: 128 })
  @IsString()
  @Length(12, 128)
  password!: string;
}
export class ResetRequestDto {
  @ApiProperty({ format: 'email', maxLength: 254 })
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim().toLowerCase() : value,
  )
  @IsEmail()
  @MaxLength(254)
  email!: string;
}
export class ResetPasswordDto {
  @ApiProperty({ writeOnly: true })
  @IsString()
  @Matches(/^[A-Za-z0-9_-]{43}$/)
  token!: string;
  @ApiProperty({ writeOnly: true, minLength: 12, maxLength: 128 })
  @IsString()
  @Length(12, 128)
  password!: string;
}
