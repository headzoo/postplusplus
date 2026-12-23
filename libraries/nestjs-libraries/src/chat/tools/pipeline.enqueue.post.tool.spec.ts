jest.mock(
  '@gitroom/nestjs-libraries/database/prisma/pipelines/pipeline.service',
  () => ({ PipelineService: class PipelineService {} })
);
jest.mock(
  '@gitroom/nestjs-libraries/database/prisma/posts/posts.service',
  () => ({ PostsService: class PostsService {} })
);
jest.mock(
  '@gitroom/nestjs-libraries/database/prisma/integrations/integration.service',
  () => ({ IntegrationService: class IntegrationService {} })
);

import { PipelineEnqueuePostTool } from '@gitroom/nestjs-libraries/chat/tools/pipeline.enqueue.post.tool';

describe('enqueuePipelinePost attachments', () => {
  const url = 'https://cdn.example.com/video.mp4';
  const captions = { path: 'https://cdn.example.com/a.vtt', language: 'en' };

  const run = async (attachments: unknown[]) => {
    const requestContext = new Map<string, string>();
    const enqueue = jest.fn().mockResolvedValue({ id: 'item', group: 'group' });
    const tool = new PipelineEnqueuePostTool(
      {
        getPipeline: jest.fn().mockResolvedValue({ channels: [{ id: 'x-1' }] }),
        enqueue,
      } as any,
      {
        validatePosts: jest
          .fn()
          .mockResolvedValue([{ valid: true, errors: true }]),
      } as any,
      {
        getIntegrationById: jest
          .fn()
          .mockResolvedValue({ id: 'x-1', providerIdentifier: 'x' }),
      } as any
    ).run();
    const result = await tool.execute!(
      {
        pipelineId: 'pipeline',
        shortLink: false,
        channelPosts: [
          {
            integrationId: 'x-1',
            isPremium: false,
            settings: [],
            postsAndComments: [{ content: '<p>Hi</p>', attachments }],
          },
        ],
      } as any,
      {
        requestContext: {
          get: (key: string) => requestContext.get(key),
          set: (key: string, value: string) => requestContext.set(key, value),
        },
        mcp: { extra: { authInfo: { id: 'org-1' } } },
      } as any
    );
    return { result, enqueue };
  };

  it('keeps plain URLs working and carries alt text and captions', async () => {
    const { result, enqueue } = await run([
      url,
      { url, alt: 'A family', captions },
    ]);

    expect(result).toEqual({ output: { queueItemId: 'item', group: 'group' } });
    expect(enqueue.mock.calls[0][0]).toBe('org-1');
    expect(enqueue.mock.calls[0][1].post.posts[0].value[0].image).toEqual([
      { id: expect.any(String), path: url },
      { id: expect.any(String), path: url, alt: 'A family', captions },
    ]);
  });

  it('rejects captions that are not a .vtt file', async () => {
    const { enqueue } = await run([
      { url, captions: { ...captions, path: 'https://cdn.example.com/a.srt' } },
    ]);

    expect(enqueue).not.toHaveBeenCalled();
  });
});
