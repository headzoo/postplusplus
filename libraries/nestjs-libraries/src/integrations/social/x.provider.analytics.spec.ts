const userTimeline = jest.fn();
const tweets = jest.fn();
const user = jest.fn();

jest.mock('twitter-api-v2', () => ({
  TwitterApi: jest.fn().mockImplementation(() => ({
    v2: { userTimeline, tweets, user },
  })),
}));

import { XProvider } from '@gitroom/nestjs-libraries/integrations/social/x.provider';

describe('XProvider analytics follower totals', () => {
  const snapshotAt = new Date('2026-08-15T12:00:00.000Z');
  const baseRequest = {
    integration: { internalId: '42' },
    accessToken: 'token:secret',
    snapshotAt,
    fromDay: new Date('2026-08-01T00:00:00.000Z'),
    toDay: new Date('2026-08-15T00:00:00.000Z'),
    pageSize: 10,
  } as any;

  beforeEach(() => {
    jest.clearAllMocks();
    userTimeline.mockResolvedValue({
      data: { data: [{ id: 'tweet-1' }] },
      meta: { next_token: 'next-page' },
    });
    tweets.mockResolvedValue({
      data: [
        {
          id: 'tweet-1',
          public_metrics: {
            impression_count: 10,
            like_count: 2,
            bookmark_count: 1,
            quote_count: 0,
            reply_count: 0,
            retweet_count: 0,
          },
        },
      ],
    });
    user.mockResolvedValue({
      data: { public_metrics: { followers_count: 1500 } },
    });
  });

  it('includes follower accountPoints on the first capture page only', async () => {
    const provider = new XProvider();
    const first = await provider.analyticsSnapshot!.capture(baseRequest);
    expect(user).toHaveBeenCalledWith('42', {
      'user.fields': ['public_metrics'],
    });
    expect(first.accountPoints).toEqual([
      {
        metricKey: 'followers',
        label: 'Followers',
        valueMode: 'latest',
        value: 1500,
        day: '2026-08-15',
      },
    ]);
    expect(first.points.length).toBeGreaterThan(0);

    user.mockClear();
    const second = await provider.analyticsSnapshot!.capture({
      ...baseRequest,
      cursor: 'next-page',
    });
    expect(user).not.toHaveBeenCalled();
    expect(second.accountPoints).toBeUndefined();
  });

  it('keeps post metrics when the follower lookup fails', async () => {
    jest.spyOn(console, 'log').mockImplementation(() => undefined);
    user.mockRejectedValue(new Error('rate limited'));
    const page = await new XProvider().analyticsSnapshot!.capture(baseRequest);
    expect(page.accountPoints).toBeUndefined();
    expect(page.points).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          externalPostId: 'tweet-1',
          metricKey: 'like_count',
        }),
      ])
    );
  });

  it('returns facts about each post, read in the same lookup', async () => {
    tweets.mockResolvedValue({
      data: [
        {
          id: 'tweet-1',
          created_at: '2026-08-14T09:30:00.000Z',
          text: 'short text https://t.co/a',
          note_tweet: { text: 'the full long text' },
          attachments: { media_keys: ['m1', 'm2'] },
          referenced_tweets: [{ type: 'quoted', id: 'tweet-0' }],
          entities: {
            urls: [
              { expanded_url: 'https://x.com/other/status/tweet-0' },
              { expanded_url: 'https://pic.x.com/abc', media_key: 'm1' },
            ],
          },
          public_metrics: { like_count: 2 },
        },
        {
          id: 'tweet-2',
          created_at: '2026-08-14T10:00:00.000Z',
          text: 'read this',
          entities: { urls: [{ expanded_url: 'https://example.com/post' }] },
          public_metrics: { like_count: 1 },
        },
        { id: 'tweet-3', text: 'no date', public_metrics: { like_count: 0 } },
      ],
      includes: {
        media: [
          { media_key: 'm1', type: 'photo' },
          { media_key: 'm2', type: 'animated_gif' },
        ],
      },
    });
    const provider = new XProvider();
    expect(provider.analyticsSnapshot!.postFacts).toBe(true);
    // The timeline is asked for without them (see the exclude above).
    expect(provider.analyticsSnapshot!.postFactsLeftOut).toEqual([
      'replies',
      'reposts',
    ]);

    const page = await provider.analyticsSnapshot!.capture({
      ...baseRequest,
      integration: { internalId: '42', profile: 'sean' },
    });

    expect(tweets).toHaveBeenCalledWith(
      ['tweet-1'],
      expect.objectContaining({
        'tweet.fields': expect.arrayContaining([
          'public_metrics',
          'created_at',
          'note_tweet',
          'referenced_tweets',
        ]),
        expansions: ['attachments.media_keys'],
      })
    );
    expect(page.kind === 'post_lifetime' && page.posts).toEqual([
      {
        externalPostId: 'tweet-1',
        publishedAt: '2026-08-14T09:30:00.000Z',
        url: 'https://twitter.com/sean/status/tweet-1',
        content: 'the full long text',
        media: ['image', 'video'],
        quotedExternalPostId: 'tweet-0',
      },
      {
        externalPostId: 'tweet-2',
        publishedAt: '2026-08-14T10:00:00.000Z',
        url: 'https://twitter.com/sean/status/tweet-2',
        content: 'read this',
        hasLink: true,
      },
    ]);
  });
});
