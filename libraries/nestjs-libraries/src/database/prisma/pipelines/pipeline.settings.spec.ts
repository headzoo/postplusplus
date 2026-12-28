import { BadRequestException } from '@nestjs/common';

jest.mock(
  '@gitroom/nestjs-libraries/database/prisma/posts/posts.service',
  () => ({ PostsService: class PostsService {} })
);
jest.mock('@gitroom/nestjs-libraries/dtos/posts/create.post.dto', () => ({
  CreatePostDto: class CreatePostDto {},
}));
jest.mock('@gitroom/nestjs-libraries/integrations/integration.manager', () => ({
  socialIntegrationList: [
    { identifier: 'x' },
    { identifier: 'discord', pipelineSettingKeys: ['channel'] },
  ],
}));

import { PipelineManager } from './pipeline.manager';
import { PipelineRepository } from './pipeline.repository';
import { PipelineService } from './pipeline.service';

const channel = (id: string) => JSON.stringify({ channel: id });

const repositoryWith = (tx: any) =>
  new PipelineRepository(
    { model: {} } as any,
    { model: {} } as any,
    { model: {} } as any,
    { model: {} } as any,
    { model: {} } as any,
    { model: {} } as any,
    { model: { $transaction: (callback: any) => callback(tx) } } as any
  );

const body = (settings?: Record<string, any>) => ({
  name: 'Pipeline',
  timezone: 'UTC',
  integrations: [{ id: 'x' }, { id: 'discord', settings }],
});

describe('Pipeline channel settings', () => {
  describe('saving', () => {
    const owned = [
      { id: 'x', name: 'Cooper', providerIdentifier: 'x' },
      { id: 'discord', name: 'Splat Labs', providerIdentifier: 'discord' },
    ];

    it('asks for the settings a channel needs', async () => {
      const repository = {
        getOwnedIntegrations: jest.fn().mockResolvedValue(owned),
        createPipeline: jest.fn(),
      };
      const service = new PipelineService(
        repository as any,
        {} as any,
        {} as any
      );

      await expect(
        service.createPipeline('org', body({ channel: '' }))
      ).rejects.toThrow(
        new BadRequestException(
          'Splat Labs: choose a channel for this Pipeline'
        )
      );
      expect(repository.createPipeline).not.toHaveBeenCalled();
    });

    it('keeps only the settings a channel has', async () => {
      const repository = {
        getOwnedIntegrations: jest.fn().mockResolvedValue(owned),
        createPipeline: jest.fn(),
      };
      const service = new PipelineService(
        repository as any,
        {} as any,
        {} as any
      );

      await service.createPipeline('org', {
        ...body({ channel: 'general', other: 'value' }),
      });

      expect(repository.createPipeline).toHaveBeenCalledWith(
        'org',
        expect.objectContaining({
          integrations: [
            { id: 'x' },
            { id: 'discord', settings: { channel: 'general' } },
          ],
        })
      );
    });
  });

  it('gives them to queued posts copied to an added channel', async () => {
    const create = jest.fn().mockResolvedValue({ id: 'copy' });
    const update = jest.fn().mockResolvedValue({ id: 'pipeline' });
    const repository = repositoryWith({
      pipeline: {
        findFirst: jest.fn().mockResolvedValue({
          id: 'pipeline',
          integrations: [{ integrationId: 'x', settings: null }],
        }),
        update,
      },
      integration: {
        findMany: jest
          .fn()
          .mockResolvedValue([
            { id: 'discord', providerIdentifier: 'discord' },
          ]),
      },
      pipelineQueueItem: {
        findMany: jest.fn().mockResolvedValue([
          {
            id: 'item',
            posts: [
              { id: 'root', integrationId: 'x', state: 'DRAFT', tags: [] },
            ],
          },
        ]),
      },
      post: { create },
    });

    await repository.updatePipeline(
      'org',
      'pipeline',
      body({ channel: 'general' })
    );

    expect(JSON.parse(create.mock.calls[0][0].data.settings)).toEqual({
      __type: 'discord',
      channel: 'general',
    });
    expect(update.mock.calls[0][0].data.integrations.create).toEqual([
      { integrationId: 'x' },
      { integrationId: 'discord', settings: channel('general') },
    ]);
  });

  it('moves waiting posts when the setting changes, but not a post with its own', async () => {
    const update = jest.fn();
    const repository = repositoryWith({
      pipeline: {
        findFirst: jest.fn().mockResolvedValue({
          id: 'pipeline',
          integrations: [
            { integrationId: 'x', settings: null },
            { integrationId: 'discord', settings: channel('general') },
          ],
        }),
        update: jest.fn().mockResolvedValue({ id: 'pipeline' }),
      },
      post: {
        findMany: jest.fn().mockResolvedValue([
          { id: 'default', settings: channel('general') },
          { id: 'none', settings: null },
          { id: 'own', settings: channel('help') },
        ]),
        update,
      },
    });

    await repository.updatePipeline(
      'org',
      'pipeline',
      body({ channel: 'news' })
    );

    expect(
      update.mock.calls.map(([{ where, data }]) => [where.id, data.settings])
    ).toEqual([
      ['default', channel('news')],
      ['none', channel('news')],
      ['own', channel('help')],
    ]);
  });

  it('gives a moved item the settings of its new Pipeline', async () => {
    const update = jest.fn();
    const repository = repositoryWith({
      pipeline: {
        findFirst: jest.fn().mockResolvedValue({
          id: 'destination',
          integrations: [
            { integrationId: 'discord', settings: channel('script') },
          ],
        }),
      },
      pipelineQueueItem: {
        findFirst: jest
          .fn()
          .mockResolvedValueOnce({
            id: 'item',
            pipeline: {
              integrations: [
                { integrationId: 'discord', settings: channel('general') },
              ],
            },
            posts: [{ integrationId: 'discord' }],
            skippedIntegrations: [],
          })
          .mockResolvedValue(null),
        findMany: jest.fn().mockResolvedValue([]),
        update: jest.fn().mockResolvedValue({ id: 'item' }),
      },
      post: {
        findMany: jest
          .fn()
          .mockResolvedValue([{ id: 'post', settings: channel('general') }]),
        update,
      },
    });

    await repository.moveItem('org', 'item', 'destination');

    expect(update).toHaveBeenCalledWith({
      where: { id: 'post' },
      data: { settings: channel('script') },
    });
  });

  it('fills them into a new post, unless the post has its own', async () => {
    const posts = {
      validatePosts: jest.fn().mockResolvedValue([]),
      mapTypeToPost: jest.fn(async (draft: any) => draft),
      createPost: jest.fn(),
    };
    const manager = new PipelineManager(
      {
        getPipeline: jest.fn().mockResolvedValue({
          id: 'pipeline',
          integrations: [
            { integrationId: 'discord', settings: channel('general') },
          ],
        }),
        publishQueueItem: jest.fn().mockResolvedValue({ id: 'item' }),
      } as any,
      posts as any
    );
    const enqueue = (settings?: Record<string, any>) =>
      manager.enqueue('org', {
        pipelineId: 'pipeline',
        post: {
          posts: [{ integration: { id: 'discord' }, settings, value: [] }],
        },
      } as any);

    await enqueue();
    await enqueue({ channel: '' });
    await enqueue({ channel: 'help' });

    expect(
      posts.createPost.mock.calls.map(
        ([, draft]) => draft.posts[0].settings.channel
      )
    ).toEqual(['general', 'general', 'help']);
  });
});
