import { Injectable } from '@nestjs/common';
import { PipelineQueueItemStatus, Prisma } from '@prisma/client';
import {
  CreatePipelineDto,
  UpdatePipelineDto,
} from '@gitroom/nestjs-libraries/dtos/pipelines/pipeline.dto';
import {
  PrismaRepository,
  PrismaTransaction,
} from '@gitroom/nestjs-libraries/database/prisma/prisma.service';
import { parseSkillFilename } from '@gitroom/nestjs-libraries/upload/context-document.upload.validation';
import { makeId } from '@gitroom/nestjs-libraries/services/make.is';
import { hasExtension } from '@gitroom/helpers/utils/has.extension';
import { getPipelineRepeatDate } from './pipeline.schedule';

const QUEUE_POSITION_INCREMENT = 1024;
const TRANSACTION_ATTEMPTS = 3;
const MAX_RECURRING_ITEMS_PER_SWEEP = 100;
const MAX_LOOPED_ITEMS_PER_SWEEP = 100;

class PipelineQueueChangedError extends Error {}
class PipelineScheduleRevisionChangedError extends Error {}
class PipelineScheduleSourceChangedError extends Error {}
class PipelineContextDocumentsChangedError extends Error {}
class PipelineSkillContextDocumentsChangedError extends Error {}
class PipelineReferenceImagesChangedError extends Error {}
class PipelineReferenceImagesVideoError extends Error {}

export const isEligiblePipelineReferenceImage = (media: {
  type: string;
  path: string;
}) => media.type === 'image' && !hasExtension(media.path, 'mp4');

export const activePipelineIntegrationWhere = {
  deletedAt: null,
  disabled: false,
} satisfies Prisma.IntegrationWhereInput;

export const isActivePipelineIntegration = (
  integration?: { disabled?: boolean; deletedAt?: Date | string | null } | null
) => !integration || (!integration.disabled && !integration.deletedAt);

// A queue item covers its Pipeline when every Pipeline channel is either
// posted to or was explicitly skipped, and no post is outside the Pipeline.
export const pipelineQueueItemCoversIntegrations = (
  pipelineIntegrationIds: string[],
  rootIntegrationIds: string[],
  skippedIntegrationIds: string[] = []
) =>
  pipelineIntegrationIds
    .filter(
      (id) =>
        rootIntegrationIds.includes(id) || !skippedIntegrationIds.includes(id)
    )
    .sort()
    .join(',') === [...rootIntegrationIds].sort().join(',');

type PipelineIntegrationSettings = {
  integrationId: string;
  settings?: string | null;
};

export const parsePipelineSettings = (
  settings?: string | null
): Record<string, any> => JSON.parse(settings || '{}');

// Fills the settings a Pipeline keeps for a channel into one of its posts. A
// value chosen for the post itself stays, but one that came from the previous
// Pipeline settings follows the new ones.
export const withPipelineSettings = (
  settings: Record<string, any>,
  next: Record<string, any>,
  previous: Record<string, any> = {}
): Record<string, any> => ({
  ...settings,
  ...Object.fromEntries(
    Object.entries(next).filter(
      ([key]) => !settings[key] || settings[key] === previous[key]
    )
  ),
});

export const pipelineIntegrationSelect = {
  id: true,
  internalId: true,
  name: true,
  picture: true,
  providerIdentifier: true,
  type: true,
  disabled: true,
  deletedAt: true,
  inBetweenSteps: true,
  refreshNeeded: true,
  postingTimes: true,
  profile: true,
  additionalSettings: true,
  customer: {
    select: {
      id: true,
      name: true,
    },
  },
} satisfies Prisma.IntegrationSelect;

const pipelinePostSelect = {
  id: true,
  parentPostId: true,
  content: true,
  delay: true,
  state: true,
  publishDate: true,
  releaseId: true,
  settings: true,
  image: true,
  intervalInDays: true,
  integration: {
    select: pipelineIntegrationSelect,
  },
  tags: {
    select: {
      tag: true,
    },
  },
} satisfies Prisma.PostSelect;

// Items a looping Pipeline puts back into its queue: everything that left the
// queue through a slot since the loop started and was not copied forward yet.
const loopableQueueItemWhere = (loopStartedAt: Date) =>
  ({
    loopedAt: null,
    intervalInDays: null,
    deletedAt: null,
    slotExecutions: { some: { scheduledFor: { gte: loopStartedAt } } },
    posts: {
      some: { parentPostId: null, deletedAt: null },
      none: {
        OR: [
          { creationMethod: 'AUTOPOST' },
          { platformDeletedAt: { not: null } },
        ],
      },
    },
    OR: [
      { status: { in: ['PUBLISHED', 'FAILED'] } },
      {
        status: 'PUBLISHING',
        posts: {
          none: {
            parentPostId: null,
            deletedAt: null,
            state: { not: 'PUBLISHED' },
          },
        },
      },
    ],
  } satisfies Prisma.PipelineQueueItemWhereInput);

const pipelineContextDocumentInclude = {
  contextDocument: {
    select: {
      id: true,
      name: true,
      description: true,
      fileSize: true,
      updatedAt: true,
    },
  },
} satisfies Prisma.PipelineContextDocumentInclude;

const pipelineReferenceImageInclude = {
  media: {
    select: {
      id: true,
      name: true,
      originalName: true,
      path: true,
      thumbnail: true,
      alt: true,
    },
  },
} satisfies Prisma.PipelineReferenceImageInclude;

@Injectable()
export class PipelineRepository {
  constructor(
    private _pipeline: PrismaRepository<'pipeline'>,
    private _post: PrismaRepository<'post'>,
    private _integration: PrismaRepository<'integration'>,
    private _queueItem: PrismaRepository<'pipelineQueueItem'>,
    private _contextDocument: PrismaRepository<'contextDocument'>,
    private _media: PrismaRepository<'media'>,
    private _transaction: PrismaTransaction
  ) {}

  getPipelines(orgId: string) {
    return this._pipeline.model.pipeline.findMany({
      where: { organizationId: orgId, deletedAt: null },
      include: {
        integrations: {
          include: { integration: { select: pipelineIntegrationSelect } },
        },
        contextDocuments: { include: pipelineContextDocumentInclude },
        referenceImages: {
          where: { media: { deletedAt: null } },
          include: pipelineReferenceImageInclude,
          orderBy: { position: 'asc' },
        },
        scheduleSlots: {
          orderBy: [{ dayOfWeek: 'asc' }, { minuteOfDay: 'asc' }],
        },
        _count: {
          select: {
            queueItems: { where: { status: 'QUEUED', deletedAt: null } },
          },
        },
      },
      orderBy: { createdAt: 'desc' },
    });
  }

  getPipeline(orgId: string, id: string) {
    return this._pipeline.model.pipeline.findFirst({
      where: { id, organizationId: orgId, deletedAt: null },
      include: {
        integrations: {
          include: { integration: { select: pipelineIntegrationSelect } },
        },
        contextDocuments: { include: pipelineContextDocumentInclude },
        referenceImages: {
          where: { media: { deletedAt: null } },
          include: pipelineReferenceImageInclude,
          orderBy: { position: 'asc' },
        },
        scheduleSlots: {
          orderBy: [{ dayOfWeek: 'asc' }, { minuteOfDay: 'asc' }],
        },
        queueItems: {
          where: { deletedAt: null },
          include: {
            posts: {
              where: { deletedAt: null },
              select: pipelinePostSelect,
              orderBy: { createdAt: 'asc' },
            },
            skippedIntegrations: {
              include: { integration: { select: pipelineIntegrationSelect } },
            },
          },
          orderBy: [{ position: 'asc' }, { createdAt: 'asc' }, { id: 'asc' }],
        },
      },
    });
  }

