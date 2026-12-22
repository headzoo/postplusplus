'use client';

import { useCallback } from 'react';
import useSWR from 'swr';
import { useFetch } from '@gitroom/helpers/utils/custom.fetch';
import {
  ChannelPerformanceResponse,
  PerformanceWindowDays,
} from '@gitroom/frontend/components/performance/performance.types';

export const performanceKey = (
  integrationId: string,
  days: PerformanceWindowDays,
  timezone: string
) =>
  `/performance/${integrationId}?days=${days}&timezone=${encodeURIComponent(
    timezone
  )}`;

export const usePerformance = (
  integrationId: string | undefined,
  days: PerformanceWindowDays,
  timezone: string,
  refreshInterval = 0
) => {
  const fetch = useFetch();
  const key = integrationId
    ? performanceKey(integrationId, days, timezone)
    : null;

  const load = useCallback(
    async (url: string) => {
      const response = await fetch(url);
      if (!response.ok) {
        throw new Error('Unable to load performance');
      }
      return (await response.json()) as ChannelPerformanceResponse;
    },
    [fetch]
  );

  return useSWR<ChannelPerformanceResponse>(key, load, {
    refreshInterval,
    revalidateOnFocus: false,
    revalidateOnReconnect: false,
    revalidateIfStale: false,
    revalidateOnMount: true,
    refreshWhenHidden: false,
    refreshWhenOffline: false,
  });
};
