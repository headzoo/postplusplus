'use client';

import { useCallback } from 'react';
import useSWR from 'swr';
import { useFetch } from '@gitroom/helpers/utils/custom.fetch';
import {
  PerformanceReportResponse,
  PerformanceWindowDays,
} from '@gitroom/frontend/components/performance/performance.types';

const REPORT_POLL_MS = 5_000;

export const usePerformanceReport = (
  integrationId: string | undefined,
  days: PerformanceWindowDays
) => {
  const fetch = useFetch();
  const key = integrationId
    ? `/performance/${integrationId}/report?days=${days}`
    : null;

  const load = useCallback(
    async (url: string) => {
      const response = await fetch(url);
      if (!response.ok) {
        throw new Error('Unable to load the report');
      }
      return (await response.json()) as PerformanceReportResponse;
    },
    [fetch]
  );

  return useSWR<PerformanceReportResponse>(key, load, {
    refreshInterval: (data) =>
      data?.report?.status === 'PENDING' ? REPORT_POLL_MS : 0,
    revalidateOnFocus: false,
    revalidateOnReconnect: false,
    revalidateIfStale: false,
    revalidateOnMount: true,
    refreshWhenHidden: false,
    refreshWhenOffline: false,
  });
};
