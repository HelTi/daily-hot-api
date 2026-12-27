import { HttpModule } from '@nestjs/axios';
import { Module } from '@nestjs/common';
import { DatabaseModule } from '../database/database.module';
import { RuntimeSettingsModule } from '../runtime-settings/runtime-settings.module';
import { TaskRunsModule } from '../task-runs/task-runs.module';
import { TaskSchedulesModule } from '../task-schedules/task-schedules.module';
import { MonitorEventsModule } from '../monitor-events/monitor-events.module';
import { SocialDataClient } from './socialdata.client';
import { XPostsEnabledGuard } from './x-posts-enabled.guard';
import { XPostsConfigService } from './x-posts.config';
import { XPostsController } from './x-posts.controller';
import { XPostsScheduler } from './x-posts.scheduler';
import { XPostsService } from './x-posts.service';

@Module({
  imports: [
    DatabaseModule,
    RuntimeSettingsModule,
    TaskRunsModule,
    TaskSchedulesModule,
    MonitorEventsModule,
    HttpModule,
  ],
  controllers: [XPostsController],
  providers: [
    XPostsConfigService,
    XPostsEnabledGuard,
    SocialDataClient,
    XPostsScheduler,
    XPostsService,
  ],
  exports: [
    XPostsConfigService,
    XPostsEnabledGuard,
    XPostsScheduler,
    XPostsService,
  ],
})
export class XPostsModule {}
