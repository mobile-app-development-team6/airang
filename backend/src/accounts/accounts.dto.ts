import { ApiProperty } from '@nestjs/swagger';
import { Equals, IsString, Length } from 'class-validator';
export class DeleteAccountDto {
  @ApiProperty({ writeOnly: true, minLength: 12, maxLength: 128 })
  @IsString()
  @Length(12, 128)
  password!: string;
  @ApiProperty({ enum: [true] }) @Equals(true) confirm!: boolean;
}
