import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { FilterQuery, Model } from 'mongoose';
import { isMongoDuplicate } from '../mongo-error';
import { Workflow, WorkflowPublicationBatch } from '../schemas/workflow.schema';
import {
  WorkflowAttemptRecord,
  WorkflowCoverageStatus,
  WorkflowPartialReason,
  WorkflowResult,
  WorkflowRunKind,
  WorkflowRunOutcome,
  WorkflowRunState,
  WorkflowRunUsage,
} from '../schemas/workflow-result.schema';

/** 公开查询专用字段白名单：严禁暴露 withdrawReason / errorMessage / provenance / leaseToken 等内部字段。 */
export const PUBLIC_EDITION_PROJECTION = {
  _id: 1,
  workflowId: 1,
  releaseId: 1,
  contractMajor: 1,
  cycleId: 1,
  batchId: 1,
  windowStart: 1,
  asOf: 1,
  observedThrough: 1,
  issuedAt: 1,
  lastCheckedAt: 1,
  outcome: 1,
  coverage: 1,
  partialReasons: 1,
  checkedSourceNames: 1,
  validItemCount: 1,
  payload: 1,
  payloadHash: 1,
  correctsIssueId: 1,
  correctionConfirmedAt: 1,
} as const;

export type PublicWorkflowEdition = Pick<
  WorkflowResult,
  keyof typeof PUBLIC_EDITION_PROJECTION
>;

export interface EnqueueWorkflowRunInput {
  runId: string;
  workflowId: string;
  releaseId: string;
  contractMajor: number;
  occurrenceKey: string;
  requestHash?: string | null;
  trigger: 'cron' | 'manual';
  runKind: WorkflowRunKind;
  actor: string;
  cycleId: string | null;
  batchId: string | null;
  windowStart: Date;
  asOf: Date;
  availableAt?: Date;
  correctsIssueId?: string | null;
  snapshotId?: string | null;
}

export type EnqueueWorkflowRunResult =
  | { ok: true; created: boolean; result: WorkflowResult }
  | { ok: false; reason: 'idempotency_conflict'; existingRunId: string };

export interface CompleteWorkflowRunInput {
  runId: string;
  leaseToken: string;
  now: Date;
  state: 'success' | 'failed';
  outcome?: WorkflowRunOutcome | null;
  coverage?: WorkflowCoverageStatus | null;
  partialReasons?: WorkflowPartialReason[];
  checkedSourceNames?: string[];
  validItemCount?: number;
  payload?: unknown;
  payloadHash?: string | null;
  provenance?: Record<string, string[]> | null;
  snapshotId?: string | null;
  observedThrough?: Date | null;
  issuedAt?: Date | null;
  lastCheckedAt?: Date | null;
  usage?: WorkflowRunUsage | null;
  errorCode?: string | null;
  errorMessage?: string | null;
}

export interface RetryFailedRunInput {
  workflowId: string;
  runId: string;
  expectedAttempt: number;
  retryKey: string;
  actor: string;
  reason?: string;
  now?: Date;
}

export type RetryFailedRunResult =
  | { ok: true; idempotentReplay: boolean; result: WorkflowResult }
  | { ok: false; reason: 'not_found' | 'not_retryable' | 'attempt_conflict' };

export interface WithdrawIssueInput {
  workflowId: string;
  issueId: string;
  reason: string;
  actor: string;
  now?: Date;
}

export type WithdrawIssueResult =
  | { ok: true; alreadyWithdrawn: boolean; result: WorkflowResult }
  | { ok: false; reason: 'not_found' | 'not_withdrawable' };

export interface ConfirmCorrectionInput {
  workflowId: string;
  runId: string;
  correctsIssueId: string;
  payloadHash: string;
  cycleId: string;
  batchId: string;
  actor: string;
  now?: Date;
}

