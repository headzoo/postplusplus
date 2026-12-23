/**
 * @jest-environment ./jest.jsdom.environment.js
 */

import React from 'react';
import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import { PipelineQueue } from './pipeline.queue';
import {
  PipelineDetail,
  PipelineQueueItem,
} from '@gitroom/frontend/components/pipelines/pipeline.types';

jest.mock('react-dnd', () => ({
  useDrag: () => [{ isDragging: false }, jest.fn()],
  useDrop: () => [{}, jest.fn()],
}));

jest.mock('@mantine/hooks', () => ({
  useClickOutside: () => ({ current: null }),
}));

jest.mock('@gitroom/frontend/components/launches/helpers/dnd.provider', () => ({
  DNDProvider: ({ children }: { children: React.ReactNode }) => children,
}));

const mockFetch = jest.fn();
const mockDecisionOpen = jest.fn();

jest.mock('@gitroom/helpers/utils/custom.fetch', () => ({
  useFetch: () => mockFetch,
}));

jest.mock('@gitroom/frontend/components/layout/new-modal', () => ({
  useModals: () => ({ openModal: jest.fn() }),
  useDecisionModal: () => ({ open: mockDecisionOpen }),
}));

jest.mock('@gitroom/frontend/components/launches/repeat.component', () => ({
  getRepeatList: () => [
    { value: 7, label: 'Week' },
    { value: 14, label: 'Two Weeks' },
  ],
}));

jest.mock('@gitroom/frontend/components/ui/icons', () => ({
  RepeatIcon: () => null,
}));

jest.mock('@gitroom/react/toaster/toaster', () => ({
  useToaster: () => ({ show: jest.fn() }),
}));

jest.mock('@gitroom/react/translation/get.transation.service.client', () => ({
  useT: () => (_key: string, fallback: string) => fallback,
}));

jest.mock('@gitroom/react/form/button', () => ({
  Button: ({
    children,
    secondary: _secondary,
    ...props
  }: React.ComponentProps<'button'> & { secondary?: boolean }) => (
    <button type="button" {...props}>
      {children}
    </button>
  ),
}));

jest.mock('@gitroom/frontend/components/new-launch/add.edit.modal', () => ({
  ADD_EDIT_MODAL_OPTIONS: {},
  AddEditModal: () => null,
}));

jest.mock(
  '@gitroom/frontend/components/launches/helpers/use.existing.data',
  () => ({
    ExistingDataContextProvider: ({
      children,
    }: {
      children: React.ReactNode;
    }) => children,
  })
);

jest.mock('@gitroom/react/helpers/use.media.directory', () => ({
  useMediaDirectory: () => ({ set: (path: string) => path }),
}));

jest.mock('@gitroom/react/helpers/video.or.image', () => ({
  VideoOrImage: () => null,
}));

jest.mock('@gitroom/react/helpers/safe.image', () => ({
  __esModule: true,
  default: () => null,
}));

jest.mock('@gitroom/helpers/utils/strip.html.validation', () => ({
  stripHtmlValidation: (_mode: string, content: string) => content,
}));

jest.mock('./use.pipeline.queue.order', () => ({
  useReorderPipelineQueue: () => jest.fn(),
}));

const mockSetPipelineLoop = jest.fn();

jest.mock('./use.pipeline.loop', () => ({
  usePipelineLoop: () => mockSetPipelineLoop,
}));

jest.mock('@gitroom/react/form/slider', () => ({
  Slider: ({
    value,
    disabled,
    onChange,
  }: {
    value: 'on' | 'off';
    disabled?: boolean;
    onChange: (value: 'on' | 'off') => void;
  }) => (
    <button
      type="button"
      role="switch"
      aria-checked={value === 'on'}
      disabled={disabled}
      onClick={() => onChange(value === 'on' ? 'off' : 'on')}
    />
  ),
}));

jest.mock('./pipeline.copy.to.modal', () => ({
  PipelineCopyToModal: () => null,
}));

const integration = {
  id: 'channel',
  name: 'Channel',
  display: 'Channel',
  identifier: 'x',
  picture: '',
} as any;

