'use client';

import { useCallback, useState } from 'react';
import { useFetch } from '@gitroom/helpers/utils/custom.fetch';
import {
  PerformanceReportResponse,
  PerformanceWindowDays,
} from '@gitroom/frontend/components/performance/performance.types';

export const useRequestPerformanceReport = (integrationId?: string) => {
  const fetch = useFetch();
  const [isRequesting, setIsRequesting] = useState(false);

  const requestReport = useCallback(
    async (days: PerformanceWindowDays, timezone: string) => {
      if (!integrationId) {
        throw new Error('Integration is required');
      }
      setIsRequesting(true);
      try {
        const response = await fetch(`/performance/${integrationId}/report`, {
          method: 'POST',
          body: JSON.stringify({ days, timezone }),
        });
        const body = await response.json().catch(() => ({}));
        if (!response.ok) {
          throw new Error(
            typeof body?.message === 'string'
              ? body.message
              : 'Unable to start the report'
          );
        }
        return body as PerformanceReportResponse;
      } finally {
        setIsRequesting(false);
      }
    },
    [fetch, integrationId]
  );

  return { requestReport, isRequesting };
};
