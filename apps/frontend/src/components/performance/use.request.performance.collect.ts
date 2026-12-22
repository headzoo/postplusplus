'use client';

import { useCallback, useState } from 'react';
import { useFetch } from '@gitroom/helpers/utils/custom.fetch';
import { AnalyticsCaptureResponse } from '@gitroom/frontend/components/platform-analytics/use.request.analytics.capture';

export const useRequestPerformanceCollect = (integrationId?: string) => {
  const fetch = useFetch();
  const [isRequesting, setIsRequesting] = useState(false);

  const requestCollect = useCallback(async () => {
    if (!integrationId) {
      throw new Error('Integration is required');
    }
    setIsRequesting(true);
    try {
      const response = await fetch(`/performance/${integrationId}/collect`, {
        method: 'POST',
      });
      const body = await response.json().catch(() => ({}));
      if (!response.ok) {
        throw new Error(
          typeof body?.message === 'string'
            ? body.message
            : 'Unable to start collecting posts'
        );
      }
      return body as AnalyticsCaptureResponse;
    } finally {
      setIsRequesting(false);
    }
  }, [fetch, integrationId]);

  return { requestCollect, isRequesting };
};
