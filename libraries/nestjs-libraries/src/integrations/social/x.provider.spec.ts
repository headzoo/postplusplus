jest.mock('@gitroom/helpers/utils/read.or.fetch', () => ({
  readOrFetch: jest.fn(),
}));

const get = jest.fn();
jest.mock(
  '@gitroom/nestjs-libraries/dtos/webhooks/ssrf.safe.dispatcher',
  () => ({
    ...jest.requireActual(
      '@gitroom/nestjs-libraries/dtos/webhooks/ssrf.safe.dispatcher'
    ),
    getSsrfSafeAxios: () => ({ get }),
  })
);

import sharp from 'sharp';
import { readOrFetch } from '@gitroom/helpers/utils/read.or.fetch';
import { XProvider } from './x.provider';

describe('XProvider quote post references', () => {
  const integration = {
    id: 'integration-1',
    profile: 'postplusplus',
  } as any;

  it('carries a root quote reference through pending publication and sends it to X', async () => {
    const provider = new XProvider();
    (provider as any).getClient = jest.fn().mockResolvedValue({});
    (provider as any).uploadMediaEntries = jest.fn().mockResolvedValue({
      media: { root: [] },
      processingIds: [],
      captions: [],
    });

    const [pending] = await provider.postPending(
      'user',
      'token:secret',
      [
        {
          id: 'root',
          message: 'A quoted status',
          settings: { post_type: 'post' },
          reference: {
            type: 'quote',
            providerIdentifier: 'x',
            externalId: '123456789',
          },
        },
      ],
      integration
    );

    expect(pending.pendingData.quoteTweetId).toBe('123456789');

    const fetch = jest.fn().mockResolvedValue({
      json: jest.fn().mockResolvedValue({ data: { id: 'new-tweet' } }),
    });
    (provider as any).fetch = fetch;

    await provider.finalizePost(
      'token:secret',
      {
        ...pending.pendingData,
        attempting: true,
        confirmed: true,
      },
      integration
    );

    expect(JSON.parse(fetch.mock.calls[0][1].body)).toEqual(
      expect.objectContaining({ quote_tweet_id: '123456789' })
    );
  });

  it('rejects quote references for X articles and threads', () => {
    const provider = new XProvider();
    const reference = {
      type: 'quote' as const,
      providerIdentifier: 'x',
      externalId: '123456789',
    };

    expect(
      provider.validatePostReference(reference, {
        settings: { post_type: 'article' },
        value: [{ reference }],
      })
    ).toBe('X articles cannot quote a post');
    expect(
      provider.validatePostReference(reference, {
        settings: {},
        value: [{ reference }, {}],
      })
    ).toBe('X quote posts cannot be part of a thread');
  });

  it('uses the underlying repost target and disables self reposts', () => {
    const provider = new XProvider();
    const postSnapshot = {
      externalId: 'repost-status',
      url: 'https://x.com/actor/status/repost-status',
      content: 'Reposted',
      publishedAt: '2026-08-28T12:00:00.000Z',
      author: { externalId: 'actor' },
      repostedPost: {
        externalId: 'original-status',
        url: 'https://x.com/channel/status/original-status',
        content: 'Original',
        publishedAt: '2026-08-28T11:00:00.000Z',
        author: { externalId: 'channel-account' },
      },
      version: 1,
      completeness: 'complete' as const,
    };

    expect(
      provider.conversations.eligibility({
        integration: { internalId: 'channel-account' } as any,
        event: { kind: 'repost' },
        postSnapshot,
      })
    ).toEqual(
      expect.objectContaining({
        canRepost: false,
        repostReason: 'You cannot repost your own post',
        canQuote: true,
      })
    );

    expect(
      provider.conversations.eligibility({
        integration: { internalId: 'another-account' } as any,
        event: { kind: 'repost' },
        postSnapshot,
      })
    ).toEqual(
      expect.objectContaining({
        canRepost: true,
        repostExternalId: 'original-status',
        canQuote: true,
      })
    );
  });

  it('only derives hydration identities for plain mentions', () => {
    const provider = new XProvider();

    expect(
      provider.conversations.getHydrationSourceExternalId({
        kind: 'mention',
        relatedObjectId: 'source-status',
      })
    ).toBe('source-status');
    expect(
      provider.conversations.getHydrationSourceExternalId({
        kind: 'mention',
        relatedObjectId: 'quoted-status',
        metadata: { referenceType: 'quote' },
      })
    ).toBeUndefined();
    expect(
      provider.conversations.getHydrationSourceExternalId({
        kind: 'repost',
        relatedObjectId: 'original-status',
      })
    ).toBeUndefined();
  });
});

