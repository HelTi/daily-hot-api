import { Module } from '@nestjs/common';
import { CacheModule } from '../cache/cache.module';
import { DailyBriefModule } from '../daily-brief/daily-brief.module';
import { DatabaseModule } from '../database/database.module';
import { HotListsModule } from '../host-lists/hot-lists.module';
import { HttpClientModule } from '../http/http.module';
import { NotificationsModule } from '../notifications/notifications.module';
import { RuntimeSettingsModule } from '../runtime-settings/runtime-settings.module';
import { TaskRunsModule } from '../task-runs/task-runs.module';
import { CustomTasksAiClient } from './custom-tasks.ai.client';
import { CustomTasksDispatcherService } from './custom-tasks.dispatcher';
import { CustomTasksRunnerService } from './custom-tasks.runner';
import { AShareAnnouncementService } from './quotes/a-share-announcement.service';
import { AShareQuoteService } from './quotes/a-share-quote.service';
import { EastmoneyQuoteProvider } from './quotes/eastmoney-quote.provider';
import { TencentQuoteProvider } from './quotes/tencent-quote.provider';

@Module({
  imports: [
    DatabaseModule,
    CacheModule,
    HttpClientModule,
    HotListsModule,
    DailyBriefModule,
    RuntimeSettingsModule,
    TaskRunsModule,
    NotificationsModule,
  ],
  providers: [
    EastmoneyQuoteProvider,
    TencentQuoteProvider,
    AShareQuoteService,
    AShareAnnouncementService,
    CustomTasksAiClient,
    CustomTasksRunnerService,
    CustomTasksDispatcherService,
  ],
  exports: [
    AShareQuoteService,
    AShareAnnouncementService,
    CustomTasksAiClient,
    CustomTasksRunnerService,
    CustomTasksDispatcherService,
  ],
})
export class CustomTasksModule {}
