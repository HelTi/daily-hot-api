import { Module } from '@nestjs/common';
import { ScheduleModule } from '@nestjs/schedule';
import { SchedulerService } from './scheduler.service';
import { SchedulerController } from './scheduler.controller';
import { FetchHotDataTask } from './tasks/fetch-hot-data.task';
import { DatabaseModule } from '../database/database.module';
import { HotListsModule } from '../host-lists/hot-lists.module';
import { CacheModule } from '../cache/cache.module';
import { RuntimeSettingsModule } from '../runtime-settings/runtime-settings.module';
import { TaskRunsModule } from '../task-runs/task-runs.module';
import { TaskSchedulesModule } from '../task-schedules/task-schedules.module';
import { MonitorEventsModule } from '../monitor-events/monitor-events.module';

@Module({
  imports: [
    ScheduleModule.forRoot(),
    DatabaseModule,
    HotListsModule,
    CacheModule,
    // 调度器在快照未就绪时跳过 Cron、手动触发返回 503
    RuntimeSettingsModule,
    // Cron 执行记录（与任务中心共用）
    TaskRunsModule,
    TaskSchedulesModule,
    // 零依赖采集事件桥（供智能监控监听新入库条目）
    MonitorEventsModule,
  ],
  controllers: [SchedulerController],
  providers: [SchedulerService, FetchHotDataTask],
  exports: [SchedulerService, FetchHotDataTask],
})
export class SchedulerModule {}