  getActivePipelinesForCalendar(orgId: string) {
    return this._pipeline.model.pipeline.findMany({
      where: { organizationId: orgId, deletedAt: null, active: true },
      include: {
        scheduleSlots: {
          orderBy: [{ dayOfWeek: 'asc' }, { minuteOfDay: 'asc' }],
        },
        queueItems: {
          where: { status: 'QUEUED', deletedAt: null },
          include: {
            posts: {
              where: { parentPostId: null, deletedAt: null },
              select: pipelinePostSelect,
              orderBy: { createdAt: 'asc' },
            },
          },
          orderBy: [{ position: 'asc' }, { createdAt: 'asc' }, { id: 'asc' }],
        },
      },
    });
  }

  getPipelinesForSchedule(orgId: string) {
    return this._pipeline.model.pipeline.findMany({
      where: { organizationId: orgId, deletedAt: null },
      select: {
        id: true,
        name: true,
        timezone: true,
        color: true,
        active: true,
        scheduleRevision: true,
        scheduleSlots: {
          select: {
            dayOfWeek: true,
            minuteOfDay: true,
          },
          orderBy: [{ dayOfWeek: 'asc' }, { minuteOfDay: 'asc' }],
        },
      },
      orderBy: [{ name: 'asc' }, { id: 'asc' }],
    });
  }

  getOwnedIntegrations(orgId: string, integrationIds: string[]) {
    return this._integration.model.integration.findMany({
      where: {
        organizationId: orgId,
        ...activePipelineIntegrationWhere,
        id: { in: integrationIds },
      },
      select: { id: true, name: true, providerIdentifier: true },
    });
  }

  getOwnedContextDocuments(orgId: string, documentIds: string[]) {
    if (!documentIds.length) {
      return Promise.resolve([]);
    }
    return this._contextDocument.model.contextDocument.findMany({
      where: {
        organizationId: orgId,
        id: { in: documentIds },
      },
      select: { id: true, name: true },
    });
  }

  getOwnedReferenceImages(orgId: string, mediaIds: string[]) {
    if (!mediaIds.length) {
      return Promise.resolve([]);
    }
    return this._media.model.media.findMany({
      where: {
        organizationId: orgId,
        id: { in: mediaIds },
        deletedAt: null,
      },
      select: { id: true, type: true, path: true },
    });
  }

  async createPipeline(orgId: string, body: CreatePipelineDto) {
    return this._pipeline.model.pipeline.create({
      data: {
        organizationId: orgId,
        name: body.name,
        timezone: body.timezone,
        ...(body.color !== undefined ? { color: body.color } : {}),
        integrations: {
          create: this.toPipelineIntegrations(body),
        },
        ...(body.contextDocumentIds?.length
          ? {
              contextDocuments: {
                create: body.contextDocumentIds.map((contextDocumentId) => ({
                  contextDocumentId,
                })),
              },
            }
          : {}),
        ...(body.referenceImageIds?.length
          ? {
              referenceImages: {
                create: body.referenceImageIds.map((mediaId, position) => ({
                  mediaId,
                  position,
                })),
              },
            }
          : {}),
      },
    });
  }

  private toPipelineIntegrations(body: CreatePipelineDto) {
    return body.integrations.map(({ id, settings }) => ({
      integrationId: id,
      ...(settings ? { settings: JSON.stringify(settings) } : {}),
    }));
  }

  async updatePipeline(orgId: string, id: string, body: UpdatePipelineDto) {
    try {
      return await this.withSerializableRetry(async (tx) => {
        const existing = await tx.pipeline.findFirst({
          where: { id, organizationId: orgId, deletedAt: null },
          include: { integrations: true },
        });
        if (!existing) {
          return null;
        }

        const oldIds = existing.integrations
          .map((item: any) => item.integrationId)
          .sort();
        const newIds = body.integrations.map((item) => item.id).sort();
        const nextIntegrations = this.toPipelineIntegrations(body);
        const settingsChanged = nextIntegrations.some(
          (next: PipelineIntegrationSettings) =>
            existing.integrations.some(
              (item: any) =>
                item.integrationId === next.integrationId &&
                (item.settings || null) !== (next.settings || null)
            )
        );
        const integrationsChanged =
          settingsChanged || oldIds.join(',') !== newIds.join(',');
        const addedIntegrationIds = newIds.filter(
          (integrationId) => !oldIds.includes(integrationId)
        );
        const removedIntegrationIds = oldIds.filter(
          (integrationId) => !newIds.includes(integrationId)
        );
        if (removedIntegrationIds.length) {
          const queued = await tx.pipelineQueueItem.findFirst({
            where: {
              pipelineId: id,
              status: { in: ['QUEUED', 'RECURRING'] },
              deletedAt: null,
            },
            select: { id: true },
          });
          if (queued) {
            return false;
          }
        }

        const documentsChanged = body.contextDocumentIds !== undefined;
        if (documentsChanged) {
          const ownedDocuments = await tx.contextDocument.findMany({
            where: {
              organizationId: orgId,
              id: { in: body.contextDocumentIds },
            },
            select: { id: true, name: true },
          });
          if (ownedDocuments.length !== body.contextDocumentIds.length) {
            throw new PipelineContextDocumentsChangedError();
          }
          if (
            ownedDocuments.some((document: any) =>
              parseSkillFilename(document.name)
            )
          ) {
            throw new PipelineSkillContextDocumentsChangedError();
          }
        }

        const referenceImagesChanged = body.referenceImageIds !== undefined;
        if (referenceImagesChanged) {
          const ownedMedia = await tx.media.findMany({
            where: {
              organizationId: orgId,
              id: { in: body.referenceImageIds },
              deletedAt: null,
            },
            select: { id: true, type: true, path: true },
          });
          if (ownedMedia.length !== body.referenceImageIds.length) {
            throw new PipelineReferenceImagesChangedError();
          }
          if (
            ownedMedia.some(
              (media: { type: string; path: string }) =>
                !isEligiblePipelineReferenceImage(media)
            )
          ) {
            throw new PipelineReferenceImagesVideoError();
          }
        }

        if (removedIntegrationIds.length) {
          await tx.pipelinePlug.deleteMany({
            where: {
              pipelineId: id,
              integrationId: { in: removedIntegrationIds },
            },
          });
          await tx.pipelineQueueItemSkippedIntegration.deleteMany({
            where: {
              pipelineQueueItem: { pipelineId: id },
              integrationId: { in: removedIntegrationIds },
            },
          });
        }

        const startedPosts = addedIntegrationIds.length
          ? await this.backportAddedIntegrations(
              tx,
              orgId,
              id,
              addedIntegrationIds,
              nextIntegrations
            )
          : [];
        if (settingsChanged) {
          await this.updatePostSettings(
            tx,
            {
              organizationId: orgId,
              state: { in: ['DRAFT', 'QUEUE'] },
              pipelineQueueItem: { pipelineId: id, deletedAt: null },
            },
            nextIntegrations,
            existing.integrations
          );
        }

        const pipeline = await tx.pipeline.update({
          where: { id },
          data: {
            name: body.name,
            timezone: body.timezone,
            ...(body.color !== undefined ? { color: body.color } : {}),
            ...(integrationsChanged
              ? {
                  integrations: {
                    deleteMany: {},
                    create: nextIntegrations,
                  },
                }
              : {}),
            ...(documentsChanged
              ? {
                  contextDocuments: {
                    deleteMany: {},
                    create: body.contextDocumentIds!.map(
                      (contextDocumentId) => ({
                        contextDocumentId,
                      })
                    ),
                  },
                }
              : {}),
            ...(referenceImagesChanged
              ? {
                  referenceImages: {
                    deleteMany: {},
                    create: body.referenceImageIds!.map(
                      (mediaId, position) => ({
                        mediaId,
                        position,
                      })
                    ),
                  },
                }
              : {}),
          },
        });
        return { pipeline, startedPosts };
      });
    } catch (error) {
      if (error instanceof PipelineContextDocumentsChangedError) {
        return 'invalid-context-documents' as const;
      }
      if (error instanceof PipelineSkillContextDocumentsChangedError) {
        return 'skill-context-documents' as const;
      }
      if (error instanceof PipelineReferenceImagesChangedError) {
        return 'invalid-reference-images' as const;
      }
      if (error instanceof PipelineReferenceImagesVideoError) {
        return 'video-reference-images' as const;
      }
      throw error;
    }
  }

