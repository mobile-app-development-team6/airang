import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsIn,
  IsString,
  Length,
  Matches,
  ValidateIf,
  IsArray,
  ArrayMaxSize,
  ArrayUnique,
  ValidateNested,
} from 'class-validator';
import { Type } from 'class-transformer';
import { PolicyConsentDto } from './recovery.dto.js';
export class GoogleBrowserStartDto {
  @ApiProperty({
    pattern: '^[A-Za-z0-9_-]{43}$',
    description: 'BASE64URL(SHA256(codeVerifier)); S256 only',
  })
  @IsString()
  @Length(43, 43)
  @Matches(/^[A-Za-z0-9_-]{43}$/)
  codeChallenge!: string;
  @ApiProperty({
    pattern: '^[A-Za-z0-9_-]{43}$',
    description:
      'App-generated random return correlation value, distinct from server OAuth state',
  })
  @IsString()
  @Length(43, 43)
  @Matches(/^[A-Za-z0-9_-]{43}$/)
  appState!: string;
  @ApiPropertyOptional({ enum: ['S256'], default: 'S256' })
  @IsIn(['S256'])
  codeChallengeMethod = 'S256';
  @ApiPropertyOptional({ enum: ['login', 'link', 'delete'], default: 'login' })
  @IsIn(['login', 'link', 'delete'])
  purpose: 'login' | 'link' | 'delete' = 'login';
}
export class GoogleBrowserExchangeDto {
  @ApiProperty({ writeOnly: true, pattern: '^[A-Za-z0-9_-]{43}$' })
  @IsString()
  @Length(43, 43)
  @Matches(/^[A-Za-z0-9_-]{43}$/)
  code!: string;
  @ApiProperty({ writeOnly: true, minLength: 43, maxLength: 128 })
  @IsString()
  // An explicit absolute end also rejects trailing LF (JavaScript $ permits it).
  @Matches(/^[A-Za-z0-9._~-]{43,128}(?![\s\S])/)
  codeVerifier!: string;
  @ApiPropertyOptional({ type: [PolicyConsentDto] })
  @ValidateIf((_o, v) => v !== undefined)
  @IsArray()
  @ArrayMaxSize(10)
  @ArrayUnique((c: PolicyConsentDto | null) => c?.policyId)
  @ValidateNested({ each: true })
  @Type(() => PolicyConsentDto)
  consents?: PolicyConsentDto[];
}
