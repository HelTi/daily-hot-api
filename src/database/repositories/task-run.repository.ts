import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import {
  TaskRun,
  TaskRunDocument,
  TaskRunStatus,
  TaskRunTrigger,
} from '../schemas/task-run.schema';

export type { TaskRunStatus, TaskRunTrigger } from '../schemas/task-run.schema';

/** 业务层使用的执行记录（不含 Mongo 的 `__v`）。 */
export interface TaskRunRecord {
  id: string;
  taskKey: string;
  trigger: TaskRunTrigger;
  status: TaskRunStatus;
  startedAt: Date;
  finishedAt?: Date;
  durationMs?: number;
  actor?: string;
  summary?: Record<string, unknown>;
  error?: string;
}

export interface StartTaskRunInput {
  id: string;
  taskKey: string;
  trigger: TaskRunTrigger;
  actor?: string;
  startedAt: Date;
}

export interface FinishTaskRunInput {
  status: 'success' | 'failed';
  finishedAt: Date;
  durationMs: number;
  summary?: Record<string, unknown>;
  error?: string;
}

export interface UpsertTerminalAuditInput {
  id: string;
  taskKey: `workflow/${string}` | `custom-task/${string}`;
  trigger: TaskRunTrigger;
  status: 'success' | 'failed';
  startedAt: Date;
  finishedAt: Date;
  durationMs: number;
  actor?: string;
  attemptSeq: number;
  summary: Record<string, unknown>;
  error?: string;
}

export interface ListTaskRunsInput {
  page: number;
  limit: number;
  taskKey?: string;
  status?: TaskRunStatus;
  trigger?: TaskRunTrigger;
}

/**
 * 并发触发同一任务时的冲突。
 *
 * 来源是 `taskKey + status='running'` 的唯一部分索引：Cron 与手动触发、
 * 多实例部署共用同一把锁。调用方通常把它转成 409 或「跳过本轮」。
 */
export class TaskRunConflictError extends Error {
  constructor() {
    super('该任务已有执行中的记录');
    this.name = 'TaskRunConflictError';
  }
}

@Injectable()
export class TaskRunRepository {
  constructor(
    @InjectModel(TaskRun.name)
    private readonly taskRunModel: Model<TaskRunDocument>,
  ) {}

  async ensureIndexes(): Promise<void> {
    await this.taskRunModel.init();
  }

  /** 创建 running 记录；并发触发时抛 `TaskRunConflictError`。 */
  async insertRunning(input: StartTaskRunInput): Promise<TaskRunRecord> {
    try {
      await this.taskRunModel.create({
        _id: input.id,
        taskKey: input.taskKey,
        trigger: input.trigger,
        status: 'running',
        startedAt: input.startedAt,
        actor: input.actor,
      });
    } catch (error) {
      if (isDuplicateKeyError(error)) throw new TaskRunConflictError();
      throw error;
    }

    return {
      id: input.id,
      taskKey: input.taskKey,
      trigger: input.trigger,
      status: 'running',
      startedAt: input.startedAt,
      actor: input.actor,
    };
  }

  /**
   * 结束一次执行。
   *
   * 只更新仍处于 running 的记录：被超时回收（或进程重启后重算）的记录不会被
   * 迟到的回调覆盖成成功。未匹配返回 null。
   */
  async finish(
    id: string,
    input: FinishTaskRunInput,
  ): Promise<TaskRunRecord | null> {
    const doc = await this.taskRunModel
      .findOneAndUpdate(
        { _id: id, status: 'running' },
        {
          $set: {
            status: input.status,
            finishedAt: input.finishedAt,
            durationMs: input.durationMs,
            ...(input.summary !== undefined ? { summary: input.summary } : {}),
            ...(input.error !== undefined ? { error: input.error } : {}),
          },
        },
        { new: true },
      )
      .lean();

    return doc ? toTaskRunRecord(doc) : null;
  }

  findById(id: string): Promise<TaskRunRecord | null> {
    return this.taskRunModel
      .findOne({ _id: id })
      .lean()
      .then((doc) => (doc ? toTaskRunRecord(doc) : null));
  }

