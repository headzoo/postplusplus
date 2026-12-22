'use client';

import { FC, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { CopilotChat, CopilotKitCSSProperties } from '@copilotkit/react-ui';
import {
  CopilotKit,
  useCopilotChat,
  useCopilotMessagesContext,
  type SuggestionItem,
} from '@copilotkit/react-core';
import { Role, TextMessage } from '@copilotkit/runtime-client-gql';
import { useVariables } from '@gitroom/react/helpers/variable.context';
import { useT } from '@gitroom/react/translation/get.transation.service.client';
import {
  FollowUpsAssistantMessage,
  splitFollowUps,
} from '@gitroom/frontend/components/agents/agent.follow.ups';
import { LoadMessages } from '@gitroom/frontend/components/agents/agent.load.messages';
import {
  PerformanceReport,
  PerformanceWindowDays,
} from '@gitroom/frontend/components/performance/performance.types';

type PerformanceChatProps = {
  report: PerformanceReport;
  integrationId: string;
  days: PerformanceWindowDays;
  timezone: string;
  // True right after the user asked for this report. The chat then asks the
  // assistant to write it, once, and says so through onWriteSent.
  write: boolean;
  onWriteSent: () => void;
};

/**
 * The chat of a Performance report. The assistant writes the report here, as
 * its first answer, and the rest of the conversation is about it.
 */
export const PerformanceChat: FC<PerformanceChatProps> = (props) => {
  const { backendUrl } = useVariables();
  const { report, integrationId, days, timezone, write, onWriteSent } = props;

  return (
    <CopilotKit
      key={report.threadId}
      threadId={report.threadId}
      credentials="include"
      runtimeUrl={backendUrl + '/copilot/agent'}
      showDevConsole={false}
      agent="postiz"
      properties={{
        performancePage: {
          integrationId,
          days,
          timezone,
        },
      }}
    >
      <PerformanceChatShell
        threadId={report.threadId}
        days={days}
        write={write}
        onWriteSent={onWriteSent}
      />
    </CopilotKit>
  );
};

const PerformanceChatShell: FC<{
  threadId: string;
  days: PerformanceWindowDays;
  write: boolean;
  onWriteSent: () => void;
}> = ({ threadId, days, write, onWriteSent }) => {
  const t = useT();
  const { messages } = useCopilotMessagesContext();
  const { appendMessage } = useCopilotChat();
  const [loaded, setLoaded] = useState(false);
  const [inProgress, setInProgress] = useState(false);
  const writeSent = useRef(false);
  const onLoaded = useCallback(() => setLoaded(true), []);
  const empty = !messages.length;

  const writePrompt = t(
    'performance_chat_write_prompt',
    'Write the performance report for the last {{days}} days.',
    { days }
  );

  // The report is the assistant's answer to this message, sent for the user
  // when they press the button. It waits for the saved thread, so it is not
  // sent into a conversation that already has the report.
  useEffect(() => {
    if (!write || !loaded || writeSent.current) {
      return;
    }
    writeSent.current = true;
    onWriteSent();
    if (empty) {
      appendMessage(new TextMessage({ content: writePrompt, role: Role.User }));
    }
  }, [write, loaded, empty, appendMessage, writePrompt, onWriteSent]);

  const suggestions = useMemo<SuggestionItem[]>(() => {
    // The last thing said. Messages without text (the agent's state, tool
    // calls and their results) can come after an answer, so skip those.
    const spoken = (
      messages as unknown as Array<{ role?: string; content?: unknown }>
    ).filter(
      (message): message is { role?: string; content: string } =>
        typeof message.content === 'string'
    );
    const last = spoken[spoken.length - 1];
    // A thread with nothing in it has no report yet: offer to write it.
    const followUps = empty
      ? loaded && !write
        ? [writePrompt]
        : []
      : !inProgress && last?.role === 'assistant'
      ? splitFollowUps(last.content).followUps
      : [];
    return followUps.map((followUp) => ({
      title: followUp,
      message: followUp,
    }));
  }, [messages, empty, loaded, write, inProgress, writePrompt]);

  return (
    <div
      style={
        {
          '--copilot-kit-primary-color': 'var(--new-btn-text)',
          '--copilot-kit-background-color': 'var(--new-bg-color)',
        } as CopilotKitCSSProperties
      }
      className="agent h-[600px] overflow-hidden rounded-[8px] border border-newTableBorder bg-newBgColorInner pb-[16px]"
    >
      <LoadMessages id={threadId} onLoaded={onLoaded} />
      <CopilotChat
        className="h-full w-full"
        labels={{
          title: t('your_assistant', 'Your Assistant'),
          placeholder: t(
            'performance_chat_placeholder',
            'Ask about this report, or say what you would like to change.'
          ),
        }}
        // An explicit list, even an empty one, stops CopilotKit from
        // making suggestions of its own with extra AI calls.
        suggestions={suggestions}
        onInProgress={setInProgress}
        AssistantMessage={FollowUpsAssistantMessage}
      />
    </div>
  );
};
