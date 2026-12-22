'use client';

import { FC, useMemo } from 'react';
import { AssistantMessage } from '@copilotkit/react-ui';
import { AssistantMessageProps } from '@copilotkit/react-ui/dist/components/chat/props';

// On the Performance page the agent ends each answer with this line and a
// short list of prompts under it (see renderPerformancePageGuidance in
// load.tools.service.ts). The chat hides that block and can show the prompts
// as buttons, so offering them costs no extra AI call.
const FOLLOW_UPS_MARKER = '[follow-ups]';
const FOLLOW_UPS_MAX = 4;
const FOLLOW_UP_MAX_LENGTH = 120;
const BULLET = /^\s*(?:[-*•]|\d+[.)])\s+/;

// "**[Follow-ups]**:" still counts as the marker.
const markerText = (line: string) =>
  line
    .replace(/[*_`:]/g, '')
    .trim()
    .toLowerCase();

export const splitFollowUps = (content: string) => {
  const lines = content.split('\n');
  const markerAt = lines.map(markerText).lastIndexOf(FOLLOW_UPS_MARKER);
  if (markerAt < 0) {
    // While the answer is still arriving, keep a half-written marker hidden.
    const last = markerText(lines[lines.length - 1]);
    const markerStarted =
      last.startsWith('[') && FOLLOW_UPS_MARKER.startsWith(last);
    return {
      text: markerStarted ? lines.slice(0, -1).join('\n').trimEnd() : content,
      followUps: [] as string[],
    };
  }
  // The prompts are the list right under the marker. Anything written after
  // that list is still part of the answer.
  const after = lines.slice(markerAt + 1);
  const listEnd = after.findIndex(
    (line) => line.trim() !== '' && !BULLET.test(line)
  );
  const list = listEnd < 0 ? after : after.slice(0, listEnd);
  const rest = listEnd < 0 ? [] : after.slice(listEnd);
  return {
    text: [...lines.slice(0, markerAt), ...rest].join('\n').trimEnd(),
    followUps: list
      .map((line) =>
        line
          .replace(BULLET, '')
          .trim()
          .replace(/^["“'](.*)["”']$/, '$1')
          .slice(0, FOLLOW_UP_MAX_LENGTH)
      )
      .filter(Boolean)
      .slice(0, FOLLOW_UPS_MAX),
  };
};

/** An assistant's answer, shown without its follow-ups block. */
export const FollowUpsAssistantMessage: FC<AssistantMessageProps> = (props) => {
  const message = useMemo(
    () =>
      props.message?.content
        ? {
            ...props.message,
            content: splitFollowUps(props.message.content).text,
          }
        : props.message,
    [props.message]
  );
  return <AssistantMessage {...props} message={message} />;
};