  /** 后台分页列表：任务、状态过滤 + 时间倒序。 */
  async list(
    input: ListTaskRunsInput,
  ): Promise<{ items: TaskRunRecord[]; total: number }> {
    const filter: Record<string, unknown> = {};
    if (input.taskKey) filter.taskKey = input.taskKey;
    if (input.status) filter.status = input.status;
    if (input.trigger) filter.trigger = input.trigger;

    const skip = (input.page - 1) * input.limit;
    const [docs, total] = await Promise.all([
      this.taskRunModel
        .find(filter)
        .sort({ startedAt: -1 })
        .skip(skip)
        .limit(input.limit)
        .lean(),
      this.taskRunModel.countDocuments(filter),
    ]);

    return { items: docs.map(toTaskRunRecord), total };
  }

  /** 当前是否有执行中的记录（跨实例）。 */
  findRunning(taskKey: string): Promise<TaskRunRecord | null> {
    return this.taskRunModel
      .findOne({ taskKey, status: 'running' })
      .lean()
      .then((doc) => (doc ? toTaskRunRecord(doc) : null));
  }

  /**
   * 查询指定执行之前（排除 `excludeRunId`）最近一条已结束的记录。
   *
   * 用于「连续失败仅告警一次、恢复后再恢复告警」的判定：
   * - `includeManualFailures === true` 时，任意触发方式的 `success` / `failed` 均参与判定；
   * - 否则 `success`（含手动重试成功）计为恢复，`failed` 仅统计 `cron`（手动失败未发告警，不应压制后续定时告警）。
   */
  findPreviousTerminal(
    taskKey: string,
    excludeRunId: string,
    options?: { includeManualFailures?: boolean },
  ): Promise<TaskRunRecord | null> {
    const filter: Record<string, unknown> = options?.includeManualFailures
      ? {
          taskKey,
          _id: { $ne: excludeRunId },
          status: { $in: ['success', 'failed'] },
        }
      : {
          taskKey,
          _id: { $ne: excludeRunId },
          $or: [{ status: 'success' }, { status: 'failed', trigger: 'cron' }],
        };

    return this.taskRunModel
      .findOne(filter)
      .sort({ startedAt: -1 })
      .lean()
      .then((doc) => (doc ? toTaskRunRecord(doc) : null));
  }

  /** 每个任务最近一条记录（含 running），用于任务卡片。 */
  async findLatestByTaskKeys(
    taskKeys: readonly string[],
  ): Promise<Map<string, TaskRunRecord>> {
    const entries = await Promise.all(
      taskKeys.map(async (taskKey): Promise<[string, TaskRunRecord] | null> => {
        const doc = await this.taskRunModel
          .findOne({ taskKey })
          .sort({ startedAt: -1 })
          .lean();
        return doc ? [taskKey, toTaskRunRecord(doc)] : null;
      }),
    );

    return new Map(
      entries.filter(
        (entry): entry is [string, TaskRunRecord] => entry !== null,
      ),
    );
  }

  /** 每个任务最近 N 条记录（按时间升序，左旧右新），供总览心跳条展示。 */
  async findRecentByTaskKeys(
    taskKeys: readonly string[],
    limitPerTask: number,
  ): Promise<Map<string, TaskRunRecord[]>> {
    const limit = Math.max(1, Math.floor(limitPerTask));
    const entries = await Promise.all(
      taskKeys.map(async (taskKey): Promise<[string, TaskRunRecord[]]> => {
        const docs = await this.taskRunModel
          .find({ taskKey })
          .sort({ startedAt: -1 })
          .limit(limit)
          .lean();
        return [taskKey, docs.map(toTaskRunRecord).reverse()];
      }),
    );

    return new Map(entries);
  }

