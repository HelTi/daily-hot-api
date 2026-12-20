import {
  BeforeApplicationShutdown,
  Injectable,
  Logger,
  OnApplicationBootstrap,
} from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { HotItemRepository } from '../../database/repositories/hot-item.repository';
import { WorkflowPreviewRepository } from '../../database/repositories/workflow-preview.repository';
import { WorkflowResultRepository } from '../../database/repositories/workflow-result.repository';
import { WorkflowVersionRepository } from '../../database/repositories/workflow-version.repository';
import { WorkflowRepository } from '../../database/repositories/workflow.repository';
import type { WorkflowPreview } from '../../database/schemas/workflow-preview.schema';
import type { WorkflowResult } from '../../database/schemas/workflow-result.schema';
import type { Workflow } from '../../database/schemas/workflow.schema';
import { WorkflowPersistenceService } from '../persistence/workflow-persistence.service';
import type { WorkflowSpecV1 } from '../workflow.types';
import { WorkflowsConfigService } from '../workflows.config';
import { computeWorkflowWindow } from './window';
import { WorkflowExecutorService } from './workflow-executor.service';
import { WorkflowPreviewTraceRecorder } from './workflow-preview-trace';

export const WORKFLOW_LEASE_MS = 60_000;
export const WORKFLOW_HEARTBEAT_MS = 15_000;
export const WORKFLOW_POLL_INTERVAL_MS = 5_000;
export const WORKFLOW_MAX_FORMAL_CONCURRENCY = 2;
export const WORKFLOW_MAX_PREVIEW_CONCURRENCY = 1;
export const WORKFLOW_SHUTDOWN_GRACE_MS = 10_000;
const WORKFLOW_MAX_AUTO_ATTEMPTS = 3;
const WORKFLOW_RETRY_BACKOFF_MS = 15_000;

const RETRYABLE_ERROR_CODES = new Set([
  'coverage_incomplete',
  'official_network_error',
  'upstream_timeout',
]);

/**
 * 进程内工作池：
 * - 默认每 5 秒唤醒，并在入队/扫描后通过 `notifyWorkAvailable()` 立即拉取；
 * - 并发上限：2 个正式运行 + 1 个私有试跑；
 * - 租约 60 秒 / 心跳 15 秒，失联栅栏触发立即 `AbortController.abort()`；
 * - 优雅停机（`BeforeApplicationShutdown`）停止接新任务并给在途任务短宽限收尾。
 */
