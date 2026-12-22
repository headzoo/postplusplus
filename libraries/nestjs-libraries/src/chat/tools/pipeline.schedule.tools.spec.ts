jest.mock(
  '@gitroom/nestjs-libraries/database/prisma/pipelines/pipeline.service',
  () => ({
    PipelineService: class PipelineService {},
  })
);

jest.mock(
  '@gitroom/nestjs-libraries/database/prisma/channel-analytics/channel-performance.service',
  () => ({
    ChannelPerformanceService: class ChannelPerformanceService {},
  })
);

import { PipelineScheduleGetTool } from '@gitroom/nestjs-libraries/chat/tools/pipeline.schedule.get.tool';
import { PipelineScheduleUpdateTool } from '@gitroom/nestjs-libraries/chat/tools/pipeline.schedule.update.tool';
import { ChannelPerformanceReportTool } from '@gitroom/nestjs-libraries/chat/tools/channel.performance.report.tool';

describe('pipeline schedule and performance report tools', () => {
  const organizationId = 'org-1';
  const pipeline = {
    id: 'pipeline-1',
    name: 'Funny',
    timezone: 'America/New_York',
    active: true,
    scheduleSlots: [
      { dayOfWeek: 1, minuteOfDay: 17 * 60 + 40 },
      { dayOfWeek: 0, minuteOfDay: 9 * 60 + 5 },
      { dayOfWeek: 1, minuteOfDay: 8 * 60 },
    ],
    queueItems: [
      { status: 'QUEUED' },
      { status: 'QUEUED' },
      { status: 'PUBLISHED' },
    ],
  };

  const createUiContext = (orgId = organizationId) => {
    const requestContext = new Map<string, string>();
    requestContext.set('organization', JSON.stringify({ id: orgId }));
    requestContext.set('user', JSON.stringify({ userId: 'user-1' }));
    requestContext.set('ui', 'true');
    return {
      requestContext: {
        get: (key: string) => requestContext.get(key),
        set: (key: string, value: string) => {
          requestContext.set(key, value);
        },
      },
    } as any;
  };

  const createMcpContext = (orgId = organizationId) => {
    const requestContext = new Map<string, string>();
    return {
      requestContext: {
        get: (key: string) => requestContext.get(key),
        set: (key: string, value: string) => {
          requestContext.set(key, value);
        },
      },
      mcp: { extra: { authInfo: { id: orgId } } },
    } as any;
  };

  const createPipelineService = () => ({
    getPipeline: jest.fn().mockResolvedValue(pipeline),
    updatePipelineSchedule: jest.fn().mockResolvedValue({
      id: pipeline.id,
      name: pipeline.name,
      timezone: pipeline.timezone,
      active: pipeline.active,
      scheduleSlots: [{ dayOfWeek: 2, minuteOfDay: 12 * 60 + 30 }],
    }),
  });

  it('reads a schedule as sorted days and 24-hour times', async () => {
    const pipelineService = createPipelineService();
    const tool = new PipelineScheduleGetTool(pipelineService as any).run();

    const result = await tool.execute!(
      { pipelineId: pipeline.id },
      createMcpContext()
    );

    expect(pipelineService.getPipeline).toHaveBeenCalledWith(
      organizationId,
      pipeline.id
    );
    expect(result).toEqual({
      output: {
        id: pipeline.id,
        name: 'Funny',
        timezone: 'America/New_York',
        active: true,
        slotsPerWeek: 3,
        queueCount: 2,
        slots: [
          { dayOfWeek: 0, day: 'Sunday', time: '09:05' },
          { dayOfWeek: 1, day: 'Monday', time: '08:00' },
          { dayOfWeek: 1, day: 'Monday', time: '17:40' },
        ],
      },
    });
  });

  it('replaces the week through the pipeline service and returns before and after', async () => {
    const pipelineService = createPipelineService();
    const tool = new PipelineScheduleUpdateTool(pipelineService as any).run();

    const result = (await tool.execute!(
      { pipelineId: pipeline.id, slots: [{ dayOfWeek: 2, time: '12:30' }] },
      createUiContext()
    )) as any;

    expect(pipelineService.updatePipelineSchedule).toHaveBeenCalledWith(
      organizationId,
      pipeline.id,
      { scheduleSlots: [{ dayOfWeek: 2, minuteOfDay: 750 }] }
    );
    expect(result.output.before.slotsPerWeek).toBe(3);
    expect(result.output.after).toEqual({
      id: pipeline.id,
      name: 'Funny',
      timezone: 'America/New_York',
      active: true,
      slotsPerWeek: 1,
      slots: [{ dayOfWeek: 2, day: 'Tuesday', time: '12:30' }],
    });
  });

  it('refuses a schedule change without a signed-in user, as over MCP', async () => {
    const pipelineService = createPipelineService();
    const tool = new PipelineScheduleUpdateTool(pipelineService as any).run();

    await expect(
      tool.execute!(
        { pipelineId: pipeline.id, slots: [{ dayOfWeek: 2, time: '12:30' }] },
        createMcpContext()
      )
    ).rejects.toThrow('Pipeline schedule changes require');
    expect(pipelineService.updatePipelineSchedule).not.toHaveBeenCalled();
  });

  it("changes nothing when the pipeline is not the organization's", async () => {
    const pipelineService = createPipelineService();
    pipelineService.getPipeline.mockRejectedValue(
      new Error('Pipeline not found')
    );
    const tool = new PipelineScheduleUpdateTool(pipelineService as any).run();

    await expect(
      tool.execute!(
        { pipelineId: 'other', slots: [{ dayOfWeek: 2, time: '12:30' }] },
        createUiContext()
      )
    ).rejects.toThrow('Pipeline not found');
    expect(pipelineService.updatePipelineSchedule).not.toHaveBeenCalled();
  });

  it('accepts only whole 24-hour times and real days', () => {
    const tool = new PipelineScheduleUpdateTool({} as any).run();
    const parse = (slot: unknown) =>
      (tool.inputSchema as any).safeParse({ pipelineId: 'p', slots: [slot] })
        .success;

    expect(parse({ dayOfWeek: 0, time: '00:00' })).toBe(true);
    expect(parse({ dayOfWeek: 6, time: '23:59' })).toBe(true);
    expect(parse({ dayOfWeek: 7, time: '10:00' })).toBe(false);
    expect(parse({ dayOfWeek: 1, time: '24:00' })).toBe(false);
    expect(parse({ dayOfWeek: 1, time: '5:40 PM' })).toBe(false);
    expect(
      (tool.inputSchema as any).safeParse({ pipelineId: 'p', slots: [] })
        .success
    ).toBe(false);
  });

  it('reads the performance report for the organization that asked', async () => {
    const report = {
      channel: { id: 'channel-1', name: 'Sean' },
      days: 30,
      status: 'READY',
      report: { id: 'report-1', headline: 'Post less.' },
      basis: { numbers: { posts: 100 } },
    };
    const performanceService = {
      getReportForAgent: jest.fn().mockResolvedValue(report),
    };
    const tool = new ChannelPerformanceReportTool(
      performanceService as any
    ).run();

    const result = await tool.execute!(
      { integrationId: 'channel-1', days: 30 },
      createUiContext('org-2')
    );

    expect(performanceService.getReportForAgent).toHaveBeenCalledWith(
      'org-2',
      'channel-1',
      30
    );
    expect(result).toEqual({ output: report });
  });
});
