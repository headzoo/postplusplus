'use client';

import { FC, ReactNode, useCallback, useMemo, useRef, useState } from 'react';
import clsx from 'clsx';
import dayjs from 'dayjs';
import { useDrag, useDrop } from 'react-dnd';
import { useClickOutside } from '@mantine/hooks';
import { Button } from '@gitroom/react/form/button';
import { Slider } from '@gitroom/react/form/slider';
import { DNDProvider } from '@gitroom/frontend/components/launches/helpers/dnd.provider';
import { useFetch } from '@gitroom/helpers/utils/custom.fetch';
import {
  useDecisionModal,
  useModals,
} from '@gitroom/frontend/components/layout/new-modal';
import { useToaster } from '@gitroom/react/toaster/toaster';
import { useT } from '@gitroom/react/translation/get.transation.service.client';
import {
  ADD_EDIT_MODAL_OPTIONS,
  AddEditModal,
} from '@gitroom/frontend/components/new-launch/add.edit.modal';
import { ExistingDataContextProvider } from '@gitroom/frontend/components/launches/helpers/use.existing.data';
import { useMediaDirectory } from '@gitroom/react/helpers/use.media.directory';
import { VideoOrImage } from '@gitroom/react/helpers/video.or.image';
import SafeImage from '@gitroom/react/helpers/safe.image';
import { stripHtmlValidation } from '@gitroom/helpers/utils/strip.html.validation';
import { getRepeatList } from '@gitroom/frontend/components/launches/repeat.component';
import { RepeatIcon } from '@gitroom/frontend/components/ui/icons';
import {
  PipelineDetail,
  PipelineQueueItem,
  PipelineSummary,
} from './pipeline.types';
import {
  buildQueueReorderBody,
  formatPipelineQueueError,
  formatPipelineSlot,
  parseApiError,
  pipelineQueueItemCanCleanup,
  pipelineQueueItemCanSchedule,
  shuffleQueuedOrder,
  sortPipelineItemsByStatusDateDescending,
} from './pipeline.utils';
import { useReorderPipelineQueue } from './use.pipeline.queue.order';
import { usePipelineLoop } from './use.pipeline.loop';
import { PipelineCopyToModal } from './pipeline.copy.to.modal';

const queueDragType = 'pipeline-queue-item';

const queueStatusClass = (status: PipelineQueueItem['status']) =>
  status === 'FAILED'
    ? 'border-red-500/40 text-red-500'
    : status === 'PUBLISHING'
    ? 'border-yellow-500/40 text-yellow-500'
    : 'border-newBorder opacity-70';

const QueuePostPreview: FC<{ item: PipelineQueueItem }> = ({ item }) => {
  const t = useT();
  const mediaDir = useMediaDirectory();
  const roots = item.posts.filter((post) => !post.parentPostId);
  const primary = roots[0];
  const content = stripHtmlValidation('none', primary?.content || '').trim();
  const media = primary?.image?.[0];
  const mediaSrc = media
    ? mediaDir.set(media.thumbnail || media.path)
    : undefined;
  const integration = primary?.integration;

  return (
    <div className="flex flex-col gap-[10px] p-[12px] bg-newBgColor min-h-[220px]">
      <div className="flex gap-[8px] items-start">
        <div className="relative min-w-[36px] h-[36px] w-[36px]">
          <img
            src={integration?.picture || '/no-picture.jpg'}
            alt={integration?.name || 'channel'}
            draggable={false}
            className="rounded-full relative z-[2] w-[36px] h-[36px]"
          />
          {integration?.identifier && (
            <SafeImage
              src={`/icons/platforms/${integration.identifier}.png`}
              className="min-w-[16px] min-h-[16px] rounded-full absolute z-10 -bottom-[3px] -end-[3px] border border-newBorder"
              alt={integration.identifier}
              width={16}
              height={16}
            />
          )}
        </div>
        <div className="min-w-0 flex-1">
          <div className="text-[14px] font-[600] truncate">
            {integration?.name || 'Untitled post'}
          </div>
          {integration?.display && (
            <div className="text-[12px] opacity-60 truncate">
              {integration.display}
            </div>
          )}
        </div>
      </div>
      <div className="text-[13px] whitespace-pre-wrap break-words line-clamp-4">
        {content || 'Untitled post'}
      </div>
      {mediaSrc ? (
        <div className="rounded-[10px] overflow-hidden h-[140px] bg-newBgColorInner">
          <VideoOrImage autoplay={false} src={mediaSrc} />
        </div>
      ) : (
        <div className="rounded-[10px] h-[80px] border border-newBorder bg-newBgColorInner flex items-center justify-center text-[12px] opacity-50">
          No media
        </div>
      )}
      {roots.length > 1 && (
        <div className="flex gap-[5px] flex-wrap">
          {roots.map((post) => (
            <span
              key={post.id}
              className="text-[11px] border border-newBorder rounded-full px-[6px] py-[1px]"
            >
              {post.integration.name}
            </span>
          ))}
        </div>
      )}
      {!!item.skippedChannels?.length && (
        <div className="text-[11px] opacity-60">
          {t('pipeline_skipped_channels', 'Skipped')}:{' '}
          {item.skippedChannels.map((channel) => channel.name).join(', ')}
        </div>
      )}
    </div>
  );
};

