'use client';

import { useCallback } from 'react';
import useSWR from 'swr';
import { useFetch } from '@gitroom/helpers/utils/custom.fetch';

const PERFORMANCE_CHANNELS_KEY = '/performance/channels';

export const usePerformanceChannels = () => {
  const fetch = useFetch();

  const load = useCallback(async () => {
    return (await fetch(PERFORMANCE_CHANNELS_KEY)).json() as Promise<{
      providers: string[];
    }>;
  }, [fetch]);

  return useSWR<{ providers: string[] }>(PERFORMANCE_CHANNELS_KEY, load, {
    revalidateOnFocus: false,
    revalidateOnReconnect: false,
    revalidateIfStale: false,
    revalidateOnMount: true,
    refreshWhenHidden: false,
    refreshWhenOffline: false,
    fallbackData: { providers: [] },
  });
};
