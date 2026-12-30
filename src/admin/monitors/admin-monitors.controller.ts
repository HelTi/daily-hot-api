import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Patch,
  Post,
  Query,
  UseFilters,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import {
  AdminExceptionFilter,
  AdminNoStoreInterceptor,
} from '../admin-exception.filter';
import { AdminCredentialsService } from '../auth/admin-credentials.service';
import {
  AdminCsrfGuard,
  AdminModeGuard,
  AdminOriginGuard,
  AdminSessionGuard,
} from '../auth/admin.guards';
import type {
  AdminMonitorAiAssistResponse,
  AdminMonitorCapabilitiesResponse,
  AdminMonitorDispatchesResponse,
  AdminMonitorDryRunResponse,
  AdminMonitorHitsResponse,
  AdminMonitorOverviewResponse,
  AdminMonitorRulesResponse,
  MonitorDispatchDetail,
  MonitorDispatchItem,
  MonitorGlobalSettings,
  MonitorHitDetail,
  MonitorRuleDetail,
} from '../contracts';
import { AdminMonitorsService } from './admin-monitors.service';

@Controller('api/admin/monitors')
@UseFilters(AdminExceptionFilter)
@UseInterceptors(AdminNoStoreInterceptor)
export class AdminMonitorsController {
  constructor(
    private readonly service: AdminMonitorsService,
    private readonly credentials: AdminCredentialsService,
  ) {}

  @Get('capabilities')
  @UseGuards(AdminModeGuard, AdminSessionGuard)
  getCapabilities(): Promise<AdminMonitorCapabilitiesResponse> {
    return this.service.getCapabilities();
  }

  @Get('overview')
  @UseGuards(AdminModeGuard, AdminSessionGuard)
  getOverview(): Promise<AdminMonitorOverviewResponse> {
    return this.service.getOverview();
  }

  @Get('settings')
  @UseGuards(AdminModeGuard, AdminSessionGuard)
  getSettings(): Promise<MonitorGlobalSettings> {
    return this.service.getSettings();
  }

  @Patch('settings')
  @UseGuards(
    AdminModeGuard,
    AdminOriginGuard,
    AdminSessionGuard,
    AdminCsrfGuard,
  )
  saveSettings(@Body() body: unknown): Promise<MonitorGlobalSettings> {
    return this.service.saveSettings(body, this.credentials.username);
  }

  @Get('rules')
  @UseGuards(AdminModeGuard, AdminSessionGuard)
  listRules(): Promise<AdminMonitorRulesResponse> {
    return this.service.listRules();
  }

  @Get('rules/:id')
  @UseGuards(AdminModeGuard, AdminSessionGuard)
  getRule(@Param('id') id: string): Promise<MonitorRuleDetail> {
    return this.service.getRule(id);
  }

  @Post('rules')
  @HttpCode(HttpStatus.CREATED)
  @UseGuards(
    AdminModeGuard,
    AdminOriginGuard,
    AdminSessionGuard,
    AdminCsrfGuard,
  )
  createRule(@Body() body: unknown): Promise<MonitorRuleDetail> {
    return this.service.createRule(body, this.credentials.username);
  }

  @Patch('rules/:id')
  @UseGuards(
    AdminModeGuard,
    AdminOriginGuard,
    AdminSessionGuard,
    AdminCsrfGuard,
  )
  updateRule(
    @Param('id') id: string,
    @Body() body: unknown,
  ): Promise<MonitorRuleDetail> {
    return this.service.updateRule(id, body, this.credentials.username);
  }

  @Patch('rules/:id/toggle')
  @UseGuards(
    AdminModeGuard,
    AdminOriginGuard,
    AdminSessionGuard,
    AdminCsrfGuard,
  )
  toggleRule(
    @Param('id') id: string,
    @Body() body: unknown,
  ): Promise<MonitorRuleDetail> {
    return this.service.toggleRule(id, body, this.credentials.username);
  }

