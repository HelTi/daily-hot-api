import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Patch,
  Post,
  UseFilters,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import {
  AdminExceptionFilter,
  AdminNoStoreInterceptor,
} from '../admin-exception.filter';
import type {
  AdminDeploymentSettingsResponse,
  AdminDeploymentTestResponse,
} from '../contracts';
import {
  AdminDeploymentCommitDto,
  AdminDeploymentTestDto,
} from '../dto/deployment-settings.dto';
import {
  AdminCsrfGuard,
  AdminModeGuard,
  AdminOriginGuard,
  AdminSessionGuard,
} from '../auth/admin.guards';
import { AdminDeploymentSettingsService } from './admin-deployment-settings.service';

/**
 * 部署配置（MongoDB / Redis 连接参数）。
 *
 * 与运行时配置不同：写操作只落启动层文件，重启后生效；因此响应里带
 * `requiresRestart`，前端负责提示。读请求需要会话，写请求还需要 Origin +
 * CSRF，与其他管理 API 一致。
 */
@Controller('api/admin/deployment-settings')
@UseFilters(AdminExceptionFilter)
@UseInterceptors(AdminNoStoreInterceptor)
export class AdminDeploymentSettingsController {
  constructor(
    private readonly deploymentSettings: AdminDeploymentSettingsService,
  ) {}

  @Get()
  @UseGuards(AdminModeGuard, AdminSessionGuard)
  get(): Promise<AdminDeploymentSettingsResponse> {
    return this.deploymentSettings.get();
  }

  @Patch()
  @UseGuards(
    AdminModeGuard,
    AdminOriginGuard,
    AdminSessionGuard,
    AdminCsrfGuard,
  )
  update(
    @Body() dto: AdminDeploymentCommitDto,
  ): Promise<AdminDeploymentSettingsResponse> {
    return this.deploymentSettings.update({
      baseRevision: dto.baseRevision,
      set: dto.set,
      reset: dto.reset,
    });
  }

  @Post('test')
  @HttpCode(HttpStatus.OK)
  @UseGuards(
    AdminModeGuard,
    AdminOriginGuard,
    AdminSessionGuard,
    AdminCsrfGuard,
  )
  test(
    @Body() dto: AdminDeploymentTestDto,
  ): Promise<AdminDeploymentTestResponse> {
    return this.deploymentSettings.test({
      set: dto.set,
      reset: dto.reset,
    });
  }
}
