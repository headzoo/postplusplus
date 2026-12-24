import { AgentToolInterface } from '@gitroom/nestjs-libraries/chat/agent.tool.interface';
import { createTool } from '@mastra/core/tools';
import { Injectable } from '@nestjs/common';
import z from 'zod';
import { checkAuth } from '@gitroom/nestjs-libraries/chat/auth.context';
import { ChannelPerformanceService } from '@gitroom/nestjs-libraries/database/prisma/channel-analytics/channel-performance.service';

const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

@Injectable()
export class ChannelPostsListTool implements AgentToolInterface {
  constructor(private _channelPerformanceService: ChannelPerformanceService) {}
  name = 'listChannelPosts';

  run() {
    return createTool({
      id: this.name,
      description:
        "Read a channel's own posts as Post++ collected them from the platform, whoever or whatever posted them: each post's text, time, link, kind, where it came from (a pipeline, the app, or the platform itself) and its numbers at the last collection. It works for a channel that has a Performance page and needs no Performance report. Give days for the last N days, or from and to for other dates; with neither it covers every collected post. search keeps only the posts whose text contains at least one of the given words or phrases, in any letter case, also inside longer words. Posts come one page at a time, newest first: total is how many posts fit the dates and the search, and hasMore says that further pages exist. collected says how many posts were collected for the channel and when the earliest and latest of them were published; replies and reposts the channel made are not collected. A long post's text is cut, and then contentCut is true. This is not listPosts, which lists what was scheduled, drafted or published in Post++.",
      inputSchema: z
        .object({
          integrationId: z.string().min(1).max(64),
          days: z
            .number()
            .int()
            .min(1)
            .max(730)
            .optional()
            .describe(
              'Only posts of the last N days, today included. Not together with from or to.'
            ),
          from: day
            .optional()
            .describe('First day to include, as YYYY-MM-DD in the timezone'),
          to: day
            .optional()
            .describe('Last day to include, as YYYY-MM-DD in the timezone'),
          search: z
            .array(z.string().trim().min(2).max(64))
            .min(1)
            .max(25)
            .optional()
            .describe(
              'Words or phrases; a post is kept when its text contains any one of them'
            ),
          timezone: z
            .string()
            .min(1)
            .max(64)
            .optional()
            .describe(
              'IANA timezone that days are counted in and times are shown in, for example America/New_York (default UTC)'
            ),
          oldestFirst: z
            .boolean()
            .optional()
            .describe('Oldest posts first (default newest first)'),
          page: z
            .number()
            .int()
            .min(0)
            .max(10000)
            .optional()
            .describe('Page number starting from 0 (default 0)'),
          limit: z
            .number()
            .int()
            .min(1)
            .max(300)
            .optional()
            .describe('Number of posts per page (default 100, max 300)'),
        })
        .refine(
          (query) => !query.days || (!query.from && !query.to),
          'Give days, or from and to, not both'
        )
        .refine(
          (query) => !query.from || !query.to || query.from <= query.to,
          'from is after to'
        ),
      mcp: {
        annotations: {
          title: 'List channel posts',
          readOnlyHint: true,
          destructiveHint: false,
          idempotentHint: true,
          openWorldHint: false,
        },
      },
      outputSchema: z.object({
        output: z.object({
          channel: z.object({ id: z.string(), name: z.string() }),
          timezone: z.string(),
          from: z.string().nullable(),
          to: z.string().nullable(),
          search: z.array(z.string()),
          total: z.number(),
          page: z.number(),
          limit: z.number(),
          hasMore: z.boolean(),
          collected: z.object({
            posts: z.number(),
            earliest: z.string().nullable(),
            latest: z.string().nullable(),
            numbersCollectedAt: z.string().nullable(),
          }),
          posts: z.array(
            z.object({
              id: z.string(),
              publishedAt: z.string(),
              url: z.string().nullable(),
              kind: z.string(),
              source: z.string(),
              content: z.string(),
              contentCut: z.boolean().optional(),
              impressions: z.number(),
              likes: z.number(),
              replies: z.number(),
              reposts: z.number(),
              quotes: z.number(),
              bookmarks: z.number(),
            })
          ),
        }),
      }),
      execute: async (inputData, context) => {
        checkAuth(inputData, context);
        const organizationId = JSON.parse(
          (context?.requestContext as any)?.get('organization') as string
        ).id;
        const { integrationId, ...query } = inputData;
        return {
          output: await this._channelPerformanceService.getPostsForAgent(
            organizationId,
            integrationId,
            query
          ),
        };
      },
    });
  }
}