const QueueItemMenu: FC<{
  canSchedule: boolean;
  locked: boolean;
  cleanupAllowed: boolean;
  onEdit: () => void;
  onNow: () => void;
  onSchedule: () => void;
  onCopyTo: () => void;
  onRemove: () => void;
  onDelete: () => void;
}> = ({
  canSchedule,
  locked,
  cleanupAllowed,
  onEdit,
  onNow,
  onSchedule,
  onCopyTo,
  onRemove,
  onDelete,
}) => {
  const t = useT();
  const [open, setOpen] = useState(false);
  const ref = useClickOutside<HTMLDivElement>(() => setOpen(false));
  const run = (action: () => void) => () => {
    setOpen(false);
    action();
  };

  return (
    <div ref={ref} className="relative">
      <button
        type="button"
        aria-label={t('queue_item_actions', 'Queue item actions')}
        onClick={() => setOpen((current) => !current)}
        className="flex items-center justify-center w-[28px] h-[28px] rounded-[6px] text-menuDots hover:text-menuDotsHover hover:bg-newBgColor"
      >
        <svg
          xmlns="http://www.w3.org/2000/svg"
          width="24"
          height="24"
          viewBox="0 0 24 24"
          fill="none"
        >
          <path
            d="M13.125 12C13.125 12.2225 13.059 12.44 12.9354 12.625C12.8118 12.81 12.6361 12.9542 12.4305 13.0394C12.225 13.1245 11.9988 13.1468 11.7805 13.1034C11.5623 13.06 11.3618 12.9528 11.2045 12.7955C11.0472 12.6382 10.94 12.4377 10.8966 12.2195C10.8532 12.0012 10.8755 11.775 10.9606 11.5695C11.0458 11.3639 11.19 11.1882 11.375 11.0646C11.56 10.941 11.7775 10.875 12 10.875C12.2984 10.875 12.5845 10.9935 12.7955 11.2045C13.0065 11.4155 13.125 11.7016 13.125 12ZM12 6.75C12.2225 6.75 12.44 6.68402 12.625 6.5604C12.81 6.43679 12.9542 6.26109 13.0394 6.05552C13.1245 5.84995 13.1468 5.62375 13.1034 5.40552C13.06 5.1873 12.9528 4.98684 12.7955 4.82951C12.6382 4.67217 12.4377 4.56503 12.2195 4.52162C12.0012 4.47821 11.775 4.50049 11.5695 4.58564C11.3639 4.67078 11.1882 4.81498 11.0646 4.99998C10.941 5.18499 10.875 5.4025 10.875 5.625C10.875 5.92337 10.9935 6.20952 11.2045 6.4205C11.4155 6.63147 11.7016 6.75 12 6.75ZM12 17.25C11.7775 17.25 11.56 17.316 11.375 17.4396C11.19 17.5632 11.0458 17.7389 10.9606 17.9445C10.8755 18.15 10.8532 18.3762 10.8966 18.5945C10.94 18.8127 11.0472 19.0132 11.2045 19.1705C11.3618 19.3278 11.5623 19.435 11.7805 19.4784C11.9988 19.5218 12.225 19.4995 12.4305 19.4144C12.6361 19.3292 12.8118 19.185 12.9354 19C13.059 18.815 13.125 18.5975 13.125 18.375C13.125 18.0766 13.0065 17.7905 12.7955 17.5795C12.5845 17.3685 12.2984 17.25 12 17.25Z"
            fill="currentColor"
          />
        </svg>
      </button>
      {open && (
        <div className="z-[300] absolute end-0 bottom-full mb-[6px] min-w-[140px] bg-newBgColorInner p-[8px] menu-shadow flex flex-col rounded-[8px] border border-newBorder">
          <button
            type="button"
            disabled={!canSchedule || locked}
            onClick={run(onEdit)}
            className="px-[10px] py-[8px] text-[13px] rounded-[6px] text-start hover:bg-newBgColor disabled:opacity-40 disabled:cursor-not-allowed disabled:pointer-events-none"
          >
            {t('edit', 'Edit')}
          </button>
          <button
            type="button"
            disabled={!canSchedule || locked}
            onClick={run(onNow)}
            className="px-[10px] py-[8px] text-[13px] rounded-[6px] text-start hover:bg-newBgColor disabled:opacity-40 disabled:cursor-not-allowed disabled:pointer-events-none"
          >
            {t('now', 'Now')}
          </button>
          <button
            type="button"
            disabled={!canSchedule || locked}
            onClick={run(onSchedule)}
            className="px-[10px] py-[8px] text-[13px] rounded-[6px] text-start hover:bg-newBgColor disabled:opacity-40 disabled:cursor-not-allowed disabled:pointer-events-none"
          >
            {t('schedule', 'Schedule')}
          </button>
          <button
            type="button"
            disabled={!canSchedule || locked}
            onClick={run(onCopyTo)}
            className="px-[10px] py-[8px] text-[13px] rounded-[6px] text-start hover:bg-newBgColor disabled:opacity-40 disabled:cursor-not-allowed disabled:pointer-events-none"
          >
            {t('copy_to', 'Copy to')}
          </button>
          <button
            type="button"
            disabled={!cleanupAllowed || locked}
            onClick={run(onRemove)}
            className="px-[10px] py-[8px] text-[13px] rounded-[6px] text-start hover:bg-newBgColor disabled:opacity-40 disabled:cursor-not-allowed disabled:pointer-events-none"
          >
            {t('remove', 'Remove')}
          </button>
          <button
            type="button"
            disabled={!cleanupAllowed || locked}
            onClick={run(onDelete)}
            className="px-[10px] py-[8px] text-[13px] rounded-[6px] text-start hover:bg-newBgColor disabled:opacity-40 disabled:cursor-not-allowed disabled:pointer-events-none"
          >
            {t('delete', 'Delete')}
          </button>
        </div>
      )}
    </div>
  );
};

