import { Module } from '@nestjs/common';
import { DatabaseModule } from '../database/database.module';
import { RuntimeSettingsModule } from '../runtime-settings/runtime-settings.module';
import { AdminAuthController } from './auth/admin-auth.controller';
import { AdminCredentialsService } from './auth/admin-credentials.service';
import { AdminSessionService } from './auth/admin-session.service';
import {
  AdminCsrfGuard,
  AdminModeGuard,
  AdminOriginGuard,
  AdminSessionGuard,
} from './auth/admin.guards';
import { AdminSettingsController } from './settings/admin-settings.controller';
import { AdminSettingsService } from './settings/admin-settings.service';

/**
 * 管理后台。
 *
 * 只依赖运行时配置内核与 `DatabaseModule`，不导入业务模块：后台改的是配置值，
 * 具体消费方（缓存、HTTP、热榜、简报、调度器）各自导入 `RuntimeSettingsModule`
 * 读取快照，方向单向，避免循环依赖。
 */
@Module({
  imports: [DatabaseModule, RuntimeSettingsModule],
  controllers: [AdminAuthController, AdminSettingsController],
  providers: [
    AdminCredentialsService,
    AdminSessionService,
    AdminSettingsService,
    AdminModeGuard,
    AdminOriginGuard,
    AdminSessionGuard,
    AdminCsrfGuard,
  ],
})
export class AdminModule {}