const queueItem = (
  id: string,
  status: PipelineQueueItem['status'],
  position: number,
  statusDate?: string
): PipelineQueueItem => ({
  id,
  group: id,
  status,
  position,
  posts: [
    {
      id: `${id}-post`,
      content: `${id} content`,
      delay: 0,
      integration,
    },
  ],
  ...(status === 'PUBLISHING' ? { claimedAt: statusDate } : {}),
  ...(status === 'FAILED' ? { failedAt: statusDate } : {}),
  ...(status === 'PUBLISHED' ? { publishedAt: statusDate } : {}),
});

const pipeline: PipelineDetail = {
  id: 'pipeline',
  name: 'Pipeline',
  timezone: 'UTC',
  color: '#eb3825',
  active: true,
  loopQueue: false,
  scheduleRevision: 1,
  channels: [integration],
  queueCount: 1,
  scheduleSlots: [],
  integrations: [],
  blockedContextDocuments: [],
  queueItems: [
    queueItem('queued', 'QUEUED', 1),
    queueItem('publishing-old', 'PUBLISHING', 2, '2026-10-09T12:00:00.000Z'),
    queueItem('publishing-new', 'PUBLISHING', 3, '2026-10-11T12:00:00.000Z'),
    queueItem('failed-old', 'FAILED', 4, '2026-10-08T12:00:00.000Z'),
    queueItem('failed-new', 'FAILED', 5, '2026-10-10T12:00:00.000Z'),
    queueItem('published', 'PUBLISHED', 6, '2026-10-07T12:00:00.000Z'),
  ],
  projections: [],
};

describe('PipelineQueue looping', () => {
  beforeEach(() => {
    mockDecisionOpen.mockReset();
    mockSetPipelineLoop.mockReset();
  });

  const renderQueue = (loopQueue: boolean, queueItems = pipeline.queueItems) =>
    render(
      <PipelineQueue
        pipeline={{ ...pipeline, loopQueue, queueItems }}
        pipelines={[pipeline]}
        mutate={jest.fn()}
      />
    );

  it('turns looping on only after it is confirmed', async () => {
    mockDecisionOpen.mockResolvedValueOnce(false).mockResolvedValueOnce(true);
    renderQueue(false);

    fireEvent.click(screen.getByRole('switch'));
    await waitFor(() => expect(mockDecisionOpen).toHaveBeenCalledTimes(1));
    expect(mockSetPipelineLoop).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('switch'));
    await waitFor(() =>
      expect(mockSetPipelineLoop).toHaveBeenCalledWith('pipeline', true)
    );
  });

  it('turns looping off without asking', async () => {
    renderQueue(true);

    fireEvent.click(screen.getByRole('switch'));
    await waitFor(() =>
      expect(mockSetPipelineLoop).toHaveBeenCalledWith('pipeline', false)
    );
    expect(mockDecisionOpen).not.toHaveBeenCalled();
  });

  it('explains an empty queue while looping', () => {
    renderQueue(true, []);

    expect(
      screen.getByText(/Looped posts come back here after they publish/)
    ).toBeTruthy();
  });
});