const QueueItem: FC<{
  item: PipelineQueueItem;
  index: number;
  queue: PipelineQueueItem[];
  projectedFor?: string;
  timezone: string;
  pending: boolean;
  onMove: (from: number, to: number) => void;
  onReorderLocal: (from: number, to: number) => void;
  onDragStart: () => void;
  onDragEnd: () => void;
  onAction: (
    item: PipelineQueueItem,
    action: 'remove' | 'delete' | 'publish-now'
  ) => void;
  onMoveTo: (item: PipelineQueueItem, pipelineId: string) => void;
  onSchedule: (item: PipelineQueueItem) => void;
  onCopyTo: (item: PipelineQueueItem) => void;
  onEdit: (item: PipelineQueueItem) => void;
  destinations: PipelineSummary[];
}> = ({
  item,
  index,
  queue,
  projectedFor,
  timezone,
  pending,
  onMove,
  onReorderLocal,
  onDragStart,
  onDragEnd,
  onAction,
  onMoveTo,
  onSchedule,
  onCopyTo,
  onEdit,
  destinations,
}) => {
  const locked = pending || item.status === 'PUBLISHING';
  const queued = item.status === 'QUEUED';
  const canSchedule = pipelineQueueItemCanSchedule(item.status);
  const cleanupAllowed = pipelineQueueItemCanCleanup(item.status);
  const queueError = item.error ? formatPipelineQueueError(item.error) : null;
  const [{ isDragging }, drag] = useDrag(
    () => ({
      type: queueDragType,
      item: () => {
        onDragStart();
        return { id: item.id, index };
      },
      end: () => {
        onDragEnd();
      },
      canDrag: !locked && item.status === 'QUEUED',
      collect: (monitor) => ({ isDragging: monitor.isDragging() }),
    }),
    [index, item.id, item.status, locked, onDragEnd, onDragStart]
  );
  const [, drop] = useDrop(
    () => ({
      accept: queueDragType,
      canDrop: () => item.status === 'QUEUED' && !locked,
      hover: (dragged: {
        id: string;
        index: number;
        lastTargetId?: string;
      }) => {
        if (
          dragged.id === item.id ||
          dragged.lastTargetId === item.id ||
          item.status !== 'QUEUED'
        ) {
          return;
        }
        if (dragged.index !== index) {
          onReorderLocal(dragged.index, index);
          dragged.index = index;
        }
        dragged.lastTargetId = item.id;
      },
      drop: () => {
        onDragEnd();
      },
    }),
    [index, item.id, item.status, locked, onDragEnd, onReorderLocal]
  );

  return (
    <div
      // @ts-ignore react-dnd connector type
      ref={drop}
      className="relative h-full"
    >
      <div
        className={clsx(
          'h-full rounded-[8px] border border-newBorder bg-newBgColorInner flex flex-col',
          isDragging && 'opacity-40'
        )}
      >
        <div
          // @ts-ignore react-dnd connector type
          ref={drag}
          className={clsx(
            'relative flex-1 overflow-hidden rounded-t-[8px] select-none',
            queued && !locked
              ? 'cursor-grab active:cursor-grabbing'
              : 'cursor-default'
          )}
          aria-label={queued ? 'Drag to reorder queue item' : undefined}
        >
          <button
            type="button"
            disabled={locked || item.status !== 'QUEUED'}
            className="absolute z-[2] top-[8px] start-[8px] pointer-events-none opacity-60 px-[4px] bg-newBgColorInner rounded-[4px]"
            aria-hidden="true"
            tabIndex={-1}
          >
            ⠿
          </button>
          <QueuePostPreview item={item} />
        </div>
        <div className="relative z-[3] p-[12px] border-t border-newBorder flex flex-col gap-[8px] rounded-b-[8px]">
          <div className="flex items-start justify-between gap-[8px]">
            <div className="min-w-0 flex flex-wrap gap-[6px] items-center">
              <span className="font-[600] text-[13px]">#{index + 1}</span>
              <span
                className={clsx(
                  'text-[11px] px-[7px] py-[2px] rounded-full border',
                  queueStatusClass(item.status)
                )}
              >
                {item.status}
              </span>
              {!!item.intervalInDays && (
                <span
                  className="opacity-70"
                  data-tooltip-id="tooltip"
                  data-tooltip-content="Recurring post"
                  aria-label="Recurring post"
                >
                  <RepeatIcon size={14} />
                </span>
              )}
              {projectedFor && (
                <span className="text-[12px] opacity-70">
                  Pipeline time: {formatPipelineSlot(projectedFor, timezone)}
                </span>
              )}
            </div>
            <QueueItemMenu
              canSchedule={canSchedule}
              locked={locked}
              cleanupAllowed={cleanupAllowed}
              onEdit={() => onEdit(item)}
              onNow={() => onAction(item, 'publish-now')}
              onSchedule={() => onSchedule(item)}
              onCopyTo={() => onCopyTo(item)}
              onRemove={() => onAction(item, 'remove')}
              onDelete={() => onAction(item, 'delete')}
            />
          </div>
          {queueError && (
            <div
              className="text-[12px] text-red-500 whitespace-pre-wrap break-words line-clamp-3"
              data-tooltip-id="tooltip"
              data-tooltip-content={queueError.full}
            >
              {queueError.display}
            </div>
          )}
          <div className="flex gap-[6px] items-center flex-wrap opacity-80">
            <button
              type="button"
              disabled={!queued || locked || index === 0}
              onClick={() => onMove(index, index - 1)}
              className="h-[28px] min-w-[28px] px-[8px] rounded-[6px] border border-newBorder bg-newBgColor text-[12px] disabled:opacity-40 disabled:cursor-not-allowed"
              aria-label="Move up"
            >
              ↑
            </button>
            <button
              type="button"
              disabled={!queued || locked || index === queue.length - 1}
              onClick={() => onMove(index, index + 1)}
              className="h-[28px] min-w-[28px] px-[8px] rounded-[6px] border border-newBorder bg-newBgColor text-[12px] disabled:opacity-40 disabled:cursor-not-allowed"
              aria-label="Move down"
            >
              ↓
            </button>
            <select
              disabled={!queued || locked || !destinations.length}
              className="bg-newBgColor border border-newBorder rounded-[6px] text-[12px] max-w-[150px] h-[28px] disabled:opacity-40"
              defaultValue=""
              onChange={(event) => {
                if (event.target.value) onMoveTo(item, event.target.value);
              }}
            >
              <option value="">Move to…</option>
              {destinations.map((pipeline) => (
                <option key={pipeline.id} value={pipeline.id}>
                  {pipeline.name}
                </option>
              ))}
            </select>
          </div>
        </div>
      </div>
    </div>
  );
};