  /** 统计指定时间窗内可见任务的成功/失败/运行中计数及最近失败时间。 */
  async summarizeWindow(
    since: Date,
    taskKeys: readonly string[],
  ): Promise<{
    successCount: number;
    failedCount: number;
    runningCount: number;
    lastFailureAt: Date | null;
  }> {
    if (taskKeys.length === 0) {
      return {
        successCount: 0,
        failedCount: 0,
        runningCount: 0,
        lastFailureAt: null,
      };
    }

    const baseFilter = {
      taskKey: { $in: [...taskKeys] },
      startedAt: { $gte: since },
    };

    const [successCount, failedCount, runningCount, latestFailure] =
      await Promise.all([
        this.taskRunModel.countDocuments({ ...baseFilter, status: 'success' }),
        this.taskRunModel.countDocuments({ ...baseFilter, status: 'failed' }),
        this.taskRunModel.countDocuments({ ...baseFilter, status: 'running' }),
        this.taskRunModel
          .findOne({ ...baseFilter, status: 'failed' }, { startedAt: 1 })
          .sort({ startedAt: -1 })
          .lean(),
      ]);

    return {
      successCount,
      failedCount,
      runningCount,
      lastFailureAt: latestFailure?.startedAt ?? null,
    };
  }

  /**
   * 幂等写入工作流终态审计（按 runId + 递增 attemptSeq）。
   *
   * 严禁写入 `running` 状态，不触发 `taskKey + status='running'` 部分唯一索引；
   * 当旧尝试补写遇上已存在更高 attemptSeq 时条件不匹配，upsert 会命中 `_id` 唯一冲突
   * （11000），此处显式捕获并当作幂等无操作返回 false，保证旧补写绝不覆盖新尝试。
   */
  async upsertTerminalAudit(input: UpsertTerminalAuditInput): Promise<boolean> {
    const summary = {
      ...input.summary,
      attemptSeq: input.attemptSeq,
    };

    try {
      const res = await this.taskRunModel.updateOne(
        {
          _id: input.id,
          $or: [
            { 'summary.attemptSeq': { $exists: false } },
            { 'summary.attemptSeq': { $lt: input.attemptSeq } },
          ],
        },
        {
          $set: {
            taskKey: input.taskKey,
            trigger: input.trigger,
            status: input.status,
            startedAt: input.startedAt,
            finishedAt: input.finishedAt,
            durationMs: input.durationMs,
            ...(input.actor !== undefined ? { actor: input.actor } : {}),
            summary,
            ...(input.error !== undefined ? { error: input.error } : {}),
          },
          ...(input.error === undefined ? { $unset: { error: '' } } : {}),
        },
        { upsert: true },
      );
      return res.upsertedCount === 1 || res.modifiedCount === 1;
    } catch (error) {
      if (isDuplicateKeyError(error)) {
        return false;
      }
      throw error;
    }
  }

  /**
   * 回收卡在 running 的陈旧记录（进程崩溃、容器被 kill）。
   *
   * 返回被回收的条数；调用方随后可以重新抢占唯一索引。
   */
  async reclaimStale(
    taskKey: string,
    staleBefore: Date,
    finishedAt: Date,
  ): Promise<number> {
    const result = await this.taskRunModel.updateMany(
      { taskKey, status: 'running', startedAt: { $lt: staleBefore } },
      {
        $set: {
          status: 'failed',
          finishedAt,
          error: '任务超时或进程中断，已自动标记为失败',
        },
      },
    );
    return result.modifiedCount ?? 0;
  }
}

function toTaskRunRecord(
  doc: Pick<
    TaskRun,
    | 'taskKey'
    | 'trigger'
    | 'status'
    | 'startedAt'
    | 'finishedAt'
    | 'durationMs'
    | 'actor'
    | 'summary'
    | 'error'
  > & { _id: unknown },
): TaskRunRecord {
  return {
    id: String(doc._id),
    taskKey: doc.taskKey,
    trigger: doc.trigger,
    status: doc.status,
    startedAt: doc.startedAt,
    finishedAt: doc.finishedAt,
    durationMs: doc.durationMs,
    actor: doc.actor,
    summary: doc.summary,
    error: doc.error,
  };
}

function isDuplicateKeyError(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    (error as { code?: unknown }).code === 11000
  );
}
