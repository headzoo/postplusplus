jest.mock('@gitroom/nestjs-libraries/integrations/integration.manager', () => ({
  IntegrationManager: class IntegrationManager {},
  socialIntegrationList: [],
}));

jest.mock('@sentry/nestjs', () => ({
  metrics: { count: jest.fn() },
}));

jest.mock('@gitroom/nestjs-libraries/dtos/posts/create.post.dto', () => ({
  CreatePostDto: class CreatePostDto {},
}));

jest.mock('@gitroom/helpers/utils/strip.html.validation', () => ({
  stripHtmlValidation: jest.fn((_: string, content: string) => content),
}));

jest.mock('@gitroom/helpers/utils/count.length', () => ({
  weightedLength: (value: string) => value.length,
}));

jest.mock('nestjs-temporal-core', () => ({
  TemporalService: class TemporalService {},
}));

jest.mock(
  '@gitroom/nestjs-libraries/database/prisma/media/media.service',
  () => ({
    MediaService: class MediaService {},
  })
);

jest.mock('@gitroom/nestjs-libraries/openai/openai.service', () => ({
  OpenaiService: class OpenaiService {},
}));

jest.mock('@gitroom/nestjs-libraries/short-linking/short.link.service', () => ({
  ShortLinkService: class ShortLinkService {},
}));

jest.mock('@gitroom/nestjs-libraries/upload/upload.factory', () => ({
  UploadFactory: { createStorage: () => ({}) },
}));

jest.mock(
  '@gitroom/nestjs-libraries/integrations/refresh.integration.service',
  () => ({
    RefreshIntegrationService: class RefreshIntegrationService {},
  })
);

jest.mock('@gitroom/nestjs-libraries/redis/redis.service', () => ({
  ioRedis: { get: jest.fn(), set: jest.fn() },
}));

import { BadRequestException } from '@nestjs/common';
import { PostsService } from './posts.service';
import { nextRecurrenceDate } from '@gitroom/helpers/utils/recurrence.date';

const createService = ({
  repository,
  integrationManager,
  temporal,
}: {
  repository?: Record<string, jest.Mock>;
  integrationManager?: Record<string, jest.Mock>;
  temporal?: { start: jest.Mock };
}) => {
  const start = temporal?.start || jest.fn().mockResolvedValue(undefined);
  return new PostsService(
    {
      getPipelineQueueItemForGroup: jest.fn().mockResolvedValue(null),
      getPostById: jest.fn(),
      createOrUpdatePost: jest.fn(),
      stopRecurrence: jest.fn().mockResolvedValue({ count: 0 }),
      getPostsByGroup: jest.fn().mockResolvedValue([]),
      getPost: jest.fn(),
      ...repository,
    } as any,
    {
      getSocialIntegration: jest.fn(),
      ...integrationManager,
    } as any,
    {
      getIntegrationById: jest.fn().mockResolvedValue({}),
    } as any,
    {} as any,
    {} as any,
    {} as any,
    {
      client: {
        getRawClient: () => ({
          workflow: { start },
        }),
      },
    } as any,
    {} as any,
    {
      isLikerSyncPausedForIntegration: jest.fn().mockResolvedValue(false),
    } as any,
    {
      prepareLeadCaptureLinks: jest.fn(
        async ({ values }: { values: { content: string }[] }) =>
          values.map(({ content }) => content)
      ),
    } as any,
    {
      detachPublishedQueueItem: jest.fn().mockResolvedValue(null),
    } as any
  );
};

