import { randomUUID } from 'node:crypto';
import mongoose, { type Connection } from 'mongoose';
import { TaskRunRepository } from '../database/repositories/task-run.repository';
import { WorkflowEvidenceRepository } from '../database/repositories/workflow-evidence.repository';
import { WorkflowPreviewRepository } from '../database/repositories/workflow-preview.repository';
import { WorkflowQuotaUsageRepository } from '../database/repositories/workflow-quota-usage.repository';
import { WorkflowResultRepository } from '../database/repositories/workflow-result.repository';
import { WorkflowVersionRepository } from '../database/repositories/workflow-version.repository';
import { WorkflowRepository } from '../database/repositories/workflow.repository';
import {
  TaskRun,
  TaskRunDocument,
  TaskRunSchema,
} from '../database/schemas/task-run.schema';
import {
  WorkflowEvidence,
  WorkflowEvidenceSchema,
} from '../database/schemas/workflow-evidence.schema';
import {
  WorkflowPreview,
  WorkflowPreviewSchema,
} from '../database/schemas/workflow-preview.schema';
import {
  WorkflowQuotaUsage,
  WorkflowQuotaUsageSchema,
} from '../database/schemas/workflow-quota-usage.schema';
import {
  WorkflowResult,
  WorkflowResultSchema,
} from '../database/schemas/workflow-result.schema';
import {
  WorkflowVersion,
  WorkflowVersionSchema,
} from '../database/schemas/workflow-version.schema';
import { Workflow, WorkflowSchema } from '../database/schemas/workflow.schema';
import { TaskRunsService } from '../task-runs/task-runs.service';
import {
  OFFICIAL_ANNOUNCEMENTS_SPEC,
  OFFICIAL_SAMPLE_PAYLOAD,
  computeWorkflowHashes,
} from './definition';
import { WorkflowRunnerService } from './execution/workflow-runner.service';
import { WorkflowPersistenceService } from './persistence/workflow-persistence.service';
import { WorkflowDispatchScheduler } from './workflow-dispatch.scheduler';

describe('Workflow Stage 4: feature gating', () => {
  it('skips TaskSchedulesService registration when WORKFLOWS_ENABLED=false or ADMIN_MODE=off', () => {
    const register = jest.fn();
    const taskSchedulesStub = { register };

    const offScheduler = new WorkflowDispatchScheduler(
      { enabledFlag: false, adminMode: 'manage', active: false } as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      taskSchedulesStub as never,
    );
    offScheduler.onModuleInit();
    expect(register).not.toHaveBeenCalled();

    const adminOffScheduler = new WorkflowDispatchScheduler(
      { enabledFlag: true, adminMode: 'off', active: false } as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      taskSchedulesStub as never,
    );
    adminOffScheduler.onModuleInit();
    expect(register).not.toHaveBeenCalled();

    const activeScheduler = new WorkflowDispatchScheduler(
      { enabledFlag: true, adminMode: 'read', active: true } as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      taskSchedulesStub as never,
    );
    activeScheduler.onModuleInit();
    expect(register).toHaveBeenCalledTimes(1);
    expect(register.mock.calls[0][0].key).toBe('workflow-dispatch');
  });
});

const testMongoUri = process.env.WORKFLOWS_TEST_MONGO_URI;
const describeMongo = testMongoUri ? describe : describe.skip;

