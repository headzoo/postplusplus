/**
 * @jest-environment ./jest.jsdom.environment.js
 */

import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';

jest.mock('@gitroom/react/translation/get.transation.service.client', () => ({
  useT: () => (_key: string, fallback: string) => fallback,
}));

jest.mock('@gitroom/react/helpers/image.with.fallback', () => ({
  __esModule: true,
  default: ({ alt }: { alt?: string }) => <span>{alt}</span>,
}));

jest.mock('@gitroom/frontend/components/analytics/chart-social', () => ({
  ChartSocial: ({
    data,
    maxBuckets,
  }: {
    data: Array<{ date: string; total: number }>;
    maxBuckets?: number;
  }) => (
    <div
      data-testid="chart-social"
      data-points={data.map((point) => point.total).join(',')}
      data-max-buckets={maxBuckets}
    />
  ),
}));

jest.mock('@gitroom/react/form/button', () => ({
  Button: ({
    children,
    onClick,
    disabled,
  }: {
    children?: React.ReactNode;
    onClick?: () => void;
    disabled?: boolean;
  }) => (
    <button type="button" onClick={onClick} disabled={disabled}>
      {children}
    </button>
  ),
}));

import {
  ChannelPerformance,
  PerformanceReport,
} from '@gitroom/frontend/components/performance/performance.types';
import {
  PerformanceBreakdowns,
  PerformancePeople,
  PerformancePeriods,
  PerformanceReportCard,
  PerformanceReportMessage,
  PerformanceSummary,
  PerformanceTopPosts,
} from '@gitroom/frontend/components/performance/performance.sections';

const stats = (posts: number, medianLikes: number) => ({
  posts,
  medianLikes,
  medianImpressions: medianLikes * 10,
  totalLikes: posts * medianLikes,
  totalImpressions: posts * medianLikes * 10,
  bestLikes: medianLikes * 3,
});

const performance: ChannelPerformance = {
  available: true,
  integrationId: 'integration',
  days: 30,
  timezone: 'America/New_York',
  from: '2026-11-22T05:00:00.000Z',
  to: '2026-12-21T18:00:00.000Z',
  coverage: {
    lastSnapshotAt: '2026-12-21T06:00:00.000Z',
    collectedPosts: 301,
    captureQueued: false,
    deepCaptureQueued: false,
    interactionsTrackedSince: '2026-08-16T00:00:00.000Z',
  },
  summary: {
    ...stats(230, 11),
    postsPerDay: 7.7,
    totalReplies: 400,
    totalReposts: 120,
    followers: { current: 659, change: 12 },
  },
  previous: { ...stats(120, 15), postsPerDay: 4 },
  periodUnit: 'week',
  periods: [
    { start: '2026-12-08', end: '2026-12-14', ...stats(69, 10) },
    { start: '2026-12-15', end: '2026-12-21', ...stats(77, 9) },
  ],
  kinds: [
    { key: 'text', ...stats(120, 13) },
    { key: 'quote', ...stats(82, 6) },
  ],
  lengths: [{ key: 'short', ...stats(150, 12) }],
  hours: [{ key: '9', ...stats(60, 11) }],
  weekdays: [{ key: '1', ...stats(40, 12) }],
  sources: [
    { key: 'pipeline:p1', label: 'Funny', ...stats(30, 14) },
    { key: 'platform', ...stats(200, 9) },
  ],
  topPosts: [
    {
      externalPostId: 'top',
      publishedAt: '2026-12-14T15:00:00.000Z',
      url: 'https://x.com/i/status/top',
      content: 'How to center a div',
      kind: 'text',
      source: { key: 'platform' },
      impressions: 27607,
      likes: 1652,
      replies: 40,
      reposts: 90,
      quotes: 3,
      bookmarks: 10,
    },
  ],
  likers: {
    totalLikes: 900,
    people: 140,
    top10Share: 38.5,
    top20Share: 52,
    nonFollowerShare: null,
    top: [
      {
        externalId: 'fan',
        name: 'A Fan',
        username: 'fan',
        picture: null,
        profileUrl: 'https://x.com/fan',
        followersCount: 1200,
        follower: false,
        count: 61,
      },
    ],
  },
  replies: {
    total: 720,
    perDay: 24,
    people: 200,
    replyBackRate: 62,
    top: [
      {
        externalId: 'friend',
        name: null,
        username: 'friend',
        picture: null,
        profileUrl: null,
        followersCount: null,
        follower: null,
        count: 23,
      },
    ],
    bySize: [{ key: 'under_1k', replies: 500, people: 150 }],
  },
};