export type ConfirmCorrectionResult =
  | { ok: true; result: WorkflowResult }
  | {
      ok: false;
      reason:
        | 'not_found'
        | 'payload_mismatch'
        | 'already_confirmed_for_issue'
        | 'invalid_state';
    };

function findBatchForMajor(
  workflow: Pick<Workflow, 'publication'>,
  major: number,
): WorkflowPublicationBatch | null {
  if (!workflow.publication.visible || !workflow.publication.cycleId) {
    return null;
  }
  const matches = workflow.publication.batches.filter(
    (batch) => batch.major === major,
  );
  return matches.length > 0 ? matches[matches.length - 1] : null;
}

function buildPublicBatchVisibilityFilter(
  workflowId: string,
  cycleId: string,
  batch: WorkflowPublicationBatch,
): FilterQuery<WorkflowResult> {
  const inBatchFilter: FilterQuery<WorkflowResult> = {
    cycleId,
    batchId: batch.batchId,
    ...(batch.closedAt
      ? { issuedAt: { $lte: batch.closedAt } }
      : { issuedAt: { $ne: null } }),
  };

  return {
    workflowId,
    contractMajor: batch.major,
    state: 'success',
    withdrawnAt: null,
    $and: [
      {
        $or: [
          { correctsIssueId: null },
          { correctionConfirmedAt: { $type: 'date' } },
        ],
      },
      {
        $or: [{ _id: batch.firstIssueId }, inBatchFilter],
      },
    ],
  };
}

@Injectable()
export class WorkflowResultRepository {
  constructor(
    @InjectModel(WorkflowResult.name)
    private readonly model: Model<WorkflowResult>,
  ) {}

  async ensureIndexes(): Promise<void> {
    await this.model.createIndexes();
  }

  findById(runId: string): Promise<WorkflowResult | null> {
    return this.model.findById(runId).lean<WorkflowResult>().exec();
  }

  findByWorkflowAndId(
    workflowId: string,
    runId: string,
  ): Promise<WorkflowResult | null> {
    return this.model
      .findOne({ _id: runId, workflowId })
      .lean<WorkflowResult>()
      .exec();
  }

  /**
   * 幂等入队：利用 `(workflowId, occurrenceKey)` 唯一索引防止定时/手动重复创建。
   * 同一幂等键复用但请求参数摘要（requestHash）不同时返回 idempotency_conflict（409）。
   */
  async enqueueIdempotent(
    input: EnqueueWorkflowRunInput,
  ): Promise<EnqueueWorkflowRunResult> {
    const now = input.availableAt ?? new Date();
    try {
      const created = await this.model.create({
        _id: input.runId,
        workflowId: input.workflowId,
        releaseId: input.releaseId,
        contractMajor: input.contractMajor,
        occurrenceKey: input.occurrenceKey,
        requestHash: input.requestHash ?? null,
        trigger: input.trigger,
        runKind: input.runKind,
        actor: input.actor,
        cycleId: input.cycleId,
        batchId: input.batchId,
        windowStart: input.windowStart,
        asOf: input.asOf,
        observedThrough: null,
        issuedAt: null,
        lastCheckedAt: null,
        state: 'queued',
        outcome: null,
        availableAt: now,
        leaseToken: null,
        leaseExpiresAt: null,
        attemptSeq: 0,
        deadlineAt: null,
        startedAt: null,
        finishedAt: null,
        coverage: null,
        partialReasons: [],
        checkedSourceNames: [],
        validItemCount: 0,
        payload: null,
        payloadHash: null,
        provenance: null,
        snapshotId: input.snapshotId ?? null,
        usage: null,
        errorCode: null,
        errorMessage: null,
        attempts: [],
        withdrawnAt: null,
        withdrawReason: null,
        withdrawnBy: null,
        correctsIssueId: input.correctsIssueId ?? null,
        correctionConfirmedAt: null,
        correctionConfirmedBy: null,
        lastRetryKey: null,
        auditPendingAttemptSeq: null,
      });
      return {
        ok: true,
        created: true,
        result: created.toObject<WorkflowResult>(),
      };
    } catch (error) {
      if (!isMongoDuplicate(error)) throw error;

      const existing = await this.model
        .findOne({
          workflowId: input.workflowId,
          occurrenceKey: input.occurrenceKey,
        })
        .lean<WorkflowResult>()
        .exec();

      if (!existing) throw error;

      if (
        input.requestHash &&
        existing.requestHash &&
        input.requestHash !== existing.requestHash
      ) {
        return {
          ok: false,
          reason: 'idempotency_conflict',
          existingRunId: existing._id,
        };
      }
      return { ok: true, created: false, result: existing };
    }
  }

