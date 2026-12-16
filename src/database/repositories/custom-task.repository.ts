import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import type {
  CustomTaskAiConfig,
  CustomTaskDelivery,
  CustomTaskInputs,
} from '../../custom-tasks/custom-tasks.types';
import {
  CustomTask,
  CustomTaskDocument,
  CustomTaskScheduleDocument,
} from '../schemas/custom-task.schema';

export interface CreateCustomTaskInput {
  id: string;
  name: string;
  description: string;
  enabled: boolean;
  schedule: CustomTaskScheduleDocument;
  inputs: CustomTaskInputs;
  ai: CustomTaskAiConfig;
  delivery: CustomTaskDelivery;
}

export interface UpdateCustomTaskInput {
  name: string;
  description: string;
  enabled: boolean;
  schedule: CustomTaskScheduleDocument;
  inputs: CustomTaskInputs;
  ai: CustomTaskAiConfig;
  delivery: CustomTaskDelivery;
}

export type UpdateCustomTaskResult =
  | { ok: true; task: CustomTask }
  | {
      ok: false;
      reason: 'not_found' | 'revision_conflict';
      currentRevision?: number;
    };

@Injectable()
export class CustomTaskRepository {
  constructor(
    @InjectModel(CustomTask.name)
    private readonly model: Model<CustomTaskDocument>,
  ) {}

  async ensureIndexes(): Promise<void> {
    await this.model.createIndexes();
  }

  countAll(): Promise<number> {
    return this.model.countDocuments().exec();
  }

  findAll(): Promise<CustomTask[]> {
    return this.model.find().sort({ createdAt: -1 }).lean().exec();
  }

  findById(id: string): Promise<CustomTask | null> {
    return this.model.findOne({ _id: id }).lean().exec();
  }

  async create(input: CreateCustomTaskInput): Promise<CustomTask> {
    const doc = await this.model.create({
      _id: input.id,
      name: input.name,
      description: input.description,
      enabled: input.enabled,
      revision: 1,
      schedule: input.schedule,
      inputs: input.inputs,
      ai: input.ai,
      delivery: input.delivery,
      lastRunAt: null,
      lastRunStatus: null,
      lastRunId: null,
      lastReportTitle: null,
    });
    return doc.toObject<CustomTask>();
  }

  async updateWithRevision(
    id: string,
    baseRevision: number,
    input: UpdateCustomTaskInput,
  ): Promise<UpdateCustomTaskResult> {
    const updated = await this.model
      .findOneAndUpdate(
        { _id: id, revision: baseRevision },
        {
          $set: {
            name: input.name,
            description: input.description,
            enabled: input.enabled,
            schedule: input.schedule,
            inputs: input.inputs,
            ai: input.ai,
            delivery: input.delivery,
          },
          $inc: { revision: 1 },
        },
        { new: true },
      )
      .lean()
      .exec();

    if (updated) {
      return { ok: true, task: updated };
    }

    const existing = await this.model
      .findOne({ _id: id }, { revision: 1 })
      .lean()
      .exec();
    if (!existing) {
      return { ok: false, reason: 'not_found' };
    }
    return {
      ok: false,
      reason: 'revision_conflict',
      currentRevision: existing.revision,
    };
  }

  async deleteById(id: string): Promise<boolean> {
    const result = await this.model.deleteOne({ _id: id }).exec();
    return (result.deletedCount ?? 0) > 0;
  }

  findDueTasks(now: Date, limit = 10): Promise<CustomTask[]> {
    return this.model
      .find({
        enabled: true,
        'schedule.nextRunAt': { $ne: null, $lte: now },
      })
      .sort({ 'schedule.nextRunAt': 1 })
      .limit(limit)
      .lean()
      .exec();
  }

  /**
   * 原子推进到期任务的 `nextRunAt`：多实例并发扫描时只有一个实例能抢占成功。
   */
  claimDueSlot(
    id: string,
    expectedNextRunAt: Date,
    nextRunAt: Date | null,
  ): Promise<CustomTask | null> {
    return this.model
      .findOneAndUpdate(
        {
          _id: id,
          enabled: true,
          'schedule.nextRunAt': expectedNextRunAt,
        },
        {
          $set: {
            'schedule.nextRunAt': nextRunAt,
          },
        },
        { new: true },
      )
      .lean()
      .exec();
  }

  async updateLastRun(
    id: string,
    patch: {
      lastRunAt: Date;
      lastRunStatus: 'success' | 'failed';
      lastRunId: string;
      lastReportTitle?: string;
    },
  ): Promise<void> {
    const update: Record<string, unknown> = {
      lastRunAt: patch.lastRunAt,
      lastRunStatus: patch.lastRunStatus,
      lastRunId: patch.lastRunId,
    };
    if (patch.lastReportTitle !== undefined) {
      update.lastReportTitle = patch.lastReportTitle;
    }
    await this.model.updateOne({ _id: id }, { $set: update }).exec();
  }
}