  async updatePipelineSchedule(
    orgId: string,
    id: string,
    scheduleSlots: Array<{ dayOfWeek: number; minuteOfDay: number }>
  ) {
    return this.withSerializableRetry(async (tx) => {
      const pipeline = await tx.pipeline.findFirst({
        where: { id, organizationId: orgId, deletedAt: null },
        select: { id: true },
      });
      if (!pipeline) {
        return null;
      }
      return tx.pipeline.update({
        where: { id },
        data: {
          scheduleRevision: { increment: 1 },
          scheduleSlots: {
            deleteMany: {},
            create: scheduleSlots.map(({ dayOfWeek, minuteOfDay }) => ({
              dayOfWeek,
              minuteOfDay,
            })),
          },
        },
        include: {
          scheduleSlots: {
            orderBy: [{ dayOfWeek: 'asc' }, { minuteOfDay: 'asc' }],
          },
        },
      });
    });
  }

  async deletePipelineScheduleSlot(
    orgId: string,
    id: string,
    slot: { dayOfWeek: number; minuteOfDay: number }
  ) {
    return this.withSerializableRetry(async (tx) => {
      const pipeline = await tx.pipeline.findFirst({
        where: { id, organizationId: orgId, deletedAt: null },
        select: { id: true },
      });
      if (!pipeline) {
        return 'not-found' as const;
      }

      const deleted = await tx.pipelineScheduleSlot.deleteMany({
        where: {
          pipelineId: id,
          dayOfWeek: slot.dayOfWeek,
          minuteOfDay: slot.minuteOfDay,
        },
      });
      if (deleted.count !== 1) {
        return 'stale' as const;
      }

      return tx.pipeline.update({
        where: { id },
        data: { scheduleRevision: { increment: 1 } },
        select: { id: true, scheduleRevision: true },
      });
    });
  }

  async movePipelineScheduleSlot(
    orgId: string,
    id: string,
    slot: {
      sourceDayOfWeek: number;
      sourceMinuteOfDay: number;
      targetDayOfWeek: number;
      targetMinuteOfDay: number;
      expectedScheduleRevision: number;
    }
  ) {
    try {
      return await this.withSerializableRetry(async (tx) => {
        const pipeline = await tx.pipeline.findFirst({
          where: { id, organizationId: orgId, deletedAt: null },
          select: { id: true, scheduleRevision: true },
        });
        if (!pipeline) {
          return 'not-found' as const;
        }
        if (pipeline.scheduleRevision !== slot.expectedScheduleRevision) {
          return 'stale-revision' as const;
        }

        const source = await tx.pipelineScheduleSlot.findFirst({
          where: {
            pipelineId: id,
            dayOfWeek: slot.sourceDayOfWeek,
            minuteOfDay: slot.sourceMinuteOfDay,
          },
          select: { id: true },
        });
        if (!source) {
          return 'missing-source' as const;
        }

        if (
          slot.sourceDayOfWeek === slot.targetDayOfWeek &&
          slot.sourceMinuteOfDay === slot.targetMinuteOfDay
        ) {
          return {
            id: pipeline.id,
            scheduleRevision: pipeline.scheduleRevision,
          };
        }

        const target = await tx.pipelineScheduleSlot.findFirst({
          where: {
            pipelineId: id,
            dayOfWeek: slot.targetDayOfWeek,
            minuteOfDay: slot.targetMinuteOfDay,
          },
          select: { id: true },
        });
        if (target) {
          return 'occupied' as const;
        }

        const moved = await tx.pipelineScheduleSlot.updateMany({
          where: {
            id: source.id,
            pipelineId: id,
            dayOfWeek: slot.sourceDayOfWeek,
            minuteOfDay: slot.sourceMinuteOfDay,
          },
          data: {
            dayOfWeek: slot.targetDayOfWeek,
            minuteOfDay: slot.targetMinuteOfDay,
          },
        });
        if (moved.count !== 1) {
          throw new PipelineScheduleSourceChangedError();
        }

        const revised = await tx.pipeline.updateMany({
          where: {
            id,
            organizationId: orgId,
            deletedAt: null,
            scheduleRevision: slot.expectedScheduleRevision,
          },
          data: { scheduleRevision: { increment: 1 } },
        });
        if (revised.count !== 1) {
          throw new PipelineScheduleRevisionChangedError();
        }

        return {
          id: pipeline.id,
          scheduleRevision: pipeline.scheduleRevision + 1,
        };
      });
    } catch (error: any) {
      if (error instanceof PipelineScheduleRevisionChangedError) {
        return 'stale-revision' as const;
      }
      if (error instanceof PipelineScheduleSourceChangedError) {
        return 'missing-source' as const;
      }
      if (error?.code === 'P2002') {
        return 'occupied' as const;
      }
      throw error;
    }
  }

  async reorderQueuedItems(
    orgId: string,
    pipelineId: string,
    itemIds: string[]
  ) {
    try {
      return await this.withSerializableRetry(async (tx) => {
        const pipeline = await tx.pipeline.findFirst({
          where: { id: pipelineId, organizationId: orgId, deletedAt: null },
          select: { id: true },
        });
        if (!pipeline) {
          return null;
        }
        const queuedItems = await tx.pipelineQueueItem.findMany({
          where: {
            pipelineId,
            status: PipelineQueueItemStatus.QUEUED,
            deletedAt: null,
          },
          orderBy: [{ position: 'asc' }, { createdAt: 'asc' }, { id: 'asc' }],
          select: { id: true },
        });
        if (
          queuedItems.length !== itemIds.length ||
          queuedItems.some((item: any) => !itemIds.includes(item.id))
        ) {
          return false;
        }
        for (const [index, itemId] of itemIds.entries()) {
          const updated = await tx.pipelineQueueItem.updateMany({
            where: {
              id: itemId,
              pipelineId,
              status: PipelineQueueItemStatus.QUEUED,
              deletedAt: null,
            },
            data: { position: (index + 1) * QUEUE_POSITION_INCREMENT },
          });
          if (updated.count !== 1) {
            throw new PipelineQueueChangedError();
          }
        }
        return itemIds.map((id, index) => ({
          id,
          position: (index + 1) * QUEUE_POSITION_INCREMENT,
        }));
      });
    } catch (error) {
      if (error instanceof PipelineQueueChangedError) {
        return false;
      }
      throw error;
    }
  }

