import { Module } from '@nestjs/common';
import { DatabaseModule } from '../database/database.module';
import { NotificationsModule } from '../notifications/notifications.module';
import { TaskRunsService } from './task-runs.service';

/**
 * 定时任务执行记录。
 *
 * 依赖 `DatabaseModule` 与 `NotificationsModule`：四个调度器与 `AdminModule`
 * 都导入它，因此这里不能反向依赖业务模块，否则会形成循环依赖。
 */
@Module({
  imports: [DatabaseModule, NotificationsModule],
  providers: [TaskRunsService],
  exports: [TaskRunsService],
})
export class TaskRunsModule {}
