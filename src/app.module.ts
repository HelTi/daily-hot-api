import { MiddlewareConsumer, Module, NestModule } from '@nestjs/common';
import { AppController } from './app.controller';
import { AppService } from './app.service';
import { CacheModule } from './cache/cache.module';
import { LoggerMiddleware } from './common/middlewares/logger.middleware';
import { AppConfigModule } from './config/config.module';
import { DatabaseModule } from './database/database.module';
import { DailyBriefModule } from './daily-brief/daily-brief.module';
import { NewsBriefModule } from './news-brief/news-brief.module';
import { HotListsModule } from './host-lists/hot-lists.module';
import { HistoryModule } from './history/history.module';
import { SchedulerModule } from './scheduler/scheduler.module';
import { TokenModule } from './token/token.module';
import { AdminModule } from './admin/admin.module';
import { RuntimeSettingsModule } from './runtime-settings/runtime-settings.module';
import { RuntimeSettingsBootstrap } from './runtime-settings/runtime-settings.bootstrap';
import { XPostsModule } from './x-posts/x-posts.module';
import { WorkflowsModule } from './workflows/workflows.module';
import { NotificationsModule } from './notifications/notifications.module';
import { CustomTasksModule } from './custom-tasks/custom-tasks.module';
import { MonitorsModule } from './monitors/monitors.module';

@Module({
  imports: [
    CacheModule,
    AppConfigModule,
    DatabaseModule,
    HotListsModule,
    HistoryModule,
    DailyBriefModule,
    NewsBriefModule,
    SchedulerModule,
    TokenModule,
    RuntimeSettingsModule,
    XPostsModule,
    WorkflowsModule,
    NotificationsModule,
    CustomTasksModule,
    MonitorsModule,
    AdminModule,
  ],
  controllers: [AppController],
  // RuntimeSettingsBootstrap 必须在来源发现完成后初始化运行时配置，
  // 因此放在应用层：它需要 HotListsService 的完整来源表。
  providers: [AppService, LoggerMiddleware, RuntimeSettingsBootstrap],
})
export class AppModule implements NestModule {
  configure(consumer: MiddlewareConsumer) {
    consumer.apply(LoggerMiddleware).forRoutes('*');
  }
}
