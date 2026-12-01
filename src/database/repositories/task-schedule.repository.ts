import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import type { TaskScheduleSettings } from '../../admin/contracts';
import { isMongoDuplicate } from '../mongo-error';
import { TaskSchedule } from '../schemas/task-schedule.schema';

@Injectable()
export class TaskScheduleRepository {
  constructor(
    @InjectModel(TaskSchedule.name) private readonly model: Model<TaskSchedule>,
  ) {}

  list(): Promise<TaskSchedule[]> {
    return this.model.find().lean<TaskSchedule[]>().exec();
  }

  async save(
    key: string,
    baseRevision: number,
    settings: TaskScheduleSettings,
  ): Promise<TaskSchedule | null> {
    try {
      return await this.model
        .findOneAndUpdate(
          { _id: key, revision: baseRevision },
          { $set: settings, $inc: { revision: 1 } },
          { new: true, upsert: baseRevision === 0 },
        )
        .lean<TaskSchedule>()
        .exec();
    } catch (error) {
      // 两个管理员同时首次保存时，_id 唯一约束也代表配置版本冲突。
      if (isMongoDuplicate(error)) return null;
      throw error;
    }
  }
}