  /**
   * 从已验证成功的同契约草稿试跑直接晋升生成正式期次记录（零重复搜索与模型开销）。
   * 同样走 `(workflowId, occurrenceKey)` 唯一索引保证幂等。
   */
  async createPromotedIdempotent(input: {
    runId: string;
    workflowId: string;
    releaseId: string;
    contractMajor: number;
    occurrenceKey: string;
    requestHash: string;
    runKind: WorkflowRunKind;
    actor: string;
    cycleId: string | null;
    batchId: string | null;
    windowStart: Date;
    asOf: Date;
    now: Date;
    coverage: WorkflowCoverageStatus;
    partialReasons: WorkflowPartialReason[];
    validItemCount: number;
    payload: unknown;
    payloadHash: string;
    provenance: Record<string, string[]> | null;
    snapshotId: string | null;
  }): Promise<EnqueueWorkflowRunResult> {
    const isPublicBatch = input.cycleId !== null && input.batchId !== null;
    try {
      const created = await this.model.create({
        _id: input.runId,
        workflowId: input.workflowId,
        releaseId: input.releaseId,
        contractMajor: input.contractMajor,
        occurrenceKey: input.occurrenceKey,
        requestHash: input.requestHash,
        trigger: 'manual',
        runKind: input.runKind,
        actor: input.actor,
        cycleId: input.cycleId,
        batchId: input.batchId,
        windowStart: input.windowStart,
        asOf: input.asOf,
        observedThrough: null,
        issuedAt: isPublicBatch ? input.now : null,
        lastCheckedAt: input.now,
        state: 'success',
        outcome: 'edition',
        availableAt: input.now,
        leaseToken: null,
        leaseExpiresAt: null,
        attemptSeq: 1,
        deadlineAt: null,
        startedAt: input.now,
        finishedAt: input.now,
        coverage: input.coverage,
        partialReasons: input.partialReasons,
        checkedSourceNames: [],
        validItemCount: input.validItemCount,
        payload: input.payload,
        payloadHash: input.payloadHash,
        provenance: input.provenance,
        snapshotId: input.snapshotId,
        usage: {
          searchCalls: 0,
          articleReads: 0,
          modelCalls: 0,
          durationMs: 0,
        },
        errorCode: null,
        errorMessage: null,
        attempts: [
          {
            attemptSeq: 1,
            startedAt: input.now,
            finishedAt: input.now,
            state: 'success',
            errorCode: null,
            errorMessage: null,
            usage: {
              searchCalls: 0,
              articleReads: 0,
              modelCalls: 0,
              durationMs: 0,
            },
          },
        ],
        withdrawnAt: null,
        withdrawReason: null,
        withdrawnBy: null,
        correctsIssueId: null,
        correctionConfirmedAt: null,
        correctionConfirmedBy: null,
        lastRetryKey: null,
        auditPendingAttemptSeq: 1,
      });
      return {
        ok: true,
        created: true,
        result: created.toObject<WorkflowResult>(),
      };
    } catch (error) {
      if (!isMongoDuplicate(error)) throw error;
      const existing = await this.model
        .findOne({
          workflowId: input.workflowId,
          occurrenceKey: input.occurrenceKey,
        })
        .lean<WorkflowResult>()
        .exec();
      if (!existing) throw error;
      if (existing.requestHash && input.requestHash !== existing.requestHash) {
        return {
          ok: false,
          reason: 'idempotency_conflict',
          existingRunId: existing._id,
        };
      }
      return { ok: true, created: false, result: existing };
    }
  }