  @Delete('rules/:id')
  @HttpCode(HttpStatus.NO_CONTENT)
  @UseGuards(
    AdminModeGuard,
    AdminOriginGuard,
    AdminSessionGuard,
    AdminCsrfGuard,
  )
  deleteRule(
    @Param('id') id: string,
    @Query('baseRevision') baseRevision: string,
  ): Promise<void> {
    return this.service.deleteRule(id, baseRevision);
  }

  @Post('ai-assist')
  @HttpCode(HttpStatus.OK)
  @UseGuards(
    AdminModeGuard,
    AdminOriginGuard,
    AdminSessionGuard,
    AdminCsrfGuard,
  )
  aiAssistDraft(@Body() body: unknown): Promise<AdminMonitorAiAssistResponse> {
    return this.service.aiAssistDraft(body);
  }

  @Post('dry-run')
  @HttpCode(HttpStatus.OK)
  @UseGuards(
    AdminModeGuard,
    AdminOriginGuard,
    AdminSessionGuard,
    AdminCsrfGuard,
  )
  dryRunDraft(@Body() body: unknown): Promise<AdminMonitorDryRunResponse> {
    return this.service.dryRunDraft(body);
  }

  @Post('rules/:id/dry-run')
  @HttpCode(HttpStatus.OK)
  @UseGuards(
    AdminModeGuard,
    AdminOriginGuard,
    AdminSessionGuard,
    AdminCsrfGuard,
  )
  dryRunRule(
    @Param('id') id: string,
    @Body() body: unknown,
  ): Promise<AdminMonitorDryRunResponse> {
    return this.service.dryRunRule(id, body);
  }

  @Get('hits')
  @UseGuards(AdminModeGuard, AdminSessionGuard)
  listHits(
    @Query('ruleId') ruleId?: string,
    @Query('sourceType') sourceType?: string,
    @Query('confidence') confidence?: string,
    @Query('deliveryStatus') deliveryStatus?: string,
    @Query('q') q?: string,
    @Query('page') page?: string,
    @Query('limit') limit?: string,
  ): Promise<AdminMonitorHitsResponse> {
    return this.service.listHits({
      ruleId,
      sourceType,
      confidence,
      deliveryStatus,
      q,
      page,
      limit,
    });
  }

  @Get('hits/:id')
  @UseGuards(AdminModeGuard, AdminSessionGuard)
  getHit(@Param('id') id: string): Promise<MonitorHitDetail> {
    return this.service.getHit(id);
  }

  @Patch('hits/:id/feedback')
  @UseGuards(
    AdminModeGuard,
    AdminOriginGuard,
    AdminSessionGuard,
    AdminCsrfGuard,
  )
  updateHitFeedback(
    @Param('id') id: string,
    @Body() body: unknown,
  ): Promise<MonitorHitDetail> {
    return this.service.updateHitFeedback(id, body);
  }

  @Post('hits/:id/resend')
  @HttpCode(HttpStatus.OK)
  @UseGuards(
    AdminModeGuard,
    AdminOriginGuard,
    AdminSessionGuard,
    AdminCsrfGuard,
  )
  resendHit(@Param('id') id: string): Promise<MonitorDispatchItem> {
    return this.service.resendHit(id);
  }

  @Get('dispatches')
  @UseGuards(AdminModeGuard, AdminSessionGuard)
  listDispatches(
    @Query('ruleId') ruleId?: string,
    @Query('status') status?: string,
    @Query('page') page?: string,
    @Query('limit') limit?: string,
  ): Promise<AdminMonitorDispatchesResponse> {
    return this.service.listDispatches({ ruleId, status, page, limit });
  }

  @Get('dispatches/:id')
  @UseGuards(AdminModeGuard, AdminSessionGuard)
  getDispatch(@Param('id') id: string): Promise<MonitorDispatchDetail> {
    return this.service.getDispatch(id);
  }

  @Post('dispatches/:id/resend')
  @HttpCode(HttpStatus.OK)
  @UseGuards(
    AdminModeGuard,
    AdminOriginGuard,
    AdminSessionGuard,
    AdminCsrfGuard,
  )
  resendDispatch(@Param('id') id: string): Promise<MonitorDispatchItem> {
    return this.service.resendDispatch(id);
  }
}