describe('Performance sections', () => {
  it('shows the summary beside the period before', () => {
    render(<PerformanceSummary performance={performance} />);
    expect(screen.getByText('230')).toBeTruthy();
    expect(screen.getByText('7.7 a day')).toBeTruthy();
    expect(screen.getByText('Period before: 15')).toBeTruthy();
    expect(screen.getByText('659')).toBeTruthy();
    expect(screen.getByText('+12 in this period')).toBeTruthy();
  });

  it('charts every week and lists it', () => {
    render(<PerformancePeriods performance={performance} />);
    const [posts, likes] = screen.getAllByTestId('chart-social');
    expect(posts.getAttribute('data-points')).toBe('69,77');
    expect(posts.getAttribute('data-max-buckets')).toBe('2');
    expect(likes.getAttribute('data-points')).toBe('10,9');
    expect(screen.getByText('Dec 15 – Dec 21')).toBeTruthy();
    expect(screen.getByText('Week')).toBeTruthy();
  });

  it('names the kinds, sources, days and times of posts', () => {
    render(<PerformanceBreakdowns performance={performance} />);
    expect(screen.getByText('Text only')).toBeTruthy();
    expect(screen.getByText('Quote post')).toBeTruthy();
    expect(screen.getByText('Funny')).toBeTruthy();
    expect(screen.getByText('Posted on the platform')).toBeTruthy();
    expect(screen.getByText('Monday')).toBeTruthy();
    expect(screen.getByText('9 AM – 12 PM')).toBeTruthy();
    expect(
      screen.getByText('Times are shown in America/New_York.')
    ).toBeTruthy();
  });

  it('lists the top posts with their numbers and a link', () => {
    render(<PerformanceTopPosts performance={performance} />);
    expect(screen.getByText('How to center a div')).toBeTruthy();
    expect(screen.getByText('1,652 likes')).toBeTruthy();
    expect(
      screen.getByRole('link', { name: 'Open post' }).getAttribute('href')
    ).toBe('https://x.com/i/status/top');
  });

  it('shows who likes the posts and who gets the replies', () => {
    render(<PerformancePeople performance={performance} />);
    expect(screen.getByText('38.5%')).toBeTruthy();
    // No known follower state: the share is a dash, never 0%.
    expect(screen.getByText('—')).toBeTruthy();
    expect(
      screen.getByRole('link', { name: 'A Fan' }).getAttribute('href')
    ).toBe('https://x.com/fan');
    expect(
      screen.getByText('@fan · 1,200 followers · does not follow you')
    ).toBeTruthy();
    expect(screen.getByText('62%')).toBeTruthy();
    expect(screen.getByText('Under 1,000 followers')).toBeTruthy();
    expect(screen.getByText('@friend')).toBeTruthy();
  });

  describe('report', () => {
    const report: PerformanceReport = {
      id: 'report',
      status: 'READY',
      windowDays: 30,
      model: 'gpt-5.2',
      snapshotAt: '2026-12-21T06:00:00.000Z',
      createdAt: '2026-12-21T12:00:00.000Z',
      current: true,
      report: {
        headline: 'You are posting more and reaching the same people.',
        findings: [{ title: 'Volume', detail: 'Posts doubled.' }],
        changes: [
          {
            title: 'Post less',
            detail: 'Three or four a day.',
            evidence: 'Median likes fell from 15 to 10.',
          },
        ],
        limits: ['One collection a day.'],
      },
      error: null,
    };

    it('offers to write a report when there is none', () => {
      const onRequest = jest.fn();
      render(
        <PerformanceReportCard
          report={null}
          loading={false}
          requesting={false}
          onRequest={onRequest}
        />
      );
      fireEvent.click(screen.getByRole('button', { name: 'Write the report' }));
      expect(onRequest).toHaveBeenCalledTimes(1);
    });

    it('holds the button of a written report until new numbers come', () => {
      render(
        <PerformanceReportCard
          report={report}
          loading={false}
          requesting={false}
          onRequest={jest.fn()}
        >
          <div>the chat</div>
        </PerformanceReportCard>
      );
      expect(screen.getByText('the chat')).toBeTruthy();
      expect(
        (
          screen.getByRole('button', {
            name: 'Write a new report',
          }) as HTMLButtonElement
        ).disabled
      ).toBe(true);
    });

    it('leaves the report itself to the chat', () => {
      render(
        <PerformanceReportCard
          report={report}
          loading={false}
          requesting={false}
          onRequest={jest.fn()}
        />
      );
      expect(
        screen.queryByText('You are posting more and reaching the same people.')
      ).toBeNull();
    });

    it('shows no button while a report is being written', () => {
      render(
        <PerformanceReportCard
          report={{
            ...report,
            status: 'PENDING',
            report: null,
            current: false,
          }}
          loading={false}
          requesting={false}
          onRequest={jest.fn()}
        />
      );
      expect(screen.queryByRole('button')).toBeNull();
    });

    it('lets you try again after a report failed', () => {
      render(
        <PerformanceReportCard
          report={{
            ...report,
            status: 'FAILED',
            report: null,
            current: false,
            error: 'quota exceeded',
          }}
          loading={false}
          requesting={false}
          onRequest={jest.fn()}
        />
      );
      expect(
        (
          screen.getByRole('button', {
            name: 'Write the report',
          }) as HTMLButtonElement
        ).disabled
      ).toBe(false);
    });

    it('shows a written report', () => {
      render(<PerformanceReportMessage report={report} />);
      expect(
        screen.getByText('You are posting more and reaching the same people.')
      ).toBeTruthy();
      expect(screen.getByText('Post less')).toBeTruthy();
      expect(screen.getByText('Median likes fell from 15 to 10.')).toBeTruthy();
      expect(screen.getByText('One collection a day.')).toBeTruthy();
    });

    it('says that a report is being written', () => {
      render(
        <PerformanceReportMessage
          report={{ ...report, status: 'PENDING', report: null }}
        />
      );
      expect(
        screen.getByText('Writing the report. This takes about a minute.')
      ).toBeTruthy();
    });

    it('says why a report failed', () => {
      render(
        <PerformanceReportMessage
          report={{
            ...report,
            status: 'FAILED',
            report: null,
            error: 'quota exceeded',
          }}
        />
      );
      expect(screen.getByText('quota exceeded')).toBeTruthy();
    });
  });
});
