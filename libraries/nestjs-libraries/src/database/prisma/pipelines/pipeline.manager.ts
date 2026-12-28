import {
  BadRequestException,
  Injectable,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { makeId } from '@gitroom/nestjs-libraries/services/make.is';
import { PostsService } from '@gitroom/nestjs-libraries/database/prisma/posts/posts.service';
import {
  isActivePipelineIntegration,
  parsePipelineSettings,
  PipelineRepository,
  withPipelineSettings,
} from './pipeline.repository';
import { EnqueuePipelinePostDto } from '@gitroom/nestjs-libraries/dtos/pipelines/pipeline.dto';

@Injectable()
export class PipelineManager {
  constructor(
    private _pipelineRepository: PipelineRepository,
    private _postsService: PostsService
  ) {}

  async enqueue(
    orgId: string,
    body: EnqueuePipelinePostDto,
    createdBy: 'API' | 'AUTOPOST' = 'API',
    idempotencyKey?: string
  ) {
    const pipeline = await this._pipelineRepository.getPipeline(
      orgId,
      body.pipelineId
    );
    if (!pipeline) {
      throw new NotFoundException('Pipeline not found');
    }
    if (idempotencyKey) {
      const existing =
        await this._pipelineRepository.getQueueItemByIdempotencyKey(
          orgId,
          pipeline.id,
          idempotencyKey
        );
      if (existing) {
        return { id: existing.id, group: existing.group };
      }
    }
    const pipelineChannels = pipeline.integrations
      .filter((item) => isActivePipelineIntegration(item.integration))
      .map((item) => item.integrationId)
      .sort();
    const skippedIntegrations = body.skippedIntegrations || [];
    if (
      !Array.isArray(skippedIntegrations) ||
      skippedIntegrations.some((item) => typeof item?.id !== 'string')
    ) {
      throw new BadRequestException(
        'Pipeline skipped integrations must be a list of integrations'
      );
    }
    const skippedChannels = skippedIntegrations.map((item) => item.id);
    if (!Array.isArray(body.post?.posts) || !body.post.posts.length) {
      throw new BadRequestException(
        'Pipeline content must contain at least one Pipeline integration'
      );
    }
    // Every Pipeline channel must be either posted to or explicitly skipped.
    const postChannels = [
      ...body.post.posts.map((item) => item.integration.id),
      ...skippedChannels,
    ].sort();
    if (
      pipelineChannels.length !== postChannels.length ||
      pipelineChannels.some((id, index) => id !== postChannels[index])
    ) {
      throw new BadRequestException(
        'Pipeline content must contain exactly the Pipeline integrations'
      );
    }

    const posts = body.post.posts.map((item) => {
      const pipelineSettings = parsePipelineSettings(
        pipeline.integrations.find(
          (entry) => entry.integrationId === item.integration.id
        )?.settings
      );
      return Object.keys(pipelineSettings).length
        ? ({
            ...item,
            settings: withPipelineSettings(
              item.settings || {},
              pipelineSettings
            ),
          } as typeof item)
        : item;
    });

    const validations = await this._postsService.validatePosts(orgId, posts);
    const invalid = validations.find(
      (validation: any) =>
        !validation.valid ||
        validation.errors !== true ||
        validation.emptyContent ||
        validation.tooLong
    );
    if (invalid) {
      throw new BadRequestException(
        `${invalid.name}: ${
          invalid.settingsError || invalid.errors || 'Invalid post'
        }`
      );
    }

    const { inter, ...post } = body.post;
    if (inter !== undefined && (!Number.isInteger(inter) || inter < 1)) {
      throw new BadRequestException(
        'Pipeline repeat interval must be a whole number of days'
      );
    }

    const group = makeId(10);
    const draft = await this._postsService.mapTypeToPost(
      {
        ...post,
        type: 'draft',
        date: new Date().toISOString(),
        posts: posts.map((post) => ({ ...post, group })),
      },
      orgId
    );

    try {
      await this._postsService.createPost(orgId, draft, createdBy, true);
      const queueItem = await this._pipelineRepository.publishQueueItem(
        orgId,
        pipeline.id,
        group,
        idempotencyKey,
        inter,
        skippedChannels
      );
      if (queueItem === false) {
        throw new BadRequestException(
          'Pipeline content no longer matches its configured integrations'
        );
      }
      if (!queueItem) {
        throw new NotFoundException('Pipeline not found');
      }
      return { id: queueItem.id, group };
    } catch (error) {
      await this._pipelineRepository
        .discardUnlinkedDraftPosts(orgId, group)
        .catch(() => undefined);
      if ((error as { code?: string })?.code === 'P2002' && idempotencyKey) {
        const existing =
          await this._pipelineRepository.getQueueItemByIdempotencyKey(
            orgId,
            pipeline.id,
            idempotencyKey
          );
        if (existing) {
          return { id: existing.id, group: existing.group };
        }
      }
      throw error;
    }
  }

  schedulePosts(orgId: string, postIds: string[], date: string) {
    return Promise.all(
      postIds.map((id) =>
        this._postsService.changeDate(orgId, id, date, 'schedule')
      )
    );
  }

  async startScheduledPosts(
    orgId: string,
    posts: Array<{ id: string; providerIdentifier: string }>
  ) {
    const results = await Promise.allSettled(
      posts.map((post) =>
        this._postsService.startWorkflow(
          post.providerIdentifier.split('-')[0].toLowerCase(),
          post.id,
          orgId,
          'QUEUE',
          true
        )
      )
    );
    const failedPostIds = results.flatMap((result, index) =>
      result.status === 'rejected' ? [posts[index].id] : []
    );
    if (failedPostIds.length) {
      throw new ServiceUnavailableException({
        message:
          'Some scheduled posts could not start their publishing workflow',
        failedPostIds,
      });
    }
  }
}
