jest.mock('@gitroom/nestjs-libraries/integrations/integration.manager', () => ({
  IntegrationManager: class IntegrationManager {},
  socialIntegrationList: [],
}));

import { ChannelAnalyticsSnapshotActivity } from './channel-analytics-snapshot.activity';
import { RefreshToken } from '@gitroom/nestjs-libraries/integrations/social.abstract';

describe('ChannelAnalyticsSnapshotActivity', () => {
  const candidate = { id: 'integration', organizationId: 'organization' };
  const integration = {
    id: candidate.id,
    organizationId: candidate.organizationId,
    type: 'social',
    disabled: false,
    deletedAt: null,
    providerIdentifier: 'provider',
    token: 'token',
    tokenExpiration: null,
  } as any;
  let repository: { listDueCandidates: jest.Mock; getSyncState: jest.Mock };
  let analytics: {
    persistCapturePage: jest.Mock;
    finalizeCapture: jest.Mock;
    recordFailure: jest.Mock;
  };
  let integrations: { getIntegrationById: jest.Mock };
  let manager: {
    getAnalyticsSnapshotIntegrations: jest.Mock;
    getSocialIntegration: jest.Mock;
  };
  let refresh: { refresh: jest.Mock };
  let interactions: {
    syncInboundLikesFromPosts: jest.Mock;
    hasActiveInboundLikeTracking: jest.Mock;
  };

  const createActivity = () =>
    new ChannelAnalyticsSnapshotActivity(
      repository as any,
      analytics as any,
      integrations as any,
      manager as any,
      refresh as any,
      interactions as any
    );

  beforeEach(() => {
    repository = {
      listDueCandidates: jest.fn(),
      getSyncState: jest.fn().mockResolvedValue(null),
    };
    analytics = {
      persistCapturePage: jest.fn(),
      finalizeCapture: jest.fn(),
      recordFailure: jest.fn(),
    };
    integrations = {
      getIntegrationById: jest.fn().mockResolvedValue(integration),
    };
    manager = {
      getAnalyticsSnapshotIntegrations: jest.fn().mockReturnValue(['provider']),
      getSocialIntegration: jest.fn(),
    };
    refresh = { refresh: jest.fn() };
    interactions = {
      hasActiveInboundLikeTracking: jest.fn().mockResolvedValue(false),
      syncInboundLikesFromPosts: jest.fn().mockResolvedValue({
        created: 0,
        duplicates: 0,
        skipped: false,
      }),
    };
  });

  it('discovers only a bounded provider-capable candidate batch', async () => {
    repository.listDueCandidates.mockResolvedValue({
      candidates: [candidate],
    });

    const result = await createActivity().listDueCandidates('before');

    expect(repository.listDueCandidates).toHaveBeenCalledWith(
      ['provider'],
      expect.any(Date),
      'before',
      25
    );
    expect(result.candidates).toEqual([candidate]);
    expect(result.asOf).toEqual(expect.any(String));
  });

  it('persists one provider page and returns pagination metadata only', async () => {
    const capture = jest.fn().mockResolvedValue({
      kind: 'post_lifetime',
      points: [
        {
          externalPostId: 'post',
          metricKey: 'likes',
          label: 'Likes',
          valueMode: 'sum',
          value: 1,
        },
      ],
      nextCursor: 'next',
    });
    manager.getSocialIntegration.mockReturnValue({
      analyticsSnapshot: { capture },
    });

    const result = await createActivity().capturePersistPage({
      candidate,
      snapshotAt: '2026-08-15T12:00:00.000Z',
    });

    expect(analytics.persistCapturePage).toHaveBeenCalledWith(
      candidate.organizationId,
      candidate.id,
      expect.any(Date),
      expect.objectContaining({ kind: 'post_lifetime' })
    );
    expect(interactions.syncInboundLikesFromPosts).not.toHaveBeenCalled();
    expect(result).toEqual({
      mode: 'post_lifetime',
      hasMore: true,
      nextCursor: 'next',
    });
  });

  it('syncs inbound likes from post_lifetime tweet ids when postLikers exists', async () => {
    const capture = jest.fn().mockResolvedValue({
      kind: 'post_lifetime',
      points: [
        {
          externalPostId: 'tweet-1',
          metricKey: 'like_count',
          label: 'Likes',
          valueMode: 'sum',
          value: 2,
        },
        {
          externalPostId: 'tweet-1',
          metricKey: 'impression_count',
          label: 'Impressions',
          valueMode: 'sum',
          value: 10,
        },
        {
          externalPostId: 'tweet-2',
          metricKey: 'like_count',
          label: 'Likes',
          valueMode: 'sum',
          value: 1,
        },
      ],
    });
    const postLikers = jest.fn();
    manager.getSocialIntegration.mockReturnValue({
      analyticsSnapshot: { capture },
      postLikers,
    });

    await createActivity().capturePersistPage({
      candidate,
      snapshotAt: '2026-08-15T12:00:00.000Z',
    });

    expect(interactions.syncInboundLikesFromPosts).toHaveBeenCalledWith(
      expect.objectContaining({ id: candidate.id, token: 'token' }),
      ['tweet-1', 'tweet-2'],
      expect.any(Date)
    );
  });

  it('uses a seven-day UTC window for ordinary daily capture pages', async () => {
    const capture = jest.fn().mockResolvedValue({ kind: 'daily', points: [] });
    manager.getSocialIntegration.mockReturnValue({
      analyticsSnapshot: { capture },
    });

    await createActivity().capturePersistPage({
      candidate,
      snapshotAt: '2026-08-15T23:59:59.000Z',
      cursor: '100',
      mode: 'daily',
    });

    expect(capture).toHaveBeenCalledWith(
      expect.objectContaining({
        cursor: '100',
        fromDay: new Date('2026-08-09T00:00:00.000Z'),
        toDay: new Date('2026-08-15T00:00:00.000Z'),
        pageSize: 100,
      })
    );
  });

  it.each([
    ['weekly', '2026-08-16T12:00:00.000Z', '2026-07-18T00:00:00.000Z'],
    ['monthly', '2026-08-01T12:00:00.000Z', '2026-02-03T00:00:00.000Z'],
  ])(
    'uses the %s historical capture window',
    async (_, snapshotAt, fromDay) => {
      const capture = jest
        .fn()
        .mockResolvedValue({ kind: 'daily', points: [] });
      manager.getSocialIntegration.mockReturnValue({
        analyticsSnapshot: { capture },
      });

      await createActivity().capturePersistPage({ candidate, snapshotAt });

      expect(capture).toHaveBeenCalledWith(
        expect.objectContaining({ fromDay: new Date(fromDay) })
      );
    }
  );

  it('uses a requested longer window once, and never a shorter one', async () => {
    const capture = jest.fn().mockResolvedValue({ kind: 'daily', points: [] });
    manager.getSocialIntegration.mockReturnValue({
      analyticsSnapshot: { capture },
    });
    repository.getSyncState.mockResolvedValue({ requestedWindowDays: 180 });

    await createActivity().capturePersistPage({
      candidate,
      snapshotAt: '2026-08-15T12:00:00.000Z',
    });

    expect(repository.getSyncState).toHaveBeenCalledWith(
      candidate.organizationId,
      candidate.id
    );
    expect(capture).toHaveBeenLastCalledWith(
      expect.objectContaining({
        fromDay: new Date('2026-02-17T00:00:00.000Z'),
        toDay: new Date('2026-08-15T00:00:00.000Z'),
      })
    );

    repository.getSyncState.mockResolvedValue({ requestedWindowDays: 3 });
    await createActivity().capturePersistPage({
      candidate,
      snapshotAt: '2026-08-15T12:00:00.000Z',
    });
    expect(capture).toHaveBeenLastCalledWith(
      expect.objectContaining({
        fromDay: new Date('2026-08-09T00:00:00.000Z'),
      })
    );
  });

  it('does not poll post likers when inbound like webhooks are active', async () => {
    interactions.hasActiveInboundLikeTracking.mockResolvedValue(true);
    const capture = jest.fn().mockResolvedValue({
      kind: 'post_lifetime',
      points: [
        {
          externalPostId: 'tweet-1',
          metricKey: 'like_count',
          label: 'Likes',
          valueMode: 'sum',
          value: 2,
        },
      ],
    });
    manager.getSocialIntegration.mockReturnValue({
      analyticsSnapshot: { capture },
      postLikers: jest.fn(),
    });

    await createActivity().capturePersistPage({
      candidate,
      snapshotAt: '2026-08-15T12:00:00.000Z',
    });

    expect(interactions.syncInboundLikesFromPosts).not.toHaveBeenCalled();
  });

  it('refreshes and retries once when capture requests a new token', async () => {
    const capture = jest
      .fn()
      .mockRejectedValueOnce(new RefreshToken('provider', '{}', ''))
      .mockResolvedValueOnce({ kind: 'daily', points: [] });
    manager.getSocialIntegration.mockReturnValue({
      analyticsSnapshot: { capture },
    });
    refresh.refresh.mockResolvedValue({ accessToken: 'fresh' });

    await createActivity().capturePersistPage({
      candidate,
      snapshotAt: '2026-08-15T12:00:00.000Z',
    });

    expect(refresh.refresh).toHaveBeenCalled();
    expect(capture).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({ accessToken: 'fresh' })
    );
  });
});
