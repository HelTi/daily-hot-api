import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import type {
  MonitorItemSnapshot,
  MonitorSourceType,
} from '../../monitors/monitors.types';
import { MonitorCandidate } from '../schemas/monitor-candidate.schema';

export interface EnqueueCandidateInput {
  _id: string;
  ruleId: string;
  sourceType: MonitorSourceType;
  itemId: string;
  item: MonitorItemSnapshot;
}

@Injectable()
export class MonitorCandidateRepository {
  constructor(
    @InjectModel(MonitorCandidate.name)
    private readonly model: Model<MonitorCandidate>,
  ) {}

  async ensureIndexes(): Promise<void> {
    await this.model.createIndexes();
  }

  async enqueueMany(inputs: EnqueueCandidateInput[]): Promise<number> {
    if (inputs.length === 0) return 0;
    const now = new Date();
    const ops = inputs.map((input) => ({
      updateOne: {
        filter: {
          ruleId: input.ruleId,
          sourceType: input.sourceType,
          itemId: input.itemId,
        },
        update: {
          $setOnInsert: {
            _id: input._id,
            ruleId: input.ruleId,
            sourceType: input.sourceType,
            itemId: input.itemId,
            item: input.item,
            status: 'pending' as const,
            leaseOwner: null,
            leaseUntil: null,
            attempts: 0,
            lastError: null,
            skipReason: null,
            createdAt: now,
            updatedAt: now,
          },
        },
        upsert: true,
        timestamps: false,
      },
    }));

    try {
      const result = await this.model.bulkWrite(ops, { ordered: false });
      return result.upsertedCount;
    } catch (error: unknown) {
      const writeErrors = (error as { writeErrors?: Array<{ code: number }> })
        ?.writeErrors;
      const result = (error as { result?: { upsertedCount?: number } }).result;
      if (
        writeErrors?.length &&
        writeErrors.every((entry) => entry.code === 11000)
      ) {
        return result?.upsertedCount ?? 0;
      }
      throw error;
    }
  }

  async reclaimExpiredLeases(now: Date): Promise<number> {
    const res = await this.model
      .updateMany(
        { status: 'evaluating', leaseUntil: { $lt: now } },
        {
          $set: {
            status: 'pending' as const,
            leaseOwner: null,
            leaseUntil: null,
            updatedAt: now,
          },
        },
      )
      .exec();
    return res.modifiedCount;
  }

  async findPendingRuleIds(limit = 20): Promise<string[]> {
    const rows = await this.model
      .distinct('ruleId', { status: 'pending' })
      .exec();
    return rows.slice(0, limit).map(String);
  }

  async claimBatchForRule(
    ruleId: string,
    limit: number,
    leaseOwner: string,
    leaseMs: number,
    now: Date = new Date(),
  ): Promise<MonitorCandidate[]> {
    if (limit <= 0) return [];
    const leaseUntil = new Date(now.getTime() + leaseMs);
    const pending = await this.model
      .find({ ruleId, status: 'pending' }, { _id: 1 })
      .sort({ createdAt: 1 })
      .limit(limit)
      .lean<Array<{ _id: string }>>()
      .exec();
    if (pending.length === 0) return [];

    const ids = pending.map((doc) => doc._id);
    await this.model
      .updateMany(
        { _id: { $in: ids }, status: 'pending' },
        {
          $set: {
            status: 'evaluating',
            leaseOwner,
            leaseUntil,
            updatedAt: now,
          },
          $inc: { attempts: 1 },
        },
      )
      .exec();

    return this.model
      .find({ _id: { $in: ids }, status: 'evaluating', leaseOwner })
      .sort({ createdAt: 1 })
      .lean<MonitorCandidate[]>()
      .exec();
  }

  async markDone(ids: string[], now: Date = new Date()): Promise<void> {
    if (ids.length === 0) return;
    await this.model
      .updateMany(
        { _id: { $in: ids } },
        {
          $set: {
            status: 'done',
            leaseOwner: null,
            leaseUntil: null,
            lastError: null,
            updatedAt: now,
          },
        },
      )
      .exec();
  }

  async markSkipped(
    ids: string[],
    reason: string,
    now: Date = new Date(),
  ): Promise<void> {
    if (ids.length === 0) return;
    await this.model
      .updateMany(
        { _id: { $in: ids } },
        {
          $set: {
            status: 'skipped',
            skipReason: reason,
            leaseOwner: null,
            leaseUntil: null,
            updatedAt: now,
          },
        },
      )
      .exec();
  }

  async markRetryOrFailed(
    candidates: Array<Pick<MonitorCandidate, '_id' | 'attempts'>>,
    errorMessage: string,
    maxAttempts = 3,
    now: Date = new Date(),
  ): Promise<void> {
    const retryIds: string[] = [];
    const failedIds: string[] = [];
    for (const c of candidates) {
      if (c.attempts >= maxAttempts) {
        failedIds.push(c._id);
      } else {
        retryIds.push(c._id);
      }
    }
    const safeError = errorMessage.slice(0, 500);
    if (retryIds.length > 0) {
      await this.model
        .updateMany(
          { _id: { $in: retryIds } },
          {
            $set: {
              status: 'pending' as const,
              leaseOwner: null,
              leaseUntil: null,
              lastError: safeError,
              updatedAt: now,
            },
          },
        )
        .exec();
    }
    if (failedIds.length > 0) {
      await this.model
        .updateMany(
          { _id: { $in: failedIds } },
          {
            $set: {
              status: 'failed',
              leaseOwner: null,
              leaseUntil: null,
              lastError: safeError,
              updatedAt: now,
            },
          },
        )
        .exec();
    }
  }

  async countQueueStats(since: Date): Promise<{
    pending: number;
    evaluating: number;
    failedToday: number;
  }> {
    const [pending, evaluating, failedToday] = await Promise.all([
      this.model.countDocuments({ status: 'pending' }).exec(),
      this.model.countDocuments({ status: 'evaluating' }).exec(),
      this.model
        .countDocuments({ status: 'failed', updatedAt: { $gte: since } })
        .exec(),
    ]);
    return { pending, evaluating, failedToday };
  }
}