const RecurringItem: FC<{
  item: PipelineQueueItem;
  projectedFor?: string;
  timezone: string;
  pending: boolean;
  onEdit: (item: PipelineQueueItem) => void;
  onStop: (item: PipelineQueueItem) => void;
}> = ({ item, projectedFor, timezone, pending, onEdit, onStop }) => {
  const t = useT();
  const interval =
    getRepeatList(t).find((option) => option.value === item.intervalInDays)
      ?.label || `${item.intervalInDays} ${t('days', 'Days')}`;
  const nextRepeat =
    item.status === 'RECURRING'
      ? formatPipelineSlot(projectedFor || item.repeatAt || undefined, timezone)
      : item.status === 'QUEUED'
      ? projectedFor
        ? `${t('pipeline_repeat_in_queue', 'In queue')} · ${formatPipelineSlot(
            projectedFor,
            timezone
          )}`
        : t('pipeline_repeat_in_queue', 'In queue')
      : item.status === 'PUBLISHING'
      ? t('pipeline_repeat_publishing', 'Publishing now')
      : t('pipeline_repeat_scheduling', 'Scheduling the next repeat');
  const canEdit = item.status === 'RECURRING' || item.status === 'QUEUED';

  return (
    <div className="h-full rounded-[8px] border border-newBorder bg-newBgColorInner flex flex-col">
      <div className="relative flex-1 overflow-hidden rounded-t-[8px]">
        <QueuePostPreview item={item} />
      </div>
      <div className="p-[12px] border-t border-newBorder flex flex-col gap-[8px] rounded-b-[8px]">
        <div className="flex items-center gap-[6px] text-[13px] font-[600]">
          <RepeatIcon size={14} />
          <span>
            {t('pipeline_repeat_every', 'Every')} {interval}
          </span>
        </div>
        <div className="text-[12px] opacity-70">
          {t('pipeline_next_repeat', 'Next repeat')}: {nextRepeat}
        </div>
        <div className="flex gap-[6px] items-center flex-wrap">
          <button
            type="button"
            disabled={pending || !canEdit}
            onClick={() => onEdit(item)}
            className="h-[28px] px-[8px] rounded-[6px] border border-newBorder bg-newBgColor text-[12px] disabled:opacity-40 disabled:cursor-not-allowed"
          >
            {t('pipeline_repeat_edit_content', 'Edit content')}
          </button>
          <button
            type="button"
            disabled={pending}
            onClick={() => onStop(item)}
            className="h-[28px] px-[8px] rounded-[6px] border border-newBorder bg-newBgColor text-[12px] text-red-500 disabled:opacity-40 disabled:cursor-not-allowed"
          >
            {t('pipeline_repeat_stop', 'Stop repeating')}
          </button>
        </div>
      </div>
    </div>
  );
};

