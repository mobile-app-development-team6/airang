import { ApiProperty } from '@nestjs/swagger';
import { IsIn, IsUUID } from 'class-validator';
export class UploadMediaDto {
  @ApiProperty({ format: 'uuid' }) @IsUUID() idempotencyKey: string;
  @ApiProperty({ enum: ['image', 'voice', 'recording'] })
  @IsIn(['image', 'voice', 'recording'])
  purpose: 'image' | 'voice' | 'recording';
}