  async setActive(orgId: string, id: string, active: boolean) {
    return this._pipeline.model.pipeline.updateMany({
      where: { id, organizationId: orgId, deletedAt: null },
      data: { active },
    });
  }

  async setLoop(orgId: string, id: string, enabled: boolean) {
    return this.withSerializableRetry(async (tx) => {
      const pipeline = await tx.pipeline.findFirst({
        where: { id, organizationId: orgId, deletedAt: null },
        select: { id: true, loopStartedAt: true },
      });
      if (!pipeline || !!pipeline.loopStartedAt === enabled) {
        return pipeline;
      }
      return tx.pipeline.update({
        where: { id },
        data: { loopStartedAt: enabled ? new Date() : null },
        select: { id: true, loopStartedAt: true },
      });
    });
  }

  async deletePipeline(orgId: string, id: string) {
    return this.withSerializableRetry(async (tx) => {
      const pipeline = await tx.pipeline.findFirst({
        where: { id, organizationId: orgId, deletedAt: null },
        select: { id: true },
      });
      if (!pipeline) {
        return null;
      }
      const items = await tx.pipelineQueueItem.findMany({
        where: {
          pipelineId: id,
          status: { in: ['QUEUED', 'FAILED', 'RECURRING'] },
          deletedAt: null,
        },
        select: { id: true },
      });
      if (items.length) {
        await tx.post.updateMany({
          where: {
            pipelineQueueItemId: { in: items.map((item: any) => item.id) },
            organizationId: orgId,
            deletedAt: null,
          },
          data: { pipelineQueueItemId: null },
        });
        await tx.pipelineQueueItem.updateMany({
          where: { id: { in: items.map((item: any) => item.id) } },
          data: { status: 'REMOVED', deletedAt: new Date() },
        });
      }
      return tx.pipeline.update({
        where: { id },
        data: {
          deletedAt: new Date(),
          active: false,
          scheduleRevision: { increment: 1 },
        },
      });
    });
  }

  getQueueItemByIdempotencyKey(
    orgId: string,
    pipelineId: string,
    idempotencyKey: string
  ) {
    return this._queueItem.model.pipelineQueueItem.findFirst({
      where: {
        pipelineId,
        idempotencyKey,
        pipeline: { organizationId: orgId, deletedAt: null },
      },
    });
  }

  async publishQueueItem(
    orgId: string,
    pipelineId: string,
    group: string,
    idempotencyKey?: string,
    intervalInDays?: number,
    skippedIntegrationIds: string[] = []
  ) {
    return this.withSerializableRetry(async (tx) => {
      const pipeline = await tx.pipeline.findFirst({
        where: { id: pipelineId, organizationId: orgId, deletedAt: null },
        include: {
          integrations: {
            where: {
              integration: activePipelineIntegrationWhere,
            },
            select: { integrationId: true },
          },
        },
      });
      if (!pipeline) {
        return null;
      }
      const posts = await tx.post.findMany({
        where: {
          organizationId: orgId,
          group,
          pipelineQueueItemId: null,
          state: 'DRAFT',
          deletedAt: null,
        },
        select: {
          id: true,
          parentPostId: true,
          integrationId: true,
        },
      });
      const roots = posts.filter((post: any) => !post.parentPostId);
      const pipelineIntegrationIds = pipeline.integrations
        .map((entry: any) => entry.integrationId)
        .sort();
      const rootIntegrationIds = roots
        .map((post: any) => post.integrationId)
        .sort();
      if (
        !posts.length ||
        !roots.length ||
        !pipelineQueueItemCoversIntegrations(
          pipelineIntegrationIds,
          rootIntegrationIds,
          skippedIntegrationIds
        )
      ) {
        return false;
      }
      const last = await tx.pipelineQueueItem.findFirst({
        where: { pipelineId, status: 'QUEUED', deletedAt: null },
        orderBy: [{ position: 'desc' }, { createdAt: 'desc' }, { id: 'desc' }],
        select: { position: true },
      });
      const queueItem = await tx.pipelineQueueItem.create({
        data: {
          pipelineId,
          group,
          ...(idempotencyKey ? { idempotencyKey } : {}),
          ...(intervalInDays ? { intervalInDays } : {}),
          position: (last?.position || 0) + QUEUE_POSITION_INCREMENT,
          status: 'CREATING',
          ...(skippedIntegrationIds.length
            ? {
                skippedIntegrations: {
                  create: skippedIntegrationIds.map((integrationId) => ({
                    integrationId,
                  })),
                },
              }
            : {}),
        },
      });
      const linked = await tx.post.updateMany({
        where: {
          id: { in: posts.map((post: any) => post.id) },
          organizationId: orgId,
          pipelineQueueItemId: null,
          state: 'DRAFT',
          deletedAt: null,
        },
        data: { pipelineQueueItemId: queueItem.id },
      });
      if (linked.count !== posts.length) {
        throw new Error('Pipeline posts changed while being linked');
      }
      const verified = await tx.post.findMany({
        where: {
          pipelineQueueItemId: queueItem.id,
          organizationId: orgId,
          deletedAt: null,
        },
        select: {
          id: true,
          parentPostId: true,
          integrationId: true,
        },
      });
      const verifiedRoots = verified.filter((post: any) => !post.parentPostId);
      const verifiedIntegrationIds = verifiedRoots
        .map((post: any) => post.integrationId)
        .sort();
      if (
        verified.length !== posts.length ||
        verifiedRoots.length !== roots.length ||
        !pipelineQueueItemCoversIntegrations(
          pipelineIntegrationIds,
          verifiedIntegrationIds,
          skippedIntegrationIds
        )
      ) {
        throw new Error('Pipeline posts could not be verified after linking');
      }
      return tx.pipelineQueueItem.update({
        where: { id: queueItem.id },
        data: { status: 'QUEUED' },
      });
    });
  }

  async discardUnlinkedDraftPosts(orgId: string, group: string) {
    return this._post.model.post.updateMany({
      where: {
        organizationId: orgId,
        group,
        pipelineQueueItemId: null,
        state: 'DRAFT',
        deletedAt: null,
      },
      data: { deletedAt: new Date() },
    });
  }

  async repositionItem(
    orgId: string,
    itemId: string,
    pipelineId: string,
    beforeItemId?: string,
    afterItemId?: string
  ) {
    return this.withSerializableRetry(async (tx) => {
      const item = await tx.pipelineQueueItem.findFirst({
        where: {
          id: itemId,
          pipelineId,
          status: 'QUEUED',
          deletedAt: null,
          pipeline: { organizationId: orgId, deletedAt: null },
        },
      });
      if (!item) {
        return null;
      }
      const position = await this.positionFor(
        tx,
        pipelineId,
        itemId,
        beforeItemId,
        afterItemId
      );
      return tx.pipelineQueueItem.update({
        where: { id: itemId },
        data: { position },
      });
    });
  }