describeMongo(
  'Workflow Stage 4: MongoDB 6.0 dispatch recovery, concurrency & runner loop',
  () => {
    let conn: Connection;
    let workflows: WorkflowRepository;
    let versions: WorkflowVersionRepository;
    let results: WorkflowResultRepository;
    let evidence: WorkflowEvidenceRepository;
    let previews: WorkflowPreviewRepository;
    let quotaUsage: WorkflowQuotaUsageRepository;
    let taskRunRepo: TaskRunRepository;
    let taskRuns: TaskRunsService;
    let persistence: WorkflowPersistenceService;

    beforeAll(async () => {
      conn = await mongoose.createConnection(testMongoUri!).asPromise();
      await conn.dropDatabase();

      workflows = new WorkflowRepository(
        conn.model(Workflow.name, WorkflowSchema),
      );
      versions = new WorkflowVersionRepository(
        conn.model(WorkflowVersion.name, WorkflowVersionSchema),
      );
      results = new WorkflowResultRepository(
        conn.model(WorkflowResult.name, WorkflowResultSchema),
      );
      evidence = new WorkflowEvidenceRepository(
        conn.model(WorkflowEvidence.name, WorkflowEvidenceSchema),
      );
      previews = new WorkflowPreviewRepository(
        conn.model(WorkflowPreview.name, WorkflowPreviewSchema),
      );
      quotaUsage = new WorkflowQuotaUsageRepository(
        conn.model(WorkflowQuotaUsage.name, WorkflowQuotaUsageSchema),
      );
      taskRunRepo = new TaskRunRepository(
        conn.model<TaskRunDocument>(TaskRun.name, TaskRunSchema),
      );
      taskRuns = new TaskRunsService(taskRunRepo);
      persistence = new WorkflowPersistenceService(
        workflows,
        versions,
        results,
        evidence,
        previews,
        quotaUsage,
        taskRuns,
      );

      await persistence.ensureAllIndexes();
      await taskRunRepo.ensureIndexes();
    });

    beforeEach(async () => {
      await Promise.all([
        conn.collection('workflows').deleteMany({}),
        conn.collection('workflow_versions').deleteMany({}),
        conn.collection('workflow_results').deleteMany({}),
        conn.collection('workflow_previews').deleteMany({}),
        conn.collection('task_runs').deleteMany({}),
      ]);
    });

    afterAll(async () => {
      if (conn) {
        await conn.dropDatabase();
        await conn.close();
      }
    });

    function createScheduler(runnerStub?: Partial<WorkflowRunnerService>) {
      const runner = {
        ensureIndexesReady: jest.fn().mockResolvedValue(true),
        notifyWorkAvailable: jest.fn(),
        ...runnerStub,
      };
      return new WorkflowDispatchScheduler(
        {
          enabledFlag: true,
          adminMode: 'manage',
          active: true,
          isRuntimeReady: () => true,
        } as never,
        workflows,
        versions,
        results,
        runner as never,
        taskRuns,
        {
          register: jest.fn(),
          isEnabled: () => true,
        } as never,
      );
    }

    async function createScheduledWorkflow(params: {
      slug: string;
      nextRunAt: Date;
      cronExpression?: string;
      timezone?: string;
    }) {
      const hashes = computeWorkflowHashes(OFFICIAL_ANNOUNCEMENTS_SPEC);
      const wf = await workflows.create({
        id: randomUUID(),
        slug: params.slug,
        name: `栏目-${params.slug}`,
        draftSpec: OFFICIAL_ANNOUNCEMENTS_SPEC,
        draftHash: hashes.draftHash,
        timezone: params.timezone ?? 'Asia/Shanghai',
        updatedBy: 'admin',
      });
      const rel = await persistence.saveReleaseVersion({
        workflowId: wf._id,
        baseRevision: wf.editRevision,
        draftHash: wf.draftHash,
        contractMajor: 1,
        actor: 'admin',
      });
      expect(rel.ok).toBe(true);
      if (!rel.ok) throw new Error('release failed');

      const scheduled = await workflows.updateSchedule({
        workflowId: wf._id,
        baseRevision: rel.editRevision,
        scheduleEnabled: true,
        schedulePlan: { frequency: 'daily', time: '08:30' },
        cronExpression: params.cronExpression ?? '30 8 * * *',
        timezone: params.timezone ?? 'Asia/Shanghai',
        nextRunAt: params.nextRunAt,
        updatedBy: 'admin',
      });
      expect(scheduled.ok).toBe(true);
      if (!scheduled.ok) throw new Error('schedule failed');

      return { workflow: scheduled.workflow, version: rel.version };
    }

    it('deduplicates dual-instance concurrent scans and caps 48h downtime catch-up to latest slot within 24h', async () => {
      // 1. 两个实例同时扫描同一到期槽位 -> 只产生 1 条正式任务
      const dueTime = new Date('2026-12-01T00:30:00.000Z'); // 上海 08:30
      const { workflow: wfA } = await createScheduledWorkflow({
        slug: 'dual-scan-a',
        nextRunAt: dueTime,
      });
      const { workflow: wfB } = await createScheduledWorkflow({
        slug: 'dual-scan-b',
        nextRunAt: dueTime,
      });

      const scheduler1 = createScheduler();
      const scheduler2 = createScheduler();

      await Promise.all([
        scheduler1.dispatchBatch(new Date('2026-12-01T00:30:05.000Z')),
        scheduler2.dispatchBatch(new Date('2026-12-01T00:30:05.000Z')),
      ]);

      const runsA = await results.listByWorkflow({
        workflowId: wfA._id,
        page: 1,
        limit: 10,
      });
      const runsB = await results.listByWorkflow({
        workflowId: wfB._id,
        page: 1,
        limit: 10,
      });
      expect(runsA.total).toBe(1);
      expect(runsB.total).toBe(1);
      expect(runsA.items[0].occurrenceKey).toBe(
        'cron/2026-12-01T00:30:00.000Z',
      );

      // 2. 停机 48+ 小时（12/01 到期，12/03 09:00 上海才恢复）-> 跳过 12/01 与 12/02，只补 12/03 08:30
      const { workflow: wfDown } = await createScheduledWorkflow({
        slug: 'downtime-48h',
        nextRunAt: new Date('2026-12-01T00:30:00.000Z'),
      });
      const recoverNow = new Date('2026-12-03T01:00:00.000Z'); // 上海 12/03 09:00
      const summary = await scheduler1.dispatchBatch(recoverNow);
      expect(summary.skippedDowntimeSlots).toBeGreaterThanOrEqual(2);

      const runsDown = await results.listByWorkflow({
        workflowId: wfDown._id,
        page: 1,
        limit: 10,
      });
      expect(runsDown.total).toBe(1);
      expect(runsDown.items[0].occurrenceKey).toBe(
        'cron/2026-12-03T00:30:00.000Z',
      );

      const updatedWfDown = await workflows.findById(wfDown._id);
      expect(updatedWfDown?.nextRunAt?.toISOString()).toBe(
        '2026-12-04T00:30:00.000Z',
      );
    });

    it('recovers crashed pendingSlot without leaking private reservation or clobbering new scheduleRevision', async () => {
      const dueTime = new Date('2026-12-05T00:30:00.000Z');
      const { workflow: wf, version } = await createScheduledWorkflow({
        slug: 'pending-recovery',
        nextRunAt: dueTime,
      });

      // 模拟写完 pendingSlot 后进程崩溃（此时为私有预留，cycleId=null）
      const slot = {
        scheduledFor: dueTime,
        windowStart: new Date('2026-12-04T00:30:00.000Z'),
        asOf: dueTime,
        releaseId: version._id,
        contractMajor: 1,
        cycleId: null,
        batchId: null,
        nextRunAt: new Date('2026-12-06T00:30:00.000Z'),
        scheduleRevision: wf.scheduleRevision,
        reservedAt: dueTime,
      };
      const reserved = await workflows.reservePendingSlot({
        workflowId: wf._id,
        scheduleRevision: wf.scheduleRevision,
        expectedNextRunAt: dueTime,
        expectedActiveReleaseId: version._id,
        expectedCycleId: null,
        expectedBatchId: null,
        slot,
      });
      expect(reserved?.pendingSlot).not.toBeNull();

      // 崩溃期间管理员把计划改为新时间 12/10 09:00（递增 scheduleRevision）
      const adminNewNextRun = new Date('2026-12-10T01:00:00.000Z');
      const rescheduled = await workflows.updateSchedule({
        workflowId: wf._id,
        baseRevision: wf.editRevision,
        scheduleEnabled: true,
        schedulePlan: { frequency: 'daily', time: '09:00' },
        cronExpression: '0 9 * * *',
        timezone: 'Asia/Shanghai',
        nextRunAt: adminNewNextRun,
        updatedBy: 'admin',
      });
      expect(rescheduled.ok).toBe(true);

      // 重启恢复：投递原 pendingSlot（仍为私有 cycleId=null），清除 pendingSlot 但保留管理员新 nextRunAt
      const scheduler = createScheduler();
      const summary = await scheduler.dispatchBatch(
        new Date('2026-12-05T00:31:00.000Z'),
      );
      expect(summary.recoveredPending).toBe(1);
      expect(summary.enqueued).toBe(1);

      const afterRecover = await workflows.findById(wf._id);
      expect(afterRecover?.pendingSlot).toBeNull();
      expect(afterRecover?.nextRunAt?.toISOString()).toBe(
        adminNewNextRun.toISOString(),
      );

      const list = await results.listByWorkflow({
        workflowId: wf._id,
        page: 1,
        limit: 10,
      });
      expect(list.total).toBe(1);
      expect(list.items[0].cycleId).toBeNull();

      // 幂等重放 deliverPendingSlot 不产生第二份任务
      const replayed = await scheduler.deliverPendingSlot(
        wf._id,
        slot,
        new Date('2026-12-05T00:32:00.000Z'),
      );
      expect(replayed).toBe(false);
      expect(
        (
          await results.listByWorkflow({
            workflowId: wf._id,
            page: 1,
            limit: 10,
          })
        ).total,
      ).toBe(1);
    });

    it('runs formal retry_wait -> success with audit backfill and executes preview queue', async () => {
      // 清空之前用例残留队列，隔离验证 runner 单步消费
      await conn.collection('workflow_results').deleteMany({});
      await conn.collection('workflow_previews').deleteMany({});

      const dueTime = new Date('2026-12-06T00:30:00.000Z');
      const { workflow: wf, version } = await createScheduledWorkflow({
        slug: 'runner-loop-test',
        nextRunAt: dueTime,
      });

      // 第一次执行返回短暂可恢复错误 coverage_incomplete -> 转 retry_wait；第二次成功
      let execCalls = 0;
      const executorStub = {
        execute: jest.fn(() => {
          execCalls += 1;
          if (execCalls === 1) {
            return Promise.resolve({
              state: 'failed' as const,
              outcome: null,
              coverage: null,
              partialReasons: [],
              checkedSourceNames: ['tavily'],
              validItemCount: 0,
              payload: null,
              payloadHash: null,
              provenance: null,
              snapshotId: null,
              observedThrough: null,
              usage: {
                searchCalls: 1,
                articleReads: 0,
                modelCalls: 0,
                durationMs: 20,
              },
              diagnostics: [],
              errorCode: 'coverage_incomplete',
              errorMessage: '上游短暂超时',
            });
          }
          return Promise.resolve({
            state: 'success' as const,
            outcome: 'edition' as const,
            coverage: 'complete' as const,
            partialReasons: [],
            checkedSourceNames: ['tavily', 'tool-official'],
            validItemCount: 1,
            payload: OFFICIAL_SAMPLE_PAYLOAD,
            payloadHash: 'sha-ok',
            provenance: { '/updates/0/product': ['E1'] },
            snapshotId: 'snap-1',
            observedThrough: null,
            usage: {
              searchCalls: 1,
              articleReads: 1,
              modelCalls: 1,
              durationMs: 50,
            },
            diagnostics: [],
            errorCode: null,
            errorMessage: null,
          });
        }),
        replayFromSnapshot: jest.fn(),
      };

      const runner = new WorkflowRunnerService(
        { active: true, isRuntimeReady: () => true } as never,
        workflows,
        versions,
        results,
        previews,
        {
          ensureWorkflowFirstSeenIndex: jest.fn().mockResolvedValue(undefined),
        } as never,
        persistence,
        executorStub as never,
      );

      const runId = randomUUID();
      await results.enqueueIdempotent({
        runId,
        workflowId: wf._id,
        releaseId: version._id,
        contractMajor: 1,
        occurrenceKey: 'manual/retry-wait-demo',
        trigger: 'manual',
        runKind: 'manual',
        actor: 'admin',
        cycleId: null,
        batchId: null,
        windowStart: new Date('2026-12-05T00:30:00.000Z'),
        asOf: dueTime,
        availableAt: dueTime,
      });

      // 第 1 次消费：短暂故障 -> retry_wait（延迟 15 秒）
      const firstPass = await runner.runOnceFormal(dueTime);
      expect(firstPass?.state).toBe('retry_wait');
      expect(firstPass?.attemptSeq).toBe(1);

      // 未到退避时间不会提前消费
      const tooEarly = await runner.runOnceFormal(
        new Date(dueTime.getTime() + 5_000),
      );
      expect(tooEarly).toBeNull();

      // 退避到期后第 2 次消费：成功并自动补写 task_runs 审计
      const secondPass = await runner.runOnceFormal(
        new Date(dueTime.getTime() + 20_000),
      );
      expect(secondPass?.state).toBe('success');
      expect(secondPass?.attemptSeq).toBe(2);

      const audit = await taskRunRepo.findById(runId);
      expect(audit?.taskKey).toBe(`workflow/${wf._id}`);
      expect(audit?.status).toBe('success');
      expect(audit?.summary?.attemptSeq).toBe(2);

      // 私有试跑队列消费验证
      const previewId = randomUUID();
      await previews.enqueueIdempotent({
        previewId,
        workflowId: wf._id,
        requestKey: 'prev-runner-1',
        requestHash: 'req-hash',
        draftHash: wf.draftHash,
        inputMode: 'live',
        createdBy: 'admin',
        now: dueTime,
      });
      const previewDone = await runner.runOncePreview(dueTime);
      expect(previewDone?.state).toBe('success');
      expect(previewDone?.payload).toEqual(OFFICIAL_SAMPLE_PAYLOAD);
    });
  },
);
