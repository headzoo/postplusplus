import {
  BadRequestException,
  ConflictException,
  HttpException,
  Injectable,
  Logger,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import {
  ChannelAudienceMembership,
  ChannelInteractionDirection,
  ChannelPerformanceReportStatus,
  Prisma,
} from '@prisma/client';
import { createHash } from 'crypto';
import { ioRedis } from '@gitroom/nestjs-libraries/redis/redis.service';
import dayjs from 'dayjs';
import { chunk } from 'lodash';
import timezonePlugin from 'dayjs/plugin/timezone';
import utc from 'dayjs/plugin/utc';
import { IntegrationManager } from '@gitroom/nestjs-libraries/integrations/integration.manager';
import { ChannelInteractionRepository } from '@gitroom/nestjs-libraries/database/prisma/channel-interactions/channel-interaction.repository';
import { ContextDocumentService } from '@gitroom/nestjs-libraries/database/prisma/context-documents/context-document.service';
import { resolveChannelStrategy } from '@gitroom/nestjs-libraries/channel-strategies/channel-strategy.registry';
import { parseSkillFilename } from '@gitroom/nestjs-libraries/upload/context-document.upload.validation';
import {
  OpenaiService,
  PerformanceReportInput,
} from '@gitroom/nestjs-libraries/openai/openai.service';
import { ANALYTICS_METRIC_SLUGS } from '@gitroom/nestjs-libraries/dtos/analytics/metric-day.analytics.dto';
import { ChannelAnalyticsRepository } from './channel-analytics.repository';
import { ACCOUNT_AUDIENCE_TOTAL_METRIC_KEYS } from './channel-analytics.service';

dayjs.extend(utc);
dayjs.extend(timezonePlugin);

const WINDOW_DAYS = new Set([7, 30, 90]);
const DAY_MS = 24 * 60 * 60 * 1000;
const TOP_POSTS = 10;
const TOP_PEOPLE = 10;
const MAX_LIKERS = 5_000;
const MAX_REPLIES = 20_000;
const REPLY_BACK_WINDOW_MS = 7 * DAY_MS;
const HOUR_BLOCK = 3;
const REPORT_PENDING_TIMEOUT_MS = 15 * 60 * 1000;
const REPORT_REQUEST_COOLDOWN_SECONDS = 5 * 60;
const REPORT_FAILED_MESSAGE = 'The report could not be written. Try again.';
const REPORT_TIMED_OUT_MESSAGE =
  'The report took too long and was stopped. Try again.';
const REPORT_BEST_POSTS = 20;
const REPORT_WEAKEST_POSTS = 15;
const REPORT_SPREAD_POSTS = 25;
const REPORT_POST_CONTENT_LENGTH = 400;
const REPORT_DOCUMENT_MAX_COUNT = 8;
const REPORT_DOCUMENT_MAX_CONTENT_LENGTH = 6_000;
// The chat agent writes the report (see load.tools.service.ts). Its model.
const REPORT_MODEL = 'gpt-5.2';
const AGENT_POSTS_PER_PAGE = 100;
const AGENT_POST_CONTENT_LENGTH = 1_000;
const AGENT_TIME_FORMAT = 'YYYY-MM-DD ddd HH:mm';
// When the agent asks for posts that fit a description, a model reads them:
// this many for one call of the tool, in batches that are all read at once,
// so that a call takes about as long as its slowest batch. The chat sends
// nothing while a tool runs, and a proxy in front of it gives up after a
// minute of that.
const MATCHING_POSTS_PER_PAGE = 1_000;
const MATCHING_BATCH = 50;
const MATCHING_MAX_RETURNED = 100;
const REPORT_WRITTEN_FORMAT = 'MMM D, YYYY h:mm A';

export type PerformanceWindowDays = 7 | 30 | 90;

type PerformancePostRow = Awaited<
  ReturnType<ChannelAnalyticsRepository['getPerformancePosts']>
>[number];

export type PerformancePostKind = 'quote' | 'video' | 'image' | 'link' | 'text';

export type PerformanceStats = {
  posts: number;
  medianLikes: number;
  medianImpressions: number;
  totalLikes: number;
  totalImpressions: number;
  bestLikes: number;
};

export type PerformanceBucket = PerformanceStats & {
  key: string;
  label?: string;
};

export type PerformancePeriod = PerformanceStats & {
  start: string;
  end: string;
};

export type PerformancePost = {
  externalPostId: string;
  publishedAt: string;
  url: string | null;
  content: string | null;
  kind: PerformancePostKind;
  source: { key: string; label?: string };
  impressions: number;
  likes: number;
  replies: number;
  reposts: number;
  quotes: number;
  bookmarks: number;
};

export type PerformancePerson = {
  externalId: string;
  name: string | null;
  username: string | null;
  picture: string | null;
  profileUrl: string | null;
  followersCount: number | null;
  follower: boolean | null;
  count: number;
};

export type ChannelPerformance = {
  available: true;
  integrationId: string;
  days: PerformanceWindowDays;
  timezone: string;
  from: string;
  to: string;
  coverage: {
    lastSnapshotAt: string | null;
    collectedPosts: number;
    captureQueued: boolean;
    deepCaptureQueued: boolean;
    interactionsTrackedSince: string | null;
  };
  summary: PerformanceStats & {
    postsPerDay: number;
    totalReplies: number;
    totalReposts: number;
    followers: { current: number; change: number | null } | null;
  };
  previous: (PerformanceStats & { postsPerDay: number }) | null;
  periodUnit: 'day' | 'week';
  periods: PerformancePeriod[];
  kinds: PerformanceBucket[];
  lengths: PerformanceBucket[];
  hours: PerformanceBucket[];
  weekdays: PerformanceBucket[];
  sources: PerformanceBucket[];
  topPosts: PerformancePost[];
  likers: {
    totalLikes: number;
    people: number;
    top10Share: number | null;
    top20Share: number | null;
    nonFollowerShare: number | null;
    top: PerformancePerson[];
  };
  replies: {
    total: number;
    perDay: number;
    people: number;
    replyBackRate: number | null;
    top: PerformancePerson[];
    bySize: Array<{ key: string; replies: number; people: number }>;
  };
};

export type ChannelPerformanceUnavailable = {
  available: false;
  integrationId: string;
  days: PerformanceWindowDays;
};

@Injectable()
export class ChannelPerformanceService {
  private readonly _logger = new Logger(ChannelPerformanceService.name);

  constructor(
    private _repository: ChannelAnalyticsRepository,
    private _interactionRepository: ChannelInteractionRepository,
    private _integrationManager: IntegrationManager,
    private _openaiService: OpenaiService,
    private _contextDocumentService: ContextDocumentService
  ) {}

  getChannels() {
    return { providers: this._integrationManager.getPerformanceIntegrations() };
  }

  async getPerformance(
    organizationId: string,
    integrationId: string,
    days: PerformanceWindowDays,
    timezone = 'UTC',
    now = new Date()
  ): Promise<ChannelPerformance | ChannelPerformanceUnavailable> {
    const loaded = await this.loadPerformance(
      organizationId,
      integrationId,
      days,
      timezone,
      now
    );
    return loaded
      ? loaded.performance
      : { available: false, integrationId, days };
  }

  async getReport(
    organizationId: string,
    integrationId: string,
    days: PerformanceWindowDays
  ) {
    this.validateWindow(days);
    await this.getSupportedChannel(organizationId, integrationId);
    const [report, syncState] = await Promise.all([
      this._repository.getLatestPerformanceReport(
        organizationId,
        integrationId,
        days
      ),
      this._repository.getSyncState(organizationId, integrationId),
    ]);
    if (!report || this.writtenOutsideChat(report)) {
      return { report: null };
    }
    return {
      report: this.formatReport(report, syncState?.lastSuccessfulSnapshotAt),
    };
  }

  /**
   * What the chat agent writes a report from, and answers questions about it
   * from: the numbers and sample posts saved when the report was started.
   */
  async getReportForAgent(
    organizationId: string,
    integrationId: string,
    days: number,
    now = new Date()
  ) {
    this.validateWindow(days);
    const channel = await this.getSupportedChannel(
      organizationId,
      integrationId
    );
    const report = await this._repository.getLatestPerformanceReport(
      organizationId,
      integrationId,
      days
    );
    if (
      report?.status !== ChannelPerformanceReportStatus.READY ||
      this.writtenOutsideChat(report)
    ) {
      return {
        channel: { id: channel.id, name: channel.name },
        days,
        status:
          report &&
          !this.writtenOutsideChat(report) &&
          !this.reportTimedOut(report, now)
            ? report.status
            : 'NONE',
        report: null,
        basis: null,
      };
    }
    const {
      channelDocuments: _documents,
      strategy,
      ...basis
    } = (report.input || {}) as Record<string, unknown>;
    // What the channel is trying to do. The directives are instructions for
    // other agents, so they stay out.
    const { id: strategyId, summary } = (strategy || {}) as Record<
      string,
      unknown
    >;
    const timezone =
      typeof basis.timezone === 'string' ? basis.timezone : 'UTC';
    return {
      channel: { id: channel.id, name: channel.name },
      days,
      status: report.status,
      report: {
        id: report.id,
        startedAt: report.createdAt.toISOString(),
        numbersCollectedAt: report.snapshotAt?.toISOString() || null,
        // The agent ends a report with this line, so it says when the agent
        // wrote it, in the time of the user who asked for it.
        writtenLine: `Written ${this.localTime(now, timezone).format(
          REPORT_WRITTEN_FORMAT
        )} · ${report.model}`,
      },
      basis: { ...basis, strategy: { id: strategyId, summary } },
    };
  }

  /**
   * The channel's own posts as they were collected, for the chat agent to
   * read: one page, newest first, of some days or of everything collected,
   * and optionally only the posts with certain words in their text. With
   * `matching`, a model reads the page and only the posts that fit that
   * description come back. It needs no report.
   */
  async getPostsForAgent(
    organizationId: string,
    integrationId: string,
    query: {
      days?: number;
      from?: string;
      to?: string;
      search?: string[];
      matching?: string;
      timezone?: string;
      oldestFirst?: boolean;
      page?: number;
      limit?: number;
    },
    now = new Date()
  ) {
    const timezone = query.timezone || 'UTC';
    const today = this.localTime(now, timezone);
    const channel = await this.getSupportedChannel(
      organizationId,
      integrationId
    );
    const from = query.days
      ? this.localDayStart(now, timezone, query.days - 1)
      : query.from
      ? this.localDate(query.from, timezone)
      : null;
    // The day after the last one asked for: its posts are not included.
    const until =
      !query.days && query.to ? this.localDate(query.to, timezone, 1) : null;
    const page = query.page || 0;
    const limit = query.matching
      ? MATCHING_POSTS_PER_PAGE
      : query.limit || AGENT_POSTS_PER_PAGE;
    const [{ posts: rows, total }, span, syncState] = await Promise.all([
      this._repository.listPerformancePosts(organizationId, integrationId, {
        ...(from ? { from: from.toDate() } : {}),
        ...(until ? { to: until.toDate() } : {}),
        search: query.search,
        oldestFirst: query.oldestFirst,
        skip: page * limit,
        take: limit,
      }),
      this._repository.getPerformancePostsSpan(organizationId, integrationId),
      this._repository.getSyncState(organizationId, integrationId),
    ]);
    const matched = query.matching
      ? await this.findMatching(rows, query.matching)
      : null;
    const posts = await this.toPosts(
      organizationId,
      integrationId,
      matched ? matched.rows.slice(0, MATCHING_MAX_RETURNED) : rows
    );
    const local = (value: Date | null | undefined) =>
      value ? this.localTime(value, timezone).format(AGENT_TIME_FORMAT) : null;
    return {
      channel: { id: channel.id, name: channel.name },
      timezone,
      from: from ? from.format('YYYY-MM-DD') : null,
      to: query.days ? today.format('YYYY-MM-DD') : query.to || null,
      search: query.search || [],
      ...(matched
        ? {
            matching: query.matching,
            read: matched.read,
            notRead: rows.length - matched.read,
            // The page is in order of time, so these are its two ends.
            readNewest: local(
              rows[query.oldestFirst ? rows.length - 1 : 0]?.publishedAt
            ),
            readOldest: local(
              rows[query.oldestFirst ? 0 : rows.length - 1]?.publishedAt
            ),
            found: matched.rows.length,
          }
        : {}),
      total,
      page,
      limit,
      hasMore: (page + 1) * limit < total,
      collected: {
        posts: span._count._all,
        earliest: local(span._min.publishedAt),
        latest: local(span._max.publishedAt),
        numbersCollectedAt: local(syncState?.lastSuccessfulSnapshotAt),
        notCollected: this._integrationManager.getPerformancePostsLeftOut(
          channel.providerIdentifier
        ),
      },
      posts: posts.map((post) => ({
        ...this.toAgentPost(post, timezone, AGENT_POST_CONTENT_LENGTH),
        url: post.url,
        ...((post.content || '').length > AGENT_POST_CONTENT_LENGTH
          ? { contentCut: true }
          : {}),
        ...(matched
          ? { reason: matched.reasons.get(post.externalPostId) || '' }
          : {}),
      })),
    };
  }

  /**
   * Starts a report: saves the numbers and sample posts it is written from
   * and gives back its chat thread. The chat agent writes the report there,
   * as a message, when the page asks it to.
   */
  async requestReport(
    organizationId: string,
    userId: string,
    integrationId: string,
    days: PerformanceWindowDays,
    timezone = 'UTC',
    now = new Date()
  ) {
    this.validateWindow(days);
    this.localTime(now, timezone);
    await this.getSupportedChannel(organizationId, integrationId);
    const [latest, syncState, collectedPosts] = await Promise.all([
      this._repository.getLatestPerformanceReport(
        organizationId,
        integrationId,
        days
      ),
      this._repository.getSyncState(organizationId, integrationId),
      this._repository.countPerformancePosts(organizationId, integrationId),
    ]);
    const snapshotAt = syncState?.lastSuccessfulSnapshotAt || null;
    if (!collectedPosts) {
      throw new BadRequestException(
        'No posts have been collected for this channel yet.'
      );
    }
    if (latest?.status === ChannelPerformanceReportStatus.PENDING) {
      if (!this.reportTimedOut(latest, now)) {
        return { report: this.formatReport(latest, snapshotAt) };
      }
      // Close the old request, so a late worker can not write it as well.
      await this._repository.failPerformanceReport(
        organizationId,
        latest.id,
        REPORT_TIMED_OUT_MESSAGE
      );
    }
    if (
      latest?.status === ChannelPerformanceReportStatus.READY &&
      !this.writtenOutsideChat(latest) &&
      latest.snapshotAt?.getTime() === snapshotAt?.getTime()
    ) {
      throw new ConflictException(
        'This report already uses the latest numbers. A new one can be made after the next collection.'
      );
    }
    // One report at a time for a channel and period, however many requests
    // arrive together.
    const requestKey = `performance-report-request:${organizationId}:${integrationId}:${days}`;
    const reserved = await ioRedis.set(
      requestKey,
      '1',
      'EX',
      REPORT_REQUEST_COOLDOWN_SECONDS,
      'NX'
    );
    if (!reserved) {
      throw new HttpException(
        'A report was just requested. Try again in a few minutes.',
        429
      );
    }
    try {
      const loaded = await this.loadPerformance(
        organizationId,
        integrationId,
        days,
        timezone,
        now
      );
      if (!loaded) {
        throw new BadRequestException(
          'Performance is unavailable for this channel.'
        );
      }
      // The chat agent is not given the channel's documents (see
      // getReportForAgent), so they are not read or saved here.
      const input = await this.buildReportInput(organizationId, loaded, false);
      const report = await this._repository.createPerformanceReport({
        organizationId,
        integrationId,
        windowDays: days,
        status: ChannelPerformanceReportStatus.READY,
        model: REPORT_MODEL,
        snapshotAt,
        input: input as unknown as Prisma.InputJsonValue,
        requestedByUserId: userId,
      });
      return { report: this.formatReport(report, snapshotAt) };
    } catch (error) {
      // Nothing was started, so the next request need not wait.
      await ioRedis.del(requestKey);
      throw error;
    }
  }

  /**
   * Writes a pending report in one AI call, outside the chat. Nothing starts
   * these any more (the chat agent writes reports now); this is kept for the
   * workflow of a report that was requested before that change. Failures are
   * stored on the report and never thrown, so a retry can not pay for the
   * same report twice.
   */
  async generateReport(
    organizationId: string,
    reportId: string,
    timezone = 'UTC'
  ) {
    const report = await this._repository.getPerformanceReport(
      organizationId,
      reportId
    );
    if (!report || report.status !== ChannelPerformanceReportStatus.PENDING) {
      return { generated: false };
    }
    if (this.reportTimedOut(report)) {
      await this._repository.failPerformanceReport(
        organizationId,
        reportId,
        REPORT_TIMED_OUT_MESSAGE
      );
      return { generated: false };
    }
    // A report is written, and paid for, once, even if two workers pick it up.
    const claimed = await ioRedis.set(
      `performance-report-write:${reportId}`,
      '1',
      'EX',
      REPORT_PENDING_TIMEOUT_MS / 1000,
      'NX'
    );
    if (!claimed) {
      return { generated: false };
    }
    try {
      const days = report.windowDays as PerformanceWindowDays;
      const loaded = await this.loadPerformance(
        organizationId,
        report.integrationId,
        days,
        timezone
      );
      if (!loaded) {
        throw new Error('Performance is unavailable for this channel.');
      }
      const input = await this.buildReportInput(organizationId, loaded);
      const result = await this._openaiService.generatePerformanceReport(
        input,
        report.model
      );
      await this._repository.completePerformanceReport(
        organizationId,
        reportId,
        input as unknown as Prisma.InputJsonValue,
        result
      );
      return { generated: true };
    } catch (error) {
      this._logger.warn(
        `Performance report ${reportId} failed: ${
          error instanceof Error ? error.message : String(error)
        }`
      );
      await this._repository.failPerformanceReport(
        organizationId,
        reportId,
        REPORT_FAILED_MESSAGE
      );
      return { generated: false };
    }
  }

  private async loadPerformance(
    organizationId: string,
    integrationId: string,
    days: PerformanceWindowDays,
    timezone: string,
    now = new Date()
  ) {
    this.validateWindow(days);
    this.localTime(now, timezone);
    const channel = await this._repository.getPerformanceChannel(
      organizationId,
      integrationId
    );
    if (!channel) {
      throw new NotFoundException('Invalid integration');
    }
    if (!this.isSupported(channel)) {
      return null;
    }
    const from = this.localDayStart(now, timezone, days - 1).toDate();
    const previousFrom = this.localDayStart(
      now,
      timezone,
      days * 2 - 1
    ).toDate();
    const [
      rows,
      syncState,
      collectedPosts,
      dailyPoints,
      likerRows,
      replyRows,
      tracking,
    ] = await Promise.all([
      this._repository.getPerformancePosts(
        organizationId,
        integrationId,
        previousFrom,
        now
      ),
      this._repository.getSyncState(organizationId, integrationId),
      this._repository.countPerformancePosts(organizationId, integrationId),
      this._repository.getDailyPoints(
        organizationId,
        integrationId,
        utcDay(from),
        new Date(utcDay(now).getTime() + DAY_MS)
      ),
      this._interactionRepository.getPerformanceInboundLikers(
        organizationId,
        integrationId,
        from,
        now,
        MAX_LIKERS
      ),
      this._interactionRepository.getPerformanceReplies(
        organizationId,
        integrationId,
        from,
        now,
        MAX_REPLIES
      ),
      this._interactionRepository.getInteractionTracking(
        organizationId,
        integrationId
      ),
    ]);
    const all = await this.toPosts(organizationId, integrationId, rows);
    const posts = all.filter(
      (post) => new Date(post.publishedAt).getTime() >= from.getTime()
    );
    const previousPosts = all.filter(
      (post) => new Date(post.publishedAt).getTime() < from.getTime()
    );
    const replies = replyRows.filter(
      (reply) => reply.counterpartyExternalId !== channel.internalId
    );
    const outbound = replies.filter(
      (reply) => reply.direction === ChannelInteractionDirection.OUTBOUND
    );
    const repliedTo = countBy(
      outbound,
      (reply) => reply.counterpartyExternalId
    );
    const members =
      await this._interactionRepository.getPerformanceAudienceMembers(
        organizationId,
        integrationId,
        [
          ...new Set([
            ...likerRows.map((liker) => liker.externalId),
            ...repliedTo.keys(),
          ]),
        ]
      );
    const memberById = new Map(
      members.map((member) => [member.externalId, member])
    );
    const person = (externalId: string, count: number): PerformancePerson => {
      const member = memberById.get(externalId);
      return {
        externalId,
        name: member?.name || null,
        username: member?.username || null,
        picture: member?.picture || null,
        profileUrl: member?.profileUrl || null,
        followersCount: member?.followersCount ?? null,
        follower:
          member?.membershipState === ChannelAudienceMembership.FOLLOWER
            ? true
            : member?.membershipState === ChannelAudienceMembership.NOT_FOLLOWER
            ? false
            : null,
        count,
      };
    };

    const likers = likerRows.map((liker) =>
      person(liker.externalId, liker.likes)
    );
    const totalLikerLikes = sum(likers.map((liker) => liker.count));
    const knownLikes = sum(
      likers.filter((liker) => liker.follower !== null).map((l) => l.count)
    );
    const replyPeople = [...repliedTo.entries()]
      .map(([externalId, count]) => person(externalId, count))
      .sort(
        (a, b) => b.count - a.count || a.externalId.localeCompare(b.externalId)
      );
    const stats = this.stats(posts);
    const trackingStartedAt = tracking.subscriptions
      .map((subscription) => subscription.trackingStartedAt)
      .filter((startedAt): startedAt is Date => !!startedAt)
      .sort((a, b) => b.getTime() - a.getTime())[0];

    const captureQueued =
      !!syncState?.nextAttemptAt &&
      syncState.nextAttemptAt.getTime() <= now.getTime();
    const performance: ChannelPerformance = {
      available: true,
      integrationId,
      days,
      timezone,
      from: from.toISOString(),
      to: now.toISOString(),
      coverage: {
        lastSnapshotAt:
          syncState?.lastSuccessfulSnapshotAt?.toISOString() || null,
        collectedPosts,
        captureQueued,
        deepCaptureQueued: captureQueued && !!syncState?.requestedWindowDays,
        interactionsTrackedSince: trackingStartedAt?.toISOString() || null,
      },
      summary: {
        ...stats,
        postsPerDay: round(posts.length / days),
        totalReplies: sum(posts.map((post) => post.replies)),
        totalReposts: sum(posts.map((post) => post.reposts)),
        followers: this.followers(dailyPoints),
      },
      previous: previousPosts.length
        ? {
            ...this.stats(previousPosts),
            postsPerDay: round(previousPosts.length / days),
          }
        : null,
      periodUnit: days === 7 ? 'day' : 'week',
      periods: this.periods(posts, days, timezone, now),
      kinds: this.buckets(posts, (post) => post.kind, [
        'text',
        'image',
        'video',
        'link',
        'quote',
      ]),
      lengths: this.buckets(posts, (post) => lengthKey(post.content), [
        'short',
        'medium',
        'long',
      ]),
      hours: this.buckets(
        posts,
        (post) =>
          String(
            Math.floor(
              this.localTime(post.publishedAt, timezone).hour() / HOUR_BLOCK
            ) * HOUR_BLOCK
          ),
        Array.from({ length: 24 / HOUR_BLOCK }, (_, index) =>
          String(index * HOUR_BLOCK)
        )
      ),
      weekdays: this.buckets(
        posts,
        (post) => String(this.localTime(post.publishedAt, timezone).day()),
        ['0', '1', '2', '3', '4', '5', '6']
      ),
      sources: this.buckets(posts, (post) => post.source.key).map((bucket) => ({
        ...bucket,
        label: posts.find((post) => post.source.key === bucket.key)?.source
          .label,
      })),
      topPosts: [...posts].sort(byLikes).slice(0, TOP_POSTS),
      likers: {
        totalLikes: totalLikerLikes,
        people: likers.length,
        top10Share: share(
          sum(likers.slice(0, 10).map((l) => l.count)),
          totalLikerLikes
        ),
        top20Share: share(
          sum(likers.slice(0, 20).map((l) => l.count)),
          totalLikerLikes
        ),
        nonFollowerShare: share(
          sum(
            likers
              .filter((liker) => liker.follower === false)
              .map((l) => l.count)
          ),
          knownLikes
        ),
        top: likers.slice(0, TOP_PEOPLE),
      },
      replies: {
        total: outbound.length,
        perDay: round(outbound.length / days),
        people: replyPeople.length,
        replyBackRate: this.replyBackRate(replies),
        top: replyPeople.slice(0, TOP_PEOPLE),
        bySize: [
          'under_1k',
          '1k_10k',
          '10k_100k',
          'over_100k',
          'unknown',
        ].flatMap((key) => {
          const people = replyPeople.filter(
            (item) => audienceSizeKey(item.followersCount) === key
          );
          return people.length
            ? [
                {
                  key,
                  replies: sum(people.map((item) => item.count)),
                  people: people.length,
                },
              ]
            : [];
        }),
      },
    };
    return { performance, posts, channel };
  }

  private async buildReportInput(
    organizationId: string,
    loaded: NonNullable<
      Awaited<ReturnType<ChannelPerformanceService['loadPerformance']>>
    >,
    withDocuments = true
  ): Promise<PerformanceReportInput> {
    const { performance, posts, channel } = loaded;
    const strategy = resolveChannelStrategy(channel.strategyId);
    let documents: Array<{ name: string; content: string }> = [];
    try {
      documents = !withDocuments
        ? []
        : (
            await this._contextDocumentService.listAttachedDocumentsForIntegration(
              organizationId,
              channel.id
            )
          )
            .filter((document) => !parseSkillFilename(document.name))
            .sort((left, right) => left.name.localeCompare(right.name))
            .slice(0, REPORT_DOCUMENT_MAX_COUNT)
            .map((document) => ({
              name: document.name,
              content: document.content.slice(
                0,
                REPORT_DOCUMENT_MAX_CONTENT_LENGTH
              ),
            }));
    } catch (error) {
      this._logger.warn(
        `Performance report documents unavailable for ${channel.id}: ${
          error instanceof Error ? error.message : String(error)
        }`
      );
    }
    const ranked = [...posts].sort(byLikes);
    const best = ranked.slice(0, REPORT_BEST_POSTS);
    const rest = ranked.slice(REPORT_BEST_POSTS);
    const settled = rest.filter(
      (post) =>
        new Date(performance.to).getTime() -
          new Date(post.publishedAt).getTime() >=
        DAY_MS
    );
    const weakest = settled.slice(-REPORT_WEAKEST_POSTS);
    const middle = rest.filter((post) => !weakest.includes(post));
    const step = Math.max(1, Math.ceil(middle.length / REPORT_SPREAD_POSTS));
    const spread = middle.filter((_, index) => index % step === 0);
    const { topPosts, ...numbers } = performance;
    return {
      channel: { name: channel.name, provider: channel.providerIdentifier },
      strategy: {
        id: strategy.id,
        version: strategy.version,
        summary: strategy.agent.summary.defaultValue,
        directives: [...strategy.agent.directives],
      },
      channelDocuments: documents,
      windowDays: performance.days,
      timezone: performance.timezone,
      numbers: {
        ...numbers,
        topPostIds: topPosts.map((post) => post.externalPostId),
      },
      posts: [...best, ...spread, ...weakest].map((post) =>
        this.toAgentPost(post, performance.timezone, REPORT_POST_CONTENT_LENGTH)
      ),
    };
  }

  /** A post as the chat agent reads it: local time, and text cut to a length. */
  private toAgentPost(post: PerformancePost, timezone: string, length: number) {
    return {
      id: post.externalPostId,
      publishedAt: this.localTime(post.publishedAt, timezone).format(
        AGENT_TIME_FORMAT
      ),
      kind: post.kind,
      source: post.source.label || post.source.key,
      content: cutText(post.content || '', length),
      impressions: post.impressions,
      likes: post.likes,
      replies: post.replies,
      reposts: post.reposts,
      quotes: post.quotes,
      bookmarks: post.bookmarks,
    };
  }

  /**
   * The rows a model judges to fit a description of what to look for, with
   * its reason for each. A batch it could not read is left out, and its posts
   * are not counted as read.
   */
  private async findMatching(rows: PerformancePostRow[], lookFor: string) {
    // A post without text has nothing to judge: it counts as read.
    const batches = chunk(
      rows.filter((row) => row.content?.trim()),
      MATCHING_BATCH
    );
    const answers = await Promise.allSettled(
      batches.map((batch) =>
        this._openaiService.findMatchingPosts(
          lookFor,
          batch.map((row, index) => ({
            number: index + 1,
            text: cutText(row.content || '', AGENT_POST_CONTENT_LENGTH),
          }))
        )
      )
    );
    const reasons = new Map<string, string>();
    let unread = 0;
    answers.forEach((answer, index) => {
      if (answer.status === 'rejected') {
        unread += batches[index].length;
        this._logger.warn(
          `Matching posts could not be read: ${
            answer.reason instanceof Error
              ? answer.reason.message
              : String(answer.reason)
          }`
        );
        return;
      }
      for (const match of answer.value) {
        const row = batches[index][match.number - 1];
        if (row) {
          reasons.set(row.externalPostId, match.reason);
        }
      }
    });
    if (unread && unread === sum(batches.map((batch) => batch.length))) {
      throw new ServiceUnavailableException(
        'The posts could not be read just now.'
      );
    }
    return {
      rows: rows.filter((row) => reasons.has(row.externalPostId)),
      reasons,
      read: rows.length - unread,
    };
  }

  private async toPosts(
    organizationId: string,
    integrationId: string,
    rows: PerformancePostRow[]
  ) {
    const sources = await this._repository.getPerformancePostSources(
      organizationId,
      integrationId,
      rows.map((row) => row.externalPostId)
    );
    const sourceByPostId = new Map(
      sources.flatMap((source) =>
        source.releaseId ? [[source.releaseId, source] as const] : []
      )
    );
    return rows.map((row) =>
      this.toPost(row, sourceByPostId.get(row.externalPostId))
    );
  }

  private toPost(
    row: PerformancePostRow,
    source?: Awaited<
      ReturnType<ChannelAnalyticsRepository['getPerformancePostSources']>
    >[number]
  ): PerformancePost {
    const metrics =
      row.metrics &&
      typeof row.metrics === 'object' &&
      !Array.isArray(row.metrics)
        ? (row.metrics as Record<string, unknown>)
        : {};
    const metric = (key: string) => {
      const value = Number(metrics[key]);
      return Number.isFinite(value) ? value : 0;
    };
    const media = Array.isArray(row.media) ? row.media : [];
    const pipeline = source?.pipelineQueueItem?.pipeline;
    return {
      externalPostId: row.externalPostId,
      publishedAt: row.publishedAt.toISOString(),
      url: row.url,
      content: row.content,
      kind: row.quotedExternalPostId
        ? 'quote'
        : media.includes('video')
        ? 'video'
        : media.includes('image')
        ? 'image'
        : row.hasLink
        ? 'link'
        : 'text',
      source: pipeline
        ? { key: `pipeline:${pipeline.id}`, label: pipeline.name }
        : !source || source.creationMethod === 'PLATFORM'
        ? { key: 'platform' }
        : { key: 'direct' },
      impressions: metric(ANALYTICS_METRIC_SLUGS.impressions),
      likes: metric(ANALYTICS_METRIC_SLUGS.likes),
      replies: metric(ANALYTICS_METRIC_SLUGS.replies),
      reposts: metric(ANALYTICS_METRIC_SLUGS.retweets),
      quotes: metric(ANALYTICS_METRIC_SLUGS.quotes),
      bookmarks: metric(ANALYTICS_METRIC_SLUGS.bookmarks),
    };
  }

  private stats(posts: PerformancePost[]): PerformanceStats {
    const likes = posts.map((post) => post.likes);
    const impressions = posts.map((post) => post.impressions);
    return {
      posts: posts.length,
      medianLikes: median(likes),
      medianImpressions: median(impressions),
      totalLikes: sum(likes),
      totalImpressions: sum(impressions),
      bestLikes: likes.length ? Math.max(...likes) : 0,
    };
  }

  /**
   * Groups posts by a key. With `order`, every key in it that has posts comes
   * back in that order; without it, the biggest groups come first.
   */
  private buckets(
    posts: PerformancePost[],
    keyOf: (post: PerformancePost) => string,
    order?: string[]
  ): PerformanceBucket[] {
    const groups = new Map<string, PerformancePost[]>();
    for (const post of posts) {
      const key = keyOf(post);
      groups.set(key, [...(groups.get(key) || []), post]);
    }
    const keys = order
      ? order.filter((key) => groups.has(key))
      : [...groups.keys()].sort(
          (a, b) =>
            groups.get(b)!.length - groups.get(a)!.length || a.localeCompare(b)
        );
    return keys.map((key) => ({ key, ...this.stats(groups.get(key)!) }));
  }

  /**
   * Days for a 7 day window. Otherwise whole 7 day blocks counted back from
   * today, oldest first; the few days left over at the start are left out.
   */
  private periods(
    posts: PerformancePost[],
    days: PerformanceWindowDays,
    timezone: string,
    now: Date
  ): PerformancePeriod[] {
    const size = days === 7 ? 1 : 7;
    const count = Math.floor(days / size);
    return Array.from({ length: count }, (_, index) => {
      const daysBack = (count - index) * size - 1;
      const start = this.localDayStart(now, timezone, daysBack);
      const end = this.localDayStart(now, timezone, daysBack - size);
      return {
        start: start.format('YYYY-MM-DD'),
        end: this.localDayStart(now, timezone, daysBack - size + 1).format(
          'YYYY-MM-DD'
        ),
        ...this.stats(
          posts.filter((post) => {
            const at = new Date(post.publishedAt).getTime();
            return at >= start.valueOf() && at < end.valueOf();
          })
        ),
      };
    });
  }

  private followers(
    points: Awaited<ReturnType<ChannelAnalyticsRepository['getDailyPoints']>>
  ) {
    for (const metricKey of ACCOUNT_AUDIENCE_TOTAL_METRIC_KEYS) {
      const rows = points.filter((point) => point.metricKey === metricKey);
      if (!rows.length) continue;
      const current = rows[rows.length - 1].value.toNumber();
      return {
        current,
        change: rows.length > 1 ? current - rows[0].value.toNumber() : null,
      };
    }
    return null;
  }

  /**
   * The share of our replies that the other person answered within a week, in
   * the same conversation when both sides name one.
   */
  private replyBackRate(
    replies: Awaited<
      ReturnType<ChannelInteractionRepository['getPerformanceReplies']>
    >
  ) {
    const outbound = replies.filter(
      (reply) => reply.direction === ChannelInteractionDirection.OUTBOUND
    );
    if (!outbound.length) return null;
    const inboundByPerson = new Map<string, typeof replies>();
    for (const reply of replies) {
      if (reply.direction !== ChannelInteractionDirection.INBOUND) continue;
      inboundByPerson.set(reply.counterpartyExternalId, [
        ...(inboundByPerson.get(reply.counterpartyExternalId) || []),
        reply,
      ]);
    }
    const answered = outbound.filter((reply) =>
      (inboundByPerson.get(reply.counterpartyExternalId) || []).some(
        (answer) => {
          const wait = answer.eventAt.getTime() - reply.eventAt.getTime();
          return (
            wait > 0 &&
            wait <= REPLY_BACK_WINDOW_MS &&
            (!reply.conversationExternalId ||
              !answer.conversationExternalId ||
              reply.conversationExternalId === answer.conversationExternalId)
          );
        }
      )
    );
    return share(answered.length, outbound.length);
  }

  private formatReport(
    report: NonNullable<
      Awaited<
        ReturnType<ChannelAnalyticsRepository['getLatestPerformanceReport']>
      >
    >,
    lastSnapshotAt?: Date | null
  ) {
    const timedOut = this.reportTimedOut(report);
    return {
      id: report.id,
      threadId: this.reportThreadId(report.id),
      status: timedOut ? ChannelPerformanceReportStatus.FAILED : report.status,
      windowDays: report.windowDays,
      model: report.model,
      snapshotAt: report.snapshotAt?.toISOString() || null,
      createdAt: report.createdAt.toISOString(),
      current:
        report.status === ChannelPerformanceReportStatus.READY &&
        report.snapshotAt?.getTime() === lastSnapshotAt?.getTime(),
      error: timedOut
        ? REPORT_TIMED_OUT_MESSAGE
        : report.status === ChannelPerformanceReportStatus.FAILED
        ? report.error
        : null,
    };
  }

  /**
   * A report from before the chat agent wrote them: written in one AI call
   * and saved here, never in its chat thread. The page and the agent treat
   * it as no report, so a new one can be written at once.
   */
  private writtenOutsideChat(report: {
    status: ChannelPerformanceReportStatus;
    report?: Prisma.JsonValue | null;
  }) {
    return (
      report.status === ChannelPerformanceReportStatus.READY && !!report.report
    );
  }

  /**
   * The chat thread that belongs to a report: a UUID made from its id, so a
   * conversation stays with its report without a column of its own.
   */
  private reportThreadId(reportId: string) {
    const hex = createHash('sha1')
      .update(`performance-report:${reportId}`)
      .digest('hex');
    return [
      hex.slice(0, 8),
      hex.slice(8, 12),
      `5${hex.slice(13, 16)}`,
      `a${hex.slice(17, 20)}`,
      hex.slice(20, 32),
    ].join('-');
  }

  private reportTimedOut(
    report: { status: ChannelPerformanceReportStatus; createdAt: Date },
    now = new Date()
  ) {
    return (
      report.status === ChannelPerformanceReportStatus.PENDING &&
      now.getTime() - report.createdAt.getTime() >= REPORT_PENDING_TIMEOUT_MS
    );
  }

  private async getSupportedChannel(
    organizationId: string,
    integrationId: string
  ) {
    const channel = await this._repository.getPerformanceChannel(
      organizationId,
      integrationId
    );
    if (!channel) {
      throw new NotFoundException('Invalid integration');
    }
    if (!this.isSupported(channel)) {
      throw new BadRequestException(
        'Performance is unavailable for this channel'
      );
    }
    return channel;
  }

  private isSupported(channel: {
    type: string;
    disabled: boolean;
    deletedAt: Date | null;
    providerIdentifier: string;
  }) {
    return (
      channel.type === 'social' &&
      !channel.disabled &&
      !channel.deletedAt &&
      this._integrationManager
        .getPerformanceIntegrations()
        .includes(channel.providerIdentifier)
    );
  }

  private validateWindow(days: number) {
    if (!WINDOW_DAYS.has(days)) {
      throw new BadRequestException('Unsupported performance window');
    }
  }

  /**
   * Midnight in the timezone, a number of days before the day `value` falls
   * on. The day is named first and then read in the timezone, so a clock
   * change in between does not move it by an hour.
   */
  private localDayStart(value: Date, timezone: string, daysBack: number) {
    return dayjs.tz(
      this.localTime(value, timezone)
        .hour(12)
        .subtract(daysBack, 'day')
        .format('YYYY-MM-DD'),
      timezone
    );
  }

  /**
   * Midnight in the timezone on a day written as YYYY-MM-DD, or on a day a
   * number of days after it.
   */
  private localDate(day: string, timezone: string, daysAfter = 0) {
    const named = dayjs.utc(day);
    if (!named.isValid() || named.format('YYYY-MM-DD') !== day) {
      throw new BadRequestException('Unsupported date');
    }
    return dayjs.tz(named.add(daysAfter, 'day').format('YYYY-MM-DD'), timezone);
  }

  private localTime(value: Date | string, timezone: string) {
    try {
      const local = dayjs(value).tz(timezone);
      if (!local.isValid()) {
        throw new Error('Invalid time');
      }
      return local;
    } catch {
      throw new BadRequestException('Unsupported timezone');
    }
  }
}

// The start of a text. A cut never leaves half of an emoji at the end.
const cutText = (value: string, length: number) =>
  value.slice(0, length).replace(/[\uD800-\uDBFF]$/, '');

const sum = (values: number[]) =>
  values.reduce((total, value) => total + value, 0);

const round = (value: number) => Math.round(value * 10) / 10;

const median = (values: number[]) => {
  if (!values.length) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2
    ? sorted[middle]
    : round((sorted[middle - 1] + sorted[middle]) / 2);
};

const share = (part: number, total: number) =>
  total > 0 ? Math.round((part / total) * 1000) / 10 : null;

const byLikes = (a: PerformancePost, b: PerformancePost) =>
  b.likes - a.likes ||
  b.impressions - a.impressions ||
  a.externalPostId.localeCompare(b.externalPostId);

const countBy = <T>(items: T[], keyOf: (item: T) => string) => {
  const counts = new Map<string, number>();
  for (const item of items) {
    const key = keyOf(item);
    counts.set(key, (counts.get(key) || 0) + 1);
  }
  return counts;
};

const lengthKey = (content: string | null) => {
  const length = (content || '').length;
  return length <= 100 ? 'short' : length <= 280 ? 'medium' : 'long';
};

const audienceSizeKey = (followersCount: number | null) =>
  followersCount === null
    ? 'unknown'
    : followersCount < 1_000
    ? 'under_1k'
    : followersCount < 10_000
    ? '1k_10k'
    : followersCount < 100_000
    ? '10k_100k'
    : 'over_100k';

const utcDay = (value: Date) =>
  new Date(
    Date.UTC(value.getUTCFullYear(), value.getUTCMonth(), value.getUTCDate())
  );
