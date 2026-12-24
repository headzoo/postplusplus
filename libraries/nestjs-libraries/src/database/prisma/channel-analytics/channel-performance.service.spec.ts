jest.mock('@gitroom/nestjs-libraries/integrations/integration.manager', () => ({
  IntegrationManager: class IntegrationManager {},
  socialIntegrationList: [],
}));
jest.mock('@gitroom/nestjs-libraries/openai/openai.service', () => ({
  OpenaiService: class OpenaiService {},
}));
jest.mock(
  '@gitroom/nestjs-libraries/database/prisma/context-documents/context-document.service',
  () => ({ ContextDocumentService: class ContextDocumentService {} })
);
jest.mock(
  '@gitroom/nestjs-libraries/database/prisma/channel-interactions/channel-interaction.repository',
  () => ({
    ChannelInteractionRepository: class ChannelInteractionRepository {},
  })
);

jest.mock('@gitroom/nestjs-libraries/redis/redis.service', () => ({
  ioRedis: {
    set: jest.fn(),
    del: jest.fn(),
  },
}));

import {
  BadRequestException,
  ConflictException,
  HttpException,
} from '@nestjs/common';
import { ioRedis } from '@gitroom/nestjs-libraries/redis/redis.service';
import {
  ChannelPerformance,
  ChannelPerformanceService,
} from './channel-performance.service';

const decimal = (value: number) => ({ toNumber: () => value });
const now = new Date('2026-12-21T18:00:00.000Z');

const post = (
  id: string,
  publishedAt: string,
  likes: number,
  impressions: number,
  facts: Record<string, unknown> = {}
) => ({
  externalPostId: id,
  publishedAt: new Date(publishedAt),
  url: `https://x.com/i/status/${id}`,
  content: `post ${id}`,
  media: [],
  hasLink: false,
  quotedExternalPostId: null,
  metrics: {
    like_count: likes,
    impression_count: impressions,
    reply_count: 1,
    retweet_count: 2,
    quote_count: 0,
    bookmark_count: 0,
  },
  ...facts,
});

const channel = {
  id: 'integration',
  name: 'Sean',
  type: 'social',
  disabled: false,
  deletedAt: null as Date | null,
  internalId: 'me',
  providerIdentifier: 'x',
  strategyId: 'grow_audience',
};

const createHarness = () => {
  const repository = {
    getPerformanceChannel: jest.fn().mockResolvedValue(channel),
    getPerformancePosts: jest.fn().mockResolvedValue([]),
    getPerformancePostSources: jest.fn().mockResolvedValue([]),
    countPerformancePosts: jest.fn().mockResolvedValue(0),
    listPerformancePosts: jest.fn().mockResolvedValue({ posts: [], total: 0 }),
    getPerformancePostsSpan: jest.fn().mockResolvedValue({
      _count: { _all: 0 },
      _min: { publishedAt: null },
      _max: { publishedAt: null },
    }),
    getDailyPoints: jest.fn().mockResolvedValue([]),
    getSyncState: jest.fn().mockResolvedValue(null),
    getLatestPerformanceReport: jest.fn().mockResolvedValue(null),
    getPerformanceReport: jest.fn(),
    createPerformanceReport: jest.fn(),
    completePerformanceReport: jest.fn(),
    failPerformanceReport: jest.fn(),
  };
  const interactions = {
    getPerformanceInboundLikers: jest.fn().mockResolvedValue([]),
    getPerformanceReplies: jest.fn().mockResolvedValue([]),
    getPerformanceAudienceMembers: jest.fn().mockResolvedValue([]),
    getInteractionTracking: jest.fn().mockResolvedValue({ subscriptions: [] }),
  };
  const manager = {
    getPerformanceIntegrations: jest.fn().mockReturnValue(['x']),
    getPerformancePostsLeftOut: jest
      .fn()
      .mockReturnValue(['replies', 'reposts']),
  };
  const openai = {
    generatePerformanceReport: jest.fn(),
    findMatchingPosts: jest.fn().mockResolvedValue([]),
  };
  const documents = {
    listAttachedDocumentsForIntegration: jest.fn().mockResolvedValue([]),
  };
  const service = new ChannelPerformanceService(
    repository as any,
    interactions as any,
    manager as any,
    openai as any,
    documents as any
  );
  return { service, repository, interactions, manager, openai, documents };
};

const load = async (
  harness: ReturnType<typeof createHarness>,
  days: 7 | 30 | 90 = 30
) =>
  (await harness.service.getPerformance(
    'org',
    'integration',
    days,
    'America/New_York',
    now
  )) as ChannelPerformance;

