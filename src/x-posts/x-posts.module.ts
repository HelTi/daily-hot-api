import { HttpModule } from '@nestjs/axios';
import { Module } from '@nestjs/common';
import { DatabaseModule } from '../database/database.module';
import { TaskRunsModule } from '../task-runs/task-runs.module';
import { SocialDataClient } from './socialdata.client';
import { XPostsEnabledGuard } from './x-posts-enabled.guard';
import { XPostsConfigService } from './x-posts.config';
import { XPostsController } from './x-posts.controller';
import { XPostsScheduler } from './x-posts.scheduler';
import { XPostsService } from './x-posts.service';

@Module({
  imports: [DatabaseModule, TaskRunsModule, HttpModule],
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