@Injectable()
export class WorkflowRunnerService
  implements OnApplicationBootstrap, BeforeApplicationShutdown
{
  private readonly logger = new Logger(WorkflowRunnerService.name);
  private readonly shutdownController = new AbortController();
  private pollTimer: NodeJS.Timeout | null = null;
  private activeFormal = 0;
  private activePreview = 0;
  private readonly inFlight = new Set<Promise<unknown>>();
  private shuttingDown = false;
  private indexesReady = false;

  constructor(
    private readonly config: WorkflowsConfigService,
    private readonly workflows: WorkflowRepository,
    private readonly versions: WorkflowVersionRepository,
    private readonly results: WorkflowResultRepository,
    private readonly previews: WorkflowPreviewRepository,
    private readonly hotItems: HotItemRepository,
    private readonly persistence: WorkflowPersistenceService,
    private readonly executor: WorkflowExecutorService,
  ) {}

  onApplicationBootstrap(): void {
    if (!this.config.active) return;

    // 异步初始化索引与启动工作池，不阻塞 Nest 应用监听端口
    void this.bootstrapWorkerPool();
  }

  async beforeApplicationShutdown(): Promise<void> {
    this.shuttingDown = true;
    if (this.pollTimer) {
      clearInterval(this.pollTimer);
      this.pollTimer = null;
    }

    if (this.inFlight.size === 0) {
      this.shutdownController.abort();
      return;
    }

    this.logger.log(
      `工作流工作池正在优雅停机，等待 ${this.inFlight.size} 个在途任务收尾（最多 ${WORKFLOW_SHUTDOWN_GRACE_MS}ms）`,
    );

    let graceTimer: NodeJS.Timeout | undefined;
    try {
      await Promise.race([
        Promise.allSettled([...this.inFlight]),
        new Promise<void>((resolve) => {
          graceTimer = setTimeout(() => {
            this.shutdownController.abort();
            resolve();
          }, WORKFLOW_SHUTDOWN_GRACE_MS);
        }),
      ]);
    } finally {
      if (graceTimer) clearTimeout(graceTimer);
      this.shutdownController.abort();
    }
  }

  /** 外部入队或调度投递后立即唤醒工作池。 */
  notifyWorkAvailable(): void {
    if (!this.config.active || this.shuttingDown || !this.indexesReady) return;
    void this.drainQueues();
  }

  async ensureIndexesReady(): Promise<boolean> {
    if (this.indexesReady) return true;
    if (!this.config.active) return false;
    try {
      await this.persistence.ensureAllIndexes();
      await this.hotItems.ensureWorkflowFirstSeenIndex();
      this.indexesReady = true;
      return true;
    } catch (error) {
      this.logger.warn(
        `工作流索引初始化失败，将在下一轮重试: ${
          error instanceof Error ? error.message : String(error)
        }`,
      );
      return false;
    }
  }

  private async bootstrapWorkerPool(): Promise<void> {
    await this.ensureIndexesReady();
    if (this.shuttingDown) return;

    this.pollTimer = setInterval(() => {
      void this.tickBackground();
    }, WORKFLOW_POLL_INTERVAL_MS);
    this.pollTimer.unref?.();

    void this.tickBackground();
  }

  private async tickBackground(): Promise<void> {
    if (this.shuttingDown || !this.config.active) return;
    if (!this.indexesReady && !(await this.ensureIndexesReady())) return;
    if (!this.config.isRuntimeReady()) return;

    await this.drainQueues();
    try {
      await this.persistence.backfillPendingAudits(20);
    } catch (error) {
      this.logger.warn(
        `工作流审计补写失败，将在下轮重试: ${
          error instanceof Error ? error.message : String(error)
        }`,
      );
    }
  }

  private async drainQueues(): Promise<void> {
    while (
      !this.shuttingDown &&
      this.activeFormal < WORKFLOW_MAX_FORMAL_CONCURRENCY
    ) {
      const claimed = await this.claimOneFormalRun(new Date());
      if (!claimed) break;

      this.activeFormal += 1;
      const task = this.executeClaimedFormalRun(
        claimed.run,
        claimed.leaseToken,
      ).finally(() => {
        this.activeFormal -= 1;
        this.inFlight.delete(task);
      });
      this.inFlight.add(task);
    }

    while (
      !this.shuttingDown &&
      this.activePreview < WORKFLOW_MAX_PREVIEW_CONCURRENCY
    ) {
      const preview = await this.previews.claimNextQueued();
      if (!preview) break;

      this.activePreview += 1;
      const task = this.executeClaimedPreview(preview).finally(() => {
        this.activePreview -= 1;
        this.inFlight.delete(task);
      });
      this.inFlight.add(task);
    }
  }

  /**
   * 供测试或受控驱动单步消费一条正式任务（先接管过期租约，再出队 queued/retry_wait）。
   */
  async runOnceFormal(now: Date = new Date()): Promise<WorkflowResult | null> {
    const claimed = await this.claimOneFormalRun(now);
    if (!claimed) return null;
    return this.executeClaimedFormalRun(
      claimed.run,
      claimed.leaseToken,
      () => now,
    );
  }

  /** 供测试或受控驱动单步消费一条私有试跑/回放任务。 */
  async runOncePreview(
    now: Date = new Date(),
  ): Promise<WorkflowPreview | null> {
    const preview = await this.previews.claimNextQueued();
    if (!preview) return null;
    return this.executeClaimedPreview(preview, () => now);
  }

  private async claimOneFormalRun(
    now: Date,
  ): Promise<{ run: WorkflowResult; leaseToken: string } | null> {
    const leaseToken = randomUUID();
    // 1. 优先原位接管过期租约
    const reclaimed = await this.results.reclaimExpiredLease(
      leaseToken,
      WORKFLOW_LEASE_MS,
      now,
    );
    if (reclaimed) {
      return { run: reclaimed, leaseToken };
    }
    // 2. 再出队 queued 或到期 retry_wait（自动跳过已有活跃 running 的栏目）
    const next = await this.results.claimNextRunnable(
      leaseToken,
      WORKFLOW_LEASE_MS,
      180_000,
      now,
    );
    if (next) {
      return { run: next, leaseToken };
    }
    return null;
  }

  private async executeClaimedFormalRun(
    run: WorkflowResult,
    leaseToken: string,
    nowFn: () => Date = () => new Date(),
  ): Promise<WorkflowResult | null> {
    const runController = new AbortController();
    let leaseLost = false;

    const remainingMs = run.deadlineAt
      ? Math.max(1_000, run.deadlineAt.getTime() - nowFn().getTime())
      : 180_000;
    const deadlineSignal = AbortSignal.timeout(remainingMs);
    const mergedSignal = AbortSignal.any([
      this.shutdownController.signal,
      runController.signal,
      deadlineSignal,
    ]);

    const heartbeatTimer = setInterval(() => {
      void this.results
        .renewLease(run._id, leaseToken, WORKFLOW_LEASE_MS)
        .then((ok) => {
          if (!ok) {
            leaseLost = true;
            runController.abort();
          }
        })
        .catch(() => {
          // 瞬时网络抖动等待下次心跳，租约过期后自然由 fencing 拦截
        });
    }, WORKFLOW_HEARTBEAT_MS);
    heartbeatTimer.unref?.();

    try {
      const [workflow, version] = await Promise.all([
        this.workflows.findById(run.workflowId),
        this.versions.findByWorkflowAndId(run.workflowId, run.releaseId),
      ]);

      if (!workflow || !version) {
        return await this.results.completeRun({
          runId: run._id,
          leaseToken,
          now: nowFn(),
          state: 'failed',
          errorCode: 'release_not_found',
          errorMessage: '执行引用的栏目或不可变版本不存在',
        });
      }

      const execRes = await this.executor.execute({
        workflowId: workflow._id,
        runId: run._id,
        attemptSeq: run.attemptSeq,
        spec: version.spec,
        windowStart: run.windowStart,
        asOf: run.asOf,
        timezone: workflow.timezone,
        dailyLimits: workflow.dailyLimits,
        resumeSnapshotId: run.snapshotId,
        signal: mergedSignal,
        now: nowFn,
      });

      if (leaseLost || this.shutdownController.signal.aborted) {
        return null;
      }

      const finishNow = nowFn();

      // 短暂可恢复故障且剩余时限与重试次数充足时进入 retry_wait
      const canAutoRetry =
        execRes.state === 'failed' &&
        execRes.errorCode !== null &&
        RETRYABLE_ERROR_CODES.has(execRes.errorCode) &&
        run.attemptSeq < WORKFLOW_MAX_AUTO_ATTEMPTS &&
        run.deadlineAt !== null &&
        finishNow.getTime() + WORKFLOW_RETRY_BACKOFF_MS <
          run.deadlineAt.getTime();

      if (canAutoRetry) {
        return await this.results.scheduleRetryWait(
          run._id,
          leaseToken,
          new Date(finishNow.getTime() + WORKFLOW_RETRY_BACKOFF_MS),
          execRes.errorCode ?? 'transient_error',
          execRes.errorMessage ?? '短暂故障等待重试',
          finishNow,
        );
      }

      const isPublicBatchRun =
        execRes.state === 'success' &&
        execRes.outcome === 'edition' &&
        run.cycleId !== null &&
        run.batchId !== null &&
        !run.correctsIssueId;

      const committed = await this.results.completeRun({
        runId: run._id,
        leaseToken,
        now: finishNow,
        state: execRes.state,
        outcome: execRes.outcome,
        coverage: execRes.coverage,
        partialReasons: execRes.partialReasons,
        checkedSourceNames: execRes.checkedSourceNames,
        validItemCount: execRes.validItemCount,
        payload: execRes.payload,
        payloadHash: execRes.payloadHash,
        provenance: execRes.provenance,
        snapshotId: execRes.snapshotId,
        observedThrough: execRes.observedThrough,
        issuedAt: isPublicBatchRun ? finishNow : null,
        lastCheckedAt: finishNow,
        usage: execRes.usage,
        errorCode: execRes.errorCode,
        errorMessage: execRes.errorMessage,
      });

      if (committed) {
        // 持久化成功后再尝试即时补写任务中心审计（失败不回滚正式结果，后续轮询补齐）
        try {
          await this.persistence.backfillPendingAudits(10, finishNow);
        } catch (auditErr) {
          this.logger.warn(
            `工作流 ${run._id} 审计写入暂时失败，将由后台重试补齐: ${
              auditErr instanceof Error ? auditErr.message : String(auditErr)
            }`,
          );
        }
      }

      return committed;
    } catch (error) {
      if (leaseLost || this.shutdownController.signal.aborted) {
        return null;
      }
      return await this.results.completeRun({
        runId: run._id,
        leaseToken,
        now: nowFn(),
        state: 'failed',
        errorCode: 'runner_unexpected_error',
        errorMessage: error instanceof Error ? error.message : String(error),
      });
    } finally {
      clearInterval(heartbeatTimer);
    }
  }

  private async resolvePreviewSpec(
    workflow: Workflow,
    preview: WorkflowPreview,
  ): Promise<WorkflowSpecV1 | null> {
    if (preview.specSnapshot) {
      return preview.specSnapshot;
    }
    if (workflow.draftHash === preview.draftHash) {
      return workflow.draftSpec;
    }
    const matchedVersion = await this.versions.findByWorkflowAndDraftHash(
      workflow._id,
      preview.draftHash,
    );
    return matchedVersion?.spec ?? null;
  }

  private async executeClaimedPreview(
    preview: WorkflowPreview,
    nowFn: () => Date = () => new Date(),
  ): Promise<WorkflowPreview | null> {
    const workflow = await this.workflows.findById(preview.workflowId);
    if (!workflow) {
      return this.previews.completePreview({
        previewId: preview._id,
        state: 'failed',
        errorCode: 'not_found',
        errorMessage: '栏目不存在',
        now: nowFn(),
      });
    }

    const spec = await this.resolvePreviewSpec(workflow, preview);
    if (!spec) {
      return this.previews.completePreview({
        previewId: preview._id,
        state: 'failed',
        errorCode: 'workflow_preview_definition_unavailable',
        errorMessage: '历史试跑缺少定义快照且原草稿已变更，请重新发起试跑',
        now: nowFn(),
      });
    }

    const now = nowFn();
    const trace = new WorkflowPreviewTraceRecorder(nowFn, (update) =>
      this.previews.recordTraceProgress(
        preview._id,
        update.steps,
        update.details,
      ),
    );
    try {
      if (preview.inputMode === 'replay' && preview.sourceSnapshotId) {
        const previousPreview = await this.previews.findLatestSuccessBySnapshot(
          workflow._id,
          preview.sourceSnapshotId,
        );
        const replayRes = await this.executor.replayFromSnapshot({
          workflowId: workflow._id,
          runId: preview._id,
          attemptSeq: 1,
          draftSpec: spec,
          snapshotId: preview.sourceSnapshotId,
          previousPayload:
            previousPreview && previousPreview.payload !== null
              ? previousPreview.payload
              : undefined,
          dailyLimits: workflow.dailyLimits,
          timezone: workflow.timezone,
          signal: this.shutdownController.signal,
          now: nowFn,
          trace,
        });

        if (!replayRes.ok) {
          return await this.previews.completePreview({
            previewId: preview._id,
            state: 'failed',
            nodeTrace: trace.finish(),
            errorCode: replayRes.code,
            errorMessage: replayRes.message,
            now: nowFn(),
          });
        }

        return await this.previews.completePreview({
          previewId: preview._id,
          state: replayRes.execution.state,
          nodeTrace: trace.finish(),
          payload: replayRes.execution.payload,
          provenance: replayRes.execution.provenance,
          diff: replayRes.diff,
          snapshotId: replayRes.execution.snapshotId,
          usage: replayRes.execution.usage,
          usedModel: replayRes.execution.model ?? null,
          errorCode: replayRes.execution.errorCode,
          errorMessage: replayRes.execution.errorMessage,
          now: nowFn(),
        });
      }

      const computed = computeWorkflowWindow(spec.window, now, {
        cronExpression: workflow.cronExpression,
        timezone: workflow.timezone,
      });
      const windowStart = preview.windowStart
        ? new Date(preview.windowStart)
        : computed.windowStart;
      const asOf = preview.asOf ? new Date(preview.asOf) : computed.asOf;

      const execRes = await this.executor.execute({
        workflowId: workflow._id,
        runId: preview._id,
        attemptSeq: 1,
        spec,
        windowStart,
        asOf,
        timezone: workflow.timezone,
        dailyLimits: workflow.dailyLimits,
        saveEvidenceSnapshot: true,
        bypassSearchCache: true,
        signal: this.shutdownController.signal,
        now: nowFn,
        trace,
      });

      return await this.previews.completePreview({
        previewId: preview._id,
        state: execRes.state,
        nodeTrace: trace.finish(),
        payload: execRes.payload,
        provenance: execRes.provenance,
        snapshotId: execRes.snapshotId,
        usage: execRes.usage,
        usedModel: execRes.model ?? null,
        errorCode: execRes.errorCode,
        errorMessage: execRes.errorMessage,
        now: nowFn(),
      });
    } catch (error) {
      return this.previews.completePreview({
        previewId: preview._id,
        state: 'failed',
        nodeTrace: trace.finish(),
        errorCode: 'preview_unexpected_error',
        errorMessage: error instanceof Error ? error.message : String(error),
        now: nowFn(),
      });
    }
  }
}