describe('ChannelPerformanceService', () => {
  beforeEach(() => {
    (ioRedis.set as jest.Mock).mockReset().mockResolvedValue('OK');
    (ioRedis.del as jest.Mock).mockReset().mockResolvedValue(1);
  });

  it('says a channel is unavailable when its provider keeps no post facts', async () => {
    const harness = createHarness();
    harness.manager.getPerformanceIntegrations.mockReturnValue([]);
    await expect(
      harness.service.getPerformance('org', 'integration', 30, 'UTC', now)
    ).resolves.toEqual({
      available: false,
      integrationId: 'integration',
      days: 30,
    });
    expect(harness.repository.getPerformancePosts).not.toHaveBeenCalled();
  });

  it('rejects a window or a timezone it does not know', async () => {
    const harness = createHarness();
    await expect(
      harness.service.getPerformance(
        'org',
        'integration',
        14 as any,
        'UTC',
        now
      )
    ).rejects.toBeInstanceOf(BadRequestException);
    await expect(
      harness.service.getPerformance(
        'org',
        'integration',
        30,
        'Nowhere/Land',
        now
      )
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('reads the window in the viewer timezone and splits off the period before', async () => {
    const harness = createHarness();
    harness.repository.getPerformancePosts.mockResolvedValue([
      post('before', '2026-11-20T15:00:00.000Z', 40, 400),
      post('a', '2026-12-01T15:00:00.000Z', 10, 100),
      post('b', '2026-12-20T15:00:00.000Z', 30, 300),
      post('c', '2026-12-21T15:00:00.000Z', 20, 200),
    ]);
    const performance = await load(harness);

    // 30 days ending today, from local midnight in New York (UTC-5).
    expect(performance.from).toBe('2026-11-22T05:00:00.000Z');
    expect(harness.repository.getPerformancePosts).toHaveBeenCalledWith(
      'org',
      'integration',
      new Date('2026-10-23T04:00:00.000Z'),
      now
    );
    expect(performance.summary).toMatchObject({
      posts: 3,
      postsPerDay: 0.1,
      medianLikes: 20,
      medianImpressions: 200,
      totalLikes: 60,
      totalImpressions: 600,
      bestLikes: 30,
      totalReplies: 3,
      totalReposts: 6,
    });
    expect(performance.previous).toMatchObject({ posts: 1, medianLikes: 40 });
  });

  it('counts whole weeks back from today, oldest first', async () => {
    const harness = createHarness();
    harness.repository.getPerformancePosts.mockResolvedValue([
      post('old', '2026-11-23T15:00:00.000Z', 5, 50),
      post('a', '2026-12-10T15:00:00.000Z', 10, 100),
      post('b', '2026-12-20T15:00:00.000Z', 30, 300),
      post('c', '2026-12-21T15:00:00.000Z', 20, 200),
    ]);
    const performance = await load(harness);

    expect(performance.periodUnit).toBe('week');
    expect(
      performance.periods.map((period) => [
        period.start,
        period.end,
        period.posts,
        period.medianLikes,
      ])
    ).toEqual([
      ['2026-11-24', '2026-11-30', 0, 0],
      ['2026-12-01', '2026-12-07', 0, 0],
      ['2026-12-08', '2026-12-14', 1, 10],
      ['2026-12-15', '2026-12-21', 2, 25],
    ]);
  });

  it('uses days for a 7 day window', async () => {
    const harness = createHarness();
    const performance = await load(harness, 7);
    expect(performance.periodUnit).toBe('day');
    expect(performance.periods.map((period) => period.start)).toEqual([
      '2026-12-15',
      '2026-12-16',
      '2026-12-17',
      '2026-12-18',
      '2026-12-19',
      '2026-12-20',
      '2026-12-21',
    ]);
  });

  it('sorts posts into kinds, lengths, local hours, weekdays and sources', async () => {
    const harness = createHarness();
    harness.repository.getPerformancePosts.mockResolvedValue([
      post('text', '2026-12-21T15:10:00.000Z', 50, 500),
      post('image', '2026-12-20T15:00:00.000Z', 10, 100, { media: ['image'] }),
      post('video', '2026-12-20T16:00:00.000Z', 7, 70, {
        media: ['image', 'video'],
      }),
      post('link', '2026-12-20T17:00:00.000Z', 4, 40, { hasLink: true }),
      post('quote', '2026-12-20T02:00:00.000Z', 6, 60, {
        quotedExternalPostId: 'other',
        media: ['image'],
        content: 'x'.repeat(300),
      }),
    ]);
    harness.repository.getPerformancePostSources.mockResolvedValue([
      {
        releaseId: 'text',
        creationMethod: 'WEB',
        pipelineQueueItem: { pipeline: { id: 'p1', name: 'Funny' } },
      },
      { releaseId: 'image', creationMethod: 'WEB', pipelineQueueItem: null },
      {
        releaseId: 'video',
        creationMethod: 'PLATFORM',
        pipelineQueueItem: null,
      },
    ]);
    const performance = await load(harness);

    expect(performance.kinds.map((kind) => [kind.key, kind.posts])).toEqual([
      ['text', 1],
      ['image', 1],
      ['video', 1],
      ['link', 1],
      ['quote', 1],
    ]);
    expect(performance.lengths.map((length) => length.key)).toEqual([
      'short',
      'long',
    ]);
    // 15:10 UTC is 10:10 in New York; 02:00 UTC is 21:00 the evening before.
    expect(performance.hours.map((hour) => [hour.key, hour.posts])).toEqual([
      ['9', 3],
      ['12', 1],
      ['21', 1],
    ]);
    expect(performance.weekdays.map((day) => [day.key, day.posts])).toEqual([
      ['0', 3],
      ['1', 1],
      ['6', 1],
    ]);
    expect(
      performance.sources.map((source) => [
        source.key,
        source.label,
        source.posts,
      ])
    ).toEqual([
      ['platform', undefined, 3],
      ['direct', undefined, 1],
      ['pipeline:p1', 'Funny', 1],
    ]);
    expect(performance.topPosts[0]).toMatchObject({
      externalPostId: 'text',
      kind: 'text',
      likes: 50,
      source: { key: 'pipeline:p1', label: 'Funny' },
    });
  });

  it('measures how much of the likes come from the same few people', async () => {
    const harness = createHarness();
    harness.interactions.getPerformanceInboundLikers.mockResolvedValue([
      { externalId: 'fan', likes: 60 },
      { externalId: 'friend', likes: 30 },
      { externalId: 'stranger', likes: 10 },
    ]);
    harness.interactions.getPerformanceAudienceMembers.mockResolvedValue([
      {
        externalId: 'fan',
        name: 'Fan',
        username: 'fan',
        picture: null,
        profileUrl: null,
        followersCount: 120,
        membershipState: 'FOLLOWER',
      },
      {
        externalId: 'stranger',
        name: null,
        username: null,
        picture: null,
        profileUrl: null,
        followersCount: null,
        membershipState: 'NOT_FOLLOWER',
      },
    ]);
    const { likers } = await load(harness);

    expect(likers).toMatchObject({
      totalLikes: 100,
      people: 3,
      top10Share: 100,
      // 10 of the 70 likes whose sender is known to follow or not.
      nonFollowerShare: 14.3,
    });
    expect(likers.top[0]).toMatchObject({
      externalId: 'fan',
      count: 60,
      follower: true,
      followersCount: 120,
    });
    expect(likers.top[1].follower).toBeNull();
  });

  it('reports who was replied to, their size, and how often they answered', async () => {
    const harness = createHarness();
    const reply = (
      person: string,
      direction: 'INBOUND' | 'OUTBOUND',
      at: string,
      conversation: string | null = null
    ) => ({
      counterpartyExternalId: person,
      direction,
      eventAt: new Date(at),
      conversationExternalId: conversation,
    });
    harness.interactions.getPerformanceReplies.mockResolvedValue([
      reply('me', 'OUTBOUND', '2026-12-10T10:00:00.000Z', 'thread'),
      reply('big', 'OUTBOUND', '2026-12-10T10:00:00.000Z', 'c1'),
      reply('big', 'INBOUND', '2026-12-10T11:00:00.000Z', 'c1'),
      reply('big', 'OUTBOUND', '2026-12-11T10:00:00.000Z', 'c2'),
      reply('big', 'INBOUND', '2026-12-11T11:00:00.000Z', 'c9'),
      reply('small', 'INBOUND', '2026-12-12T09:00:00.000Z', 'c3'),
      reply('small', 'OUTBOUND', '2026-12-12T10:00:00.000Z', 'c3'),
      reply('small', 'OUTBOUND', '2026-12-08T10:00:00.000Z'),
      reply('small', 'OUTBOUND', '2026-12-01T10:00:00.000Z'),
    ]);
    harness.interactions.getPerformanceAudienceMembers.mockResolvedValue([
      {
        externalId: 'big',
        name: 'Big',
        username: 'big',
        picture: null,
        profileUrl: null,
        followersCount: 250_000,
        membershipState: 'UNKNOWN',
      },
    ]);
    const { replies } = await load(harness);

    expect(replies.total).toBe(5);
    expect(replies.people).toBe(2);
    // Answered: big in c1, and small within a week of the Dec 8 reply that
    // named no conversation. Not answered: c2 (the answer was in another
    // conversation), c3 (the answer came first) and Dec 1 (over a week).
    expect(replies.replyBackRate).toBe(40);
    expect(
      replies.top.map((person) => [person.externalId, person.count])
    ).toEqual([
      ['small', 3],
      ['big', 2],
    ]);
    expect(replies.bySize).toEqual([
      { key: 'over_100k', replies: 2, people: 1 },
      { key: 'unknown', replies: 3, people: 1 },
    ]);
  });

  it('reports followers and what has been collected', async () => {
    const harness = createHarness();
    harness.repository.countPerformancePosts.mockResolvedValue(42);
    harness.repository.getSyncState.mockResolvedValue({
      lastSuccessfulSnapshotAt: new Date('2026-12-21T06:00:00.000Z'),
      nextAttemptAt: new Date(0),
      requestedWindowDays: 180,
    });
    harness.repository.getDailyPoints.mockResolvedValue([
      { metricKey: 'followers', value: decimal(650) },
      { metricKey: 'followers', value: decimal(659) },
      { metricKey: 'like_count', value: decimal(3) },
    ]);
    const performance = await load(harness);

    expect(performance.summary.followers).toEqual({ current: 659, change: 9 });
    expect(performance.coverage).toEqual({
      lastSnapshotAt: '2026-12-21T06:00:00.000Z',
      collectedPosts: 42,
      captureQueued: true,
      deepCaptureQueued: true,
      interactionsTrackedSince: null,
    });
  });

  describe('posts for the chat agent', () => {
    it('reads a page of the last days in the timezone, with what was collected', async () => {
      const { service, repository, manager } = createHarness();
      repository.listPerformancePosts.mockResolvedValue({
        posts: [
          post('2', '2026-12-21T03:30:00.000Z', 7, 70),
          post('1', '2026-12-01T15:00:00.000Z', 3, 30, {
            content: 'x'.repeat(1200),
          }),
        ],
        total: 240,
      });
      repository.getPerformancePostSources.mockResolvedValue([
        {
          releaseId: '2',
          creationMethod: 'UNKNOWN',
          pipelineQueueItem: { pipeline: { id: 'p1', name: 'Funny' } },
        },
      ]);
      repository.getPerformancePostsSpan.mockResolvedValue({
        _count: { _all: 900 },
        _min: { publishedAt: new Date('2026-06-25T10:00:00.000Z') },
        _max: { publishedAt: new Date('2026-12-21T03:30:00.000Z') },
      });
      repository.getSyncState.mockResolvedValue({
        lastSuccessfulSnapshotAt: new Date('2026-12-21T06:00:00.000Z'),
      });

      const result = await service.getPostsForAgent(
        'org',
        'integration',
        { days: 90, timezone: 'America/New_York', page: 1, search: ['trump'] },
        now
      );

      expect(manager.getPerformancePostsLeftOut).toHaveBeenCalledWith('x');
      // 90 days, today included, from midnight in New York.
      expect(repository.listPerformancePosts).toHaveBeenCalledWith(
        'org',
        'integration',
        {
          from: new Date('2026-09-23T04:00:00.000Z'),
          search: ['trump'],
          oldestFirst: undefined,
          skip: 100,
          take: 100,
        }
      );
      expect(repository.getPerformancePostSources).toHaveBeenCalledWith(
        'org',
        'integration',
        ['2', '1']
      );
      expect(result).toEqual({
        channel: { id: 'integration', name: 'Sean' },
        timezone: 'America/New_York',
        from: '2026-09-23',
        to: '2026-12-21',
        search: ['trump'],
        total: 240,
        page: 1,
        limit: 100,
        hasMore: true,
        collected: {
          posts: 900,
          earliest: '2026-06-25 Thu 06:00',
          latest: '2026-12-20 Sun 22:30',
          numbersCollectedAt: '2026-12-21 Mon 01:00',
          notCollected: ['replies', 'reposts'],
        },
        posts: [
          {
            id: '2',
            publishedAt: '2026-12-20 Sun 22:30',
            url: 'https://x.com/i/status/2',
            kind: 'text',
            source: 'Funny',
            content: 'post 2',
            impressions: 70,
            likes: 7,
            replies: 1,
            reposts: 2,
            quotes: 0,
            bookmarks: 0,
          },
          expect.objectContaining({
            id: '1',
            source: 'platform',
            content: 'x'.repeat(1000),
            contentCut: true,
          }),
        ],
      });
    });

    it('reads from and to as whole days, and everything without them', async () => {
      const { service, repository } = createHarness();

      const dated = await service.getPostsForAgent(
        'org',
        'integration',
        {
          from: '2026-10-01',
          to: '2026-10-31',
          timezone: 'America/New_York',
          oldestFirst: true,
          limit: 300,
        },
        now
      );
      const everything = await service.getPostsForAgent(
        'org',
        'integration',
        {},
        now
      );

      // To the end of the 31st: midnight of Nov 1, after the clocks changed.
      expect(repository.listPerformancePosts).toHaveBeenNthCalledWith(
        1,
        'org',
        'integration',
        {
          from: new Date('2026-10-01T04:00:00.000Z'),
          to: new Date('2026-11-01T04:00:00.000Z'),
          search: undefined,
          oldestFirst: true,
          skip: 0,
          take: 300,
        }
      );
      expect(dated).toMatchObject({ from: '2026-10-01', to: '2026-10-31' });
      expect(repository.listPerformancePosts).toHaveBeenNthCalledWith(
        2,
        'org',
        'integration',
        {
          search: undefined,
          oldestFirst: undefined,
          skip: 0,
          take: 100,
        }
      );
      expect(everything).toMatchObject({
        timezone: 'UTC',
        from: null,
        to: null,
        search: [],
        total: 0,
        hasMore: false,
        posts: [],
        collected: { posts: 0, earliest: null, latest: null },
      });
    });

    it('has a model read the posts and gives back only those that fit a description', async () => {
      const { service, repository, openai } = createHarness();
      // 250 posts an hour apart, newest first; one has no text and one is
      // very long.
      const newest = Date.parse('2026-12-20T00:00:00.000Z');
      const rows = Array.from({ length: 250 }, (_, index) =>
        post(
          String(250 - index),
          new Date(newest - index * 3_600_000).toISOString(),
          1,
          10,
          {
            content:
              index === 0
                ? null
                : index === 1
                ? `${'y'.repeat(999)}😀 and more`
                : `post ${250 - index}`,
          }
        )
      );
      repository.listPerformancePosts.mockResolvedValue({
        posts: rows,
        total: 2600,
      });
      openai.findMatchingPosts.mockImplementation(
        async (_lookFor: string, batch: Array<{ number: number }>) =>
          batch.length === 50
            ? [
                { number: 50, reason: 'Unsure: may be about a senator' },
                { number: 2, reason: 'Calls a law a disgrace' },
              ]
            : []
      );

      const result = await service.getPostsForAgent(
        'org',
        'integration',
        { days: 90, matching: 'Criticises a politician', limit: 50 },
        now
      );

      // A whole page of posts is read, whatever limit was asked for.
      expect(repository.listPerformancePosts).toHaveBeenCalledWith(
        'org',
        'integration',
        expect.objectContaining({ skip: 0, take: 1000 })
      );
      // 249 posts with text: four batches of 50 and one of 49.
      expect(
        openai.findMatchingPosts.mock.calls.map(([lookFor, batch]) => [
          lookFor,
          batch.length,
        ])
      ).toEqual([
        ['Criticises a politician', 50],
        ['Criticises a politician', 50],
        ['Criticises a politician', 50],
        ['Criticises a politician', 50],
        ['Criticises a politician', 49],
      ]);
      const first = openai.findMatchingPosts.mock.calls[0][1];
      // Cut to 1,000 characters without half of the emoji that sits there.
      expect(first[0]).toEqual({ number: 1, text: 'y'.repeat(999) });
      expect(first[1]).toEqual({ number: 2, text: 'post 248' });
      expect(result).toMatchObject({
        matching: 'Criticises a politician',
        read: 250,
        notRead: 0,
        readNewest: '2026-12-20 Sun 00:00',
        readOldest: '2026-12-09 Wed 15:00',
        found: 8,
        total: 2600,
        page: 0,
        limit: 1000,
        hasMore: true,
      });
      // Only the posts that fit, in the order they were read.
      expect(
        result.posts.map((found) => [found.id, (found as any).reason])
      ).toEqual([
        ['248', 'Calls a law a disgrace'],
        ['200', 'Unsure: may be about a senator'],
        ['198', 'Calls a law a disgrace'],
        ['150', 'Unsure: may be about a senator'],
        ['148', 'Calls a law a disgrace'],
        ['100', 'Unsure: may be about a senator'],
        ['98', 'Calls a law a disgrace'],
        ['50', 'Unsure: may be about a senator'],
      ]);
      expect(repository.getPerformancePostSources).toHaveBeenCalledWith(
        'org',
        'integration',
        ['248', '200', '198', '150', '148', '100', '98', '50']
      );
    });

    it('says how many posts the model could not read, and fails when it read none', async () => {
      const { service, repository, openai } = createHarness();
      // Oldest first this time: ids 1 to 150, a day apart.
      const oldest = Date.parse('2026-07-01T12:00:00.000Z');
      repository.listPerformancePosts.mockResolvedValue({
        posts: Array.from({ length: 150 }, (_, index) =>
          post(
            String(index + 1),
            new Date(oldest + index * 86_400_000).toISOString(),
            1,
            10
          )
        ),
        total: 150,
      });
      // Three batches of 50: the first fails, the second finds a post and
      // names a number it was never given, the third finds nothing.
      openai.findMatchingPosts
        .mockRejectedValueOnce(new Error('rate limit'))
        .mockResolvedValueOnce([
          { number: 1, reason: 'Fits' },
          { number: 99, reason: 'Not in the batch' },
        ]);

      const partly = await service.getPostsForAgent(
        'org',
        'integration',
        { matching: 'Anything', oldestFirst: true },
        now
      );

      expect(partly).toMatchObject({
        read: 100,
        notRead: 50,
        readOldest: '2026-07-01 Wed 12:00',
        readNewest: '2026-11-27 Fri 12:00',
        found: 1,
        hasMore: false,
      });
      expect(partly.posts.map((found) => found.id)).toEqual(['51']);

      openai.findMatchingPosts.mockRejectedValue(new Error('rate limit'));
      await expect(
        service.getPostsForAgent(
          'org',
          'integration',
          { matching: 'Anything' },
          now
        )
      ).rejects.toThrow('The posts could not be read just now.');
    });

    it('gives back the first 100 posts that fit and says how many fit', async () => {
      const { service, repository, openai } = createHarness();
      repository.listPerformancePosts.mockResolvedValue({
        posts: Array.from({ length: 150 }, (_, index) =>
          post(String(150 - index), '2026-12-01T12:00:00.000Z', 1, 10)
        ),
        total: 150,
      });
      openai.findMatchingPosts.mockImplementation(
        async (_lookFor: string, batch: Array<{ number: number }>) =>
          batch.map(({ number }) => ({ number, reason: 'Fits' }))
      );

      const result = await service.getPostsForAgent(
        'org',
        'integration',
        { matching: 'Anything' },
        now
      );

      expect(result).toMatchObject({ read: 150, notRead: 0, found: 150 });
      expect(result.posts).toHaveLength(100);
      expect(result.posts[0].id).toBe('150');
      expect(result.posts[99].id).toBe('51');
    });

    it('refuses a date or a timezone it can not read, and a channel without collected posts', async () => {
      const { service, manager } = createHarness();

      await expect(
        service.getPostsForAgent('org', 'integration', { from: '2026-02-31' })
      ).rejects.toThrow(BadRequestException);
      await expect(
        service.getPostsForAgent('org', 'integration', {
          timezone: 'Mars/Base',
        })
      ).rejects.toThrow(BadRequestException);
      manager.getPerformanceIntegrations.mockReturnValue([]);
      await expect(
        service.getPostsForAgent('org', 'integration', {})
      ).rejects.toThrow('Performance is unavailable for this channel');
    });
  });

  describe('reports', () => {
    const snapshotAt = new Date('2026-12-21T06:00:00.000Z');

    it('gives a report the same chat thread every time, as a UUID', async () => {
      const harness = createHarness();
      harness.repository.getLatestPerformanceReport.mockResolvedValue({
        id: 'report',
        status: 'READY',
        windowDays: 30,
        model: 'gpt-5.2',
        snapshotAt,
        createdAt: new Date(),
        report: null,
      });

      const first = await harness.service.getReport('org', 'integration', 30);
      const second = await harness.service.getReport('org', 'integration', 30);

      expect(first.report?.threadId).toMatch(
        /^[0-9a-f]{8}-[0-9a-f]{4}-5[0-9a-f]{3}-a[0-9a-f]{3}-[0-9a-f]{12}$/
      );
      expect(second.report?.threadId).toBe(first.report?.threadId);
    });

    it('gives the chat agent what a report is written from, without the documents', async () => {
      const harness = createHarness();
      harness.repository.getLatestPerformanceReport.mockResolvedValue({
        id: 'report',
        status: 'READY',
        windowDays: 30,
        model: 'gpt-5.2',
        snapshotAt,
        createdAt: new Date('2026-12-22T17:21:55.000Z'),
        report: null,
        input: {
          channel: { name: 'Sean', provider: 'x' },
          strategy: {
            id: 'grow_audience',
            version: 1,
            summary: 'Grow the audience.',
            directives: ['Reply first.'],
          },
          channelDocuments: [{ name: 'BRAND.md', content: 'Long text' }],
          timezone: 'America/New_York',
          numbers: { summary: { posts: 2 } },
          posts: [{ id: 'a', likes: 10 }],
        },
      });

      await expect(
        harness.service.getReportForAgent(
          'org',
          'integration',
          30,
          new Date('2026-12-22T17:22:00.000Z')
        )
      ).resolves.toEqual({
        channel: { id: 'integration', name: 'Sean' },
        days: 30,
        status: 'READY',
        report: {
          id: 'report',
          startedAt: '2026-12-22T17:21:55.000Z',
          numbersCollectedAt: '2026-12-21T06:00:00.000Z',
          // The line the agent ends the report with: now, in the user's time.
          writtenLine: 'Written Dec 22, 2026 12:22 PM · gpt-5.2',
        },
        basis: {
          channel: { name: 'Sean', provider: 'x' },
          // Without the directives, which are instructions for other agents.
          strategy: { id: 'grow_audience', summary: 'Grow the audience.' },
          timezone: 'America/New_York',
          numbers: { summary: { posts: 2 } },
          posts: [{ id: 'a', likes: 10 }],
        },
      });
      expect(
        harness.repository.getLatestPerformanceReport
      ).toHaveBeenCalledWith('org', 'integration', 30);
    });

    it('tells the chat agent where a report stands when none is ready', async () => {
      const harness = createHarness();
      harness.repository.getLatestPerformanceReport.mockResolvedValue({
        id: 'report',
        status: 'PENDING',
        windowDays: 30,
        createdAt: new Date(),
      });

      await expect(
        harness.service.getReportForAgent('org', 'integration', 30)
      ).resolves.toMatchObject({
        status: 'PENDING',
        report: null,
        basis: null,
      });

      harness.repository.getLatestPerformanceReport.mockResolvedValue({
        id: 'report',
        status: 'FAILED',
        windowDays: 30,
        createdAt: new Date(),
      });
      await expect(
        harness.service.getReportForAgent('org', 'integration', 30)
      ).resolves.toMatchObject({ status: 'FAILED', report: null });

      harness.repository.getLatestPerformanceReport.mockResolvedValue(null);
      await expect(
        harness.service.getReportForAgent('org', 'integration', 30)
      ).resolves.toMatchObject({ status: 'NONE', report: null });
      await expect(
        harness.service.getReportForAgent('org', 'integration', 45)
      ).rejects.toThrow('Unsupported performance window');
    });

    it('refuses a second report on the same numbers', async () => {
      const harness = createHarness();
      harness.repository.countPerformancePosts.mockResolvedValue(5);
      harness.repository.getSyncState.mockResolvedValue({
        lastSuccessfulSnapshotAt: snapshotAt,
      });
      harness.repository.getLatestPerformanceReport.mockResolvedValue({
        id: 'report',
        status: 'READY',
        snapshotAt,
        createdAt: now,
      });
      await expect(
        harness.service.requestReport(
          'org',
          'user',
          'integration',
          30,
          'UTC',
          now
        )
      ).rejects.toBeInstanceOf(ConflictException);
      expect(harness.repository.createPerformanceReport).not.toHaveBeenCalled();
    });

    it('lets a report written outside the chat be replaced on the same numbers', async () => {
      const harness = createHarness();
      harness.repository.countPerformancePosts.mockResolvedValue(5);
      harness.repository.getSyncState.mockResolvedValue({
        lastSuccessfulSnapshotAt: snapshotAt,
      });
      const old = {
        id: 'old-report',
        status: 'READY',
        windowDays: 30,
        model: 'gpt-5.2',
        snapshotAt,
        createdAt: now,
        report: { headline: 'Post less.' },
      };
      harness.repository.getLatestPerformanceReport.mockResolvedValue(old);
      harness.repository.createPerformanceReport.mockImplementation(
        async (data) => ({
          id: 'new-report',
          createdAt: now,
          report: null,
          error: null,
          ...data,
        })
      );

      // It is not in its chat thread, so the page and the agent see no report.
      await expect(
        harness.service.getReport('org', 'integration', 30)
      ).resolves.toEqual({ report: null });
      await expect(
        harness.service.getReportForAgent('org', 'integration', 30)
      ).resolves.toMatchObject({ status: 'NONE', report: null, basis: null });

      const result = await harness.service.requestReport(
        'org',
        'user',
        'integration',
        30,
        'UTC',
        now
      );
      expect(result.report).toMatchObject({ id: 'new-report', current: true });
    });

    it('refuses a report before any post is collected', async () => {
      const harness = createHarness();
      await expect(
        harness.service.requestReport(
          'org',
          'user',
          'integration',
          30,
          'UTC',
          now
        )
      ).rejects.toBeInstanceOf(BadRequestException);
      expect(harness.repository.createPerformanceReport).not.toHaveBeenCalled();
    });

    it('returns the report already being written', async () => {
      const harness = createHarness();
      harness.repository.countPerformancePosts.mockResolvedValue(5);
      harness.repository.getLatestPerformanceReport.mockResolvedValue({
        id: 'report',
        status: 'PENDING',
        snapshotAt: null,
        createdAt: new Date(now.getTime() - 60_000),
        windowDays: 30,
        model: 'gpt-5.2',
      });
      const result = await harness.service.requestReport(
        'org',
        'user',
        'integration',
        30,
        'UTC',
        now
      );
      expect(result.report.id).toBe('report');
      expect(harness.repository.createPerformanceReport).not.toHaveBeenCalled();
    });

    it('starts a report with its numbers saved, for the chat agent to write', async () => {
      const harness = createHarness();
      harness.repository.countPerformancePosts.mockResolvedValue(5);
      harness.repository.getSyncState.mockResolvedValue({
        lastSuccessfulSnapshotAt: snapshotAt,
      });
      harness.repository.getPerformancePosts.mockResolvedValue([
        post('a', '2026-12-18T15:00:00.000Z', 10, 100),
        post('b', '2026-12-19T15:00:00.000Z', 30, 300),
      ]);
      harness.repository.createPerformanceReport.mockImplementation(
        async (data) => ({
          id: 'new-report',
          createdAt: now,
          report: null,
          error: null,
          ...data,
        })
      );
      const result = await harness.service.requestReport(
        'org',
        'user',
        'integration',
        30,
        'America/New_York',
        now
      );

      expect(harness.repository.createPerformanceReport).toHaveBeenCalledWith({
        organizationId: 'org',
        integrationId: 'integration',
        windowDays: 30,
        status: 'READY',
        model: 'gpt-5.2',
        snapshotAt,
        input: expect.objectContaining({
          channel: { name: 'Sean', provider: 'x' },
          channelDocuments: [],
          windowDays: 30,
          timezone: 'America/New_York',
        }),
        requestedByUserId: 'user',
      });
      const { input } =
        harness.repository.createPerformanceReport.mock.calls[0][0];
      expect(input.strategy.id).toBe('grow_audience');
      expect(input.numbers.summary.posts).toBe(2);
      expect(input.posts.map((item: { id: string }) => item.id)).toEqual([
        'b',
        'a',
      ]);
      // No AI call here: the report is written in the chat. The channel's
      // documents are not given to the chat agent, so they are not read.
      expect(harness.openai.generatePerformanceReport).not.toHaveBeenCalled();
      expect(
        harness.documents.listAttachedDocumentsForIntegration
      ).not.toHaveBeenCalled();
      expect(ioRedis.set).toHaveBeenCalledWith(
        'performance-report-request:org:integration:30',
        '1',
        'EX',
        300,
        'NX'
      );
      expect(result.report).toMatchObject({
        id: 'new-report',
        status: 'READY',
        current: true,
      });
      expect(result.report.threadId).toMatch(/^[0-9a-f-]{36}$/);
    });

    it('still writes a pending report from before the chat wrote them', async () => {
      const harness = createHarness();
      harness.repository.getPerformanceReport.mockResolvedValue({
        id: 'report',
        status: 'PENDING',
        integrationId: 'integration',
        windowDays: 30,
        model: 'gpt-5.2',
        createdAt: new Date(),
      });
      harness.repository.getPerformancePosts.mockResolvedValue([
        post('a', new Date(Date.now() - 3 * 86_400_000).toISOString(), 10, 100),
        post('b', new Date(Date.now() - 2 * 86_400_000).toISOString(), 30, 300),
      ]);
      const written = {
        headline: 'Post less.',
        findings: [],
        changes: [],
        limits: [],
      };
      harness.openai.generatePerformanceReport.mockResolvedValue(written);

      await expect(
        harness.service.generateReport('org', 'report', 'UTC')
      ).resolves.toEqual({ generated: true });

      const [input, model] =
        harness.openai.generatePerformanceReport.mock.calls[0];
      expect(model).toBe('gpt-5.2');
      expect(input.channel).toEqual({ name: 'Sean', provider: 'x' });
      expect(input.strategy.id).toBe('grow_audience');
      expect(input.numbers.summary.posts).toBe(2);
      expect(input.posts.map((item: { id: string }) => item.id)).toEqual([
        'b',
        'a',
      ]);
      expect(harness.repository.completePerformanceReport).toHaveBeenCalledWith(
        'org',
        'report',
        input,
        written
      );
    });

    it('lets only one of two requests made together start a report', async () => {
      const harness = createHarness();
      harness.repository.countPerformancePosts.mockResolvedValue(5);
      (ioRedis.set as jest.Mock).mockResolvedValue(null);
      await expect(
        harness.service.requestReport(
          'org',
          'user',
          'integration',
          30,
          'UTC',
          now
        )
      ).rejects.toBeInstanceOf(HttpException);
      expect(harness.repository.createPerformanceReport).not.toHaveBeenCalled();
    });

    it('closes a request that never finished before starting a new one', async () => {
      const harness = createHarness();
      harness.repository.countPerformancePosts.mockResolvedValue(5);
      harness.repository.getLatestPerformanceReport.mockResolvedValue({
        id: 'stuck',
        status: 'PENDING',
        snapshotAt: null,
        createdAt: new Date(now.getTime() - 16 * 60_000),
      });
      harness.repository.createPerformanceReport.mockResolvedValue({
        id: 'new-report',
        status: 'READY',
        createdAt: now,
        windowDays: 30,
        model: 'gpt-5.2',
        snapshotAt: null,
        report: null,
        error: null,
      });
      await harness.service.requestReport(
        'org',
        'user',
        'integration',
        30,
        'UTC',
        now
      );
      expect(harness.repository.failPerformanceReport).toHaveBeenCalledWith(
        'org',
        'stuck',
        expect.any(String)
      );
      expect(harness.repository.createPerformanceReport).toHaveBeenCalledTimes(
        1
      );
    });

    it('frees the wait when a report can not be started', async () => {
      const harness = createHarness();
      harness.repository.countPerformancePosts.mockResolvedValue(5);
      harness.repository.createPerformanceReport.mockRejectedValue(
        new Error('database is down')
      );
      await expect(
        harness.service.requestReport(
          'org',
          'user',
          'integration',
          30,
          'UTC',
          now
        )
      ).rejects.toThrow('database is down');
      expect(ioRedis.del).toHaveBeenCalledWith(
        'performance-report-request:org:integration:30'
      );
    });

    it('does not write a report twice, or one that waited too long', async () => {
      const harness = createHarness();
      const pending = {
        id: 'report',
        status: 'PENDING',
        integrationId: 'integration',
        windowDays: 30,
        model: 'gpt-5.2',
        createdAt: new Date(),
      };
      harness.repository.getPerformanceReport.mockResolvedValue(pending);
      (ioRedis.set as jest.Mock).mockResolvedValue(null);
      await expect(
        harness.service.generateReport('org', 'report', 'UTC')
      ).resolves.toEqual({ generated: false });

      (ioRedis.set as jest.Mock).mockResolvedValue('OK');
      harness.repository.getPerformanceReport.mockResolvedValue({
        ...pending,
        createdAt: new Date(Date.now() - 16 * 60_000),
      });
      await expect(
        harness.service.generateReport('org', 'report', 'UTC')
      ).resolves.toEqual({ generated: false });
      expect(harness.repository.failPerformanceReport).toHaveBeenCalledWith(
        'org',
        'report',
        expect.any(String)
      );
      expect(harness.openai.generatePerformanceReport).not.toHaveBeenCalled();
    });

    it('stores a failure on the report and does not throw', async () => {
      const harness = createHarness();
      harness.repository.getPerformanceReport.mockResolvedValue({
        id: 'report',
        status: 'PENDING',
        integrationId: 'integration',
        windowDays: 30,
        model: 'gpt-5.2',
        createdAt: new Date(),
      });
      harness.openai.generatePerformanceReport.mockRejectedValue(
        new Error('quota exceeded')
      );

      await expect(
        harness.service.generateReport('org', 'report', 'UTC')
      ).resolves.toEqual({ generated: false });
      // The provider's own words stay in the log, not on the page.
      expect(harness.repository.failPerformanceReport).toHaveBeenCalledWith(
        'org',
        'report',
        'The report could not be written. Try again.'
      );
    });

    it('does nothing for a report that is no longer pending', async () => {
      const harness = createHarness();
      harness.repository.getPerformanceReport.mockResolvedValue({
        id: 'report',
        status: 'READY',
      });
      await expect(
        harness.service.generateReport('org', 'report', 'UTC')
      ).resolves.toEqual({ generated: false });
      expect(harness.openai.generatePerformanceReport).not.toHaveBeenCalled();
    });
  });
});
