const mastraAgents: Array<Record<string, any>> = [];

jest.mock('@ag-ui/mastra', () => ({
  MastraAgent: class MastraAgent {
    constructor(public config: Record<string, any>) {
      mastraAgents.push(config);
    }
  },
}));

jest.mock('@mastra/core/mastra', () => ({ Mastra: class Mastra {} }));

jest.mock('@mastra/core/logger', () => ({
  ConsoleLogger: class ConsoleLogger {},
}));

jest.mock('@gitroom/nestjs-libraries/chat/mastra.store', () => ({
  pStore: {},
}));

jest.mock('@gitroom/nestjs-libraries/chat/load.tools.service', () => ({
  LoadToolsService: class LoadToolsService {},
}));

import {
  MastraService,
  onlyNewMessages,
  THREAD_SAVED_ONCE_SINCE,
} from './mastra.service';

const report = [
  { role: 'user', content: 'Write the report' },
  {
    role: 'assistant',
    content: [
      { type: 'text', text: 'The report' },
      { type: 'tool-call', toolCallId: 'c1', toolName: 'getBasis', args: {} },
    ],
  },
  {
    role: 'tool',
    content: [
      {
        type: 'tool-result',
        toolCallId: 'c1',
        toolName: 'getBasis',
        result: '{}',
      },
    ],
  },
] as any[];
const question = { role: 'user', content: 'Why?' } as any;

describe('onlyNewMessages', () => {
  it('keeps what follows the last answer, without the results of the agent’s own tools', () => {
    expect(onlyNewMessages([...report, question])).toEqual([question]);
  });

  it('keeps the result of a tool the page ran', () => {
    const call = {
      role: 'assistant',
      content: [
        {
          type: 'tool-call',
          toolCallId: 'c2',
          toolName: 'manualPosting',
          args: {},
        },
      ],
    } as any;
    const result = {
      role: 'tool',
      content: [
        {
          type: 'tool-result',
          toolCallId: 'c2',
          toolName: 'manualPosting',
          result: 'done',
        },
      ],
    } as any;

    expect(
      onlyNewMessages([...report, call, result], { manualPosting: {} })
    ).toEqual([result]);
  });

  it('leaves a request with nothing new as it came', () => {
    expect(onlyNewMessages(report)).toEqual(report);
  });

  it('keeps what follows the last saved message, where the page holds it', () => {
    // The page stopped an answer the thread does not have yet.
    const stopped = [
      { role: 'user', content: 'Q1' },
      { role: 'assistant', content: [{ type: 'text', text: 'A1' }] },
      { role: 'user', content: 'Q2' },
      { role: 'assistant', content: [{ type: 'text', text: 'Half an' }] },
      { role: 'user', content: 'Q3' },
    ] as any[];

    expect(
      onlyNewMessages(stopped, {}, { role: 'assistant', text: 'A1' })
    ).toEqual(stopped.slice(2));
  });

  it('never takes the last message of a request for the saved one', () => {
    // The same question, typed again after an answer that failed.
    const again = [
      { role: 'assistant', content: [{ type: 'text', text: 'A1' }] },
      { role: 'user', content: 'Q2' },
      { role: 'user', content: 'Q2' },
    ] as any[];

    expect(onlyNewMessages(again, {}, { role: 'user', text: 'Q2' })).toEqual([
      again[2],
    ]);
  });
});

