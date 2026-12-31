'use client';

import React, { FC, useCallback, useMemo } from 'react';
import useSWR from 'swr';
import { useShallow } from 'zustand/react/shallow';
import { useFetch } from '@gitroom/helpers/utils/custom.fetch';
import {
  Internal,
  useLaunchStore,
} from '@gitroom/frontend/components/new-launch/store';
import { ThirdPartyContext } from '@gitroom/frontend/components/third-parties/third-party.media';
import { thirdPartyList } from '@gitroom/frontend/components/third-parties/third-party.wrapper';
import './providers/splatlabs.provider';

// What a third party in the composer toolbar gets as `data`: each selected
// channel with the text it will post, its own or the global text.
export interface ThirdPartyComposerChannel {
  id: string;
  identifier: string;
  stripLinks: boolean;
  value: Internal['integrationValue'];
}

// What it gives `onChange`: the channels to change, with their new text
export type ThirdPartyComposerChange = Pick<
  ThirdPartyComposerChannel,
  'id' | 'value'
>[];

const useThirdPartyComposer = () => {
  const fetch = useFetch();

  const thirdParties = useCallback(async () => {
    return (await (await fetch('/third-party')).json()).filter(
      (f: any) => f.position === 'composer'
    );
  }, []);

  return useSWR('third-party-composer', thirdParties, {
    revalidateOnFocus: false,
    revalidateOnReconnect: false,
    revalidateIfStale: false,
    revalidateOnMount: true,
    refreshWhenHidden: false,
    refreshWhenOffline: false,
  });
};

// The buttons that connected third parties add to the composer toolbar.
// Each third party brings its own button (see ./providers).
export const ThirdPartyComposer: FC = () => {
  const { data } = useThirdPartyComposer();
  const {
    isCreateSet,
    selectedIntegrations,
    internal,
    global,
    setInternalValue,
    addInternalValue,
    setLoaded,
  } = useLaunchStore(
    useShallow((state) => ({
      isCreateSet: state.isCreateSet,
      selectedIntegrations: state.selectedIntegrations,
      internal: state.internal,
      global: state.global,
      setInternalValue: state.setInternalValue,
      addInternalValue: state.addInternalValue,
      setLoaded: state.setLoaded,
    }))
  );

  const channels: ThirdPartyComposerChannel[] = useMemo(
    () =>
      selectedIntegrations.map(({ integration }) => {
        const own = internal.find((p) => p.integration.id === integration.id);
        return {
          id: integration.id,
          identifier: integration.identifier,
          stripLinks: !!integration.stripLinks,
          value: own?.integrationValue?.length ? own.integrationValue : global,
        };
      }),
    [selectedIntegrations, internal, global]
  );

  // Gives channels their own text. A channel that followed the global text
  // stops following it.
  const change = useCallback(
    (changed: ThirdPartyComposerChange) => {
      for (const { id, value } of changed) {
        if (internal.some((p) => p.integration.id === id)) {
          setInternalValue(id, value);
        } else {
          addInternalValue(0, id, value);
        }
      }
      // The editor keeps its own text, load it again to show the change
      setLoaded?.(false);
    },
    [internal]
  );

  if (!data?.length || isCreateSet) {
    return null;
  }

  return (
    <>
      {data.map((p: any) => {
        const Component = thirdPartyList.find(
          (f) => f.identifier === p.identifier
        )?.Component;

        if (!Component) {
          return null;
        }

        return (
          <ThirdPartyContext.Provider
            key={p.id}
            value={{
              ...p,
              data: channels,
              close: () => {},
              onChange: change,
            }}
          >
            <Component />
          </ThirdPartyContext.Provider>
        );
      })}
    </>
  );
};
