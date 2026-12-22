import { AgentToolInterface } from '@gitroom/nestjs-libraries/chat/agent.tool.interface';
import { createTool } from '@mastra/core/tools';
import { Injectable } from '@nestjs/common';
import { PipelineService } from '@gitroom/nestjs-libraries/database/prisma/pipelines/pipeline.service';
import z from 'zod';
import {
  fromPipelineScheduleSlots,
  PIPELINE_SCHEDULE_MAX_SLOTS,
  pipelineScheduleOutputSchema,
  pipelineScheduleSlotInputSchema,
  requirePipelineScheduleWriteContext,
  toPipelineSchedule,
} from '@gitroom/nestjs-libraries/chat/tools/pipeline.schedule.tool.common';

@Injectable()
export class PipelineScheduleUpdateTool implements AgentToolInterface {
  constructor(private _pipelineService: PipelineService) {}
  name = 'updatePipelineSchedule';

  run() {
    return createTool({
      id: this.name,
      description:
        "Replace one pipeline's whole weekly posting schedule. slots is the complete new week: every slot that should exist afterwards, each a day (0 = Sunday) and a 24-hour HH:mm time in the pipeline's timezone. Slots left out are removed. Before calling: read the current schedule with getPipelineSchedule, show the user the schedule now and the exact schedule you propose, and call this only after the user has agreed to that exact schedule. Returns the schedule before and after. Queue items a slot has already claimed, about a day ahead, keep their old time.",
      inputSchema: z.object({
        pipelineId: z.string().min(1).max(64),
        slots: z
          .array(pipelineScheduleSlotInputSchema)
          .min(1)
          .max(PIPELINE_SCHEDULE_MAX_SLOTS),
      }),
      mcp: {
        annotations: {
          title: 'Update pipeline schedule',
          readOnlyHint: false,
          destructiveHint: true,
          idempotentHint: true,
          openWorldHint: false,
        },
      },
      outputSchema: z.object({
        output: z.object({
          before: pipelineScheduleOutputSchema,
          after: pipelineScheduleOutputSchema,
        }),
      }),
      execute: async (inputData, context) => {
        const { organization } = requirePipelineScheduleWriteContext(
          inputData,
          context
        );
        const before = await this._pipelineService.getPipeline(
          organization.id,
          inputData.pipelineId
        );
        const updated = await this._pipelineService.updatePipelineSchedule(
          organization.id,
          inputData.pipelineId,
          { scheduleSlots: fromPipelineScheduleSlots(inputData.slots) }
        );
        return {
          output: {
            before: toPipelineSchedule(before),
            after: toPipelineSchedule(updated),
          },
        };
      },
    });
  }
}
