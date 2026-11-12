import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsDateString, IsOptional, Matches } from 'class-validator';
export class WeeklyReportQueryDto {
  @ApiPropertyOptional({
    format: 'date',
    description: 'Date within the requested Korean Monday-start week',
  })
  @IsOptional()
  @Matches(/^\d{4}-\d{2}-\d{2}$/)
  @IsDateString({ strict: true })
  weekOf?: string;
}