  async moveItem(
    orgId: string,
    itemId: string,
    destinationPipelineId: string,
    beforeItemId?: string,
    afterItemId?: string
  ) {
    return this.withSerializableRetry(async (tx) => {
      const item = await tx.pipelineQueueItem.findFirst({
        where: {
          id: itemId,
          status: 'QUEUED',
          deletedAt: null,
          pipeline: { organizationId: orgId, deletedAt: null },
        },
        include: {
          pipeline: {
            select: {
              integrations: { select: { integrationId: true, settings: true } },
            },
          },
          posts: {
            where: { parentPostId: null, deletedAt: null },
            select: { integrationId: true },
          },
          skippedIntegrations: { select: { integrationId: true } },
        },
      });
      const destination = await tx.pipeline.findFirst({
        where: {
          id: destinationPipelineId,
          organizationId: orgId,
          deletedAt: null,
        },
        include: {
          integrations: { select: { integrationId: true, settings: true } },
        },
      });
      if (!item || !destination) {
        return null;
      }
      const itemChannels = item.posts
        .map((post: any) => post.integrationId)
        .sort();
      const destinationChannels = destination.integrations
        .map((entry: any) => entry.integrationId)
        .sort();
      const skippedChannels = (item.skippedIntegrations || []).map(
        (entry: any) => entry.integrationId
      );
      if (
        !pipelineQueueItemCoversIntegrations(
          destinationChannels,
          itemChannels,
          skippedChannels
        )
      ) {
        return false;
      }
      const position = await this.positionFor(
        tx,
        destination.id,
        undefined,
        beforeItemId,
        afterItemId
      );
      await this.updatePostSettings(
        tx,
        { organizationId: orgId, pipelineQueueItemId: itemId },
        destination.integrations,
        item.pipeline?.integrations
      );
      return tx.pipelineQueueItem.update({
        where: { id: itemId },
        data: { pipelineId: destination.id, position },
      });
    });
  }

  async copyItem(
    orgId: string,
    itemId: string,
    destinationPipelineId: string
  ): Promise<
    | {
        id: string;
        queuedCount: number;
        timezone: string;
        active: boolean;
        scheduleSlots: { dayOfWeek: number; minuteOfDay: number }[];
      }
    | null
    | false
    | 'same-pipeline'
  > {
    return this.withSerializableRetry(async (tx) => {
      const item = await tx.pipelineQueueItem.findFirst({
        where: {
          id: itemId,
          status: { in: ['QUEUED', 'PUBLISHED'] },
          deletedAt: null,
          pipeline: { organizationId: orgId, deletedAt: null },
        },
        include: {
          pipeline: {
            select: {
              integrations: { select: { integrationId: true, settings: true } },
            },
          },
          posts: {
            where: { parentPostId: null, deletedAt: null },
            select: { integrationId: true },
          },
          skippedIntegrations: { select: { integrationId: true } },
        },
      });
      if (!item) {
        return null;
      }
      if (item.pipelineId === destinationPipelineId) {
        return 'same-pipeline';
      }
      const destination = await tx.pipeline.findFirst({
        where: {
          id: destinationPipelineId,
          organizationId: orgId,
          deletedAt: null,
        },
        include: {
          integrations: { select: { integrationId: true, settings: true } },
          scheduleSlots: {
            orderBy: [{ dayOfWeek: 'asc' }, { minuteOfDay: 'asc' }],
          },
        },
      });
      if (!destination) {
        return null;
      }
      const itemChannels = item.posts
        .map((post: any) => post.integrationId)
        .sort();
      const destinationChannels = destination.integrations
        .map((entry: any) => entry.integrationId)
        .sort();
      const skippedChannels = (item.skippedIntegrations || []).map(
        (entry: any) => entry.integrationId
      );
      if (
        !pipelineQueueItemCoversIntegrations(
          destinationChannels,
          itemChannels,
          skippedChannels
        )
      ) {
        return false;
      }
      const copied = await this.cloneQueueItemPostsToPipeline(
        tx,
        orgId,
        item.id,
        destination.id,
        {
          timezone: destination.timezone,
          active: destination.active,
          scheduleSlots: destination.scheduleSlots,
        }
      );
      if (copied) {
        await this.updatePostSettings(
          tx,
          { organizationId: orgId, pipelineQueueItemId: copied.id },
          destination.integrations,
          item.pipeline?.integrations
        );
      }
      return copied;
    });
  }

  async detachItem(orgId: string, itemId: string) {
    return this.withSerializableRetry(async (tx) => {
      const item = await tx.pipelineQueueItem.findFirst({
        where: {
          id: itemId,
          status: { in: ['QUEUED', 'FAILED'] },
          deletedAt: null,
          pipeline: { organizationId: orgId, deletedAt: null },
        },
      });
      if (!item) {
        return null;
      }
      await tx.post.updateMany({
        where: {
          pipelineQueueItemId: item.id,
          organizationId: orgId,
          deletedAt: null,
        },
        data: { pipelineQueueItemId: null },
      });
      return tx.pipelineQueueItem.update({
        where: { id: item.id },
        data: { status: 'REMOVED', deletedAt: new Date() },
      });
    });
  }

  async deleteItem(orgId: string, itemId: string) {
    return this.withSerializableRetry(async (tx) => {
      const item = await tx.pipelineQueueItem.findFirst({
        where: {
          id: itemId,
          status: { in: ['QUEUED', 'FAILED'] },
          deletedAt: null,
          pipeline: { organizationId: orgId, deletedAt: null },
        },
      });
      if (!item) {
        return null;
      }
      const deletedAt = new Date();
      await tx.post.updateMany({
        where: {
          pipelineQueueItemId: item.id,
          organizationId: orgId,
          deletedAt: null,
        },
        data: { deletedAt },
      });
      return tx.pipelineQueueItem.update({
        where: { id: item.id },
        data: { status: 'REMOVED', deletedAt },
      });
    });
  }

  async scheduleItem(orgId: string, itemId: string, publishDate: Date) {
    return this.withSerializableRetry(async (tx) => {
      const item = await tx.pipelineQueueItem.findFirst({
        where: {
          id: itemId,
          status: { in: ['QUEUED', 'PUBLISHED'] },
          deletedAt: null,
          pipeline: { organizationId: orgId, deletedAt: null },
        },
        include: {
          pipeline: {
            select: {
              timezone: true,
              active: true,
              scheduleSlots: {
                orderBy: [{ dayOfWeek: 'asc' }, { minuteOfDay: 'asc' }],
              },
            },
          },
          posts: {
            where: { parentPostId: null, deletedAt: null },
            include: {
              integration: {
                select: { providerIdentifier: true },
              },
            },
          },
        },
      });
      if (!item) {
        return null;
      }

      if (item.intervalInDays) {
        await this.cloneQueueItemPostsToPipeline(
          tx,
          orgId,
          item.id,
          item.pipelineId,
          item.pipeline,
          {
            intervalInDays: item.intervalInDays,
            repeatAt: getPipelineRepeatDate(
              publishDate,
              item.intervalInDays,
              item.pipeline.timezone
            ),
          }
        );
      }

      await tx.post.updateMany({
        where: {
          pipelineQueueItemId: item.id,
          organizationId: orgId,
          deletedAt: null,
        },
        data: {
          publishDate,
          state: 'QUEUE',
          releaseId: null,
          releaseURL: null,
        },
      });
      await tx.pipelineQueueItem.update({
        where: { id: item.id },
        data: {
          status: 'REMOVED',
          deletedAt: new Date(),
          intervalInDays: null,
        },
      });

      return {
        id: item.id,
        posts: item.posts.map((post: any) => ({
          id: post.id,
          providerIdentifier: post.integration.providerIdentifier,
        })),
      };
    });
  }

  async getSchedulableQueueItem(orgId: string, itemId: string) {
    return this._queueItem.model.pipelineQueueItem.findFirst({
      where: {
        id: itemId,
        status: { in: ['QUEUED', 'PUBLISHED'] },
        deletedAt: null,
        pipeline: { organizationId: orgId, deletedAt: null },
      },
      select: { id: true, status: true },
    });
  }

