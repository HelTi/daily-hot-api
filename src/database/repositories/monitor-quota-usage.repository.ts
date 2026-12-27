import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { MonitorQuotaUsage } from '../schemas/monitor-quota-usage.schema';

export type MonitorQuotaField =
  | 'ingested'
  | 'prefiltered'
  | 'evaluated'
  | 'matched'
  | 'searched'
  | 'dispatched';

const QUOTA_TTL_MS = 14 * 24 * 60 * 60_000;

@Injectable()
export class MonitorQuotaUsageRepository {
  constructor(
    @InjectModel(MonitorQuotaUsage.name)
    private readonly model: Model<MonitorQuotaUsage>,
  ) {}

  async ensureIndexes(): Promise<void> {
    await this.model.createIndexes();
  }

  private docId(dateKey: string, scope: string): string {
    return `${dateKey}:${scope}`;
  }

  async increment(
    dateKey: string,
    scope: string,
    increments: Partial<Record<MonitorQuotaField, number>>,
    now: Date = new Date(),
  ): Promise<void> {
    const inc: Record<string, number> = {};
    for (const [key, value] of Object.entries(increments)) {
      if (typeof value === 'number' && value > 0) {
        inc[key] = value;
      }
    }
    if (Object.keys(inc).length === 0) return;

    const expiresAt = new Date(now.getTime() + QUOTA_TTL_MS);
    await this.model
      .updateOne(
        { _id: this.docId(dateKey, scope) },
        {
          $setOnInsert: {
            dateKey,
            scope,
            expiresAt,
          },
          $inc: inc,
        },
        { upsert: true },
      )
      .exec();
  }

  async findByDateAndScope(
    dateKey: string,
    scope: string,
  ): Promise<MonitorQuotaUsage | null> {
    return this.model
      .findById(this.docId(dateKey, scope))
      .lean<MonitorQuotaUsage>()
      .exec();
  }

  async findByDate(dateKey: string): Promise<MonitorQuotaUsage[]> {
    return this.model.find({ dateKey }).lean<MonitorQuotaUsage[]>().exec();
  }
}
