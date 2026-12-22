import { Type } from 'class-transformer';
import { IsIn, IsOptional, IsString, MaxLength } from 'class-validator';

export class PerformanceAnalyticsDto {
  @Type(() => Number)
  @IsIn([7, 30, 90])
  days: 7 | 30 | 90;

  @IsOptional()
  @IsString()
  @MaxLength(100)
  timezone?: string;
}
