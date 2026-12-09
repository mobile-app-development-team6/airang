import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsOptional } from 'class-validator';
import { IsCalendarDate } from '../common/validators.js';
export class WeeklyReportQueryDto {
  @ApiPropertyOptional({
    format: 'date',
    description: 'Date within the requested Korean Monday-start week',
  })
  @IsOptional()
  @IsCalendarDate()
  weekOf?: string;
}
