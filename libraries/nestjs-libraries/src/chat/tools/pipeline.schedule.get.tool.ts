import { AgentToolInterface } from '@gitroom/nestjs-libraries/chat/agent.tool.interface';
import { createTool } from '@mastra/core/tools';
import { Injectable } from '@nestjs/common';
import { PipelineService } from '@gitroom/nestjs-libraries/database/prisma/pipelines/pipeline.service';
import z from 'zod';
import { checkAuth } from '@gitroom/nestjs-libraries/chat/auth.context';
import {
  pipelineScheduleOutputSchema,
  toPipelineSchedule,
} from '@gitroom/nestjs-libraries/chat/tools/pipeline.schedule.tool.common';

@Injectable()
export class PipelineScheduleGetTool implements AgentToolInterface {
  constructor(private _pipelineService: PipelineService) {}
  name = 'getPipelineSchedule';

  run() {
    return createTool({
      id: this.name,
      description:
        "Read one pipeline's weekly posting schedule: every slot as a day and a 24-hour time in the pipeline's timezone, how many slots a week, whether the pipeline is active, and how many items wait in its queue. Use listPipelines first to find the pipeline id. Always read the schedule before proposing or making a change with updatePipelineSchedule.",
      inputSchema: z.object({
        pipelineId: z.string().min(1).max(64),
      }),
      mcp: {
        annotations: {
          title: 'Get pipeline schedule',
          readOnlyHint: true,
          destructiveHint: false,
          idempotentHint: true,
          openWorldHint: false,
        },
      },
      outputSchema: z.object({
        output: pipelineScheduleOutputSchema.extend({
          queueCount: z.number(),
        }),
      }),
      execute: async (inputData, context) => {
        checkAuth(inputData, context);
        const organizationId = JSON.parse(
          (context?.requestContext as any)?.get('organization') as string
        ).id;
        const pipeline = await this._pipelineService.getPipeline(
          organizationId,
          inputData.pipelineId
        );
        return {
          output: {
            ...toPipelineSchedule(pipeline),
            queueCount: pipeline.queueItems.filter(
              (item) => item.status === 'QUEUED'
            ).length,
          },
        };
      },
    });
  }
}