describe('PipelineQueue status panels', () => {
  it('separates queue, publishing, failed, and published items', () => {
    render(
      <PipelineQueue
        pipeline={pipeline}
        pipelines={[pipeline]}
        mutate={jest.fn()}
      />
    );

    const queue = screen.getByRole('region', { name: 'Queue' });
    const publishing = screen.getByRole('region', { name: 'Publishing' });
    const failed = screen.getByRole('region', { name: 'Failed' });
    const published = screen.getByRole('region', { name: 'Published' });

    expect(within(queue).getByText('queued content')).toBeTruthy();
    expect(within(queue).queryByText('publishing-new content')).toBeNull();
    expect(within(publishing).getByText('publishing-new content')).toBeTruthy();
    expect(within(failed).getByText('failed-new content')).toBeTruthy();
    expect(within(published).getByText('published content')).toBeTruthy();
  });

  it('shows the channels a queue item skipped', () => {
    const skipped = {
      ...queueItem('skipping', 'QUEUED', 1),
      skippedChannels: [{ ...integration, id: 'skipped', name: 'Media Only' }],
    };
    render(
      <PipelineQueue
        pipeline={{
          ...pipeline,
          queueItems: [skipped, queueItem('complete', 'QUEUED', 2)],
        }}
        pipelines={[pipeline]}
        mutate={jest.fn()}
      />
    );

    const queue = screen.getByRole('region', { name: 'Queue' });

    expect(within(queue).getAllByText('Skipped: Media Only')).toHaveLength(1);
  });

  it('lists publishing and failed items newest first', () => {
    render(
      <PipelineQueue
        pipeline={pipeline}
        pipelines={[pipeline]}
        mutate={jest.fn()}
      />
    );

    const publishingText = screen.getByRole('region', {
      name: 'Publishing',
    }).textContent!;
    const failedText = screen.getByRole('region', {
      name: 'Failed',
    }).textContent!;

    expect(publishingText.indexOf('publishing-new content')).toBeLessThan(
      publishingText.indexOf('publishing-old content')
    );
    expect(failedText.indexOf('failed-new content')).toBeLessThan(
      failedText.indexOf('failed-old content')
    );
  });

  it('lists waiting repeats and queued recurring posts in the Recurring section', () => {
    render(
      <PipelineQueue
        pipeline={{
          ...pipeline,
          queueItems: [
            { ...queueItem('queued-repeat', 'QUEUED', 1), intervalInDays: 7 },
            {
              ...queueItem('waiting-repeat', 'RECURRING', 0),
              intervalInDays: 14,
              repeatAt: '2026-10-20T09:00:00.000Z',
            },
            queueItem('plain', 'QUEUED', 2),
          ],
        }}
        pipelines={[pipeline]}
        mutate={jest.fn()}
      />
    );

    const queue = screen.getByRole('region', { name: 'Queue' });
    const recurring = screen.getByRole('region', { name: 'Recurring' });

    expect(within(queue).getByText('queued-repeat content')).toBeTruthy();
    expect(within(queue).queryByText('waiting-repeat content')).toBeNull();
    expect(within(recurring).getByText('queued-repeat content')).toBeTruthy();
    expect(within(recurring).getByText('waiting-repeat content')).toBeTruthy();
    expect(within(recurring).queryByText('plain content')).toBeNull();
    expect(within(recurring).getByText('Every Two Weeks')).toBeTruthy();
    expect(within(recurring).getByText('Next repeat: In queue')).toBeTruthy();
    expect(
      within(recurring).getByText(/Next repeat: Tue, Oct 20 2026/)
    ).toBeTruthy();
  });

  it('shows an empty Recurring section and stops a series on request', async () => {
    const { unmount } = render(
      <PipelineQueue
        pipeline={pipeline}
        pipelines={[pipeline]}
        mutate={jest.fn()}
      />
    );
    expect(
      within(screen.getByRole('region', { name: 'Recurring' })).getByText(
        'No recurring posts.'
      )
    ).toBeTruthy();
    unmount();

    mockDecisionOpen.mockResolvedValue(true);
    mockFetch.mockResolvedValue({ ok: true, json: async () => ({}) });
    render(
      <PipelineQueue
        pipeline={{
          ...pipeline,
          queueItems: [
            {
              ...queueItem('waiting-repeat', 'RECURRING', 0),
              intervalInDays: 7,
              repeatAt: '2026-10-20T09:00:00.000Z',
            },
          ],
        }}
        pipelines={[pipeline]}
        mutate={jest.fn().mockResolvedValue(undefined)}
      />
    );

    fireEvent.click(screen.getByRole('button', { name: 'Stop repeating' }));

    await waitFor(() => {
      expect(mockFetch).toHaveBeenCalledWith(
        '/pipelines/items/waiting-repeat/action',
        {
          method: 'POST',
          body: JSON.stringify({ action: 'stop-repeat' }),
        }
      );
    });
  });
});
