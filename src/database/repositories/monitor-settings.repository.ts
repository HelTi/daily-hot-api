import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { isMongoDuplicate } from '../mongo-error';
import {
  MONITOR_GLOBAL_SETTINGS_ID,
  MonitorSettings,
} from '../schemas/monitor-settings.schema';
import type { MonitorQuietHoursConfig } from '../../monitors/monitors.types';

export const DEFAULT_MONITOR_GLOBAL_SETTINGS: Omit<
  MonitorSettings,
  '_id' | 'revision' | 'updatedBy' | 'updatedAt'
> = {
  quietHours: {
    enabled: true,
    start: '23:00',
    end: '07:30',
    timezone: 'Asia/Shanghai',
  },
  dailyEvalLimit: 300,
  dailySearchLimit: 60,
  dailyPushLimit: 50,
};

export interface MonitorSettingsSaveInput {
  quietHours: MonitorQuietHoursConfig;
  dailyEvalLimit: number;
  dailySearchLimit: number;
  dailyPushLimit: number;
  updatedBy: string;
}

@Injectable()
export class MonitorSettingsRepository {
  constructor(
    @InjectModel(MonitorSettings.name)
    private readonly model: Model<MonitorSettings>,
  ) {}

  async ensureIndexes(): Promise<void> {
    await this.model.createIndexes();
  }

  async findGlobal(): Promise<MonitorSettings | null> {
    return this.model
      .findById(MONITOR_GLOBAL_SETTINGS_ID)
      .lean<MonitorSettings>()
      .exec();
  }

  async saveWithRevision(
    baseRevision: number,
    input: MonitorSettingsSaveInput,
  ): Promise<
    { ok: true; doc: MonitorSettings } | { ok: false; currentRevision: number }
  > {
    const now = new Date();
    if (baseRevision === 0) {
      try {
        const created = await this.model.create({
          _id: MONITOR_GLOBAL_SETTINGS_ID,
          revision: 1,
          updatedBy: input.updatedBy,
          quietHours: input.quietHours,
          dailyEvalLimit: input.dailyEvalLimit,
          dailySearchLimit: input.dailySearchLimit,
          dailyPushLimit: input.dailyPushLimit,
          updatedAt: now,
        });
        return { ok: true, doc: created.toObject() };
      } catch (error) {
        if (isMongoDuplicate(error)) {
          const current = await this.findGlobal();
          return { ok: false, currentRevision: current?.revision ?? 1 };
        }
        throw error;
      }
    }

    const updated = await this.model
      .findOneAndUpdate(
        { _id: MONITOR_GLOBAL_SETTINGS_ID, revision: baseRevision },
        {
          $set: {
            updatedBy: input.updatedBy,
            quietHours: input.quietHours,
            dailyEvalLimit: input.dailyEvalLimit,
            dailySearchLimit: input.dailySearchLimit,
            dailyPushLimit: input.dailyPushLimit,
            updatedAt: now,
          },
          $inc: { revision: 1 },
        },
        { new: true },
      )
      .lean<MonitorSettings>()
      .exec();

    if (!updated) {
      const current = await this.findGlobal();
      return { ok: false, currentRevision: current?.revision ?? 0 };
    }
    return { ok: true, doc: updated };
  }
}
