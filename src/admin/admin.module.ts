import { Module } from '@nestjs/common';
import { DatabaseModule } from '../database/database.module';
import { RuntimeSettingsModule } from '../runtime-settings/runtime-settings.module';
import { TaskRunsModule } from '../task-runs/task-runs.module';
import { SchedulerModule } from '../scheduler/scheduler.module';
import { DailyBriefModule } from '../daily-brief/daily-brief.module';
import { NewsBriefModule } from '../news-brief/news-brief.module';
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
import { AdminTasksController } from './tasks/admin-tasks.controller';
import { AdminTasksService } from './tasks/admin-tasks.service';
import { XPostsModule } from '../x-posts/x-posts.module';
import { AdminXPostsController } from './x-posts/admin-x-posts.controller';

/**
 * 管理后台。
 *
 * 设置页通过运行时配置内核读取和提交覆盖。任务中心与 X 账号管理直接调用业务模块的服务。
 */
@Module({
  imports: [
    DatabaseModule,
    RuntimeSettingsModule,
    TaskRunsModule,
    // 任务中心需要调度器的实时状态与手动执行入口
    SchedulerModule,
    DailyBriefModule,
    NewsBriefModule,
    XPostsModule,
  ],
  controllers: [
    AdminAuthController,
    AdminSettingsController,
    AdminTasksController,
    AdminXPostsController,
  ],
  providers: [
    AdminCredentialsService,
    AdminSessionService,
    AdminSettingsService,
    AdminTasksService,
    AdminModeGuard,
    AdminOriginGuard,
    AdminSessionGuard,
    AdminCsrfGuard,
  ],
})
export class AdminModule {}
