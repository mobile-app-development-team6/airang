import { ApiProperty } from '@nestjs/swagger';
import { Equals, IsUUID } from 'class-validator';
export class RegisterVoiceDto {
  @ApiProperty({ format: 'uuid' }) @IsUUID() sampleMediaId: string;
  @ApiProperty({
    enum: [true],
    description: 'I consent to registering my own uploaded voice',
  })
  @Equals(true)
  consent: true;
  @ApiProperty({
    enum: [true],
    description: 'I consent to this voice being used for family stories',
  })
  @Equals(true)
  shareWithFamily: true;
  @ApiProperty({ format: 'uuid' }) @IsUUID() idempotencyKey: string;
}