  /**
   * 阶段 1 抢占：优先原位接管已过期的 running 租约（不触发 partial unique 冲突）。
   */
  reclaimExpiredLease(
    leaseToken: string,
    leaseMs: number,
    now: Date = new Date(),
  ): Promise<WorkflowResult | null> {
    const leaseExpiresAt = new Date(now.getTime() + leaseMs);
    return this.model
      .findOneAndUpdate(
        {
          state: 'running',
          leaseExpiresAt: { $lte: now },
        },
        {
          $set: {
            leaseToken,
            leaseExpiresAt,
            startedAt: now,
          },
          $inc: { attemptSeq: 1 },
        },
        { new: true, sort: { leaseExpiresAt: 1, _id: 1 } },
      )
      .lean<WorkflowResult>()
      .exec();
  }

  /**
   * 阶段 2 抢占：出队 queued 或到期 retry_wait 任务。
   * 命中同栏目已有活跃 running 的 partial unique（E11000）时跳过该栏目继续尝试下一个。
   */
  async claimNextRunnable(
    leaseToken: string,
    leaseMs: number,
    deadlineMs: number,
    now: Date = new Date(),
  ): Promise<WorkflowResult | null> {
    const candidates = await this.model
      .find({
        state: { $in: ['queued', 'retry_wait'] },
        availableAt: { $lte: now },
      })
      .sort({ availableAt: 1, _id: 1 })
      .limit(20)
      .select({ _id: 1, workflowId: 1, deadlineAt: 1 })
      .lean<Pick<WorkflowResult, '_id' | 'workflowId' | 'deadlineAt'>[]>()
      .exec();

    const busyWorkflowIds = new Set<string>();
    const leaseExpiresAt = new Date(now.getTime() + leaseMs);

    for (const candidate of candidates) {
      if (busyWorkflowIds.has(candidate.workflowId)) continue;

      const deadlineAt =
        candidate.deadlineAt ?? new Date(now.getTime() + deadlineMs);
      try {
        const claimed = await this.model
          .findOneAndUpdate(
            {
              _id: candidate._id,
              state: { $in: ['queued', 'retry_wait'] },
              availableAt: { $lte: now },
            },
            {
              $set: {
                state: 'running',
                leaseToken,
                leaseExpiresAt,
                startedAt: now,
                deadlineAt,
              },
              $inc: { attemptSeq: 1 },
            },
            { new: true },
          )
          .lean<WorkflowResult>()
          .exec();

        if (claimed) return claimed;
      } catch (error) {
        if (isMongoDuplicate(error)) {
          // 同一工作流已有并发运行中任务，跳过本栏目继续扫描其他栏目
          busyWorkflowIds.add(candidate.workflowId);
          continue;
        }
        throw error;
      }
    }

    return null;
  }

  /** 心跳续租：租约已被接管或任务已结束时返回 false（执行器须立即 abort）。 */
  async renewLease(
    runId: string,
    leaseToken: string,
    leaseMs: number,
    now: Date = new Date(),
  ): Promise<boolean> {
    const leaseExpiresAt = new Date(now.getTime() + leaseMs);
    const result = await this.model.updateOne(
      {
        _id: runId,
        state: 'running',
        leaseToken,
        leaseExpiresAt: { $gt: now },
      },
      { $set: { leaseExpiresAt } },
      { timestamps: false },
    );
    return result.matchedCount === 1;
  }