describe('PostsService published post edits', () => {
  it('exposes canEdit from the provider supportsEdit contract', () => {
    const getSocialIntegration = jest.fn().mockReturnValue({
      supportsEdit: () => true,
    });
    const service = createService({
      integrationManager: { getSocialIntegration },
    });

    expect(
      service.publishedPostCanEdit({
        state: 'PUBLISHED',
        publishDate: new Date(),
        releaseId: 'tweet-1',
        integration: { providerIdentifier: 'x' },
      })
    ).toBe(true);
    expect(
      service.publishedPostCanEdit({
        state: 'QUEUE',
        publishDate: new Date(),
        releaseId: 'tweet-1',
        integration: { providerIdentifier: 'x' },
      })
    ).toBe(false);
  });

  it('rejects published updates when the channel cannot edit', async () => {
    const service = createService({
      repository: {
        getPostById: jest.fn().mockResolvedValue({
          id: 'post-1',
          state: 'PUBLISHED',
          publishDate: new Date(),
          releaseId: 'live-1',
          integration: { providerIdentifier: 'linkedin' },
        }),
      },
      integrationManager: {
        getSocialIntegration: jest.fn().mockReturnValue({}),
      },
    });

    await expect(
      service.createPost(
        'org',
        {
          type: 'update',
          date: '2026-08-19T12:00:00',
          shortLink: false,
          tags: [],
          posts: [
            {
              group: 'group-1',
              integration: { id: 'int-1' },
              settings: { __type: 'linkedin' },
              value: [{ id: 'post-1', content: 'Hello', delay: 0, image: [] }],
            },
          ],
        } as any,
        'WEB'
      )
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('starts the post workflow immediately for Post now', async () => {
    const start = jest.fn().mockResolvedValue(undefined);
    const createOrUpdatePost = jest.fn().mockResolvedValue({
      posts: [{ id: 'post-1', state: 'QUEUE' }],
    });
    const service = createService({
      repository: { createOrUpdatePost },
      integrationManager: {
        getSocialIntegration: jest.fn().mockReturnValue({
          stripLinks: () => false,
        }),
      },
      temporal: { start },
    });

    await service.createPost(
      'org',
      {
        type: 'now',
        date: '2026-09-28T12:00:00.000Z',
        shortLink: false,
        tags: [],
        posts: [
          {
            group: 'group-1',
            integration: { id: 'int-1' },
            settings: { __type: 'x' },
            value: [{ id: 'post-1', content: 'Hello', delay: 0, image: [] }],
          },
        ],
      } as any,
      'WEB'
    );

    const [, , date] = createOrUpdatePost.mock.calls[0];
    expect(Date.parse(date)).not.toBeNaN();
    expect(Math.abs(Date.parse(date) - Date.now())).toBeLessThan(5000);
    expect(start).toHaveBeenCalledWith(
      'postWorkflowV110',
      expect.objectContaining({
        workflowId: 'post_post-1',
        args: [
          expect.objectContaining({
            taskQueue: 'x',
            postId: 'post-1',
            organizationId: 'org',
            postNow: true,
          }),
        ],
      })
    );
  });

  it('starts a scheduled post workflow without posting immediately', async () => {
    const start = jest.fn().mockResolvedValue(undefined);
    const service = createService({
      repository: {
        createOrUpdatePost: jest.fn().mockResolvedValue({
          posts: [{ id: 'post-2', state: 'QUEUE' }],
        }),
      },
      integrationManager: {
        getSocialIntegration: jest.fn().mockReturnValue({
          stripLinks: () => false,
        }),
      },
      temporal: { start },
    });

    await service.createPost(
      'org',
      {
        type: 'schedule',
        date: '2026-09-28T18:00:00.000Z',
        shortLink: false,
        tags: [],
        posts: [
          {
            group: 'group-1',
            integration: { id: 'int-1' },
            settings: { __type: 'instagram' },
            value: [{ id: 'post-2', content: 'Hello', delay: 0, image: [] }],
          },
        ],
      } as any,
      'WEB'
    );

    await new Promise((resolve) => setImmediate(resolve));
    expect(start).toHaveBeenCalledWith(
      'postWorkflowV110',
      expect.objectContaining({
        args: [
          expect.objectContaining({
            taskQueue: 'instagram',
            postId: 'post-2',
            postNow: false,
          }),
        ],
      })
    );
  });

  it('starts the edit workflow for a published post that can be edited', async () => {
    const start = jest.fn().mockResolvedValue(undefined);
    const service = createService({
      repository: {
        getPostById: jest.fn().mockResolvedValue({
          id: 'post-1',
          state: 'PUBLISHED',
          publishDate: new Date(),
          releaseId: 'tweet-1',
          integration: { providerIdentifier: 'x' },
        }),
        createOrUpdatePost: jest.fn().mockResolvedValue({
          posts: [{ id: 'post-1', state: 'PUBLISHED' }],
        }),
      },
      integrationManager: {
        getSocialIntegration: jest.fn().mockReturnValue({
          supportsEdit: () => true,
          stripLinks: () => false,
        }),
      },
      temporal: { start },
    });

    await service.createPost(
      'org',
      {
        type: 'update',
        date: '2026-08-19T12:00:00',
        shortLink: false,
        tags: [],
        posts: [
          {
            group: 'group-1',
            integration: { id: 'int-1' },
            settings: { __type: 'x' },
            value: [{ id: 'post-1', content: 'Hello', delay: 0, image: [] }],
          },
        ],
      } as any,
      'WEB'
    );

    await new Promise((resolve) => setImmediate(resolve));
    expect(start).toHaveBeenCalledWith(
      'postEditWorkflowV1',
      expect.objectContaining({
        workflowId: 'post_edit_post-1',
        args: [
          expect.objectContaining({
            taskQueue: 'x',
            postId: 'post-1',
            organizationId: 'org',
          }),
        ],
      })
    );
  });

  it('detaches a published Pipeline queue item after a confirmed republish', async () => {
    const detachPublishedQueueItem = jest.fn().mockResolvedValue({
      id: 'pipeline-item',
      status: 'REMOVED',
    });
    const start = jest.fn().mockResolvedValue(undefined);
    const service = new PostsService(
      {
        getPipelineQueueItemForGroup: jest.fn().mockResolvedValue({
          pipelineQueueItem: {
            id: 'pipeline-item',
            status: 'PUBLISHED',
            deletedAt: null,
          },
        }),
        getPostById: jest.fn().mockResolvedValue({
          id: 'post-1',
          state: 'PUBLISHED',
          publishDate: new Date('2026-08-01T12:00:00.000Z'),
          releaseId: 'live-1',
          integration: { providerIdentifier: 'x' },
        }),
        createOrUpdatePost: jest.fn().mockResolvedValue({
          posts: [{ id: 'post-2', state: 'QUEUE' }],
        }),
      } as any,
      {
        getSocialIntegration: jest.fn().mockReturnValue({
          stripLinks: () => false,
        }),
      } as any,
      {
        getIntegrationById: jest.fn().mockResolvedValue({}),
      } as any,
      {} as any,
      {} as any,
      {} as any,
      {
        client: {
          getRawClient: () => ({
            workflow: { start },
          }),
        },
      } as any,
      {} as any,
      {
        isLikerSyncPausedForIntegration: jest.fn().mockResolvedValue(false),
      } as any,
      {
        prepareLeadCaptureLinks: jest.fn(
          async ({ values }: { values: { content: string }[] }) =>
            values.map(({ content }) => content)
        ),
      } as any,
      { detachPublishedQueueItem } as any
    );

    await service.createPost(
      'org',
      {
        type: 'schedule',
        date: '2026-08-20T12:00:00',
        shortLink: false,
        republish: true,
        tags: [],
        posts: [
          {
            group: 'group-1',
            integration: { id: 'int-1' },
            settings: { __type: 'x' },
            value: [
              { id: 'post-1', content: 'Hello again', delay: 0, image: [] },
            ],
          },
        ],
      } as any,
      'WEB'
    );

    expect(detachPublishedQueueItem).toHaveBeenCalledWith(
      'org',
      'pipeline-item'
    );
  });

  it('keeps a Pipeline repeat interval on the queue item instead of the posts', async () => {
    const createOrUpdatePost = jest.fn().mockResolvedValue({
      posts: [{ id: 'post-1', state: 'DRAFT' }],
    });
    const setQueueItemInterval = jest.fn().mockResolvedValue({});
    const stopRepeating = jest.fn().mockResolvedValue({});
    const service = new PostsService(
      {
        getPipelineQueueItemForGroup: jest.fn().mockResolvedValue({
          pipelineQueueItem: {
            id: 'pipeline-item',
            status: 'RECURRING',
            deletedAt: null,
          },
        }),
        getPostById: jest.fn(),
        createOrUpdatePost,
      } as any,
      {
        getSocialIntegration: jest.fn().mockReturnValue({
          stripLinks: () => false,
        }),
      } as any,
      {
        getIntegrationById: jest.fn().mockResolvedValue({}),
      } as any,
      {} as any,
      {} as any,
      {} as any,
      {
        client: {
          getRawClient: () => ({
            workflow: { start: jest.fn().mockResolvedValue(undefined) },
          }),
        },
      } as any,
      {} as any,
      {
        isLikerSyncPausedForIntegration: jest.fn().mockResolvedValue(false),
      } as any,
      {
        prepareLeadCaptureLinks: jest.fn(
          async ({ values }: { values: { content: string }[] }) =>
            values.map(({ content }) => content)
        ),
      } as any,
      { setQueueItemInterval, stopRepeating } as any
    );
    const body = {
      type: 'draft',
      date: '2026-08-20T12:00:00',
      shortLink: false,
      tags: [],
      posts: [
        {
          group: 'group-1',
          integration: { id: 'int-1' },
          settings: { __type: 'x' },
          value: [{ id: 'post-1', content: 'Edited', delay: 0, image: [] }],
        },
      ],
    };

    await service.createPost('org', { ...body, inter: 14 } as any, 'WEB');

    expect(createOrUpdatePost.mock.calls[0][6]).toBeUndefined();
    expect(createOrUpdatePost.mock.calls[0][8]).toBe('pipeline-item');
    expect(setQueueItemInterval).toHaveBeenCalledWith(
      'org',
      'pipeline-item',
      14
    );

    await service.createPost('org', { ...body, inter: 0 } as any, 'WEB');
    await service.createPost('org', body as any, 'WEB');
    expect(setQueueItemInterval).toHaveBeenCalledTimes(1);
    expect(stopRepeating).not.toHaveBeenCalled();

    await expect(
      service.createPost('org', { ...body, type: 'now' } as any, 'WEB')
    ).rejects.toThrow('A waiting Pipeline repeat cannot be scheduled manually');
    await expect(
      service.createPost('org', { ...body, inter: -3 } as any, 'WEB')
    ).rejects.toThrow('Pipeline repeat interval');
  });

  const utcStamp = (date: Date) => date.toISOString().slice(0, 19);

  it('updates a future occurrence without editing or republishing the post that already went out', async () => {
    const anchor = new Date(Date.now() - 3 * 24 * 60 * 60 * 1000);
    const next = nextRecurrenceDate(anchor, 7);
    const start = jest.fn().mockResolvedValue(undefined);
    const stopRecurrence = jest.fn().mockResolvedValue({ count: 1 });
    const createOrUpdatePost = jest
      .fn()
      .mockImplementation(async (_state, _org, _date, body) => ({
        posts: [{ id: body.value[0].id, state: 'QUEUE' }],
      }));
    const service = createService({
      repository: {
        getPostById: jest.fn().mockResolvedValue({
          id: 'post-1',
          state: 'PUBLISHED',
          publishDate: anchor,
          intervalInDays: 7,
          deletedAt: null,
          integration: { providerIdentifier: 'linkedin' },
        }),
        createOrUpdatePost,
        stopRecurrence,
      },
      integrationManager: {
        getSocialIntegration: jest.fn().mockReturnValue({
          stripLinks: () => false,
        }),
      },
      temporal: { start },
    });

    await service.createPost(
      'org',
      {
        type: 'schedule',
        date: utcStamp(next),
        shortLink: false,
        inter: 7,
        futureRecurrence: true,
        tags: [],
        posts: [
          {
            group: 'group-1',
            integration: { id: 'int-1' },
            settings: { __type: 'linkedin' },
            value: [{ id: 'post-1', content: 'Updated', delay: 0, image: [] }],
          },
        ],
      } as any,
      'WEB'
    );

    const saved = createOrUpdatePost.mock.calls[0];
    expect(saved[0]).toBe('schedule');
    expect(saved[2]).toBe(utcStamp(next));
    expect(saved[3].group).not.toBe('group-1');
    expect(saved[3].value[0].id).not.toBe('post-1');
    expect(saved[3].value[0].content).toBe('Updated');
    expect(stopRecurrence).toHaveBeenCalledWith('org', ['post-1']);
    await new Promise((resolve) => setImmediate(resolve));
    expect(start).toHaveBeenCalledWith(
      'postWorkflowV110',
      expect.objectContaining({
        args: [
          expect.objectContaining({
            postId: saved[3].value[0].id,
            postNow: false,
          }),
        ],
      })
    );
    expect(start).not.toHaveBeenCalledWith(
      'postEditWorkflowV1',
      expect.anything()
    );
  });

  it('splits a published recurring series when the next occurrence moves', async () => {
    const anchor = new Date('2026-01-01T10:00:00.000Z');
    const movedTo = utcStamp(new Date(Date.now() + 40 * 24 * 60 * 60 * 1000));
    const start = jest.fn().mockResolvedValue(undefined);
    const stopRecurrence = jest.fn().mockResolvedValue({ count: 1 });
    const createOrUpdatePost = jest
      .fn()
      .mockImplementation(async (_state, _org, _date, body) => ({
        posts: [{ id: body.value[0].id, state: 'QUEUE' }],
      }));
    const service = createService({
      repository: {
        getPostById: jest.fn().mockResolvedValue({
          id: 'post-1',
          state: 'PUBLISHED',
          publishDate: anchor,
          intervalInDays: 7,
          deletedAt: null,
          integration: { providerIdentifier: 'x' },
        }),
        createOrUpdatePost,
        stopRecurrence,
      },
      integrationManager: {
        getSocialIntegration: jest.fn().mockReturnValue({
          supportsEdit: () => false,
          stripLinks: () => false,
        }),
      },
      temporal: { start },
    });

    await service.createPost(
      'org',
      {
        type: 'schedule',
        date: movedTo,
        shortLink: false,
        inter: 14,
        futureRecurrence: true,
        tags: [],
        posts: [
          {
            group: 'group-1',
            integration: { id: 'int-1' },
            settings: { __type: 'x' },
            value: [{ id: 'post-1', content: 'Next', delay: 0, image: [] }],
          },
        ],
      } as any,
      'WEB'
    );

    const saved = createOrUpdatePost.mock.calls[0];
    expect(saved[0]).toBe('schedule');
    expect(saved[2]).toBe(movedTo);
    expect(saved[3].group).not.toBe('group-1');
    expect(saved[3].value[0].id).not.toBe('post-1');
    expect(saved[3].value[0].content).toBe('Next');
    expect(stopRecurrence).toHaveBeenCalledWith('org', ['post-1']);
    await new Promise((resolve) => setImmediate(resolve));
    expect(start).toHaveBeenCalledWith(
      'postWorkflowV110',
      expect.objectContaining({
        args: [
          expect.objectContaining({
            postId: saved[3].value[0].id,
            postNow: false,
          }),
        ],
      })
    );
    expect(start).not.toHaveBeenCalledWith(
      'postEditWorkflowV1',
      expect.anything()
    );
  });

  it('rejects a future-occurrence edit of a post that is not a published series', async () => {
    const service = createService({
      repository: {
        getPostById: jest.fn().mockResolvedValue({
          id: 'post-1',
          state: 'PUBLISHED',
          publishDate: new Date(),
          intervalInDays: null,
          deletedAt: null,
          integration: { providerIdentifier: 'x' },
        }),
      },
    });

    await expect(
      service.createPost(
        'org',
        {
          type: 'schedule',
          date: '2026-12-01T15:00:00',
          shortLink: false,
          futureRecurrence: true,
          tags: [],
          posts: [
            {
              group: 'group-1',
              integration: { id: 'int-1' },
              settings: { __type: 'x' },
              value: [{ id: 'post-1', content: 'Next', delay: 0, image: [] }],
            },
          ],
        } as any,
        'WEB'
      )
    ).rejects.toBeInstanceOf(BadRequestException);
  });
});
