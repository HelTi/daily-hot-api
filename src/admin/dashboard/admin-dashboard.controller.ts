import {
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
import type { AdminDashboardResponse } from '../contracts';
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
}
