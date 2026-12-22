import { Mastra } from '@mastra/core/mastra';
import { ConsoleLogger } from '@mastra/core/logger';
import type { Agent, AgentExecutionOptions } from '@mastra/core/agent';
import type { CoreMessage } from '@mastra/core/llm';
import type { RequestContext } from '@mastra/core/di';
import { MastraAgent } from '@ag-ui/mastra';
import { pStore } from '@gitroom/nestjs-libraries/chat/mastra.store';
import { Injectable } from '@nestjs/common';
import { LoadToolsService } from '@gitroom/nestjs-libraries/chat/load.tools.service';

// In a thread's metadata: the moment from which each of its messages was
// saved one time. What a thread holds from before that was saved again with
// every turn (see savingNewMessagesOnly), so it is full of repeats.
export const THREAD_SAVED_ONCE_SINCE = 'savedOnceSince';
// How much of a thread's repeated, older part is shown: what a thread list
// has always returned.
const THREAD_REPEATED_MESSAGES = 10;

type ChatStreamOptions = {
  memory: { thread: string; resource: string };
  clientTools?: Record<string, unknown>;
  requestContext?: RequestContext<any>;
};

type SavedMessage = { role: string; text: string };

const textOf = (content: CoreMessage['content']) =>
  typeof content === 'string'
    ? content
    : (content as { type: string; text?: string }[])
        .map((part) => (part.type === 'text' ? part.text : ''))
        .join('');

// What a chat request adds to its thread. The page sends its whole
// conversation every time. All of it up to the thread's last saved message is
// in the thread already; where the page does not hold that message, all of it
// up to the assistant's last message. So are the results of the agent's own
// tools, which the page lists after that message. Only the result of a tool
// the page itself ran (clientTools) is new.
export const onlyNewMessages = (
  messages: CoreMessage[],
  clientTools: Record<string, unknown> = {},
  lastSaved?: SavedMessage
) => {
  // A request's last message is what it asks, never the saved one.
  const saved = messages
    .slice(0, -1)
    .map(
      (message) =>
        message.role === lastSaved?.role &&
        textOf(message.content) === lastSaved.text
    )
    .lastIndexOf(true);
  const from =
    saved < 0
      ? messages.map((message) => message.role).lastIndexOf('assistant')
      : saved;
  const added = messages
    .slice(from + 1)
    .filter(
      (message) =>
        message.role !== 'tool' ||
        message.content.some((part) => part.toolName in clientTools)
    );
  // Nothing new to tell apart: leave the request as it came.
  return added.length ? added : messages;
};

@Injectable()
export class MastraService {
  static mastra: Mastra;
  constructor(private _loadToolsService: LoadToolsService) {}
  async mastra() {
    MastraService.mastra =
      MastraService.mastra ||
      new Mastra({
        storage: pStore,
        agents: {
          postiz: await this._loadToolsService.agent(),
        },
        logger: new ConsoleLogger({
          level: 'info',
        }),
      });

    return MastraService.mastra;
  }

  // The agents of a CopilotKit runtime, as MastraAgent.getLocalAgents makes
  // them, except that a request saves only its new messages to the thread.
  async agents(resourceId: string, requestContext: RequestContext<any>) {
    const mastra = await this.mastra();
    return Object.entries(mastra.listAgents()).reduce(
      (all, [agentId, agent]) => ({
        ...all,
        [agentId]: new MastraAgent({
          agentId,
          agent: this.savingNewMessagesOnly(agent),
          resourceId,
          requestContext,
        }),
      }),
      {} as Record<string, MastraAgent>
    );
  }

  async threads(resourceId: string) {
    const mastra = await this.mastra();
    const memory = await mastra.getAgent('postiz').getMemory();
    return memory.listThreads({
      filter: { resourceId },
      perPage: 100000,
      page: 0,
      orderBy: { field: 'createdAt', direction: 'DESC' },
    });
  }

  // A saved thread's messages, oldest first: everything saved one time, and
  // before that the last few of a part that was saved with repeats.
  async threadMessages(resourceId: string, threadId: string) {
    const mastra = await this.mastra();
    const memory = await mastra.getAgent('postiz').getMemory();
    const thread = await memory.getThreadById({ threadId });
    const since = thread?.metadata?.[THREAD_SAVED_ONCE_SINCE];
    if (typeof since !== 'string') {
      return memory.recall({
        resourceId,
        threadId,
        perPage: THREAD_REPEATED_MESSAGES,
      });
    }
    const start = new Date(since);
    const [repeated, savedOnce] = await Promise.all([
      memory.recall({
        resourceId,
        threadId,
        perPage: THREAD_REPEATED_MESSAGES,
        filter: { dateRange: { end: start, endExclusive: true } },
      }),
      memory.recall({
        resourceId,
        threadId,
        perPage: false,
        orderBy: { field: 'createdAt', direction: 'ASC' },
        filter: { dateRange: { start } },
      }),
    ]);
    return { messages: [...repeated.messages, ...savedOnce.messages] };
  }

  // The AG-UI adapter hands the agent every message the page holds, without
  // their ids, and the agent saves what it is handed. So a thread used to
  // grow by its whole conversation on every turn. This stands between the
  // two: the agent is handed only the new messages, reads the rest from the
  // thread (lastMessages in load.tools.service.ts), and the thread is marked
  // with the moment its messages started to be saved one time.
  private savingNewMessagesOnly(agent: Agent) {
    return {
      getMemory: agent.getMemory.bind(agent),
      stream: async (messages: CoreMessage[], options: ChatStreamOptions) => {
        const { thread: threadId, resource: resourceId } = options.memory;
        const memory = await agent.getMemory({
          requestContext: options.requestContext,
        });
        const thread = await memory?.getThreadById({ threadId });
        // Another organization's thread: nothing of it is read or marked.
        if (thread && thread.resourceId !== resourceId) {
          return agent.stream(messages, options as AgentExecutionOptions);
        }
        const saved = thread
          ? await memory.recall({ resourceId, threadId, perPage: 1 })
          : { messages: [] };
        const lastSaved = saved.messages.map((message) => ({
          role: message.role,
          text: textOf(message.content.parts),
        }))[0];
        // Mastra copies workingMemory in a thread's metadata over the
        // organization's own, which may be newer: it is not given back.
        const { workingMemory, ...metadata } = thread?.metadata || {};
        return agent.stream(
          onlyNewMessages(messages, options.clientTools, lastSaved),
          {
            ...options,
            memory: {
              ...options.memory,
              // Metadata given for a thread replaces what the thread has, so
              // it is given once, with what the thread already has.
              thread: metadata[THREAD_SAVED_ONCE_SINCE]
                ? threadId
                : {
                    id: threadId,
                    metadata: {
                      ...metadata,
                      [THREAD_SAVED_ONCE_SINCE]: new Date().toISOString(),
                    },
                  },
            },
          } as AgentExecutionOptions
        );
      },
    } as unknown as Agent;
  }
}
