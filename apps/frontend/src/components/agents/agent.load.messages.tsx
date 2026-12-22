'use client';

import { FC, useCallback, useEffect, useRef } from 'react';
import { useCopilotMessagesContext } from '@copilotkit/react-core';
import {
  Message as CopilotMessage,
  TextMessage,
} from '@copilotkit/runtime-client-gql';
import { useFetch } from '@gitroom/helpers/utils/custom.fetch';

export const isNewAgentChat = (id?: string) => !id || id === 'new';

/**
 * Puts a saved thread's messages back into the chat around it. Used by the
 * Agent page and by the chat of a Performance report. onLoaded is called once
 * the saved messages are in place, so a page can wait for them before it
 * sends a message of its own.
 */
export const LoadMessages: FC<{ id?: string; onLoaded?: () => void }> = ({
  id,
  onLoaded,
}) => {
  const { messages, setMessages } = useCopilotMessagesContext();
  const fetch = useFetch();
  const currentId = useRef<string | null>(null);
  const onLoadedRef = useRef(onLoaded);
  onLoadedRef.current = onLoaded;
  const loaded = useRef<{ id: string; messages: CopilotMessage[] } | null>(
    null
  );

  const loadMessages = useCallback(async (idToSet: string) => {
    const data = await (await fetch(`/copilot/${idToSet}/list`)).json();
    const list = (data?.messages || []).map((p: any) => {
      return new TextMessage({
        content: p.content.content,
        role: p.role,
      });
    });

    if (currentId.current !== idToSet) {
      return;
    }

    loaded.current = { id: idToSet, messages: list };
    setMessages(list);
    onLoadedRef.current?.();
  }, []);

  useEffect(() => {
    const resolvedId = id || 'new';
    currentId.current = resolvedId;
    if (isNewAgentChat(id)) {
      loaded.current = { id: resolvedId, messages: [] };
      setMessages([]);
      onLoadedRef.current?.();
      return;
    }
    loaded.current = null;
    loadMessages(id!);
  }, [id]);

  // CopilotKit resolves loadAgentState to an empty list for Mastra local agents
  // and can clobber the messages we hold, depending on which request resolves last
  useEffect(() => {
    if (loaded.current?.id !== id) {
      return;
    }

    if (messages.length) {
      loaded.current.messages = messages;
      return;
    }

    if (loaded.current.messages.length) {
      setMessages(loaded.current.messages);
    }
  }, [messages, id]);

  return null;
};
