import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { isMongoDuplicate } from '../mongo-error';
import {
  WorkflowQuotaKind,
  WorkflowQuotaUsage,
} from '../schemas/workflow-quota-usage.schema';

const DAY_MS = 24 * 60 * 60_000;
const QUOTA_BUCKET_TTL_DAYS = 14;

const USED_FIELD_BY_KIND: Record<
  WorkflowQuotaKind,
  'searchUsed' | 'articleReadUsed' | 'modelUsed'
> = {
  search: 'searchUsed',
  articleRead: 'articleReadUsed',
  model: 'modelUsed',
};

export function workflowQuotaUtcWindow(now: Date) {
  const dateUtc = now.toISOString().slice(0, 10);
  const startMs = Date.parse(`${dateUtc}T00:00:00.000Z`);
  return {
    dateUtc,
    resetsAt: new Date(startMs + DAY_MS),
    expiresAt: new Date(startMs + QUOTA_BUCKET_TTL_DAYS * DAY_MS),
  };
}

export type WorkflowQuotaReserveResult =
  | {
      ok: true;
      idempotentReplay: boolean;
      dateUtc: string;
      used: number;
      limit: number;
      resetsAt: Date;
    }
  | {
      ok: false;
      reason: 'quota_exceeded';
      kind: WorkflowQuotaKind;
      dateUtc: string;
      used: number;
      limit: number;
      resetsAt: Date;
    };

@Injectable()
export class WorkflowQuotaUsageRepository {
  constructor(
    @InjectModel(WorkflowQuotaUsage.name)
    private readonly model: Model<WorkflowQuotaUsage>,
  ) {}

  async ensureIndexes(): Promise<void> {
    await this.model.createIndexes();
  }

  getUsageForDate(
    workflowId: string,
    now: Date = new Date(),
  ): Promise<WorkflowQuotaUsage | null> {
    const { dateUtc } = workflowQuotaUtcWindow(now);
    return this.model
      .findOne({ workflowId, dateUtc })
      .lean<WorkflowQuotaUsage>()
      .exec();
  }

  /** 批量点查指定栏目列表在今日（UTC）的额度消耗分桶（命中主键 `_id` 索引）。 */
  async findByWorkflowIdsAndDate(
    workflowIds: readonly string[],
    now: Date = new Date(),
  ): Promise<WorkflowQuotaUsage[]> {
    if (workflowIds.length === 0) return [];
    const { dateUtc } = workflowQuotaUtcWindow(now);
    const ids = workflowIds.map((id) => `${id}:${dateUtc}`);
    return this.model
      .find({ _id: { $in: ids } })
      .lean<WorkflowQuotaUsage[]>()
      .exec();
  }

  /**
   * 跨日分桶原子预留额度：
   * 1. 幂等确保 `(workflowId, dateUtc)` 分桶存在；
   * 2. 条件 `$inc` + `$push`（要求 `receipts` 不含该回执且当前已用 < limit）；
   * 3. 若未命中则检查是否已存在同回执——存在视为幂等重入直接放行，否则返回当日额度耗尽。
   */
  async reserve(input: {
    workflowId: string;
    kind: WorkflowQuotaKind;
    limit: number;
    receiptKey: string;
    now?: Date;
  }): Promise<WorkflowQuotaReserveResult> {
    const now = input.now ?? new Date();
    const { dateUtc, resetsAt, expiresAt } = workflowQuotaUtcWindow(now);
    const bucketId = `${input.workflowId}:${dateUtc}`;
    const usedField = USED_FIELD_BY_KIND[input.kind];

    if (input.limit <= 0) {
      return {
        ok: false,
        reason: 'quota_exceeded',
        kind: input.kind,
        dateUtc,
        used: 0,
        limit: input.limit,
        resetsAt,
      };
    }

    try {
      await this.model.updateOne(
        { _id: bucketId },
        {
          $setOnInsert: {
            workflowId: input.workflowId,
            dateUtc,
            searchUsed: 0,
            articleReadUsed: 0,
            modelUsed: 0,
            receipts: [],
            expiresAt,
          },
        },
        { upsert: true },
      );
    } catch (error) {
      if (!isMongoDuplicate(error)) throw error;
    }

    const updated = await this.model
      .findOneAndUpdate(
        {
          _id: bucketId,
          receipts: { $ne: input.receiptKey },
          [usedField]: { $lt: input.limit },
        },
        {
          $inc: { [usedField]: 1 },
          $push: { receipts: input.receiptKey },
        },
        { new: true },
      )
      .lean<WorkflowQuotaUsage>()
      .exec();

    if (updated) {
      return {
        ok: true,
        idempotentReplay: false,
        dateUtc,
        used: updated[usedField],
        limit: input.limit,
        resetsAt,
      };
    }

    const current = await this.model
      .findById(bucketId)
      .lean<WorkflowQuotaUsage>()
      .exec();

    if (current?.receipts.includes(input.receiptKey)) {
      return {
        ok: true,
        idempotentReplay: true,
        dateUtc,
        used: current[usedField],
        limit: input.limit,
        resetsAt,
      };
    }

    return {
      ok: false,
      reason: 'quota_exceeded',
      kind: input.kind,
      dateUtc,
      used: current?.[usedField] ?? 0,
      limit: input.limit,
      resetsAt,
    };
  }

  /**
   * 仅当服务端明确确认外呼尚未发出时，按回执键幂等释放预留额度。
   */
  async release(input: {
    workflowId: string;
    kind: WorkflowQuotaKind;
    dateUtc: string;
    receiptKey: string;
  }): Promise<boolean> {
    const bucketId = `${input.workflowId}:${input.dateUtc}`;
    const usedField = USED_FIELD_BY_KIND[input.kind];

    const res = await this.model.updateOne(
      {
        _id: bucketId,
        receipts: input.receiptKey,
        [usedField]: { $gt: 0 },
      },
      {
        $inc: { [usedField]: -1 },
        $pull: { receipts: input.receiptKey },
      },
    );
    return res.modifiedCount === 1;
  }

  async deleteByWorkflow(workflowId: string): Promise<void> {
    await this.model.deleteMany({ workflowId }).exec();
  }
}
