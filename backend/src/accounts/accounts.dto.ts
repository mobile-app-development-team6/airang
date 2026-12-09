import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  Equals,
  IsString,
  Length,
  ValidateIf,
  IsUUID,
  Matches,
} from 'class-validator';
export class DeleteAccountDto {
  @ApiPropertyOptional({ writeOnly: true, minLength: 8, maxLength: 128 })
  @ValidateIf((_o, v) => v !== undefined)
  @IsString()
  @Length(8, 128)
  password?: string;
  @ApiPropertyOptional({ writeOnly: true, maxLength: 8192 })
  @ValidateIf((_o, v) => v !== undefined)
  @IsString()
  @Length(1, 8192)
  idToken?: string;
  @ApiPropertyOptional({ format: 'uuid' })
  @ValidateIf((_o, v) => v !== undefined)
  @IsUUID('4')
  challengeId?: string;
  @ApiPropertyOptional({ writeOnly: true, pattern: '^[A-Za-z0-9_-]{43}$' })
  @ValidateIf((_o, v) => v !== undefined)
  @IsString()
  @Matches(/^[A-Za-z0-9_-]{43}$/)
  @Length(43, 43)
  googleReauthToken?: string;
  @ApiProperty({ enum: [true] }) @Equals(true) confirm!: boolean;
}
