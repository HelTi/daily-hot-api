import { Module } from '@nestjs/common';
import { DatabaseModule } from '../database/database.module';
import { TaskSchedulesService } from './task-schedules.service';

@Module({
  imports: [DatabaseModule],
  providers: [TaskSchedulesService],
  exports: [TaskSchedulesService],
})
export class TaskSchedulesModule {}
