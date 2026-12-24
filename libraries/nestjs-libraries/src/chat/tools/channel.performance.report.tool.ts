import { AgentToolInterface } from '@gitroom/nestjs-libraries/chat/agent.tool.interface';
import { createTool } from '@mastra/core/tools';
import { Injectable } from '@nestjs/common';
import z from 'zod';
import { checkAuth } from '@gitroom/nestjs-libraries/chat/auth.context';
import { ChannelPerformanceService } from '@gitroom/nestjs-libraries/database/prisma/channel-analytics/channel-performance.service';

@Injectable()
export class ChannelPerformanceReportTool implements AgentToolInterface {
  constructor(private _channelPerformanceService: ChannelPerformanceService) {}
  name = 'getChannelPerformanceReport';

  run() {
    return createTool({
      id: this.name,
      description:
        "Read what a channel's Performance report is written from, for one channel and period (7, 30 or 90 days): the basis — the measured numbers (posts and medians per week, results by kind of post, length, time of day, day of week and source, who liked the posts, who the channel replied to), a sample of the channel's posts with their numbers, and a summary of the channel's strategy. In the basis, a source named pipeline:<id> is a pipeline; use that id with getPipelineSchedule. The report itself is written by you, in the chat, from this basis; it is not stored here. Use this before writing a report or answering any question about how a channel's posts perform or what to change, and quote only numbers that a tool returned. status says where the basis stands: READY, NONE (no report was started), or PENDING or FAILED (an older report that was being written outside the chat). report and basis are null unless it is READY; the user starts a report with the Write the report button on the Performance page. report.writtenLine is the line a written report ends with.",
      inputSchema: z.object({
        integrationId: z.string().min(1).max(64),
        days: z.number().int().describe('7, 30 or 90'),
      }),
      mcp: {
        annotations: {
          title: 'Get channel performance report',
          readOnlyHint: true,
          destructiveHint: false,
          idempotentHint: true,
          openWorldHint: false,
        },
      },
      outputSchema: z.object({
        output: z.object({
          channel: z.object({ id: z.string(), name: z.string() }),
          days: z.number(),
          status: z.string(),
          report: z.any().nullable(),
          basis: z.any().nullable(),
        }),
      }),
      execute: async (inputData, context) => {
        checkAuth(inputData, context);
        const organizationId = JSON.parse(
          (context?.requestContext as any)?.get('organization') as string
        ).id;
        return {
          output: await this._channelPerformanceService.getReportForAgent(
            organizationId,
            inputData.integrationId,
            inputData.days
          ),
        };
      },
    });
  }
}