  async queueItemAtEnd(orgId: string, itemId: string) {
    return this.withSerializableRetry(async (tx) => {
      const item = await tx.pipelineQueueItem.findFirst({
        where: {
          id: itemId,
          status: { in: ['QUEUED', 'PUBLISHED'] },
          deletedAt: null,
          pipeline: { organizationId: orgId, deletedAt: null },
        },
        include: {
          pipeline: {
            select: {
              timezone: true,
              active: true,
              loopStartedAt: true,
              scheduleSlots: {
                orderBy: [{ dayOfWeek: 'asc' }, { minuteOfDay: 'asc' }],
              },
            },
          },
        },
      });
      if (!item) {
        return null;
      }

      if (item.status === 'PUBLISHED') {
        const queued = await this.cloneQueueItemPostsToPipeline(
          tx,
          orgId,
          item.id,
          item.pipelineId,
          item.pipeline
        );
        if (queued) {
          // A post this loop already copied forward goes out one extra time,
          // instead of joining the loop twice.
          const alreadyLooping =
            !!item.loopedAt &&
            !!item.pipeline.loopStartedAt &&
            item.loopedAt >= item.pipeline.loopStartedAt;
          await tx.pipelineQueueItem.update({
            where: { id: alreadyLooping ? queued.id : item.id },
            data: { loopedAt: new Date() },
          });
        }
        return queued;
      }

      const lastQueued = await tx.pipelineQueueItem.findFirst({
        where: {
          pipelineId: item.pipelineId,
          status: PipelineQueueItemStatus.QUEUED,
          deletedAt: null,
          id: { not: itemId },
        },
        orderBy: [{ position: 'desc' }, { createdAt: 'desc' }, { id: 'desc' }],
        select: { id: true },
      });
      const position = await this.positionFor(
        tx,
        item.pipelineId,
        itemId,
        undefined,
        lastQueued?.id
      );

      await tx.pipelineQueueItem.update({
        where: { id: item.id },
        data: { position },
      });

      const queuedCount = await tx.pipelineQueueItem.count({
        where: {
          pipelineId: item.pipelineId,
          status: PipelineQueueItemStatus.QUEUED,
          deletedAt: null,
        },
      });

      return {
        id: item.id,
        queuedCount,
        timezone: item.pipeline.timezone,
        active: item.pipeline.active,
        scheduleSlots: item.pipeline.scheduleSlots,
      };
    });
  }

  async detachPublishedQueueItem(orgId: string, itemId: string) {
    return this.withSerializableRetry(async (tx) => {
      const item = await tx.pipelineQueueItem.findFirst({
        where: {
          id: itemId,
          status: 'PUBLISHED',
          deletedAt: null,
          pipeline: { organizationId: orgId, deletedAt: null },
        },
      });
      if (!item) {
        return null;
      }
      await tx.post.updateMany({
        where: {
          pipelineQueueItemId: item.id,
          organizationId: orgId,
        },
        data: { pipelineQueueItemId: null },
      });
      return tx.pipelineQueueItem.update({
        where: { id: item.id },
        data: { status: 'REMOVED', deletedAt: new Date() },
      });
    });
  }

  async materializeRecurringItems() {
    const items = await this._queueItem.model.pipelineQueueItem.findMany({
      where: {
        intervalInDays: { not: null },
        deletedAt: null,
        pipeline: { deletedAt: null },
        OR: [
          { status: { in: ['PUBLISHED', 'FAILED'] } },
          {
            status: 'PUBLISHING',
            posts: {
              none: {
                parentPostId: null,
                deletedAt: null,
                state: { not: 'PUBLISHED' },
              },
            },
          },
        ],
      },
      orderBy: [{ claimedAt: 'asc' }, { id: 'asc' }],
      select: { id: true },
      take: MAX_RECURRING_ITEMS_PER_SWEEP,
    });
    let created = 0;
    let failed = 0;
    for (const { id } of items) {
      try {
        const repeated = await this.withSerializableRetry((tx) =>
          this.createNextRepeat(tx, id)
        );
        if (repeated) {
          created++;
        }
      } catch (error) {
        failed++;
      }
    }
    return { created, failed };
  }

  private async createNextRepeat(tx: any, itemId: string) {
    const item = await tx.pipelineQueueItem.findFirst({
      where: {
        id: itemId,
        intervalInDays: { not: null },
        status: { in: ['PUBLISHING', 'PUBLISHED', 'FAILED'] },
        deletedAt: null,
        pipeline: { deletedAt: null },
      },
      include: {
        pipeline: {
          select: {
            organizationId: true,
            timezone: true,
            active: true,
            scheduleSlots: {
              orderBy: [{ dayOfWeek: 'asc' }, { minuteOfDay: 'asc' }],
            },
          },
        },
        posts: {
          where: { parentPostId: null, deletedAt: null },
          select: { state: true },
        },
        slotExecutions: {
          orderBy: { scheduledFor: 'desc' },
          take: 1,
          select: { scheduledFor: true },
        },
      },
    });
    if (!item) {
      return false;
    }
    if (
      item.status === 'PUBLISHING' &&
      (!item.posts.length ||
        item.posts.some((post: any) => post.state !== 'PUBLISHED'))
    ) {
      return false;
    }
    const anchor =
      item.slotExecutions[0]?.scheduledFor ||
      item.publishedAt ||
      item.failedAt ||
      item.claimedAt;
    const repeated = anchor
      ? await this.cloneQueueItemPostsToPipeline(
          tx,
          item.pipeline.organizationId,
          item.id,
          item.pipelineId,
          item.pipeline,
          {
            intervalInDays: item.intervalInDays,
            repeatAt: getPipelineRepeatDate(
              anchor,
              item.intervalInDays,
              item.pipeline.timezone
            ),
          }
        )
      : null;
    await tx.pipelineQueueItem.update({
      where: { id: item.id },
      data: { intervalInDays: null, loopedAt: new Date() },
    });
    return !!repeated;
  }

  async refillLoopedQueues() {
    const pipelines = await this._pipeline.model.pipeline.findMany({
      where: {
        active: true,
        deletedAt: null,
        loopStartedAt: { not: null },
        queueItems: { none: { status: 'QUEUED', deletedAt: null } },
        integrations: {
          every: {
            integration: {
              ...activePipelineIntegrationWhere,
              refreshNeeded: false,
            },
          },
        },
      },
      orderBy: { id: 'asc' },
      select: { id: true, loopStartedAt: true },
    });
    let created = 0;
    let failed = 0;
    for (const pipeline of pipelines) {
      const remaining = MAX_LOOPED_ITEMS_PER_SWEEP - created - failed;
      if (remaining <= 0) {
        break;
      }
      const items = await this._queueItem.model.pipelineQueueItem.findMany({
        where: {
          pipelineId: pipeline.id,
          ...loopableQueueItemWhere(pipeline.loopStartedAt!),
        },
        select: {
          id: true,
          slotExecutions: {
            orderBy: { scheduledFor: 'desc' },
            take: 1,
            select: { scheduledFor: true },
          },
        },
      });
      const oldestFirst = items
        .sort(
          (first, second) =>
            +first.slotExecutions[0].scheduledFor -
            +second.slotExecutions[0].scheduledFor
        )
        .slice(0, remaining);
      for (const { id } of oldestFirst) {
        try {
          const looped = await this.withSerializableRetry((tx) =>
            this.loopQueueItem(tx, pipeline.id, id)
          );
          if (looped) {
            created++;
          }
        } catch (error) {
          failed++;
        }
      }
    }
    return { created, failed };
  }

