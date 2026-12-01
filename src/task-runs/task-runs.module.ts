import { Module } from '@nestjs/common';
import { DatabaseModule } from '../database/database.module';
import { TaskRunsService } from './task-runs.service';

/**
 * 定时任务执行记录。
 *
 * 只依赖 `DatabaseModule`：四个调度器与 `AdminModule` 都导入它，因此这里
 * 不能反向依赖业务模块，否则会与 Scheduler/DailyBrief/NewsBrief 形成环。
 */
@Module({
  imports: [DatabaseModule],
  providers: [TaskRunsService],
  exports: [TaskRunsService],
})
export class TaskRunsModule {}
