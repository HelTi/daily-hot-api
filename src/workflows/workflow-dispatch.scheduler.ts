import {
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { WorkflowResultRepository } from '../database/repositories/workflow-result.repository';
import { WorkflowVersionRepository } from '../database/repositories/workflow-version.repository';
import { WorkflowRepository } from '../database/repositories/workflow.repository';
import type {
  Workflow,
  WorkflowPendingSlot,
} from '../database/schemas/workflow.schema';
import { WORKFLOW_DISPATCH_TASK_KEY } from '../task-runs/task.registry';
import {
  FinishTaskRunOptions,
  TaskRunsService,
} from '../task-runs/task-runs.service';
import { computeNextRunAt } from '../task-schedules/cron-next-run';
import { TaskSchedulesService } from '../task-schedules/task-schedules.service';
import { computeWorkflowWindow } from './execution/window';
import { WorkflowRunnerService } from './execution/workflow-runner.service';
import { WorkflowsConfigService } from './workflows.config';

const DEFAULT_DISPATCH_CRON = '* * * * *';
const DEFAULT_DISPATCH_TIMEZONE = 'Asia/Shanghai';
const MAX_CATCHUP_WINDOW_MS = 24 * 60 * 60_000;
const MAX_DISPATCH_BATCH = 50;

export interface DispatchBatchSummary {
  recoveredPending: number;
  reserved: number;
  enqueued: number;
  skippedDowntimeSlots: number;
  errors: number;
}

/**
 * 系统调度器 `workflow-dispatch`：
 * - 通过 `TaskSchedulesService` 登记，默认每分钟扫描一次；
 * - 严格执行两阶段预留（`pendingSlot`）+ 幂等入队（`cron/<ISO>`）+ 条件推进游标；
 * - 进程崩溃重启或停机超过 24 小时后，只补最近 24 小时内最后一个到期时刻并记录略过档数；
 * - 释放系统锁后立即唤醒 `WorkflowRunnerService` 消费队列。
 */
@Injectable()
export class WorkflowDispatchScheduler
  implements OnModuleInit, OnModuleDestroy
{
  private readonly logger = new Logger(WorkflowDispatchScheduler.name);
  private destroyed = false;

  constructor(
    private readonly config: WorkflowsConfigService,
    private readonly workflows: WorkflowRepository,
    private readonly versions: WorkflowVersionRepository,
    private readonly results: WorkflowResultRepository,
    private readonly runner: WorkflowRunnerService,
    private readonly taskRuns: TaskRunsService,
    private readonly taskSchedules: TaskSchedulesService,
  ) {}

  get enabled(): boolean {
    return this.config.active;
  }

  onModuleInit(): void {
    if (this.config.enabledFlag && this.config.adminMode === 'off') {
      this.logger.warn(
        'WORKFLOWS_ENABLED=true 但当前 ADMIN_MODE=off：工作流依赖 MongoDB 与运行时设置，已跳过注册调度、索引与公开入口（请切换为 ADMIN_MODE=read 或 manage）',
      );
      return;
    }

    if (!this.config.active) return;

    this.taskSchedules.register({
      key: WORKFLOW_DISPATCH_TASK_KEY,
      jobName: WORKFLOW_DISPATCH_TASK_KEY,
      baseline: {
        enabled: true,
        cronExpression: DEFAULT_DISPATCH_CRON,
        timezone: DEFAULT_DISPATCH_TIMEZONE,
      },
      run: () => this.runScheduled(),
      available: () => this.canDispatch(),
    });
  }

  onModuleDestroy(): void {
    this.destroyed = true;
  }

  private canDispatch(): boolean {
    return (
      !this.destroyed && this.config.active && this.config.isRuntimeReady()
    );
  }

  async runScheduled(): Promise<void> {
    if (
      !this.taskSchedules.isEnabled(WORKFLOW_DISPATCH_TASK_KEY) ||
      !this.canDispatch()
    ) {
      return;
    }

    const ready = await this.runner.ensureIndexesReady();
    if (!ready) return;

    try {
      const run = await this.taskRuns.startRun({
        taskKey: WORKFLOW_DISPATCH_TASK_KEY,
        trigger: 'cron',
        actor: 'scheduler',
      });
      if (!run) {
        this.logger.warn('工作流调度扫描已在执行，跳过本轮');
        return;
      }

      const outcome = await this.execute(new Date());
      await this.taskRuns.finishRun(run, outcome);
    } catch (error) {
      this.logger.warn(
        `工作流调度扫描异常: ${
          error instanceof Error ? error.message : String(error)
        }`,
      );
    }
  }

  /** 任务中心手动触发与 Cron 扫描共用同一入口。 */
  async execute(now: Date = new Date()): Promise<FinishTaskRunOptions> {
    try {
      await this.runner.ensureIndexesReady();
      const summary = await this.dispatchBatch(now);
      if (summary.enqueued > 0 || summary.recoveredPending > 0) {
        this.runner.notifyWorkAvailable();
      }
      return {
        status:
          summary.errors > 0 &&
          summary.enqueued === 0 &&
          summary.recoveredPending === 0
            ? 'failed'
            : 'success',
        summary: summary as unknown as Record<string, unknown>,
        ...(summary.errors > 0 &&
        summary.enqueued === 0 &&
        summary.recoveredPending === 0
          ? { error: '工作流调度投递失败' }
          : {}),
      };
    } catch (error) {
      return {
        status: 'failed',
        error: error instanceof Error ? error.message : String(error),
      };
    }
  }

  /**
   * 一次完整的两阶段调度扫描（支持直接注入固定时钟 `now` 供确定性单测）：
   * 1. 先恢复所有已有 `pendingSlot`（保证中断不丢槽位，也不改写其已固定的版本/批次）；
   * 2. 再扫描到期栏目：处理 24 小时停机截断、计算窗口、原子预留 `pendingSlot`、幂等入队并推进游标。
   */
  async dispatchBatch(now: Date = new Date()): Promise<DispatchBatchSummary> {
    const summary: DispatchBatchSummary = {
      recoveredPending: 0,
      reserved: 0,
      enqueued: 0,
      skippedDowntimeSlots: 0,
      errors: 0,
    };

    // 第一步：恢复已写 pendingSlot 但尚未确认投递的预留
    const withPending =
      await this.workflows.findWithPendingSlots(MAX_DISPATCH_BATCH);
    for (const wf of withPending) {
      if (!wf.pendingSlot) continue;
      try {
        const didEnqueue = await this.deliverPendingSlot(
          wf._id,
          wf.pendingSlot,
          now,
        );
        summary.recoveredPending += 1;
        if (didEnqueue) summary.enqueued += 1;
      } catch (error) {
        summary.errors += 1;
        this.logger.warn(
          `恢复工作流 ${wf._id} 的 pendingSlot 失败: ${
            error instanceof Error ? error.message : String(error)
          }`,
        );
      }
    }

    // 第二步：扫描新的到期工作流
    const dueWorkflows = await this.workflows.findDueForDispatch(
      now,
      MAX_DISPATCH_BATCH,
    );
    for (const wf of dueWorkflows) {
      try {
        await this.reserveAndDeliverDue(wf, now, summary);
      } catch (error) {
        summary.errors += 1;
        this.logger.warn(
          `投递工作流 ${wf._id} 到期任务失败: ${
            error instanceof Error ? error.message : String(error)
          }`,
        );
      }
    }

    return summary;
  }

  private async reserveAndDeliverDue(
    wf: Workflow,
    now: Date,
    summary: DispatchBatchSummary,
  ): Promise<void> {
    if (!wf.activeReleaseId || !wf.cronExpression || !wf.nextRunAt) return;

    const version = await this.versions.findByWorkflowAndId(
      wf._id,
      wf.activeReleaseId,
    );
    if (!version) return;

    // 计算本次应执行的槽位（全服务停机超过 24 小时时只补最近 24 小时内最后一个到期时刻）
    const { scheduledFor, skippedCount, nextRunAt } =
      this.resolveSlotWithDowntimeCap(
        wf.cronExpression,
        wf.timezone,
        wf.nextRunAt,
        now,
      );
    summary.skippedDowntimeSlots += skippedCount;

    const computedWindow = computeWorkflowWindow(
      version.spec.window,
      scheduledFor,
      {
        cronExpression: wf.cronExpression,
        timezone: wf.timezone,
      },
    );

    // 若栏目当前公开且活跃主版本与执行版本一致，则绑定当前公开周期与未关闭批次；否则为私有执行（null）
    const activeBatch =
      wf.publication.visible &&
      wf.publication.cycleId &&
      wf.publication.activeMajor === version.contractMajor
        ? wf.publication.batches.find(
            (b) => b.major === version.contractMajor && b.closedAt === null,
          )
        : undefined;

    const slot: WorkflowPendingSlot = {
      scheduledFor,
      windowStart: computedWindow.windowStart,
      asOf: computedWindow.asOf,
      releaseId: version._id,
      contractMajor: version.contractMajor,
      cycleId: activeBatch ? wf.publication.cycleId : null,
      batchId: activeBatch ? activeBatch.batchId : null,
      nextRunAt,
      scheduleRevision: wf.scheduleRevision,
      reservedAt: now,
    };

    const reservedWf = await this.workflows.reservePendingSlot({
      workflowId: wf._id,
      scheduleRevision: wf.scheduleRevision,
      expectedNextRunAt: wf.nextRunAt,
      expectedActiveReleaseId: wf.activeReleaseId,
      expectedCycleId: wf.publication.cycleId,
      expectedBatchId: activeBatch?.batchId ?? null,
      slot,
    });

    if (!reservedWf) return; // 已被并发实例预留或配置刚变更
    summary.reserved += 1;

    const didEnqueue = await this.deliverPendingSlot(wf._id, slot, now);
    if (didEnqueue) summary.enqueued += 1;
  }

  /**
   * 仅执行第 1 阶段（用于故障恢复测试模拟“写完 pendingSlot 后崩溃”）。
   */
  async deliverPendingSlot(
    workflowId: string,
    slot: WorkflowPendingSlot,
    now: Date = new Date(),
  ): Promise<boolean> {
    const occurrenceKey = `cron/${slot.scheduledFor.toISOString()}`;
    const enqueued = await this.results.enqueueIdempotent({
      runId: randomUUID(),
      workflowId,
      releaseId: slot.releaseId,
      contractMajor: slot.contractMajor,
      occurrenceKey,
      trigger: 'cron',
      runKind: 'scheduled',
      actor: 'scheduler',
      cycleId: slot.cycleId,
      batchId: slot.batchId,
      windowStart: slot.windowStart,
      asOf: slot.asOf,
      availableAt: now,
    });

    if (!enqueued.ok) {
      throw new Error(`定时任务幂等入队异常: ${enqueued.reason}`);
    }

    await this.workflows.clearPendingSlotAndAdvance(workflowId, slot);
    return enqueued.created;
  }

  /**
   * 计算到期槽位并应用 24 小时停机截断：
   * - 正常运行时 `nextRunAt <= now` 直接作为 `scheduledFor`，算下一未来时刻；
   * - 若停机很久（`nextRunAt` 距 `now` 超过 24 小时或中间错过多档），向前推进到
   *   `<= now` 的最后一个到期时刻（在 `(now - 24h, now]` 内），统计略过的历史档数。
   */
  private resolveSlotWithDowntimeCap(
    cronExpression: string,
    timezone: string,
    initialDue: Date,
    now: Date,
  ): { scheduledFor: Date; skippedCount: number; nextRunAt: Date | null } {
    const nowMs = now.getTime();
    const floorMs = nowMs - MAX_CATCHUP_WINDOW_MS;

    let currentSlot = initialDue;
    let skippedCount = 0;

    // 向前推进，找出所有 <= now 的到期槽位，仅保留最后一个
    for (let i = 0; i < 500; i += 1) {
      const nextIso = computeNextRunAt(
        cronExpression,
        timezone,
        new Date(currentSlot.getTime() + 1_000),
      );
      if (!nextIso) break;
      const nextDate = new Date(nextIso);
      if (nextDate.getTime() > nowMs) {
        // 如果连唯一到期档都早于 24 小时之前，仍然只补这最后一档或推进到未来
        return {
          scheduledFor: currentSlot,
          skippedCount,
          nextRunAt: nextDate,
        };
      }
      // 存在更新的 <= now 槽位：若更旧槽位落在 24h 窗口之外（或被更新槽位替代），计为略过
      if (currentSlot.getTime() < floorMs || nextDate.getTime() <= nowMs) {
        skippedCount += 1;
      }
      currentSlot = nextDate;
    }

    const futureIso = computeNextRunAt(
      cronExpression,
      timezone,
      new Date(nowMs + 1_000),
    );
    return {
      scheduledFor: currentSlot,
      skippedCount,
      nextRunAt: futureIso ? new Date(futureIso) : null,
    };
  }
}
