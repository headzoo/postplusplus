jest.mock('@gitroom/nestjs-libraries/integrations/integration.manager', () => ({
  IntegrationManager: class IntegrationManager {},
  socialIntegrationList: [],
}));
jest.mock(
  '@gitroom/nestjs-libraries/database/prisma/posts/posts.service',
  () => ({
    PostsService: class PostsService {},
  })
);
jest.mock(
  '@gitroom/nestjs-libraries/database/prisma/media/media.service',
  () => ({
    MediaService: class MediaService {},
  })
);
jest.mock(
  '@gitroom/nestjs-libraries/database/prisma/notifications/notification.service',
  () => ({
    NotificationService: class NotificationService {},
  })
);
jest.mock(
  '@gitroom/nestjs-libraries/integrations/refresh.integration.service',
  () => ({
    RefreshIntegrationService: class RefreshIntegrationService {},
  })
);
jest.mock(
  '@gitroom/nestjs-libraries/database/prisma/conversions/conversion.service',
  () => ({
    ConversionService: class ConversionService {},
  })
);
jest.mock(
  '@gitroom/nestjs-libraries/database/prisma/pipelines/pipeline.service',
  () => ({
    PipelineService: class PipelineService {},
  })
);
jest.mock('@sentry/nestjs', () => ({
  metrics: { count: jest.fn() },
}));

import { HttpException } from '@nestjs/common';
import { ConversionSource } from '@prisma/client';
import { PublicIntegrationsController } from './public.integrations.controller';
import * as Sentry from '@sentry/nestjs';

describe('PublicIntegrationsController conversions', () => {
  const conversionService = {
    ingestGoal: jest.fn(),
    resolveSupportCasePublic: jest.fn(),
  };
  const controller = new PublicIntegrationsController(
    {} as any,
    {} as any,
    {} as any,
    {} as any,
    {} as any,
    {} as any,
    conversionService as any,
    {} as any
  );
  const org = { id: 'org-a' } as any;

  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('requires integrationId for public goal ingestion', async () => {
    await expect(
      controller.ingestConversionGoal(org, {
        eventId: 'evt-1',
        goal: 'signup',
        attribution: { utm_campaign: 'spring' },
      } as any)
    ).rejects.toBeInstanceOf(HttpException);
    expect(conversionService.ingestGoal).not.toHaveBeenCalled();
  });

  it('ingests goals for the authenticated organization', async () => {
    conversionService.ingestGoal.mockResolvedValue({
      created: true,
      conversion: { id: 'evt-1' },
    });

    await expect(
      controller.ingestConversionGoal(org, {
        eventId: 'evt-1',
        integrationId: 'integration-a',
        goal: 'signup',
        attribution: { ppClickId: 'click-1' },
      } as any)
    ).resolves.toEqual({ created: true, conversion: { id: 'evt-1' } });
    expect(conversionService.ingestGoal).toHaveBeenCalledWith(
      expect.objectContaining({
        organizationId: 'org-a',
        source: ConversionSource.API,
        integrationId: 'integration-a',
      })
    );
    expect(Sentry.metrics.count).toHaveBeenCalledWith('public_api-request', 1);
  });

  it('exposes explicit support resolution on the public API', async () => {
    conversionService.resolveSupportCasePublic.mockResolvedValue({
      created: true,
      conversion: { id: 'evt-2' },
    });

    await expect(
      controller.resolveSupportConversion(org, {
        eventId: 'resolve-1',
        integrationId: 'integration-a',
        externalCaseKey: 'conversation:abc',
      } as any)
    ).resolves.toEqual({ created: true, conversion: { id: 'evt-2' } });
    expect(Sentry.metrics.count).toHaveBeenCalledWith('public_api-request', 1);
  });
});

describe('PublicIntegrationsController pipelines', () => {
  const org = { id: 'org-a' } as any;
  const pipelineService = {
    getPipelines: jest.fn(),
    enqueue: jest.fn(),
  };
  const controller = new PublicIntegrationsController(
    {} as any,
    {} as any,
    {} as any,
    {} as any,
    {} as any,
    {} as any,
    {} as any,
    pipelineService as any
  );

  beforeEach(() => {
    jest.clearAllMocks();
  });

  it("lists only the API key organization's pipelines, without internals", async () => {
    pipelineService.getPipelines.mockResolvedValue([
      {
        id: 'pipeline',
        name: 'Promotional',
        active: true,
        timezone: 'America/New_York',
        channels: [
          {
            id: 'x-1',
            name: 'Splat Labs',
            identifier: 'x',
            display: 'SplatLabsGames',
            disabled: false,
            additionalSettings: '[]',
          },
        ],
        contextDocuments: [{ id: 'doc' }],
        queueCount: 2,
      },
    ]);

    await expect(controller.getPipelines(org)).resolves.toEqual([
      {
        id: 'pipeline',
        name: 'Promotional',
        active: true,
        timezone: 'America/New_York',
        channels: [
          {
            id: 'x-1',
            name: 'Splat Labs',
            identifier: 'x',
            profile: 'SplatLabsGames',
            disabled: false,
          },
        ],
        queueCount: 2,
      },
    ]);
    expect(pipelineService.getPipelines).toHaveBeenCalledWith('org-a');
  });

  it('enqueues for the API key organization, whatever the body says', async () => {
    pipelineService.enqueue.mockResolvedValue({ id: 'item', group: 'group' });
    const body = {
      pipelineId: 'pipeline',
      organizationId: 'org-b',
      post: { posts: [{ integration: { id: 'x-1' } }] },
    };

    await expect(controller.enqueuePipelinePost(org, body)).resolves.toEqual({
      id: 'item',
      group: 'group',
    });
    expect(pipelineService.enqueue).toHaveBeenCalledWith('org-a', body);
  });

  it.each([
    undefined,
    {},
    { pipelineId: { not: '' } },
    { pipelineId: 'pipeline' },
    { pipelineId: 'pipeline', post: { posts: [{ value: [] }] } },
  ])('requires a pipeline id and an integration per post (%p)', (body) => {
    expect(() => controller.enqueuePipelinePost(org, body)).toThrow(
      HttpException
    );
    expect(pipelineService.enqueue).not.toHaveBeenCalled();
  });
});