  private async loopQueueItem(tx: any, pipelineId: string, itemId: string) {
    const pipeline = await tx.pipeline.findFirst({
      where: {
        id: pipelineId,
        active: true,
        deletedAt: null,
        loopStartedAt: { not: null },
      },
      select: {
        organizationId: true,
        timezone: true,
        active: true,
        loopStartedAt: true,
        integrations: { select: { integrationId: true, settings: true } },
        scheduleSlots: {
          orderBy: [{ dayOfWeek: 'asc' }, { minuteOfDay: 'asc' }],
        },
      },
    });
    if (!pipeline) {
      return false;
    }
    const item = await tx.pipelineQueueItem.findFirst({
      where: {
        id: itemId,
        pipelineId,
        ...loopableQueueItemWhere(pipeline.loopStartedAt),
      },
      include: {
        posts: {
          where: { parentPostId: null, deletedAt: null },
          select: { integrationId: true },
        },
        skippedIntegrations: { select: { integrationId: true } },
      },
    });
    if (!item) {
      return false;
    }
    const integrationIds: string[] = pipeline.integrations.map(
      (entry: any) => entry.integrationId
    );
    // Channels can change after the item was published, so the copy gains the
    // Pipeline's added channels and loses the removed ones.
    const missingIntegrationIds = integrationIds.filter(
      (id) =>
        ![...item.posts, ...item.skippedIntegrations].some(
          (entry: any) => entry.integrationId === id
        )
    );
    const hasChannels =
      !!missingIntegrationIds.length ||
      item.posts.some((post: any) =>
        integrationIds.includes(post.integrationId)
      );
    const looped = hasChannels
      ? await this.cloneQueueItemPostsToPipeline(
          tx,
          pipeline.organizationId,
          item.id,
          pipelineId,
          pipeline
        )
      : null;
    if (looped && missingIntegrationIds.length) {
      await this.backportAddedIntegrations(
        tx,
        pipeline.organizationId,
        pipelineId,
        missingIntegrationIds,
        pipeline.integrations,
        looped.id
      );
    }
    if (
      looped &&
      item.posts.some(
        (post: any) => !integrationIds.includes(post.integrationId)
      )
    ) {
      await tx.post.updateMany({
        where: {
          pipelineQueueItemId: looped.id,
          organizationId: pipeline.organizationId,
          integrationId: { notIn: integrationIds },
        },
        data: { deletedAt: new Date() },
      });
    }
    await tx.pipelineQueueItem.update({
      where: { id: item.id },
      data: { loopedAt: new Date() },
    });
    return !!looped;
  }

  async stopRepeating(orgId: string, itemId: string) {
    return this.withSerializableRetry(async (tx) => {
      const item = await tx.pipelineQueueItem.findFirst({
        where: {
          id: itemId,
          intervalInDays: { not: null },
          deletedAt: null,
          pipeline: { organizationId: orgId, deletedAt: null },
        },
      });
      if (!item) {
        return null;
      }
      if (item.status !== 'RECURRING') {
        return tx.pipelineQueueItem.update({
          where: { id: item.id },
          data: { intervalInDays: null, repeatAt: null },
        });
      }
      const deletedAt = new Date();
      await tx.post.updateMany({
        where: {
          pipelineQueueItemId: item.id,
          organizationId: orgId,
          deletedAt: null,
        },
        data: { deletedAt },
      });
      return tx.pipelineQueueItem.update({
        where: { id: item.id },
        data: { status: 'REMOVED', deletedAt },
      });
    });
  }

  async setQueueItemInterval(
    orgId: string,
    itemId: string,
    intervalInDays: number
  ) {
    return this.withSerializableRetry(async (tx) => {
      const item = await tx.pipelineQueueItem.findFirst({
        where: {
          id: itemId,
          status: { in: ['QUEUED', 'RECURRING'] },
          deletedAt: null,
          pipeline: { organizationId: orgId, deletedAt: null },
        },
        include: { pipeline: { select: { timezone: true } } },
      });
      if (!item) {
        return null;
      }
      return tx.pipelineQueueItem.update({
        where: { id: item.id },
        data: {
          intervalInDays,
          ...(item.repeatAt && item.intervalInDays
            ? {
                repeatAt: getPipelineRepeatDate(
                  item.repeatAt,
                  intervalInDays - item.intervalInDays,
                  item.pipeline.timezone
                ),
              }
            : {}),
        },
      });
    });
  }

  async getItem(orgId: string, itemId: string) {
    return this._queueItem.model.pipelineQueueItem.findFirst({
      where: {
        id: itemId,
        status: 'QUEUED',
        deletedAt: null,
        pipeline: { organizationId: orgId, deletedAt: null },
      },
      include: {
        posts: {
          where: { parentPostId: null, deletedAt: null },
          select: pipelinePostSelect,
        },
      },
    });
  }

  private async backportAddedIntegrations(
    tx: any,
    orgId: string,
    pipelineId: string,
    addedIntegrationIds: string[],
    pipelineIntegrations: PipelineIntegrationSettings[],
    itemId?: string
  ) {
    const integrations = await tx.integration.findMany({
      where: {
        id: { in: addedIntegrationIds },
        organizationId: orgId,
      },
      select: { id: true, providerIdentifier: true },
    });
    const providerById = new Map<string, string>(
      integrations.map(
        (integration: { id: string; providerIdentifier: string }) => [
          integration.id,
          integration.providerIdentifier,
        ]
      )
    );
    const items = await tx.pipelineQueueItem.findMany({
      where: {
        pipelineId,
        ...(itemId ? { id: itemId } : {}),
        status: { in: ['QUEUED', 'PUBLISHED', 'REMOVED', 'RECURRING'] },
        posts: { some: { deletedAt: null } },
      },
      include: {
        posts: {
          where: { deletedAt: null },
          include: {
            tags: {
              select: { tagId: true },
            },
          },
          orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
        },
      },
    });
    const startedPosts: Array<{ id: string; providerIdentifier: string }> = [];

    for (const integrationId of addedIntegrationIds) {
      const providerIdentifier = providerById.get(integrationId);
      if (!providerIdentifier) {
        continue;
      }
      const pipelineSettings = parsePipelineSettings(
        pipelineIntegrations.find(
          (entry) => entry.integrationId === integrationId
        )?.settings
      );
      for (const item of items) {
        const roots = item.posts.filter((post: any) => !post.parentPostId);
        if (
          !roots.length ||
          roots.some((post: any) => post.integrationId === integrationId)
        ) {
          continue;
        }
        const sourceRoot = roots[0];
        if (sourceRoot.state === 'PUBLISHED') {
          continue;
        }
        const thread = this.collectPostThread(item.posts, sourceRoot.id);
        let parentPostId: string | undefined;
        for (const [index, source] of thread.entries()) {
          const created = await tx.post.create({
            data: {
              organizationId: orgId,
              integrationId,
              content: source.content,
              delay: source.delay,
              group: sourceRoot.group,
              state: sourceRoot.state,
              publishDate: sourceRoot.publishDate,
              settings: JSON.stringify({
                ...pipelineSettings,
                __type: providerIdentifier,
              }),
              image: source.image,
              intervalInDays: source.intervalInDays,
              creationMethod: source.creationMethod,
              pipelineQueueItemId: item.id,
              ...(parentPostId ? { parentPostId } : {}),
            },
          });
          if (index === 0 && source.tags?.length) {
            await tx.tagsPosts.createMany({
              data: source.tags.map((entry: any) => ({
                postId: created.id,
                tagId: entry.tagId,
              })),
              skipDuplicates: true,
            });
          }
          if (index === 0 && sourceRoot.state === 'QUEUE') {
            startedPosts.push({
              id: created.id,
              providerIdentifier,
            });
          }
          parentPostId = created.id;
        }
      }
    }

    return startedPosts;
  }

