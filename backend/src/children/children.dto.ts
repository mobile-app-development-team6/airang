import { ApiProperty, PartialType, OmitType } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsBoolean, IsString, IsUUID, Length } from 'class-validator';
import { IsCalendarDate } from '../common/validators.js';
export class CreateChildDto {
  @ApiProperty({ maxLength: 40 })
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim() : value,
  )
  @IsString()
  @Length(1, 40)
  nickname: string;
  @ApiProperty({ format: 'date' })
  @IsCalendarDate()
  birthDate: string;
  @ApiProperty({ format: 'uuid' }) @IsUUID() idempotencyKey: string;
}
export class UpdateChildDto extends PartialType(
  OmitType(CreateChildDto, ['idempotencyKey'] as const),
  { skipNullProperties: false },
) {}
export class CreateSupplyDto {
  @ApiProperty({ maxLength: 80 })
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim() : value,
  )
  @IsString()
  @Length(1, 80)
  name: string;
  @ApiProperty() @IsBoolean() available: boolean;
  @ApiProperty({ format: 'uuid' }) @IsUUID() idempotencyKey: string;
}
export class UpdateSupplyDto extends PartialType(
  OmitType(CreateSupplyDto, ['idempotencyKey'] as const),
  { skipNullProperties: false },
) {}