describe('XProvider captions and alt text', () => {
  const integration = { id: 'integration-1', profile: 'postplusplus' } as any;
  const captions = { path: 'https://cdn.example.com/a.vtt', language: 'en' };

  const setup = () => {
    const client = {
      v2: {
        get: jest.fn(),
        post: jest.fn().mockResolvedValue({}),
        uploadMedia: jest.fn().mockResolvedValue('uploaded-1'),
        createMediaMetadata: jest.fn().mockResolvedValue({}),
      },
    };
    const provider = new XProvider();
    (provider as any).getClient = jest.fn().mockResolvedValue(client);
    (provider as any).uploadVideoInChunks = jest
      .fn()
      .mockResolvedValue({ mediaId: 'video-1', processing: true });
    (provider as any).fetch = jest.fn().mockResolvedValue({
      json: jest.fn().mockResolvedValue({ data: { id: 'new-tweet' } }),
    });
    return { client, provider };
  };

  const start = async (provider: XProvider, media: any[]) =>
    (
      await provider.postPending(
        'user',
        'token:secret',
        [{ id: 'root', message: 'Watch this', settings: {}, media }] as any,
        integration
      )
    )[0].pendingData;

  beforeEach(() => {
    jest.spyOn(console, 'error').mockImplementation(() => undefined);
    get.mockResolvedValue({
      data: Buffer.from('WEBVTT\n\n00:00.000 --> 00:01.000\nHello\n'),
    });
  });

  afterEach(() => jest.restoreAllMocks());

  it('adds the captions once, only after the video is processed', async () => {
    const { client, provider } = setup();
    const pendingData = await start(provider, [
      { path: 'https://cdn.example.com/a.mp4', alt: 'A family', captions },
    ]);
    expect(client.v2.createMediaMetadata).not.toHaveBeenCalled();

    client.v2.get.mockResolvedValueOnce({
      data: { processing_info: { state: 'in_progress' } },
    });
    const waiting = await provider.checkPostStatus(
      'token:secret',
      pendingData,
      integration
    );
    expect(waiting.status).toBe('pending');
    expect(client.v2.uploadMedia).not.toHaveBeenCalled();

    client.v2.get.mockResolvedValue({
      data: { processing_info: { state: 'succeeded' } },
    });
    const ready = (await provider.checkPostStatus(
      'token:secret',
      (waiting as any).pendingData,
      integration
    )) as any;

    expect(ready.status).toBe('ready');
    expect(client.v2.uploadMedia.mock.calls[0][0].toString()).toBe(
      '1\n00:00:00,000 --> 00:00:01,000\nHello\n'
    );
    expect(client.v2.uploadMedia.mock.calls[0][1]).toEqual({
      media_type: 'text/srt',
      media_category: 'subtitles',
    });
    expect(client.v2.post).toHaveBeenCalledWith('media/subtitles', {
      id: 'video-1',
      media_category: 'TweetVideo',
      subtitles: {
        id: 'uploaded-1',
        language_code: 'EN',
        display_name: 'English',
      },
    });

    await provider.checkPostStatus(
      'token:secret',
      ready.pendingData,
      integration
    );
    expect(client.v2.uploadMedia).toHaveBeenCalledTimes(1);
  });

  it('publishes without captions and warns when X refuses them', async () => {
    const { client, provider } = setup();
    const pendingData = await start(provider, [
      { path: 'https://cdn.example.com/a.mp4', captions },
    ]);
    client.v2.get.mockResolvedValue({ data: {} });
    client.v2.post.mockRejectedValue(new Error('Subtitles refused'));

    const ready = (await provider.checkPostStatus(
      'token:secret',
      pendingData,
      integration
    )) as any;
    const result = await provider.finalizePost(
      'token:secret',
      { ...ready.pendingData, attempting: true, confirmed: true },
      integration
    );

    expect(result).toEqual(
      expect.objectContaining({
        status: 'completed',
        postId: 'new-tweet',
        warning: expect.stringContaining('without captions: Subtitles refused'),
      })
    );
  });

  it('passes the warning on for a reply in a thread', async () => {
    const { client, provider } = setup();
    client.v2.get.mockResolvedValue({ data: {} });
    client.v2.post.mockRejectedValue(new Error('Subtitles refused'));

    const [reply] = await provider.comment(
      'user',
      'post-1',
      undefined,
      'token:secret',
      [
        {
          id: 'reply',
          message: 'And this',
          settings: {},
          media: [{ path: 'https://cdn.example.com/a.mp4', captions }],
        },
      ] as any,
      integration
    );

    expect(reply).toEqual(
      expect.objectContaining({
        postId: 'new-tweet',
        warning: expect.stringContaining('Subtitles refused'),
      })
    );
  });

  it('sends the alt text of images', async () => {
    const { client, provider } = setup();
    (readOrFetch as jest.Mock).mockResolvedValue(
      await sharp({
        create: { width: 2, height: 2, channels: 3, background: '#fff' },
      })
        .png()
        .toBuffer()
    );

    const pendingData = await start(provider, [
      { path: 'https://cdn.example.com/a.png', alt: 'A chicken' },
    ]);

    expect(pendingData.mediaIds).toEqual(['uploaded-1']);
    expect(client.v2.createMediaMetadata).toHaveBeenCalledWith('uploaded-1', {
      alt_text: { text: 'A chicken' },
    });
  });
});