  /** 短暂故障退避重试（running -> retry_wait）。 */
  async scheduleRetryWait(
    runId: string,
    leaseToken: string,
    availableAt: Date,
    errorCode: string,
    errorMessage: string,
    now: Date = new Date(),
  ): Promise<WorkflowResult | null> {
    return this.model
      .findOneAndUpdate(
        {
          _id: runId,
          state: 'running',
          leaseToken,
          leaseExpiresAt: { $gt: now },
        },
        {
          $set: {
            state: 'retry_wait',
            availableAt,
            leaseToken: null,
            leaseExpiresAt: null,
            errorCode,
            errorMessage,
          },
        },
        { new: true },
      )
      .lean<WorkflowResult>()
      .exec();
  }

  /**
   * 原子单文档提交终态（success / failed），校验 leaseToken 与有效期。
   * 租约失配的迟到执行者返回 null，绝不覆盖正式结果。
   */
  async completeRun(
    input: CompleteWorkflowRunInput,
  ): Promise<WorkflowResult | null> {
    const current = await this.model
      .findOne({
        _id: input.runId,
        state: 'running',
        leaseToken: input.leaseToken,
        leaseExpiresAt: { $gt: input.now },
      })
      .select({ attemptSeq: 1, startedAt: 1, actor: 1 })
      .lean<Pick<WorkflowResult, 'attemptSeq' | 'startedAt' | 'actor'>>()
      .exec();

    if (!current) return null;

    const attemptRecord: WorkflowAttemptRecord = {
      attemptSeq: current.attemptSeq,
      startedAt: current.startedAt ?? input.now,
      finishedAt: input.now,
      state: input.state,
      actor: current.actor,
      ...(input.errorCode ? { errorCode: input.errorCode } : {}),
      ...(input.errorMessage ? { errorMessage: input.errorMessage } : {}),
    };

    return this.model
      .findOneAndUpdate(
        {
          _id: input.runId,
          state: 'running',
          leaseToken: input.leaseToken,
          leaseExpiresAt: { $gt: input.now },
        },
        {
          $set: {
            state: input.state,
            outcome: input.outcome ?? null,
            leaseToken: null,
            leaseExpiresAt: null,
            finishedAt: input.now,
            coverage: input.coverage ?? null,
            partialReasons: input.partialReasons ?? [],
            checkedSourceNames: input.checkedSourceNames ?? [],
            validItemCount: input.validItemCount ?? 0,
            payload:
              input.outcome === 'edition' ? (input.payload ?? null) : null,
            payloadHash: input.payloadHash ?? null,
            provenance: input.provenance ?? null,
            snapshotId: input.snapshotId ?? null,
            observedThrough: input.observedThrough ?? null,
            issuedAt: input.issuedAt ?? null,
            lastCheckedAt: input.lastCheckedAt ?? input.now,
            usage: input.usage ?? null,
            errorCode: input.errorCode ?? null,
            errorMessage: input.errorMessage ?? null,
            auditPendingAttemptSeq: current.attemptSeq,
          },
          $push: { attempts: attemptRecord },
        },
        { new: true },
      )
      .lean<WorkflowResult>()
      .exec();
  }

  /** 管理员“重试原期”：保留原 runId / releaseId / window / occurrenceKey / 批次。 */
  async retryFailedRun(
    input: RetryFailedRunInput,
  ): Promise<RetryFailedRunResult> {
    const now = input.now ?? new Date();
    const updated = await this.model
      .findOneAndUpdate(
        {
          _id: input.runId,
          workflowId: input.workflowId,
          state: 'failed',
          attemptSeq: input.expectedAttempt,
        },
        {
          $set: {
            state: 'queued',
            availableAt: now,
            deadlineAt: null,
            leaseToken: null,
            leaseExpiresAt: null,
            errorCode: null,
            errorMessage: null,
            actor: input.actor,
            trigger: 'manual',
            runKind: 'retry',
            lastRetryKey: input.retryKey,
          },
        },
        { new: true },
      )
      .lean<WorkflowResult>()
      .exec();

    if (updated) {
      return { ok: true, idempotentReplay: false, result: updated };
    }

    const existing = await this.findByWorkflowAndId(
      input.workflowId,
      input.runId,
    );
    if (!existing) return { ok: false, reason: 'not_found' };
    if (existing.lastRetryKey === input.retryKey) {
      return { ok: true, idempotentReplay: true, result: existing };
    }
    if (existing.state !== 'failed') {
      return { ok: false, reason: 'not_retryable' };
    }
    return { ok: false, reason: 'attempt_conflict' };
  }

