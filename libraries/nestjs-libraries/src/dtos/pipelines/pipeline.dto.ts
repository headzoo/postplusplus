import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsDateString,
  IsDefined,
  IsIn,
  IsInt,
  IsObject,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';
import { Type } from 'class-transformer';
import { OmitType } from '@nestjs/swagger';
import { CreatePostDto } from '@gitroom/nestjs-libraries/dtos/posts/create.post.dto';

export class PipelineIntegrationDto {
  @IsString()
  @IsDefined()
  id: string;
}

export class PipelineChannelDto extends PipelineIntegrationDto {
  @IsOptional()
  @IsObject()
  settings?: Record<string, any>;
}

const pipelineHexColorPattern = /^#[0-9A-Fa-f]{6}$/;

export class PipelineScheduleSlotDto {
  @IsInt()
  @Min(0)
  @Max(6)
  dayOfWeek: number;

  @IsInt()
  @Min(0)
  @Max(1439)
  minuteOfDay: number;
}

export class CreatePipelineDto {
  @IsString()
  @IsDefined()
  @MaxLength(120)
  name: string;

  @IsString()
  @IsDefined()
  @MaxLength(100)
  timezone: string;

  @IsArray()
  @ArrayMinSize(1)
  @Type(() => PipelineChannelDto)
  @ValidateNested({ each: true })
  integrations: PipelineChannelDto[];

  @IsOptional()
  @IsString()
  @Matches(pipelineHexColorPattern, {
    message: 'Pipeline color must be a six-digit hex value (#RRGGBB)',
  })
  color?: string;

  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  contextDocumentIds?: string[];

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(3)
  @IsString({ each: true })
  referenceImageIds?: string[];
}

export class UpdatePipelineDto extends CreatePipelineDto {}

export class UpdatePipelineScheduleDto {
  @IsArray()
  @IsDefined()
  @Type(() => PipelineScheduleSlotDto)
  @ValidateNested({ each: true })
  scheduleSlots: PipelineScheduleSlotDto[];
}

export class GetPipelineScheduleDto {
  @IsDateString()
  @IsDefined()
  startDate: string;

  @IsDateString()
  @IsDefined()
  endDate: string;
}

export class DeletePipelineScheduleSlotDto extends PipelineScheduleSlotDto {}

export class MovePipelineScheduleSlotDto {
  @IsInt()
  @Min(0)
  @Max(6)
  sourceDayOfWeek: number;

  @IsInt()
  @Min(0)
  @Max(1439)
  sourceMinuteOfDay: number;

  @IsInt()
  @Min(0)
  @Max(6)
  targetDayOfWeek: number;

  @IsInt()
  @Min(0)
  @Max(1439)
  targetMinuteOfDay: number;

  @IsInt()
  @Min(1)
  expectedScheduleRevision: number;
}

export class ReorderPipelineQueueDto {
  @IsArray()
  @IsDefined()
  @ArrayMinSize(2)
  @IsString({ each: true })
  itemIds: string[];
}

export class PipelineStatusDto {
  @IsBoolean()
  @IsDefined()
  active: boolean;
}

export class PipelineLoopDto {
  @IsBoolean()
  @IsDefined()
  enabled: boolean;
}

export class PipelinePostDto extends OmitType(CreatePostDto, [
  'date',
] as const) {}

export class EnqueuePipelinePostDto {
  @IsString()
  @IsDefined()
  pipelineId: string;

  @Type(() => PipelinePostDto)
  @ValidateNested()
  post: PipelinePostDto;

  @IsOptional()
  @IsArray()
  @Type(() => PipelineIntegrationDto)
  @ValidateNested({ each: true })
  skippedIntegrations?: PipelineIntegrationDto[];
}

export class ReorderPipelineQueueItemDto {
  @IsOptional()
  @IsString()
  beforeItemId?: string;

  @IsOptional()
  @IsString()
  afterItemId?: string;
}

export class MovePipelineQueueItemDto {
  @IsString()
  @IsDefined()
  destinationPipelineId: string;

  @IsOptional()
  @IsString()
  beforeItemId?: string;

  @IsOptional()
  @IsString()
  afterItemId?: string;
}

export class CopyPipelineQueueItemDto {
  @IsString()
  @IsDefined()
  destinationPipelineId: string;
}

export class DeletePipelineDto {
  @IsBoolean()
  @IsDefined()
  confirmDetach: boolean;
}

export class ManualSchedulePipelineItemDto {
  @IsDateString()
  @IsDefined()
  date: string;

  @IsBoolean()
  @IsOptional()
  republish?: boolean;
}

export class QueuePipelineItemAtEndDto {
  @IsBoolean()
  @IsOptional()
  republish?: boolean;
}

export class PipelineItemActionDto {
  @IsIn(['remove', 'delete', 'publish-now', 'stop-repeat'])
  @IsDefined()
  action: 'remove' | 'delete' | 'publish-now' | 'stop-repeat';

  @IsBoolean()
  @IsOptional()
  republish?: boolean;
}
