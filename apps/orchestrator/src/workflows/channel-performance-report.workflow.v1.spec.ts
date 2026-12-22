const generatePerformanceReportV1 = jest.fn();
const proxyActivities = jest.fn(() => ({ generatePerformanceReportV1 }));

jest.mock('@temporalio/workflow', () => ({ proxyActivities }));

import { channelPerformanceReportWorkflowV1 } from './channel-performance-report.workflow.v1';

describe('channelPerformanceReportWorkflowV1', () => {
  it('writes the report once, with no retry', async () => {
    generatePerformanceReportV1.mockResolvedValue({ generated: true });
    const request = {
      organizationId: 'org',
      reportId: 'report',
      timezone: 'America/New_York',
    };

    await expect(
      channelPerformanceReportWorkflowV1(request)
    ).resolves.toBeUndefined();

    expect(generatePerformanceReportV1).toHaveBeenCalledTimes(1);
    expect(generatePerformanceReportV1).toHaveBeenCalledWith(request);
    expect(proxyActivities).toHaveBeenCalledWith(
      expect.objectContaining({ retry: { maximumAttempts: 1 } })
    );
  });
});