describe('MastraService', () => {
  const requestContext = { get: jest.fn() } as any;
  const memory = {
    getThreadById: jest.fn(),
    listThreads: jest.fn(),
    recall: jest.fn(),
  };
  const agent = {
    getMemory: jest.fn(),
    stream: jest.fn(),
  };
  const service = new MastraService({} as any);

  // The options the AG-UI adapter streams with.
  const adapterOptions = () => ({
    memory: { thread: 'thread-1', resource: 'org' },
    runId: 'run-1',
    clientTools: {},
    requestContext,
  });
  const chatAgent = async () => {
    const { postiz } = await service.agents('org', requestContext);
    return (postiz as any).config.agent;
  };

  beforeEach(() => {
    jest.clearAllMocks();
    mastraAgents.length = 0;
    agent.getMemory.mockResolvedValue(memory);
    agent.stream.mockResolvedValue('the stream');
    memory.getThreadById.mockResolvedValue(null);
    memory.recall.mockReset().mockResolvedValue({ messages: [] });
    MastraService.mastra = {
      listAgents: () => ({ postiz: agent }),
      getAgent: () => agent,
    } as any;
  });

  it("makes each agent a chat agent of the organization's runtime", async () => {
    const agents = await service.agents('org', requestContext);

    expect(Object.keys(agents)).toEqual(['postiz']);
    expect(mastraAgents).toEqual([
      expect.objectContaining({
        agentId: 'postiz',
        resourceId: 'org',
        requestContext,
      }),
    ]);
    // The adapter tells a local agent by its memory.
    await expect(mastraAgents[0].agent.getMemory()).resolves.toBe(memory);
  });

  it('hands the agent only the new messages of a request', async () => {
    const wrapped = await chatAgent();

    await expect(
      wrapped.stream([...report, question], adapterOptions())
    ).resolves.toBe('the stream');

    expect(agent.stream).toHaveBeenCalledWith(
      [question],
      expect.objectContaining({
        runId: 'run-1',
        clientTools: {},
        requestContext,
      })
    );
    expect(agent.getMemory).toHaveBeenCalledWith({ requestContext });
    expect(memory.getThreadById).toHaveBeenCalledWith({
      threadId: 'thread-1',
    });
  });

  it('marks a new thread with the moment its messages are saved once', async () => {
    const wrapped = await chatAgent();
    const before = Date.now();

    await wrapped.stream([question], adapterOptions());

    const { memory: streamed } = agent.stream.mock.calls[0][1];
    expect(streamed.resource).toBe('org');
    expect(streamed.thread.id).toBe('thread-1');
    const since = new Date(
      streamed.thread.metadata[THREAD_SAVED_ONCE_SINCE]
    ).getTime();
    expect(since).toBeGreaterThanOrEqual(before);
    expect(since).toBeLessThanOrEqual(Date.now());
  });

  it('marks a thread from before without losing what its metadata holds', async () => {
    memory.getThreadById.mockResolvedValue({
      id: 'thread-1',
      resourceId: 'org',
      metadata: { pinned: true, workingMemory: '{"notes":[]}' },
    });
    const wrapped = await chatAgent();

    await wrapped.stream([question], adapterOptions());

    // Without workingMemory: given back, it would replace the organization's.
    expect(agent.stream.mock.calls[0][1].memory.thread).toEqual({
      id: 'thread-1',
      metadata: {
        pinned: true,
        [THREAD_SAVED_ONCE_SINCE]: expect.any(String),
      },
    });
  });

  it('leaves the metadata of a marked thread alone', async () => {
    memory.getThreadById.mockResolvedValue({
      id: 'thread-1',
      resourceId: 'org',
      metadata: { [THREAD_SAVED_ONCE_SINCE]: '2026-12-22T12:00:00.000Z' },
    });
    const wrapped = await chatAgent();

    await wrapped.stream([question], adapterOptions());

    // Given as an id: metadata given here would replace the thread's own.
    expect(agent.stream.mock.calls[0][1].memory).toEqual({
      thread: 'thread-1',
      resource: 'org',
    });
  });

  it('tells what is new by the last message the thread saved', async () => {
    memory.getThreadById.mockResolvedValue({
      id: 'thread-1',
      resourceId: 'org',
      metadata: { [THREAD_SAVED_ONCE_SINCE]: '2026-12-22T12:00:00.000Z' },
    });
    memory.recall.mockResolvedValue({
      messages: [
        {
          role: 'assistant',
          content: { format: 2, parts: [{ type: 'text', text: 'The report' }] },
        },
      ],
    });
    const stopped = {
      role: 'assistant',
      content: [{ type: 'text', text: 'Half an' }],
    } as any;
    const next = { role: 'user', content: 'Shorter' } as any;
    const wrapped = await chatAgent();

    await wrapped.stream(
      [...report, question, stopped, next],
      adapterOptions()
    );

    expect(memory.recall).toHaveBeenCalledWith({
      resourceId: 'org',
      threadId: 'thread-1',
      perPage: 1,
    });
    expect(agent.stream.mock.calls[0][0]).toEqual([question, stopped, next]);
  });

  it("passes a request for another organization's thread on as it came", async () => {
    memory.getThreadById.mockResolvedValue({
      id: 'thread-1',
      resourceId: 'another-org',
      metadata: {},
    });
    const options = adapterOptions();
    const wrapped = await chatAgent();

    await wrapped.stream([...report, question], options);

    expect(agent.stream).toHaveBeenCalledWith([...report, question], options);
    expect(memory.recall).not.toHaveBeenCalled();
  });

  it("lists an organization's threads, newest first", async () => {
    memory.listThreads.mockResolvedValue({ threads: [{ id: 'thread-1' }] });

    await expect(service.threads('org')).resolves.toEqual({
      threads: [{ id: 'thread-1' }],
    });
    expect(memory.listThreads).toHaveBeenCalledWith(
      expect.objectContaining({
        filter: { resourceId: 'org' },
        orderBy: { field: 'createdAt', direction: 'DESC' },
      })
    );
  });

  it('reads all of a thread whose messages were saved once', async () => {
    memory.getThreadById.mockResolvedValue({
      id: 'thread-1',
      metadata: { [THREAD_SAVED_ONCE_SINCE]: '2026-12-22T12:00:00.000Z' },
    });
    memory.recall
      .mockResolvedValueOnce({ messages: [] })
      .mockResolvedValueOnce({ messages: [{ id: 'm1' }, { id: 'm2' }] });

    await expect(service.threadMessages('org', 'thread-1')).resolves.toEqual({
      messages: [{ id: 'm1' }, { id: 'm2' }],
    });
    expect(memory.recall).toHaveBeenNthCalledWith(2, {
      resourceId: 'org',
      threadId: 'thread-1',
      perPage: false,
      orderBy: { field: 'createdAt', direction: 'ASC' },
      filter: {
        dateRange: { start: new Date('2026-12-22T12:00:00.000Z') },
      },
    });
  });

  it('reads the last ten of what a thread saved with repeats, then all that came after', async () => {
    memory.getThreadById.mockResolvedValue({
      id: 'thread-1',
      metadata: { [THREAD_SAVED_ONCE_SINCE]: '2026-12-22T12:00:00.000Z' },
    });
    memory.recall
      .mockResolvedValueOnce({ messages: [{ id: 'old-9' }, { id: 'old-10' }] })
      .mockResolvedValueOnce({ messages: [{ id: 'new-1' }] });

    await expect(service.threadMessages('org', 'thread-1')).resolves.toEqual({
      messages: [{ id: 'old-9' }, { id: 'old-10' }, { id: 'new-1' }],
    });
    expect(memory.recall).toHaveBeenNthCalledWith(1, {
      resourceId: 'org',
      threadId: 'thread-1',
      perPage: 10,
      filter: {
        dateRange: {
          end: new Date('2026-12-22T12:00:00.000Z'),
          endExclusive: true,
        },
      },
    });
  });

  it('reads a thread that was never marked as it always was read', async () => {
    memory.getThreadById.mockResolvedValue({ id: 'thread-1', metadata: {} });
    memory.recall.mockResolvedValue({ messages: [{ id: 'm1' }] });

    await expect(service.threadMessages('org', 'thread-1')).resolves.toEqual({
      messages: [{ id: 'm1' }],
    });
    expect(memory.recall).toHaveBeenCalledTimes(1);
    expect(memory.recall).toHaveBeenCalledWith({
      resourceId: 'org',
      threadId: 'thread-1',
      perPage: 10,
    });
  });
});
