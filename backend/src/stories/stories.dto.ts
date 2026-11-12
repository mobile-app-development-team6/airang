import { ApiProperty } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  ArrayUnique,
  IsArray,
  IsInt,
  IsUUID,
  Matches,
  Max,
  Min,
  ValidateNested,
} from 'class-validator';
export class CastingAssignmentDto {
  @ApiProperty() @Matches(/^[A-Za-z0-9_-]{1,64}$/) roleId: string;
  @ApiProperty({ format: 'uuid' }) @IsUUID() memberId: string;
}
export class UpdateCastingDto {
  @ApiProperty({ minimum: 0 })
  @IsInt()
  @Min(0)
  @Max(2147483646)
  version: number;
  @ApiProperty({ type: [CastingAssignmentDto] })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(50)
  @ArrayUnique((item: CastingAssignmentDto) => item?.roleId)
  @ValidateNested({ each: true })
  @Type(() => CastingAssignmentDto)
  assignments: CastingAssignmentDto[];
}
