import { AgentToolInterface } from '@gitroom/nestjs-libraries/chat/agent.tool.interface';
import { createTool } from '@mastra/core/tools';
import { Injectable } from '@nestjs/common';
import z from 'zod';
import { checkAuth } from '@gitroom/nestjs-libraries/chat/auth.context';
import { ChannelPerformanceService } from '@gitroom/nestjs-libraries/database/prisma/channel-analytics/channel-performance.service';

// A model fills every field it is shown, often with an empty value for one it
// does not need. An empty value means the field was not given.
const text = (max: number) =>
  z
    .string()
    .max(max)
    .optional()
    .transform((value) => value?.trim() || undefined);
const day = z
  .string()
  .regex(/^(\d{4}-\d{2}-\d{2})?$/)
  .optional()
  .transform((value) => value || undefined);

@Injectable()
export class ChannelPostsListTool implements AgentToolInterface {
  constructor(private _channelPerformanceService: ChannelPerformanceService) {}
  name = 'listChannelPosts';

  run() {
    return createTool({
      id: this.name,
      description:
        'Read a channel\'s own posts as Post++ collected them from the platform, whoever or whatever posted them: each post\'s text, time, link, kind, where it came from (a pipeline, the app, or the platform itself) and its numbers at the last collection. It works for a channel that has a Performance page and needs no Performance report. Dates: give days for the last N days, or from and to; with neither it covers every collected post. There are two ways to narrow the posts. search keeps the posts whose text contains at least one of the given words or phrases, in any letter case, also inside longer words. matching takes a description in plain words of what the posts should be about, say or sound like: a model then reads the posts and only those that fit come back, each with a reason (a reason that starts with "Unsure:" marks a doubtful one). When both are given, matching reads only the posts that search kept. Without matching, posts come one page at a time, newest first: total is how many posts fit the dates and the search, and hasMore says that further pages exist. With matching, one call reads one page of 1,000 of those posts: read is how many it read, notRead how many it could not read, readNewest and readOldest the times of the newest and oldest post on the page, found how many posts fit (only the first 100 are returned), and hasMore says that posts are left to read on the next page. collected says how many posts were collected for the channel, when the earliest and latest of them were published and, in notCollected, what the channel puts out that is never collected. A long post is read and returned by its first 1,000 characters, and then contentCut is true. This is not listPosts, which lists what was scheduled, drafted or published in Post++.',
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
          from: day.describe(
            'First day to include, as YYYY-MM-DD in the timezone'
          ),
          to: day.describe(
            'Last day to include, as YYYY-MM-DD in the timezone'
          ),
          search: z
            .array(z.string().max(64))
            .max(25)
            .optional()
            .transform((terms) =>
              terms?.map((term) => term.trim()).filter(Boolean)
            )
            .describe(
              'Words or phrases; a post is kept when its text contains any one of them'
            ),
          matching: text(500).describe(
            'What the posts to find are about, say or sound like, in one or two plain sentences. Name everything to look for.'
          ),
          timezone: text(64).describe(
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
            .max(200)
            .optional()
            .describe(
              'Number of posts per page (default 100, max 200). Not used with matching.'
            ),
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
          matching: z.string().optional(),
          read: z.number().optional(),
          notRead: z.number().optional(),
          readNewest: z.string().nullable().optional(),
          readOldest: z.string().nullable().optional(),
          found: z.number().optional(),
          total: z.number(),
          page: z.number(),
          limit: z.number(),
          hasMore: z.boolean(),
          collected: z.object({
            posts: z.number(),
            earliest: z.string().nullable(),
            latest: z.string().nullable(),
            numbersCollectedAt: z.string().nullable(),
            notCollected: z.array(z.string()),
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
              reason: z.string().optional(),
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
