'use client';

import { FC, useCallback, useMemo, useState } from 'react';
import { CopilotChat, CopilotKitCSSProperties } from '@copilotkit/react-ui';
import { AssistantMessageProps } from '@copilotkit/react-ui/dist/components/chat/props';
import {
  CopilotKit,
  useCopilotMessagesContext,
  type SuggestionItem,
} from '@copilotkit/react-core';
import { useVariables } from '@gitroom/react/helpers/variable.context';
import { useT } from '@gitroom/react/translation/get.transation.service.client';
import {
  FollowUpsAssistantMessage,
  splitFollowUps,
} from '@gitroom/frontend/components/agents/agent.follow.ups';
import { LoadMessages } from '@gitroom/frontend/components/agents/agent.load.messages';
import { PerformanceReportMessage } from '@gitroom/frontend/components/performance/performance.sections';
import {
  PerformanceReport,
  PerformanceWindowDays,
} from '@gitroom/frontend/components/performance/performance.types';

// CopilotChat shows its "initial" label as the assistant's first message, with
// the label's text as the message id. The chat swaps that message for the
// written report, so the report opens the conversation.
const REPORT_MESSAGE_ID = 'performance-report';

type PerformanceChatProps = {
  report: PerformanceReport;
  integrationId: string;
  days: PerformanceWindowDays;
  timezone: string;
};

export const PerformanceChat: FC<PerformanceChatProps> = (props) => {
  const { backendUrl } = useVariables();
  const { report, integrationId, days, timezone } = props;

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
      <LoadMessages id={report.threadId} />
      <PerformanceChatShell report={report} />
    </CopilotKit>
  );
};

const PerformanceChatShell: FC<{ report: PerformanceReport }> = ({
  report,
}) => {
  const t = useT();
  const { messages } = useCopilotMessagesContext();
  const [inProgress, setInProgress] = useState(false);

  const reportFollowUps = useMemo(() => {
    const written = report.report?.followUps || [];
    if (written.length) {
      return written;
    }
    return (report.report?.changes || [])
      .slice(0, 3)
      .map(
        (change) =>
          `${t('performance_chat_how', 'How do I do this:')} ${change.title}`
      );
  }, [report, t]);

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
    const followUps = !messages.length
      ? reportFollowUps
      : !inProgress && last?.role === 'assistant'
      ? splitFollowUps(last.content).followUps
      : [];
    return followUps.map((followUp) => ({
      title: followUp,
      message: followUp,
    }));
  }, [messages, inProgress, reportFollowUps]);

  const ReportAssistantMessage = useCallback<FC<AssistantMessageProps>>(
    (props) =>
      props.message?.id === REPORT_MESSAGE_ID ? (
        <div className="copilotKitMessage copilotKitAssistantMessage w-full">
          <PerformanceReportMessage report={report} />
        </div>
      ) : (
        <FollowUpsAssistantMessage {...props} />
      ),
    [report]
  );

  return (
    <div className="flex flex-col gap-[8px]">
      <p className="text-[13px] text-newTableText">
        {t(
          'performance_chat_description',
          "Ask a question, or pick one below. The assistant can change a pipeline's schedule for you, and asks before it does. Each message is answered by an AI model, only when you send it."
        )}
      </p>
      <div
        style={
          {
            '--copilot-kit-primary-color': 'var(--new-btn-text)',
            '--copilot-kit-background-color': 'var(--new-bg-color)',
          } as CopilotKitCSSProperties
        }
        className="agent agent--inline overflow-hidden rounded-[8px] border border-newTableBorder bg-newBgColorInner"
      >
        <CopilotChat
          className="w-full"
          labels={{
            title: t('your_assistant', 'Your Assistant'),
            initial: REPORT_MESSAGE_ID,
            placeholder: t(
              'performance_chat_initial',
              'Ask me about this report, or tell me what you would like to change.'
            ),
          }}
          // An explicit list, even an empty one, stops CopilotKit from
          // making suggestions of its own with extra AI calls.
          suggestions={suggestions}
          onInProgress={setInProgress}
          AssistantMessage={ReportAssistantMessage}
        />
      </div>
    </div>
  );
};
