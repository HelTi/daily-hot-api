import { Module } from '@nestjs/common';
import { DatabaseModule } from '../database/database.module';
import { NotificationsModule } from '../notifications/notifications.module';
import { TaskSchedulesModule } from '../task-schedules/task-schedules.module';
import { TaskRunsService } from './task-runs.service';

/**
 * 定时任务执行记录。
 *
 * 依赖 `DatabaseModule`、`NotificationsModule` 与 `TaskSchedulesModule`：
 * 调度器与 `AdminModule` 都导入它，这里不反向依赖业务模块，避免循环依赖。
 */
@Module({
  imports: [DatabaseModule, NotificationsModule, TaskSchedulesModule],
  providers: [TaskRunsService],
  exports: [TaskRunsService],
})
export class TaskRunsModule {}
