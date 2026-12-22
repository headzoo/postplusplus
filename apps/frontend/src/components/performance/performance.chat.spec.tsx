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
let loadProps: any;
let messages: Array<{ role: string; content?: string; state?: unknown }> = [];
const appendMessage = jest.fn();

jest.mock('@copilotkit/react-core', () => ({
  CopilotKit: (props: any) => {
    kitProps = props;
    return <div data-testid="copilot-kit">{props.children}</div>;
  },
  useCopilotMessagesContext: () => ({ messages }),
  useCopilotChat: () => ({ appendMessage }),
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

jest.mock('@copilotkit/runtime-client-gql', () => ({
  Role: { User: 'user' },
  TextMessage: function TextMessage(this: any, props: any) {
    Object.assign(this, props);
  },
}));

jest.mock('@gitroom/frontend/components/agents/agent.load.messages', () => ({
  LoadMessages: (props: any) => {
    loadProps = props;
    return null;
  },
}));

jest.mock('@gitroom/react/helpers/variable.context', () => ({
  useVariables: () => ({ backendUrl: 'https://api.example' }),
}));

jest.mock('@gitroom/react/translation/get.transation.service.client', () => ({
  useT:
    () => (_key: string, fallback: string, values?: Record<string, unknown>) =>
      fallback.replace(/{{(\w+)}}/g, (_match, name) => String(values?.[name])),
}));

const report: PerformanceReport = {
  id: 'report-1',
  threadId: '0b0f6a9c-1111-5222-a333-444455556666',
  status: 'READY',
  windowDays: 30,
  model: 'gpt-5.2',
  snapshotAt: '2026-12-22T10:00:00.000Z',
  createdAt: '2026-12-22T10:05:00.000Z',
  current: true,
  error: null,
};

const writePrompt = 'Write the performance report for the last 30 days.';
const onWriteSent = jest.fn();

const renderChat = (write = false) =>
  render(
    <PerformanceChat
      report={report}
      integrationId="channel-1"
      days={30}
      timezone="America/New_York"
      write={write}
      onWriteSent={onWriteSent}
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
    renderChat();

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
    expect(loadProps.id).toBe('0b0f6a9c-1111-5222-a333-444455556666');
  });

  it('puts nothing of its own into the conversation', () => {
    renderChat();

    expect(chatProps.labels.initial).toBeUndefined();
  });

  it('asks the assistant to write a report the user just asked for, once the thread is loaded', () => {
    renderChat(true);
    expect(appendMessage).not.toHaveBeenCalled();

    act(() => loadProps.onLoaded());

    expect(appendMessage).toHaveBeenCalledTimes(1);
    expect(appendMessage.mock.calls[0][0]).toMatchObject({
      role: 'user',
      content: writePrompt,
    });
    expect(onWriteSent).toHaveBeenCalledTimes(1);

    act(() => loadProps.onLoaded());
    expect(appendMessage).toHaveBeenCalledTimes(1);
  });

  it('does not ask for a report that is only being read', () => {
    renderChat();
    act(() => loadProps.onLoaded());

    expect(appendMessage).not.toHaveBeenCalled();
    expect(onWriteSent).not.toHaveBeenCalled();
  });

  it('does not ask again in a thread that already has messages', () => {
    messages = [
      { role: 'user', content: writePrompt },
      { role: 'assistant', content: 'Post less.' },
    ];
    renderChat(true);
    act(() => loadProps.onLoaded());

    expect(appendMessage).not.toHaveBeenCalled();
    expect(onWriteSent).toHaveBeenCalledTimes(1);
  });

  it('offers to write the report in a thread that is still empty', () => {
    renderChat();
    expect(chatProps.suggestions).toEqual([]);

    act(() => loadProps.onLoaded());

    expect(chatProps.suggestions).toEqual([
      { title: writePrompt, message: writePrompt },
    ]);
  });

  it("shows the prompts from the assistant's last answer", () => {
    messages = [
      { role: 'user', content: writePrompt },
      {
        role: 'assistant',
        content: '**Post less.**\n[follow-ups]\n- Change the Funny pipeline',
      },
    ];
    renderChat();

    expect(chatProps.suggestions).toEqual([
      {
        title: 'Change the Funny pipeline',
        message: 'Change the Funny pipeline',
      },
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
    renderChat();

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
