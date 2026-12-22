/**
 * @jest-environment ./jest.jsdom.environment.js
 */

import React from 'react';
import { act, render } from '@testing-library/react';
import { splitFollowUps } from '@gitroom/frontend/components/agents/agent.follow.ups';
import { PerformanceChat } from './performance.chat';
import type { PerformanceReport } from './performance.types';

let kitProps: any;
let chatProps: any;
let messages: Array<{ role: string; content?: string; state?: unknown }> = [];
const loadMessages = jest.fn();

jest.mock('@copilotkit/react-core', () => ({
  CopilotKit: (props: any) => {
    kitProps = props;
    return <div data-testid="copilot-kit">{props.children}</div>;
  },
  useCopilotMessagesContext: () => ({ messages }),
}));

jest.mock('@copilotkit/react-ui', () => ({
  CopilotChat: (props: any) => {
    chatProps = props;
    return <div data-testid="copilot-chat" />;
  },
  AssistantMessage: (props: any) => (
    <div data-testid="assistant-message">{props.message?.content}</div>
  ),
}));

jest.mock('@gitroom/frontend/components/agents/agent.load.messages', () => ({
  LoadMessages: (props: any) => {
    loadMessages(props);
    return null;
  },
}));

jest.mock(
  '@gitroom/frontend/components/performance/performance.sections',
  () => ({
    PerformanceReportMessage: (props: any) => (
      <div data-testid="report-message">
        {props.report.status}: {props.report.report?.headline}
      </div>
    ),
  })
);

jest.mock('@gitroom/react/helpers/variable.context', () => ({
  useVariables: () => ({ backendUrl: 'https://api.example' }),
}));

jest.mock('@gitroom/react/translation/get.transation.service.client', () => ({
  useT: () => (_key: string, fallback: string) => fallback,
}));

const report = (followUps?: string[]): PerformanceReport => ({
  id: 'report-1',
  threadId: '0b0f6a9c-1111-5222-a333-444455556666',
  status: 'READY',
  windowDays: 30,
  model: 'gpt-5.2',
  snapshotAt: '2026-12-22T10:00:00.000Z',
  createdAt: '2026-12-22T10:05:00.000Z',
  current: true,
  error: null,
  report: {
    headline: 'Post less.',
    findings: [],
    changes: [
      { title: 'Post less on Funny', detail: 'Once a day.', evidence: '' },
    ],
    limits: [],
    ...(followUps ? { followUps } : {}),
  },
});

const renderChat = (followUps?: string[]) =>
  render(
    <PerformanceChat
      report={report(followUps)}
      integrationId="channel-1"
      days={30}
      timezone="America/New_York"
    />
  );

describe('splitFollowUps', () => {
  it('takes the prompts off the end of an answer', () => {
    expect(
      splitFollowUps(
        'Post once a day.\n\nShall I change it?\n\n[follow-ups]\n- Yes, change it\n- Show me the worst posts\n'
      )
    ).toEqual({
      text: 'Post once a day.\n\nShall I change it?',
      followUps: ['Yes, change it', 'Show me the worst posts'],
    });
  });

  it('leaves an answer without prompts as it is', () => {
    expect(splitFollowUps('Post once a day.\n- one\n- two')).toEqual({
      text: 'Post once a day.\n- one\n- two',
      followUps: [],
    });
  });

  it('hides a marker that is still being written', () => {
    expect(splitFollowUps('Post once a day.\n\n[follow-')).toEqual({
      text: 'Post once a day.',
      followUps: [],
    });
  });

  it('keeps what is written after the list in the answer', () => {
    expect(
      splitFollowUps(
        'Answer\n\n**[Follow-ups]:**\n- "Yes, change it"\n1. Show the worst posts\n\nOne more thing.'
      )
    ).toEqual({
      text: 'Answer\n\nOne more thing.',
      followUps: ['Yes, change it', 'Show the worst posts'],
    });
  });

  it('keeps four prompts at most, each cut to length', () => {
    const { followUps } = splitFollowUps(
      `Answer\n[Follow-ups]\n- ${'a'.repeat(200)}\n* b\n- c\n- d\n- e`
    );
    expect(followUps).toEqual(['a'.repeat(120), 'b', 'c', 'd']);
  });
});

