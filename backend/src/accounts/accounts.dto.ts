import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Equals, IsString, Length, ValidateIf, IsUUID } from 'class-validator';
export class DeleteAccountDto {
  @ApiPropertyOptional({ writeOnly: true, minLength: 12, maxLength: 128 })
  @ValidateIf((_o, v) => v !== undefined)
  @IsString()
  @Length(12, 128)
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
  @ApiProperty({ enum: [true] }) @Equals(true) confirm!: boolean;
}