  /** 撤回单期成功错稿：只写入一次撤回标记，重复请求幂等返回原结果。 */
  async withdrawIssue(input: WithdrawIssueInput): Promise<WithdrawIssueResult> {
    const now = input.now ?? new Date();
    const updated = await this.model
      .findOneAndUpdate(
        {
          _id: input.issueId,
          workflowId: input.workflowId,
          state: 'success',
          outcome: 'edition',
          withdrawnAt: null,
        },
        {
          $set: {
            withdrawnAt: now,
            withdrawReason: input.reason,
            withdrawnBy: input.actor,
          },
        },
        { new: true },
      )
      .lean<WorkflowResult>()
      .exec();

    if (updated) {
      return { ok: true, alreadyWithdrawn: false, result: updated };
    }

    const existing = await this.findByWorkflowAndId(
      input.workflowId,
      input.issueId,
    );
    if (!existing) return { ok: false, reason: 'not_found' };
    if (existing.withdrawnAt) {
      return { ok: true, alreadyWithdrawn: true, result: existing };
    }
    return { ok: false, reason: 'not_withdrawable' };
  }

  /** 首次上线/切主版选定首期后，固化其对外 issuedAt（保留原 asOf）。 */
  async stampFirstIssuePublished(
    workflowId: string,
    issueId: string,
    issuedAt: Date,
  ): Promise<void> {
    await this.model.updateOne(
      {
        _id: issueId,
        workflowId,
        state: 'success',
        outcome: 'edition',
        withdrawnAt: null,
        issuedAt: null,
      },
      { $set: { issuedAt } },
      { timestamps: false },
    );
  }

  /** 确认私有更正稿（并发安全：由 `(workflowId, correctsIssueId)` 部分唯一索引保护）。 */
  async confirmCorrection(
    input: ConfirmCorrectionInput,
  ): Promise<ConfirmCorrectionResult> {
    const now = input.now ?? new Date();
    try {
      const updated = await this.model
        .findOneAndUpdate(
          {
            _id: input.runId,
            workflowId: input.workflowId,
            state: 'success',
            outcome: 'edition',
            correctsIssueId: input.correctsIssueId,
            payloadHash: input.payloadHash,
            withdrawnAt: null,
            correctionConfirmedAt: null,
          },
          {
            $set: {
              cycleId: input.cycleId,
              batchId: input.batchId,
              issuedAt: now,
              correctionConfirmedAt: now,
              correctionConfirmedBy: input.actor,
            },
          },
          { new: true },
        )
        .lean<WorkflowResult>()
        .exec();

      if (updated) return { ok: true, result: updated };
    } catch (error) {
      if (isMongoDuplicate(error)) {
        return { ok: false, reason: 'already_confirmed_for_issue' };
      }
      throw error;
    }

    const existing = await this.findByWorkflowAndId(
      input.workflowId,
      input.runId,
    );
    if (!existing) return { ok: false, reason: 'not_found' };
    if (
      existing.correctionConfirmedAt &&
      existing.payloadHash === input.payloadHash &&
      existing.correctsIssueId === input.correctsIssueId
    ) {
      return { ok: true, result: existing };
    }
    if (existing.payloadHash !== input.payloadHash) {
      return { ok: false, reason: 'payload_mismatch' };
    }
    return { ok: false, reason: 'invalid_state' };
  }

