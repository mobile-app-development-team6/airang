import { ApiProperty } from '@nestjs/swagger';
import { IsUUID } from 'class-validator';
export class StoryJobRequestDto {
  @ApiProperty({ format: 'uuid' })
  @IsUUID('4')
  idempotencyKey!: string;
}