describe('PerformanceChat', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    messages = [];
  });

  it("opens the report's own thread on the agent endpoint with the page context", () => {
    renderChat(['Change the Funny pipeline to post once a day']);

    expect(kitProps.runtimeUrl).toBe('https://api.example/copilot/agent');
    expect(kitProps.agent).toBe('postiz');
    expect(kitProps.threadId).toBe('0b0f6a9c-1111-5222-a333-444455556666');
    expect(kitProps.properties).toEqual({
      performancePage: {
        integrationId: 'channel-1',
        days: 30,
        timezone: 'America/New_York',
      },
    });
    expect(loadMessages).toHaveBeenCalledWith({
      id: '0b0f6a9c-1111-5222-a333-444455556666',
    });
  });

  it('opens the conversation with the report as the first message', () => {
    renderChat();
    const first = { id: chatProps.labels.initial, role: 'assistant' };
    const { getByTestId, queryByTestId } = render(
      <chatProps.AssistantMessage
        isLoading={false}
        isGenerating={false}
        message={{ ...first, content: first.id }}
      />
    );

    expect(getByTestId('report-message').textContent).toBe('READY: Post less.');
    expect(queryByTestId('assistant-message')).toBeNull();
  });

  it('says in that first message that a report is still being written', () => {
    render(
      <PerformanceChat
        report={{ ...report(), status: 'PENDING', report: null }}
        integrationId="channel-1"
        days={30}
        timezone="America/New_York"
      />
    );
    const { getByTestId } = render(
      <chatProps.AssistantMessage
        isLoading={false}
        isGenerating={false}
        message={{
          id: chatProps.labels.initial,
          role: 'assistant',
          content: chatProps.labels.initial,
        }}
      />
    );

    expect(getByTestId('report-message').textContent).toBe('PENDING: ');
    expect(chatProps.suggestions).toEqual([]);
  });

  it("starts with the report's follow-up prompts", () => {
    renderChat(['Change the Funny pipeline to post once a day']);

    expect(chatProps.suggestions).toEqual([
      {
        title: 'Change the Funny pipeline to post once a day',
        message: 'Change the Funny pipeline to post once a day',
      },
    ]);
  });

  it('makes prompts from the changes of a report written before follow-ups', () => {
    renderChat();

    expect(chatProps.suggestions).toEqual([
      {
        title: 'How do I do this: Post less on Funny',
        message: 'How do I do this: Post less on Funny',
      },
    ]);
  });

  it("shows the prompts from the assistant's last answer", () => {
    messages = [
      { role: 'user', content: 'How?' },
      {
        role: 'assistant',
        content: 'Shall I change it?\n[follow-ups]\n- Yes, change it',
      },
    ];
    renderChat(['Change the Funny pipeline to post once a day']);

    expect(chatProps.suggestions).toEqual([
      { title: 'Yes, change it', message: 'Yes, change it' },
    ]);
  });

  it('finds the last answer under messages that hold no text', () => {
    messages = [
      { role: 'user', content: 'How?' },
      {
        role: 'assistant',
        content: 'Shall I change it?\n[follow-ups]\n- Yes, change it',
      },
      { role: 'assistant', state: { proverbs: [] } },
    ];
    renderChat();

    expect(chatProps.suggestions).toEqual([
      { title: 'Yes, change it', message: 'Yes, change it' },
    ]);
  });

  it('shows no prompts while an answer is arriving', () => {
    messages = [
      { role: 'user', content: 'How?' },
      { role: 'assistant', content: 'Shall I?\n[follow-ups]\n- Yes, cha' },
    ];
    renderChat();
    act(() => chatProps.onInProgress(true));

    expect(chatProps.suggestions).toEqual([]);
  });

  it('always passes a list, so CopilotKit makes no suggestions of its own', () => {
    messages = [{ role: 'user', content: 'How?' }];
    renderChat(['Change the Funny pipeline to post once a day']);

    expect(chatProps.suggestions).toEqual([]);
  });

  it('shows an answer without its prompt block', () => {
    renderChat();
    const { getByTestId } = render(
      <chatProps.AssistantMessage
        isLoading={false}
        isGenerating={false}
        message={{
          id: 'm1',
          role: 'assistant',
          content: 'Shall I change it?\n[follow-ups]\n- Yes, change it',
        }}
      />
    );

    expect(getByTestId('assistant-message').textContent).toBe(
      'Shall I change it?'
    );
  });
});