  /** 共享公开查询：获取某主版本当前公开周期中最新可读期次。 */
  findLatestPublicEdition(
    workflow: Pick<Workflow, '_id' | 'publication'>,
    major: number,
  ): Promise<PublicWorkflowEdition | null> {
    const batch = findBatchForMajor(workflow, major);
    if (!batch || !workflow.publication.cycleId) {
      return Promise.resolve(null);
    }

    const filter: FilterQuery<WorkflowResult> = {
      ...buildPublicBatchVisibilityFilter(
        workflow._id,
        workflow.publication.cycleId,
        batch,
      ),
      outcome: 'edition',
    };

    return this.model
      .findOne(filter)
      .sort({ asOf: -1, _id: -1 })
      .select(PUBLIC_EDITION_PROJECTION)
      .lean<PublicWorkflowEdition>()
      .exec();
  }

  /** 共享公开查询：获取某主版本最近 N 个可读期次（含合法空刊、排除已撤回）。 */
  listRecentPublicEditions(
    workflow: Pick<Workflow, '_id' | 'publication'>,
    major: number,
    limit = 10,
  ): Promise<PublicWorkflowEdition[]> {
    const batch = findBatchForMajor(workflow, major);
    if (!batch || !workflow.publication.cycleId) {
      return Promise.resolve([]);
    }

    const filter: FilterQuery<WorkflowResult> = {
      ...buildPublicBatchVisibilityFilter(
        workflow._id,
        workflow.publication.cycleId,
        batch,
      ),
      outcome: 'edition',
    };

    return this.model
      .find(filter)
      .sort({ asOf: -1, _id: -1 })
      .limit(limit)
      .select(PUBLIC_EDITION_PROJECTION)
      .lean<PublicWorkflowEdition[]>()
      .exec();
  }

  /** 共享公开查询：按固定链接 issueId 查询当前公开周期内可读的任意主版期次。 */
  async findPublicEditionByIssueId(
    workflow: Pick<Workflow, '_id' | 'publication'>,
    issueId: string,
  ): Promise<PublicWorkflowEdition | null> {
    if (!workflow.publication.visible || !workflow.publication.cycleId) {
      return null;
    }

    const candidate = await this.model
      .findOne({
        _id: issueId,
        workflowId: workflow._id,
        state: 'success',
        outcome: 'edition',
        withdrawnAt: null,
      })
      .select(PUBLIC_EDITION_PROJECTION)
      .lean<PublicWorkflowEdition>()
      .exec();

    if (!candidate) return null;
    if (candidate.correctsIssueId && !candidate.correctionConfirmedAt) {
      return null;
    }

    const batch = findBatchForMajor(workflow, candidate.contractMajor);
    if (!batch) return null;

    if (candidate._id === batch.firstIssueId) {
      return candidate;
    }
    if (
      candidate.cycleId === workflow.publication.cycleId &&
      candidate.batchId === batch.batchId &&
      candidate.issuedAt &&
      (!batch.closedAt || candidate.issuedAt <= batch.closedAt)
    ) {
      return candidate;
    }

    return null;
  }

