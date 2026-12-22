import { proxyActivities } from '@temporalio/workflow';
import {
  ChannelPerformanceReportActivity,
  ChannelPerformanceReportRequest,
} from '@gitroom/orchestrator/activities/channel-performance-report.activity';

// One attempt only: each attempt is a paid model call, and the activity stores
// its own failure on the report.
const { generatePerformanceReportV1 } =
  proxyActivities<ChannelPerformanceReportActivity>({
    startToCloseTimeout: '10 minutes',
    taskQueue: 'main',
    retry: { maximumAttempts: 1 },
  });

export async function channelPerformanceReportWorkflowV1(
  request: ChannelPerformanceReportRequest
): Promise<void> {
  await generatePerformanceReportV1(request);
}
