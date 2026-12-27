import { Module } from '@nestjs/common';
import { CacheModule } from '../cache/cache.module';
import { DatabaseModule } from '../database/database.module';
import { RuntimeSettingsModule } from '../runtime-settings/runtime-settings.module';
import { TaskRunsModule } from '../task-runs/task-runs.module';
import { TaskSchedulesModule } from '../task-schedules/task-schedules.module';
import { SchedulerModule } from '../scheduler/scheduler.module';
import { DailyBriefModule } from '../daily-brief/daily-brief.module';
import { HistoryModule } from '../history/history.module';
import { HotListsModule } from '../host-lists/hot-lists.module';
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
import { WorkflowsModule } from '../workflows/workflows.module';
import { AdminXPostsController } from './x-posts/admin-x-posts.controller';
import { AdminWorkflowsController } from './workflows/admin-workflows.controller';
import { AdminWorkflowsService } from './workflows/admin-workflows.service';
import { AdminDeploymentSettingsController } from './deployment-settings/admin-deployment-settings.controller';
import { AdminDeploymentSettingsService } from './deployment-settings/admin-deployment-settings.service';
import { DeploymentConnectionTester } from './deployment-settings/deployment-connection.tester';
import { AdminDashboardController } from './dashboard/admin-dashboard.controller';
import { AdminDashboardService } from './dashboard/admin-dashboard.service';
import { AdminHotHistoryController } from './hot-history/admin-hot-history.controller';
import { AdminHotListsController } from './hot-lists/admin-hot-lists.controller';
import { AdminHotListsService } from './hot-lists/admin-hot-lists.service';
import { AdminNotificationsController } from './notifications/admin-notifications.controller';
import { NotificationsModule } from '../notifications/notifications.module';
import { CustomTasksModule } from '../custom-tasks/custom-tasks.module';
import { AdminCustomTasksController } from './custom-tasks/admin-custom-tasks.controller';
import { AdminCustomTasksService } from './custom-tasks/admin-custom-tasks.service';
import { MonitorsModule } from '../monitors/monitors.module';
import { AdminMonitorsController } from './monitors/admin-monitors.controller';
import { AdminMonitorsService } from './monitors/admin-monitors.service';

/**
 * 管理后台。
 *
 * 设置页通过运行时配置内核读取和提交覆盖。任务中心与 X 账号管理直接调用业务模块的服务。
 */
@Module({
  imports: [
    DatabaseModule,
    CacheModule,
    RuntimeSettingsModule,
    TaskRunsModule,
    TaskSchedulesModule,
    // 任务中心需要调度器的实时状态与手动执行入口
    SchedulerModule,
    HistoryModule,
    HotListsModule,
    DailyBriefModule,
    NewsBriefModule,
    XPostsModule,
    WorkflowsModule,
    NotificationsModule,
    CustomTasksModule,
    MonitorsModule,
  ],
  controllers: [
    AdminAuthController,
    AdminDashboardController,
    AdminHotHistoryController,
    AdminHotListsController,
    AdminSettingsController,
    AdminTasksController,
    AdminXPostsController,
    AdminWorkflowsController,
    AdminDeploymentSettingsController,
    AdminNotificationsController,
    AdminCustomTasksController,
    AdminMonitorsController,
  ],
  providers: [
    AdminCredentialsService,
    AdminSessionService,
    AdminDashboardService,
    AdminHotListsService,
    AdminSettingsService,
    AdminDeploymentSettingsService,
    DeploymentConnectionTester,
    AdminTasksService,
    AdminWorkflowsService,
    AdminCustomTasksService,
    AdminMonitorsService,
    AdminModeGuard,
    AdminOriginGuard,
    AdminSessionGuard,
    AdminCsrfGuard,
  ],
})
export class AdminModule {}
