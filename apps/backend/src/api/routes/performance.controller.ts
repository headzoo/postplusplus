import { Body, Controller, Get, Param, Post, Query } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { Organization, User } from '@prisma/client';
import { GetOrgFromRequest } from '@gitroom/nestjs-libraries/user/org.from.request';
import { GetUserFromRequest } from '@gitroom/nestjs-libraries/user/user.from.request';
import { PerformanceAnalyticsDto } from '@gitroom/nestjs-libraries/dtos/analytics/performance.analytics.dto';
import { ChannelAnalyticsService } from '@gitroom/nestjs-libraries/database/prisma/channel-analytics/channel-analytics.service';
import { CheckPolicies } from '@gitroom/backend/services/auth/permissions/permissions.ability';
import {
  AuthorizationActions,
  Sections,
} from '@gitroom/backend/services/auth/permissions/permission.exception.class';
import { ChannelPerformanceService } from '@gitroom/nestjs-libraries/database/prisma/channel-analytics/channel-performance.service';

@ApiTags('Performance')
@Controller('/performance')
export class PerformanceController {
  constructor(
    private _channelPerformanceService: ChannelPerformanceService,
    private _channelAnalyticsService: ChannelAnalyticsService
  ) {}

  @Get('/channels')
  getChannels() {
    return this._channelPerformanceService.getChannels();
  }

  @Get('/:integration')
  getPerformance(
    @GetOrgFromRequest() org: Organization,
    @Param('integration') integration: string,
    @Query() query: PerformanceAnalyticsDto
  ) {
    return this._channelPerformanceService.getPerformance(
      org.id,
      integration,
      query.days,
      query.timezone
    );
  }

  @Post('/:integration/collect')
  collect(
    @GetOrgFromRequest() org: Organization,
    @Param('integration') integration: string
  ) {
    return this._channelAnalyticsService.requestDeepCapture(
      org.id,
      integration
    );
  }

  @Get('/:integration/report')
  getReport(
    @GetOrgFromRequest() org: Organization,
    @Param('integration') integration: string,
    @Query() query: PerformanceAnalyticsDto
  ) {
    return this._channelPerformanceService.getReport(
      org.id,
      integration,
      query.days
    );
  }

  @Post('/:integration/report')
  @CheckPolicies([AuthorizationActions.Create, Sections.AI])
  requestReport(
    @GetOrgFromRequest() org: Organization,
    @GetUserFromRequest() user: User,
    @Param('integration') integration: string,
    @Body() body: PerformanceAnalyticsDto
  ) {
    return this._channelPerformanceService.requestReport(
      org.id,
      user.id,
      integration,
      body.days,
      body.timezone
    );
  }
}