  /** 共享公开查询：获取某主版本当前公开批次最近一次成功检查（含 edition 与 no_change）。 */
  findLatestPublicCheck(
    workflow: Pick<Workflow, '_id' | 'publication'>,
    major: number,
  ): Promise<Pick<
    WorkflowResult,
    '_id' | 'asOf' | 'lastCheckedAt' | 'outcome' | 'issuedAt'
  > | null> {
    const batch = findBatchForMajor(workflow, major);
    if (!batch || !workflow.publication.cycleId) {
      return Promise.resolve(null);
    }

    const inBatchCheckFilter: FilterQuery<WorkflowResult> = {
      cycleId: workflow.publication.cycleId,
      batchId: batch.batchId,
      ...(batch.closedAt ? { lastCheckedAt: { $lte: batch.closedAt } } : {}),
    };

    return this.model
      .findOne({
        workflowId: workflow._id,
        contractMajor: batch.major,
        state: 'success',
        // 已撤回的期次不再算作“本档已检查/已交付”，否则读者会看到更旧一期被标“当前最新”。
        withdrawnAt: null,
        outcome: { $in: ['edition', 'no_change'] },
        $or: [{ _id: batch.firstIssueId }, inBatchCheckFilter],
      })
      .sort({ asOf: -1, lastCheckedAt: -1, _id: -1 })
      .select({
        _id: 1,
        asOf: 1,
        lastCheckedAt: 1,
        outcome: 1,
        issuedAt: 1,
      })
      .lean<
        Pick<
          WorkflowResult,
          '_id' | 'asOf' | 'lastCheckedAt' | 'outcome' | 'issuedAt'
        >
      >()
      .exec();
  }

  /**
   * 共享公开查询：某主版本当前公开批次最近一次失败尝试。
   * 公开状态用它实现“本轮已确认失败立即显示延迟”，而不是等宽限期走完。
   */
  findLatestFailedCheck(
    workflow: Pick<Workflow, '_id' | 'publication'>,
    major: number,
  ): Promise<Pick<WorkflowResult, '_id' | 'asOf' | 'lastCheckedAt'> | null> {
    const batch = findBatchForMajor(workflow, major);
    if (!batch || !workflow.publication.cycleId) {
      return Promise.resolve(null);
    }
    return this.model
      .findOne({
        workflowId: workflow._id,
        contractMajor: batch.major,
        cycleId: workflow.publication.cycleId,
        batchId: batch.batchId,
        state: 'failed',
        ...(batch.closedAt ? { startedAt: { $lte: batch.closedAt } } : {}),
      })
      .sort({ asOf: -1, lastCheckedAt: -1, _id: -1 })
      .select({ _id: 1, asOf: 1, lastCheckedAt: 1 })
      .lean<Pick<WorkflowResult, '_id' | 'asOf' | 'lastCheckedAt'>>()
      .exec();
  }

  /** 管理端分页读取运行记录（默认投影列表摘要，不加载大 payload/provenance）。 */
  async listByWorkflow(input: {
    workflowId: string;
    page: number;
    limit: number;
    state?: WorkflowRunState;
    runKind?: WorkflowRunKind;
  }): Promise<{ items: WorkflowResult[]; total: number }> {
    const filter: FilterQuery<WorkflowResult> = {
      workflowId: input.workflowId,
      ...(input.state ? { state: input.state } : {}),
      ...(input.runKind ? { runKind: input.runKind } : {}),
    };

    const skip = (input.page - 1) * input.limit;
    const [items, total] = await Promise.all([
      this.model
        .find(filter)
        .sort({ createdAt: -1, _id: -1 })
        .skip(skip)
        .limit(input.limit)
        .select({ payload: 0, provenance: 0 })
        .lean<WorkflowResult[]>()
        .exec(),
      this.model.countDocuments(filter).exec(),
    ]);

    return { items, total };
  }

  findAuditPending(limit = 50): Promise<WorkflowResult[]> {
    return this.model
      .find({ auditPendingAttemptSeq: { $ne: null } })
      .sort({ finishedAt: 1 })
      .limit(limit)
      .select({ payload: 0, provenance: 0 })
      .lean<WorkflowResult[]>()
      .exec();
  }

  async clearAuditPending(runId: string, attemptSeq: number): Promise<boolean> {
    const res = await this.model.updateOne(
      { _id: runId, auditPendingAttemptSeq: attemptSeq },
      { $set: { auditPendingAttemptSeq: null } },
      { timestamps: false },
    );
    return res.modifiedCount === 1;
  }

  async deleteByWorkflow(workflowId: string): Promise<void> {
    await this.model.deleteMany({ workflowId }).exec();
  }
}
