import {
  BadRequestException,
  Controller,
  Get,
  Query,
  UseFilters,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import {
  AdminExceptionFilter,
  AdminNoStoreInterceptor,
} from '../admin-exception.filter';
import { AdminModeGuard, AdminSessionGuard } from '../auth/admin.guards';
import type {
  AdminDashboardResponse,
  DashboardIngestionRange,
  DashboardIngestionResponse,
} from '../contracts';
import { AdminDashboardService } from './admin-dashboard.service';

/** 管理后台总览（Dashboard）只读聚合接口。 */
@Controller('api/admin/dashboard')
@UseFilters(AdminExceptionFilter)
@UseInterceptors(AdminNoStoreInterceptor)
export class AdminDashboardController {
  constructor(private readonly dashboardService: AdminDashboardService) {}

  @Get()
  @UseGuards(AdminModeGuard, AdminSessionGuard)
  getDashboard(
    @Query('refresh') refresh?: string,
  ): Promise<AdminDashboardResponse> {
    return this.dashboardService.getDashboard({
      refresh: refresh === '1' || refresh === 'true',
    });
  }

  @Get('ingestion')
  @UseGuards(AdminModeGuard, AdminSessionGuard)
  getIngestion(
    @Query('range') range?: string,
    @Query('refresh') refresh?: string,
  ): Promise<DashboardIngestionResponse> {
    const resolvedRange: DashboardIngestionRange =
      range === undefined || range === ''
        ? '24h'
        : (range as DashboardIngestionRange);
    if (resolvedRange !== '24h' && resolvedRange !== '7d') {
      throw new BadRequestException({
        code: 'invalid_request',
        message: 'range 仅支持 24h 或 7d',
      });
    }
    return this.dashboardService.getIngestion(resolvedRange, {
      refresh: refresh === '1' || refresh === 'true',
    });
  }
}
