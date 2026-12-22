import { Injectable } from '@nestjs/common';
import { Activity, ActivityMethod } from 'nestjs-temporal-core';
import { ChannelPerformanceService } from '@gitroom/nestjs-libraries/database/prisma/channel-analytics/channel-performance.service';

export type ChannelPerformanceReportRequest = {
  organizationId: string;
  reportId: string;
  timezone?: string;
};

@Injectable()
@Activity()
export class ChannelPerformanceReportActivity {
  constructor(private _channelPerformanceService: ChannelPerformanceService) {}

  @ActivityMethod()
  generatePerformanceReportV1(request: ChannelPerformanceReportRequest) {
    return this._channelPerformanceService.generateReport(
      request.organizationId,
      request.reportId,
      request.timezone
    );
  }
}