  // Posts already waiting in a Pipeline follow a change of its settings.
  private async updatePostSettings(
    tx: any,
    where: Prisma.PostWhereInput,
    next: PipelineIntegrationSettings[],
    previous: PipelineIntegrationSettings[] = []
  ) {
    for (const { integrationId, settings } of next) {
      const before = previous.find(
        (entry) => entry.integrationId === integrationId
      )?.settings;
      if (!settings || settings === before) {
        continue;
      }
      const posts = await tx.post.findMany({
        where: { ...where, integrationId, deletedAt: null },
        select: { id: true, settings: true },
      });
      for (const post of posts) {
        await tx.post.update({
          where: { id: post.id },
          data: {
            settings: JSON.stringify(
              withPipelineSettings(
                parsePipelineSettings(post.settings),
                parsePipelineSettings(settings),
                parsePipelineSettings(before)
              )
            ),
          },
        });
      }
    }
  }

  private async cloneQueueItemPostsToPipeline(
    tx: any,
    orgId: string,
    sourceItemId: string,
    destinationPipelineId: string,
    destinationPipeline: {
      timezone: string;
      active: boolean;
      scheduleSlots: { dayOfWeek: number; minuteOfDay: number }[];
    },
    repeat?: { intervalInDays: number; repeatAt: Date }
  ) {
    const sourcePosts = await tx.post.findMany({
      where: {
        pipelineQueueItemId: sourceItemId,
        organizationId: orgId,
        deletedAt: null,
      },
      include: {
        tags: {
          select: { tagId: true },
        },
      },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    });
    const roots = sourcePosts.filter((post: any) => !post.parentPostId);
    if (!roots.length) {
      return null;
    }
    const skippedIntegrations =
      await tx.pipelineQueueItemSkippedIntegration.findMany({
        where: { pipelineQueueItemId: sourceItemId },
        select: { integrationId: true },
      });

    const lastQueued = repeat
      ? null
      : await tx.pipelineQueueItem.findFirst({
          where: {
            pipelineId: destinationPipelineId,
            status: PipelineQueueItemStatus.QUEUED,
            deletedAt: null,
          },
          orderBy: [
            { position: 'desc' },
            { createdAt: 'desc' },
            { id: 'desc' },
          ],
          select: { id: true },
        });
    const position = repeat
      ? 0
      : await this.positionFor(
          tx,
          destinationPipelineId,
          undefined,
          undefined,
          lastQueued?.id
        );
    const newGroup = makeId(10);
    const queueItem = await tx.pipelineQueueItem.create({
      data: {
        pipelineId: destinationPipelineId,
        group: newGroup,
        position,
        status: repeat
          ? PipelineQueueItemStatus.RECURRING
          : PipelineQueueItemStatus.QUEUED,
        ...(repeat || {}),
        ...(skippedIntegrations.length
          ? {
              skippedIntegrations: {
                create: skippedIntegrations.map(
                  (entry: { integrationId: string }) => ({
                    integrationId: entry.integrationId,
                  })
                ),
              },
            }
          : {}),
      },
    });

    for (const root of roots) {
      const thread = this.collectPostThread(sourcePosts, root.id);
      let parentPostId: string | undefined;
      for (const [index, source] of thread.entries()) {
        const created = await tx.post.create({
          data: {
            organizationId: orgId,
            integrationId: source.integrationId,
            content: source.content,
            delay: source.delay,
            group: newGroup,
            state: 'DRAFT',
            publishDate: new Date(),
            settings: source.settings,
            image: source.image,
            intervalInDays: null,
            creationMethod: source.creationMethod,
            pipelineQueueItemId: queueItem.id,
            ...(parentPostId ? { parentPostId } : {}),
          },
        });
        parentPostId = created.id;
        if (index === 0 && source.tags?.length) {
          await tx.tagsPosts.createMany({
            data: source.tags.map((entry: any) => ({
              postId: created.id,
              tagId: entry.tagId,
            })),
            skipDuplicates: true,
          });
        }
      }
    }

    const queuedCount = await tx.pipelineQueueItem.count({
      where: {
        pipelineId: destinationPipelineId,
        status: PipelineQueueItemStatus.QUEUED,
        deletedAt: null,
      },
    });

    return {
      id: queueItem.id,
      queuedCount,
      timezone: destinationPipeline.timezone,
      active: destinationPipeline.active,
      scheduleSlots: destinationPipeline.scheduleSlots,
    };
  }

  private collectPostThread(posts: any[], rootId: string) {
    const result: any[] = [];
    let current = posts.find((post) => post.id === rootId);
    while (current) {
      result.push(current);
      current = posts.find((post) => post.parentPostId === current.id);
    }
    return result;
  }

  private async positionFor(
    tx: any,
    pipelineId: string,
    excludedItemId?: string,
    beforeItemId?: string,
    afterItemId?: string
  ): Promise<number> {
    const where = {
      pipelineId,
      status: PipelineQueueItemStatus.QUEUED,
      deletedAt: null,
      ...(excludedItemId ? { id: { not: excludedItemId } } : {}),
    };
    const items = await tx.pipelineQueueItem.findMany({
      where,
      orderBy: [{ position: 'asc' }, { createdAt: 'asc' }, { id: 'asc' }],
      select: { id: true, position: true },
    });
    const beforeIndex = beforeItemId
      ? items.findIndex((item: any) => item.id === beforeItemId)
      : -1;
    const afterIndex = afterItemId
      ? items.findIndex((item: any) => item.id === afterItemId)
      : -1;
    const insertIndex =
      beforeIndex >= 0
        ? beforeIndex
        : afterIndex >= 0
        ? afterIndex + 1
        : items.length;
    const previous = items[insertIndex - 1]?.position;
    const next = items[insertIndex]?.position;
    if (previous === undefined)
      return (next ?? QUEUE_POSITION_INCREMENT) - QUEUE_POSITION_INCREMENT;
    if (next === undefined) return previous + QUEUE_POSITION_INCREMENT;
    if (next - previous > 1)
      return previous + Math.floor((next - previous) / 2);
    await Promise.all(
      items.map((item: any, index: number) =>
        tx.pipelineQueueItem.update({
          where: { id: item.id },
          data: { position: (index + 1) * QUEUE_POSITION_INCREMENT },
        })
      )
    );
    return (
      insertIndex * QUEUE_POSITION_INCREMENT + QUEUE_POSITION_INCREMENT / 2
    );
  }

  private async withSerializableRetry<T>(
    callback: (tx: any) => Promise<T>
  ): Promise<T> {
    let error: unknown;
    for (let attempt = 0; attempt < TRANSACTION_ATTEMPTS; attempt++) {
      try {
        return await (this._transaction.model as any).$transaction(callback, {
          isolationLevel: Prisma.TransactionIsolationLevel.Serializable,
        });
      } catch (caught: any) {
        error = caught;
        if (caught?.code !== 'P2034' || attempt === TRANSACTION_ATTEMPTS - 1)
          throw caught;
      }
    }
    throw error;
  }
}