const PipelineItemsBox: FC<{
  title: string;
  action?: ReactNode;
  empty: boolean;
  emptyText: string;
  children: ReactNode;
}> = ({ title, action, empty, emptyText, children }) => (
  <section
    aria-label={title}
    className="shrink-0 rounded-[12px] border border-newBorder bg-newBgColor"
  >
    <div className="px-[20px] py-[14px] border-b border-newBorder flex items-center justify-between gap-[12px]">
      <h2 className="text-[16px] font-[600]">{title}</h2>
      {action}
    </div>
    <div className="p-[16px]">
      {empty ? (
        <div className="text-[13px] opacity-60">{emptyText}</div>
      ) : (
        children
      )}
    </div>
  </section>
);

export const PipelineQueue: FC<{
  pipeline: PipelineDetail;
  pipelines: PipelineSummary[];
  mutate: () => Promise<PipelineDetail | undefined>;
  mutateList?: () => Promise<PipelineSummary[] | undefined>;
}> = ({ pipeline, pipelines, mutate, mutateList }) => {
  const t = useT();
  const fetch = useFetch();
  const reorderQueue = useReorderPipelineQueue();
  const setPipelineLoop = usePipelineLoop();
  const modal = useModals();
  const decision = useDecisionModal();
  const toaster = useToaster();
  const [items, setItems] = useState(pipeline.queueItems);
  const [pending, setPending] = useState(false);
  const itemsRef = useRef(items);
  const dragStartOrderRef = useRef<string[] | null>(null);
  itemsRef.current = items;
  const projections = useMemo(
    () =>
      new Map(
        pipeline.projections.map((projection) => [
          projection.itemId,
          projection.projectedFor,
        ])
      ),
    [pipeline.projections]
  );
  const queue = items.filter((item) => item.status === 'QUEUED');
  const nonQueuedItems = items.filter((item) => item.status !== 'QUEUED');
  const publishingItems = sortPipelineItemsByStatusDateDescending(
    items.filter((item) => item.status === 'PUBLISHING')
  );
  const failedItems = sortPipelineItemsByStatusDateDescending(
    items.filter((item) => item.status === 'FAILED')
  );
  const publishedItems = sortPipelineItemsByStatusDateDescending(
    items.filter((item) => item.status === 'PUBLISHED')
  );
  const recurringItems = items.filter((item) => !!item.intervalInDays);
  const destinations = pipelines.filter(
    (candidate) =>
      candidate.id !== pipeline.id &&
      candidate.channels
        .map((channel) => channel.id)
        .sort()
        .join(',') ===
        pipeline.channels
          .map((channel) => channel.id)
          .sort()
          .join(',')
  );

  const refresh = useCallback(async () => {
    const result = await mutate();
    if (result) setItems(result.queueItems);
    await mutateList?.();
  }, [mutate, mutateList]);
  const beginDrag = useCallback(() => {
    dragStartOrderRef.current = itemsRef.current
      .filter((item) => item.status === 'QUEUED')
      .map((item) => item.id);
  }, []);
  const reorderLocal = useCallback((from: number, to: number) => {
    if (from === to) {
      return;
    }
    setItems((current) => {
      const queued = current.filter((item) => item.status === 'QUEUED');
      const rest = current.filter((item) => item.status !== 'QUEUED');
      if (from < 0 || to < 0 || from >= queued.length || to >= queued.length) {
        return current;
      }
      const next = [...queued];
      const [moved] = next.splice(from, 1);
      next.splice(to, 0, moved);
      const reordered = [...next, ...rest];
      itemsRef.current = reordered;
      return reordered;
    });
  }, []);
  const persistDragReorder = useCallback(async () => {
    const startIds = dragStartOrderRef.current;
    dragStartOrderRef.current = null;
    if (!startIds) {
      return;
    }
    const queued = itemsRef.current.filter((item) => item.status === 'QUEUED');
    const currentIds = queued.map((item) => item.id);
    if (
      startIds.length !== currentIds.length ||
      startIds.every((id, index) => id === currentIds[index])
    ) {
      return;
    }
    setPending(true);
    try {
      await reorderQueue(pipeline.id, { itemIds: currentIds });
      await refresh();
    } catch (error: any) {
      const byId = new Map(itemsRef.current.map((item) => [item.id, item]));
      const restoredQueue = startIds
        .map((id) => byId.get(id))
        .filter((item): item is PipelineQueueItem => Boolean(item));
      const rest = itemsRef.current.filter((item) => item.status !== 'QUEUED');
      setItems([...restoredQueue, ...rest]);
      toaster.show(error?.message || 'Unable to reorder queue.', 'warning');
    } finally {
      setPending(false);
    }
  }, [pipeline.id, refresh, reorderQueue, toaster]);
  const move = useCallback(
    async (from: number, to: number) => {
      if (from === to || pending) return;
      const next = [...queue];
      const [item] = next.splice(from, 1);
      next.splice(to, 0, item);
      setItems([...next, ...nonQueuedItems]);
      setPending(true);
      try {
        await fetch(`/pipelines/${pipeline.id}/items/${item.id}/reorder`, {
          method: 'POST',
          body: JSON.stringify(buildQueueReorderBody(next, to)),
        });
        await refresh();
      } catch (error: any) {
        setItems(pipeline.queueItems);
        toaster.show(error?.message || 'Unable to reorder queue.', 'warning');
      } finally {
        setPending(false);
      }
    },
    [
      fetch,
      nonQueuedItems,
      pending,
      pipeline.id,
      pipeline.queueItems,
      queue,
      refresh,
      toaster,
    ]
  );
  const shuffle = useCallback(async () => {
    if (pending || queue.length < 2) {
      return;
    }
    const shuffled = shuffleQueuedOrder(queue);
    const previousItems = items;
    setItems([...shuffled, ...nonQueuedItems]);
    setPending(true);
    try {
      await reorderQueue(pipeline.id, {
        itemIds: shuffled.map((item) => item.id),
      });
      await refresh();
      toaster.show('Queue shuffled.', 'success');
    } catch (error: any) {
      setItems(previousItems);
      await refresh();
      toaster.show(error?.message || 'Unable to shuffle queue.', 'warning');
    } finally {
      setPending(false);
    }
  }, [
    items,
    nonQueuedItems,
    pending,
    pipeline.id,
    queue,
    refresh,
    reorderQueue,
    toaster,
  ]);
  const action = useCallback(
    async (
      item: PipelineQueueItem,
      type: 'remove' | 'delete' | 'publish-now'
    ) => {
      const isPublishedRepublish =
        type === 'publish-now' && item.status === 'PUBLISHED';
      const actionText =
        type === 'publish-now'
          ? isPublishedRepublish
            ? 'Republish now'
            : 'Publish now'
          : type === 'delete'
          ? 'Delete'
          : 'Remove';
      const description =
        type === 'publish-now'
          ? isPublishedRepublish
            ? 'This post was already published. Publishing now will post it again to the connected channels and remove it from the Pipeline history.'
            : 'This will detach the item and publish its channel posts immediately.'
          : type === 'delete'
          ? 'This will delete this content from the Pipeline and soft-delete its channel posts.'
          : 'This will remove the item from the Pipeline but keep its channel posts as drafts.';
      const approved = await decision.open({
        title: `${actionText} this Pipeline item?`,
        description:
          item.intervalInDays && type !== 'publish-now'
            ? `${description} This also stops it repeating.`
            : description,
        approveLabel: 'Confirm',
        cancelLabel: 'Cancel',
      });
      if (!approved) return;
      setPending(true);
      try {
        await fetch(`/pipelines/items/${item.id}/action`, {
          method: 'POST',
          body: JSON.stringify({
            action: type,
            ...(isPublishedRepublish ? { republish: true } : {}),
          }),
        });
        await refresh();
      } catch (error: any) {
        toaster.show(
          error?.message || 'Unable to update queue item.',
          'warning'
        );
      } finally {
        setPending(false);
      }
    },
    [decision, fetch, refresh, toaster]
  );
  const moveTo = useCallback(
    async (item: PipelineQueueItem, destinationPipelineId: string) => {
      setPending(true);
      try {
        await fetch(`/pipelines/items/${item.id}/move`, {
          method: 'POST',
          body: JSON.stringify({ destinationPipelineId }),
        });
        await refresh();
        toaster.show(
          'Item moved. Destination projections were updated.',
          'success'
        );
      } catch (error: any) {
        toaster.show(error?.message || 'Unable to move queue item.', 'warning');
      } finally {
        setPending(false);
      }
    },
    [fetch, refresh, toaster]
  );
  const schedule = useCallback(
    async (item: PipelineQueueItem) => {
      if (item.status === 'PUBLISHED') {
        const approved = await decision.open({
          title: 'Queue this published post again?',
          description:
            'This post was already published. Scheduling will create a copy at the end of the Pipeline queue for the next available recurring slot. The original published item stays in Pipeline history.',
          approveLabel: 'Confirm',
          cancelLabel: 'Cancel',
        });
        if (!approved) return;
      }
      setPending(true);
      try {
        const response = await fetch(
          `/pipelines/items/${item.id}/queue-at-end`,
          {
            method: 'POST',
            body: JSON.stringify({
              ...(item.status === 'PUBLISHED' ? { republish: true } : {}),
            }),
          }
        );
        const result = await response.json().catch(() => ({}));
        await refresh();
        if (result?.projectedFor) {
          toaster.show(
            `Queued for ${formatPipelineSlot(
              result.projectedFor,
              pipeline.timezone
            )}.`,
            'success'
          );
        } else {
          toaster.show('Moved to the end of the Pipeline queue.', 'success');
        }
      } catch (error: any) {
        toaster.show(
          error?.message || 'Unable to schedule queue item.',
          'warning'
        );
      } finally {
        setPending(false);
      }
    },
    [decision, fetch, pipeline.timezone, refresh, toaster]
  );
  const stopRepeating = useCallback(
    async (item: PipelineQueueItem) => {
      const approved = await decision.open({
        title: 'Stop repeating this post?',
        description:
          item.status === 'RECURRING'
            ? 'The next repeat will be removed. Posts that already went out stay published.'
            : 'This post will still publish once, but will not repeat afterwards.',
        approveLabel: 'Confirm',
        cancelLabel: 'Cancel',
      });
      if (!approved) return;
      setPending(true);
      try {
        const response = await fetch(`/pipelines/items/${item.id}/action`, {
          method: 'POST',
          body: JSON.stringify({ action: 'stop-repeat' }),
        });
        if (!response.ok) {
          throw new Error(await parseApiError(response));
        }
        await refresh();
        toaster.show('Stopped repeating.', 'success');
      } catch (error: any) {
        toaster.show(error?.message || 'Unable to stop repeating.', 'warning');
      } finally {
        setPending(false);
      }
    },
    [decision, fetch, refresh, toaster]
  );
  const toggleLoop = useCallback(
    async (value: 'on' | 'off') => {
      if (value === 'on') {
        const approved = await decision.open({
          title: t('pipeline_loop_confirm_title', 'Loop this queue?'),
          description: t(
            'pipeline_loop_confirm_description',
            'When the queue is empty, posts published from now on go back into it in the same order and publish again, until you turn this off. Posts from RSS feeds and posts with their own repeat are not looped. A short queue repeats often, and some platforms reject or limit duplicate posts.'
          ),
          approveLabel: t('pipeline_loop_confirm', 'Loop queue'),
          cancelLabel: t('cancel', 'Cancel'),
        });
        if (!approved) return;
      }
      setPending(true);
      try {
        await setPipelineLoop(pipeline.id, value === 'on');
        await refresh();
      } catch (error: any) {
        toaster.show(
          error?.message || 'Unable to update queue looping.',
          'warning'
        );
      } finally {
        setPending(false);
      }
    },
    [decision, pipeline.id, refresh, setPipelineLoop, t, toaster]
  );
  const copyTo = useCallback(
    (item: PipelineQueueItem) => {
      modal.openModal({
        title: t('copy_to_pipeline', 'Copy to Pipeline'),
        withCloseButton: true,
        classNames: {
          modal: 'w-[100%] max-w-[420px] text-textColor',
        },
        children: (
          <PipelineCopyToModal
            destinations={destinations}
            onCopy={async (destinationPipelineId) => {
              setPending(true);
              try {
                const response = await fetch(
                  `/pipelines/items/${item.id}/copy`,
                  {
                    method: 'POST',
                    body: JSON.stringify({ destinationPipelineId }),
                  }
                );
                if (!response.ok) {
                  throw new Error(await parseApiError(response));
                }
                const result = await response.json().catch(() => ({}));
                await refresh();
                const destination = destinations.find(
                  (pipelineOption) =>
                    pipelineOption.id === destinationPipelineId
                );
                if (result?.projectedFor) {
                  toaster.show(
                    `Copied to ${
                      destination?.name || 'Pipeline'
                    } for ${formatPipelineSlot(
                      result.projectedFor,
                      destination?.timezone || pipeline.timezone
                    )}.`,
                    'success'
                  );
                } else {
                  toaster.show(
                    `Copied to ${destination?.name || 'Pipeline'}.`,
                    'success'
                  );
                }
              } catch (error: any) {
                toaster.show(
                  error?.message || 'Unable to copy queue item.',
                  'warning'
                );
                throw error;
              } finally {
                setPending(false);
              }
            }}
          />
        ),
      });
    },
    [destinations, fetch, modal, pipeline.timezone, refresh, t, toaster]
  );
  const edit = useCallback(
    (item: PipelineQueueItem) => {
      const channels = item.posts
        .filter((post) => !post.parentPostId)
        .map((root) => ({
          integration: root.integration.id,
          posts: item.posts
            .filter((post) => post.integration.id === root.integration.id)
            .map((post) => ({
              ...post,
              intervalInDays: item.intervalInDays,
            })),
          settings: root.settings || {},
        }));
      const publishDate = channels[0]?.posts?.[0]?.publishDate;
      modal.openModal({
        ...ADD_EDIT_MODAL_OPTIONS,
        children: (
          <ExistingDataContextProvider
            value={{
              integration: channels[0]?.integration,
              group: item.group,
              posts: channels[0]?.posts || [],
              settings: channels[0]?.settings || {},
              channels,
              pipelineId: pipeline.id,
              pipelineQueueItemId: item.id,
              pipelineQueueItemStatus: item.status,
            }}
          >
            <AddEditModal
              allIntegrations={pipeline.channels}
              integrations={pipeline.channels}
              date={publishDate ? dayjs(publishDate) : dayjs()}
              reopenModal={() => {}}
              mutate={refresh}
            />
          </ExistingDataContextProvider>
        ),
      });
    },
    [modal, pipeline.channels, pipeline.id, refresh]
  );

  const renderItems = (sectionItems: PipelineQueueItem[]) => (
    <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-[12px]">
      {sectionItems.map((item, index) => (
        <QueueItem
          key={item.id}
          item={item}
          index={index}
          queue={sectionItems}
          projectedFor={projections.get(item.id)}
          timezone={pipeline.timezone}
          pending={pending}
          onMove={move}
          onReorderLocal={reorderLocal}
          onDragStart={beginDrag}
          onDragEnd={persistDragReorder}
          onAction={action}
          onMoveTo={moveTo}
          onSchedule={schedule}
          onCopyTo={copyTo}
          onEdit={edit}
          destinations={destinations}
        />
      ))}
    </div>
  );

  return (
    <DNDProvider>
      <div className="flex flex-col gap-[16px]">
        <PipelineItemsBox
          title="Queue"
          empty={!queue.length}
          emptyText={
            pipeline.loopQueue
              ? t(
                  'pipeline_loop_empty',
                  'No queued items. Looped posts come back here after they publish.'
                )
              : 'No queued items.'
          }
          action={
            <div className="flex items-center gap-[12px] flex-wrap">
              <div
                className="flex items-center gap-[8px]"
                data-tooltip-id="tooltip"
                data-tooltip-content={t(
                  'pipeline_loop_tooltip',
                  'Refill the queue with its published posts when it runs out'
                )}
              >
                <span className="text-[12px] opacity-70">
                  {t('pipeline_loop', 'Loop queue')}
                </span>
                <Slider
                  value={pipeline.loopQueue ? 'on' : 'off'}
                  onChange={toggleLoop}
                  disabled={pending}
                  fill={true}
                />
              </div>
              <Button
                secondary
                disabled={pending || queue.length < 2}
                onClick={shuffle}
                aria-label="Shuffle queued posts"
                data-tooltip-id="tooltip"
                data-tooltip-content="Randomize the order of queued posts"
              >
                Shuffle
              </Button>
            </div>
          }
        >
          {renderItems(queue)}
        </PipelineItemsBox>

        <PipelineItemsBox
          title={t('pipeline_recurring', 'Recurring')}
          empty={!recurringItems.length}
          emptyText={t('pipeline_no_recurring', 'No recurring posts.')}
        >
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-[12px]">
            {recurringItems.map((item) => (
              <RecurringItem
                key={item.id}
                item={item}
                projectedFor={projections.get(item.id)}
                timezone={pipeline.timezone}
                pending={pending}
                onEdit={edit}
                onStop={stopRepeating}
              />
            ))}
          </div>
        </PipelineItemsBox>

        {!!publishingItems.length && (
          <PipelineItemsBox
            title="Publishing"
            empty={false}
            emptyText="No publishing items."
          >
            {renderItems(publishingItems)}
          </PipelineItemsBox>
        )}

        {!!failedItems.length && (
          <PipelineItemsBox
            title="Failed"
            empty={false}
            emptyText="No failed items."
          >
            {renderItems(failedItems)}
          </PipelineItemsBox>
        )}

        {!!publishedItems.length && (
          <PipelineItemsBox
            title="Published"
            empty={false}
            emptyText="No published items."
          >
            {renderItems(publishedItems)}
          </PipelineItemsBox>
        )}
      </div>
    </DNDProvider>
  );
};
