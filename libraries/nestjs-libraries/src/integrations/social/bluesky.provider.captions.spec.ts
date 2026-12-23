/**
 * @jest-environment node
 */

const getJobStatus = jest.fn();
jest.mock('@atproto/api', () => ({
  ...jest.requireActual('@atproto/api'),
  AtpAgent: class AtpAgent {
    app = { bsky: { video: { getJobStatus } } };
  },
  RichText: class RichText {
    text: string;
    facets = [];
    constructor({ text }: { text: string }) {
      this.text = text;
    }
    detectFacets = jest.fn();
  },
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

import { BlueskyProvider } from './bluesky.provider';

describe('BlueskyProvider video captions', () => {
  const integration = { id: 'integration', internalId: 'did:plc:me' } as any;
  const captions = { path: 'https://cdn.example.com/a.vtt', language: 'en' };
  const agent = { uploadBlob: jest.fn(), post: jest.fn() };

  const publish = async (media: Record<string, unknown>) => {
    const provider = new BlueskyProvider();
    (provider as any).getAgent = jest.fn().mockResolvedValue(agent);
    return provider.finalizePost(
      'token',
      {
        jobId: 'job',
        message: 'Watch this',
        media: [{ path: 'https://cdn.example.com/a.mp4', ...media }],
        attempting: true,
        confirmed: true,
      },
      integration
    );
  };

  beforeEach(() => {
    jest.clearAllMocks();
    jest.spyOn(console, 'error').mockImplementation(() => undefined);
    getJobStatus.mockResolvedValue({
      data: { jobStatus: { state: 'JOB_STATE_COMPLETED', blob: 'video-blob' } },
    });
    agent.uploadBlob.mockResolvedValue({ data: { blob: 'captions-blob' } });
    agent.post.mockResolvedValue({ uri: 'at://did:plc:me/post/abc' });
    get.mockResolvedValue({
      data: Buffer.from('WEBVTT\n\n00:00.000 --> 00:01.000\nHello\n'),
    });
  });

  afterEach(() => jest.restoreAllMocks());

  it('publishes the video with its alt text and captions', async () => {
    const result = await publish({ alt: 'A family', captions });

    expect(agent.uploadBlob).toHaveBeenCalledWith(expect.any(Buffer), {
      encoding: 'text/vtt',
    });
    expect(agent.post.mock.calls[0][0].embed).toEqual({
      $type: 'app.bsky.embed.video',
      video: 'video-blob',
      alt: 'A family',
      captions: [{ lang: 'en', file: 'captions-blob' }],
    });
    expect(result).toEqual(expect.objectContaining({ status: 'completed' }));
    expect(result).not.toHaveProperty('warning');
  });

  it('publishes without captions and warns when they fail', async () => {
    agent.uploadBlob.mockRejectedValue(new Error('Blob refused'));

    const result = await publish({ captions });

    expect(agent.post).toHaveBeenCalledTimes(1);
    expect(agent.post.mock.calls[0][0].embed).toEqual({
      $type: 'app.bsky.embed.video',
      video: 'video-blob',
    });
    expect(result).toEqual(
      expect.objectContaining({
        status: 'completed',
        warning: expect.stringContaining('without captions: Blob refused'),
      })
    );
  });
});
