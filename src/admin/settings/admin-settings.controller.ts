import {
  Body,
  Controller,
  Get,
  Patch,
  Query,
  UseFilters,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import {
  AdminExceptionFilter,
  AdminNoStoreInterceptor,
} from '../admin-exception.filter';
import type { AdminHistoryResponse, AdminSettingsResponse } from '../contracts';
import { AdminCommitSettingsDto, AdminHistoryQueryDto } from '../dto/admin.dto';
import {
  AdminModeGuard,
  AdminOriginGuard,
  AdminSessionGuard,
  AdminCsrfGuard,
} from '../auth/admin.guards';
import { AdminSettingsService } from './admin-settings.service';

/** 配置读取、提交与变更记录。 */
@Controller('api/admin/settings')
@UseFilters(AdminExceptionFilter)
@UseInterceptors(AdminNoStoreInterceptor)
export class AdminSettingsController {
  constructor(private readonly settingsService: AdminSettingsService) {}

  @Get()
  @UseGuards(AdminModeGuard, AdminSessionGuard)
  getSettings(): Promise<AdminSettingsResponse> {
    return this.settingsService.getSettings();
  }

  /** 写请求：来源、会话、CSRF 三层都通过才进入业务。 */
  @Patch()
  @UseGuards(
    AdminModeGuard,
    AdminOriginGuard,
    AdminSessionGuard,
    AdminCsrfGuard,
  )
  commit(@Body() dto: AdminCommitSettingsDto): Promise<AdminSettingsResponse> {
    return this.settingsService.commit({
      baseRevision: dto.baseRevision,
      set: dto.set,
      reset: dto.reset,
    });
  }

  @Get('history')
  @UseGuards(AdminModeGuard, AdminSessionGuard)
  getHistory(
    @Query() query: AdminHistoryQueryDto,
  ): Promise<AdminHistoryResponse> {
    return this.settingsService.getHistory(query.limit ?? 20);
  }
}
