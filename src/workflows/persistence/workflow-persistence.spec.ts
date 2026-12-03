import { randomUUID } from 'node:crypto';
import mongoose, { type Connection } from 'mongoose';
import {
  WorkflowEvidenceRepository,
  WorkflowEvidenceTooLargeError,
} from '../../database/repositories/workflow-evidence.repository';
import { WorkflowPreviewRepository } from '../../database/repositories/workflow-preview.repository';
import {
  WorkflowQuotaUsageRepository,
  workflowQuotaUtcWindow,
} from '../../database/repositories/workflow-quota-usage.repository';
import { WorkflowResultRepository } from '../../database/repositories/workflow-result.repository';
import { WorkflowVersionRepository } from '../../database/repositories/workflow-version.repository';
import {
  WorkflowRepository,
  WorkflowSlugConflictError,
} from '../../database/repositories/workflow.repository';
import { TaskRunRepository } from '../../database/repositories/task-run.repository';
import {
  TaskRun,
  TaskRunDocument,
  TaskRunSchema,
} from '../../database/schemas/task-run.schema';
import {
  WorkflowEvidence,
  WorkflowEvidenceSchema,
} from '../../database/schemas/workflow-evidence.schema';
import {
  WorkflowPreview,
  WorkflowPreviewSchema,
} from '../../database/schemas/workflow-preview.schema';
import {
  WorkflowQuotaUsage,
  WorkflowQuotaUsageSchema,
} from '../../database/schemas/workflow-quota-usage.schema';
import {
  WorkflowResult,
  WorkflowResultSchema,
} from '../../database/schemas/workflow-result.schema';
import {
  WorkflowVersion,
  WorkflowVersionSchema,
} from '../../database/schemas/workflow-version.schema';
import {
  Workflow,
  WorkflowSchema,
} from '../../database/schemas/workflow.schema';
import { TaskRunsService } from '../../task-runs/task-runs.service';
import {
  HOT_LIST_DIGEST_ARRAY_SPEC,
  OFFICIAL_ANNOUNCEMENTS_SPEC,
  OFFICIAL_SAMPLE_PAYLOAD,
  compileWorkflowSpec,
  computeWorkflowHashes,
} from '../definition';
import { WorkflowPersistenceService } from './workflow-persistence.service';

function clone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

describe('Workflow Stage 2: schema definitions & offline invariants', () => {
  it('all six workflow schemas disable autoCreate and autoIndex', () => {
    const schemas = [
      WorkflowSchema,
      WorkflowVersionSchema,
      WorkflowResultSchema,
      WorkflowEvidenceSchema,
      WorkflowPreviewSchema,
      WorkflowQuotaUsageSchema,
    ];
    for (const schema of schemas) {
      expect(schema.get('autoCreate')).toBe(false);
      expect(schema.get('autoIndex')).toBe(false);
      expect(schema.get('bufferCommands')).toBe(false);
      expect(schema.get('versionKey')).toBe(false);
    }
  });

  it('computes UTC daily quota window and 14-day TTL cleanly', () => {
    const window = workflowQuotaUtcWindow(new Date('2026-12-02T16:30:00Z'));
    expect(window.dateUtc).toBe('2026-12-02');
    expect(window.resetsAt.toISOString()).toBe('2026-12-03T00:00:00.000Z');
    expect(window.expiresAt.toISOString()).toBe('2026-12-16T00:00:00.000Z');
  });

  it('rejects evidence snapshots larger than 1 MiB before hitting MongoDB', async () => {
    const mockModel = { create: jest.fn() };
    const repo = new WorkflowEvidenceRepository(mockModel as never);

    await expect(
      repo.saveSnapshot({
        snapshotId: randomUUID(),
        workflowId: 'wf-1',
        runId: 'run-1',
        attemptSeq: 1,
        acquisitionHash: 'hash',
        windowStart: new Date('2026-12-01T00:00:00Z'),
        asOf: new Date('2026-12-02T00:00:00Z'),
        coverage: 'complete',
        items: [
          {
            ref: 'E1',
            source: 'tool-official',
            url: 'https://releases.example.org/notes/1',
            canonicalUrl: 'https://releases.example.org/notes/1',
            title: 'oversized',
            excerpt: 'x'.repeat(1_100_000),
            observedAt: '2026-12-02T00:00:00Z',
            publishedAt: '2026-12-01T10:00:00Z',
          },
        ],
      }),
    ).rejects.toThrow(WorkflowEvidenceTooLargeError);
    expect(mockModel.create).not.toHaveBeenCalled();
  });
});

const testMongoUri = process.env.WORKFLOWS_TEST_MONGO_URI;
const describeMongo = testMongoUri ? describe : describe.skip;

describeMongo(
  'Workflow Stage 2: MongoDB 6.0 persistence, concurrency & visibility boundaries',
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

    afterAll(async () => {
      if (conn) {
        await conn.dropDatabase();
        await conn.close();
      }
    });

    async function createSampleWorkflow(
      slug: string,
      spec = OFFICIAL_ANNOUNCEMENTS_SPEC,
    ) {
      const hashes = computeWorkflowHashes(spec);
      return workflows.create({
        id: randomUUID(),
        slug,
        name: `栏目-${slug}`,
        purpose: '跟踪官方更新',
        draftSpec: spec,
        draftHash: hashes.draftHash,
        updatedBy: 'admin',
      });
    }

    async function produceSuccessEdition(params: {
      workflowId: string;
      releaseId: string;
      contractMajor: number;
      occurrenceKey: string;
      asOf: Date;
      cycleId: string | null;
      batchId: string | null;
      issuedAt?: Date | null;
      payload?: unknown;
      payloadHash?: string;
      correctsIssueId?: string | null;
      now?: Date;
    }) {
      const now = params.now ?? params.asOf;
      const runId = randomUUID();
      const enqueued = await results.enqueueIdempotent({
        runId,
        workflowId: params.workflowId,
        releaseId: params.releaseId,
        contractMajor: params.contractMajor,
        occurrenceKey: params.occurrenceKey,
        trigger: 'manual',
        runKind: params.correctsIssueId ? 'correction' : 'manual',
        actor: 'admin',
        cycleId: params.cycleId,
        batchId: params.batchId,
        windowStart: new Date(params.asOf.getTime() - 24 * 3600_000),
        asOf: params.asOf,
        availableAt: now,
        correctsIssueId: params.correctsIssueId ?? null,
      });
      expect(enqueued.ok).toBe(true);

      const leaseToken = randomUUID();
      const claimed = await results.claimNextRunnable(
        leaseToken,
        60_000,
        180_000,
        now,
      );
      expect(claimed?._id).toBe(runId);

      const completed = await results.completeRun({
        runId,
        leaseToken,
        now,
        state: 'success',
        outcome: 'edition',
        coverage: 'complete',
        validItemCount: 1,
        payload: params.payload ?? OFFICIAL_SAMPLE_PAYLOAD,
        payloadHash: params.payloadHash ?? `hash-${runId}`,
        provenance: { '/updates/0/product': ['E1'] },
        issuedAt: params.issuedAt ?? null,
        lastCheckedAt: now,
      });
      expect(completed).not.toBeNull();
      return completed!;
    }

    it('enforces optimistic concurrency on drafts/schedules and allows deleting only unpublished drafts', async () => {
      const wf = await createSampleWorkflow('draft-cas-test');
      await expect(createSampleWorkflow('draft-cas-test')).rejects.toThrow(
        WorkflowSlugConflictError,
      );

      // 并发保存草稿：同 baseRevision 仅一方成功
      const nextSpec = clone(OFFICIAL_ANNOUNCEMENTS_SPEC);
      nextSpec.limits.modelCalls = 1;
      const nextHash = computeWorkflowHashes(nextSpec).draftHash;

      const [r1, r2] = await Promise.all([
        workflows.updateDraft({
          workflowId: wf._id,
          baseRevision: wf.editRevision,
          draftSpec: nextSpec,
          draftHash: nextHash,
          updatedBy: 'admin',
        }),
        workflows.updateDraft({
          workflowId: wf._id,
          baseRevision: wf.editRevision,
          draftSpec: nextSpec,
          draftHash: nextHash,
          updatedBy: 'admin',
        }),
      ]);

      const successes = [r1, r2].filter((r) => r.ok);
      const conflicts = [r1, r2].filter((r) => !r.ok);
      expect(successes).toHaveLength(1);
      expect(conflicts).toHaveLength(1);
      if (!conflicts[0].ok) {
        expect(conflicts[0].reason).toBe('revision_conflict');
        expect(conflicts[0].currentRevision).toBe(2);
      }

      // 改计划递增 scheduleRevision
      const scheduled = await workflows.updateSchedule({
        workflowId: wf._id,
        baseRevision: 2,
        scheduleEnabled: true,
        schedulePlan: {
          frequency: 'weekly',
          daysOfWeek: [1, 2, 3, 4, 5],
          time: '08:30',
        },
        cronExpression: '30 8 * * 1,2,3,4,5',
        timezone: 'Asia/Shanghai',
        nextRunAt: new Date('2026-12-03T00:30:00Z'),
        updatedBy: 'admin',
      });
      expect(scheduled.ok).toBe(true);
      if (scheduled.ok) {
        expect(scheduled.workflow.scheduleRevision).toBe(1);
      }

      // 未曾上线过的私有草稿支持删除并释放 slug
      const deleted = await workflows.deleteUnpublishedDraft(wf._id, 3);
      expect(deleted).toEqual({ ok: true });

      const recreated = await createSampleWorkflow('draft-cas-test');
      expect(recreated.slug).toBe('draft-cas-test');
    });

    it('isolates private history & late tasks on first publish, handles concurrent publish & withdrawal/unpublish', async () => {
      const wf = await createSampleWorkflow('ai-tool-updates');
      const otherWf = await createSampleWorkflow('other-channel');

      const rel = await persistence.saveReleaseVersion({
        workflowId: wf._id,
        baseRevision: wf.editRevision,
        draftHash: wf.draftHash,
        contractMajor: 1,
        actor: 'admin',
      });
      expect(rel.ok).toBe(true);
      if (!rel.ok) return;
      expect(rel.activation).toBe('active');

      // 私下生成 A、B
      const issueA = await produceSuccessEdition({
        workflowId: wf._id,
        releaseId: rel.version._id,
        contractMajor: 1,
        occurrenceKey: 'manual/private-a',
        asOf: new Date('2026-12-01T00:30:00Z'),
        cycleId: null,
        batchId: null,
      });
      const issueB = await produceSuccessEdition({
        workflowId: wf._id,
        releaseId: rel.version._id,
        contractMajor: 1,
        occurrenceKey: 'manual/private-b',
        asOf: new Date('2026-12-02T00:30:00Z'),
        cycleId: null,
        batchId: null,
      });

      // 预留私有任务 C（在上线前入队、上线后才完成）
      const runCId = randomUUID();
      await results.enqueueIdempotent({
        runId: runCId,
        workflowId: wf._id,
        releaseId: rel.version._id,
        contractMajor: 1,
        occurrenceKey: 'manual/private-c',
        trigger: 'manual',
        runKind: 'manual',
        actor: 'admin',
        cycleId: null,
        batchId: null,
        windowStart: new Date('2026-12-02T00:30:00Z'),
        asOf: new Date('2026-12-03T00:30:00Z'),
        availableAt: new Date('2026-12-03T00:30:00Z'),
      });

      // 试跑 ID 不能充当上线首期
      const preview = await previews.enqueueIdempotent({
        previewId: randomUUID(),
        workflowId: wf._id,
        requestKey: 'prev-1',
        requestHash: 'req-1',
        draftHash: wf.draftHash,
        inputMode: 'live',
        createdBy: 'admin',
      });
      expect(preview.ok).toBe(true);
      if (preview.ok) {
        const badPublish = await persistence.publishOrSwitchMajor({
          workflowId: wf._id,
          baseRevision: rel.editRevision,
          releaseId: rel.version._id,
          issueId: preview.preview._id,
          deliveryMode: 'reader_and_api',
          actor: 'admin',
        });
        expect(badPublish.ok).toBe(false);
        if (!badPublish.ok) expect(badPublish.code).toBe('issue_invalid');
      }

      // 两个会话并发选 B 上线：仅一方成功
      const publishTime = new Date('2026-12-02T01:00:00Z');
      const [p1, p2] = await Promise.all([
        persistence.publishOrSwitchMajor({
          workflowId: wf._id,
          baseRevision: rel.editRevision,
          releaseId: rel.version._id,
          issueId: issueB._id,
          deliveryMode: 'reader_and_api',
          actor: 'admin',
          now: publishTime,
        }),
        persistence.publishOrSwitchMajor({
          workflowId: wf._id,
          baseRevision: rel.editRevision,
          releaseId: rel.version._id,
          issueId: issueB._id,
          deliveryMode: 'reader_and_api',
          actor: 'admin',
          now: publishTime,
        }),
      ]);
      const pubOk = [p1, p2].find((item) => item.ok);
      const pubFail = [p1, p2].find((item) => !item.ok);
      expect(pubOk?.ok).toBe(true);
      expect(pubFail?.ok).toBe(false);
      if (!pubOk || !pubOk.ok) return;
      const publishedWf = pubOk.workflow;

      // 上线后才完成的私有任务 C 不能自动公开
      const leaseC = randomUUID();
      const claimedC = await results.claimNextRunnable(
        leaseC,
        60_000,
        180_000,
        new Date('2026-12-03T01:00:00Z'),
      );
      expect(claimedC?._id).toBe(runCId);
      const completedC = await results.completeRun({
        runId: runCId,
        leaseToken: leaseC,
        now: new Date('2026-12-03T01:00:30Z'),
        state: 'success',
        outcome: 'edition',
        coverage: 'complete',
        validItemCount: 1,
        payload: OFFICIAL_SAMPLE_PAYLOAD,
        issuedAt: new Date('2026-12-03T01:00:30Z'),
      });
      expect(completedC).not.toBeNull();

      const latest = await persistence.findLatestPublicEdition(publishedWf, 1);
      expect(latest?._id).toBe(issueB._id);
      // 公开投影不得泄露内部字段
      expect((latest as Record<string, unknown>).provenance).toBeUndefined();
      expect(
        (latest as Record<string, unknown>).withdrawReason,
      ).toBeUndefined();

      const recent = await persistence.listRecentPublicEditions(
        publishedWf,
        1,
        10,
      );
      expect(recent.map((item) => item._id)).toEqual([issueB._id]);
      expect(
        await persistence.findPublicEditionByIssueId(publishedWf, issueA._id),
      ).toBeNull();
      expect(
        await persistence.findPublicEditionByIssueId(publishedWf, runCId),
      ).toBeNull();

      // 跨栏目无法读取该期次
      expect(
        await persistence.findPublicEditionByIssueId(otherWf, issueB._id),
      ).toBeNull();

      // 在当前公开周期批次内正式出刊一期 D
      const activeBatch = publishedWf.publication.batches[0];
      const issueD = await produceSuccessEdition({
        workflowId: wf._id,
        releaseId: rel.version._id,
        contractMajor: 1,
        occurrenceKey: 'cron/2026-12-04T00:30:00.000Z',
        asOf: new Date('2026-12-04T00:30:00Z'),
        cycleId: publishedWf.publication.cycleId,
        batchId: activeBatch.batchId,
        issuedAt: new Date('2026-12-04T00:31:00Z'),
      });
      expect(
        (await persistence.findLatestPublicEdition(publishedWf, 1))?._id,
      ).toBe(issueD._id);

      // 撤回最新一期 D -> 回退到 B，原固定链接不可读
      const w1 = await results.withdrawIssue({
        workflowId: wf._id,
        issueId: issueD._id,
        reason: '摘要误解公告',
        actor: 'admin',
      });
      expect(w1.ok).toBe(true);
      if (w1.ok) expect(w1.alreadyWithdrawn).toBe(false);

      // 重复撤回幂等返回
      const w2 = await results.withdrawIssue({
        workflowId: wf._id,
        issueId: issueD._id,
        reason: '摘要误解公告',
        actor: 'admin',
      });
      expect(w2.ok).toBe(true);
      if (w2.ok) expect(w2.alreadyWithdrawn).toBe(true);

      expect(
        await persistence.findPublicEditionByIssueId(publishedWf, issueD._id),
      ).toBeNull();
      expect(
        (await persistence.findLatestPublicEdition(publishedWf, 1))?._id,
      ).toBe(issueB._id);

      // 已曾上线公开的栏目禁止物理删除
      const delDenied = await workflows.deleteUnpublishedDraft(
        wf._id,
        publishedWf.editRevision,
      );
      expect(delDenied.ok).toBe(false);
      if (!delDenied.ok) expect(delDenied.reason).toBe('already_published');

      // 下架使整个公开周期失效；再次选新首期上线，旧周期历史 B 不会自行恢复
      const unpub = await workflows.unpublish(
        wf._id,
        publishedWf.editRevision,
        'admin',
        new Date('2026-12-05T00:00:00Z'),
      );
      expect(unpub.ok).toBe(true);
      if (!unpub.ok) return;

      expect(
        await persistence.findLatestPublicEdition(unpub.workflow, 1),
      ).toBeNull();
      expect(
        await persistence.findPublicEditionByIssueId(
          unpub.workflow,
          issueB._id,
        ),
      ).toBeNull();

      const issueE = await produceSuccessEdition({
        workflowId: wf._id,
        releaseId: rel.version._id,
        contractMajor: 1,
        occurrenceKey: 'manual/new-cycle-e',
        asOf: new Date('2026-12-06T00:30:00Z'),
        cycleId: null,
        batchId: null,
      });
      const repub = await persistence.publishOrSwitchMajor({
        workflowId: wf._id,
        baseRevision: unpub.workflow.editRevision,
        releaseId: rel.version._id,
        issueId: issueE._id,
        deliveryMode: 'reader_and_api',
        actor: 'admin',
        now: new Date('2026-12-06T01:00:00Z'),
      });
      expect(repub.ok).toBe(true);
      if (!repub.ok) return;

      expect(
        (await persistence.listRecentPublicEditions(repub.workflow, 1, 10)).map(
          (i) => i._id,
        ),
      ).toEqual([issueE._id]);
      expect(
        await persistence.findPublicEditionByIssueId(
          repub.workflow,
          issueB._id,
        ),
      ).toBeNull();
    });

    it('supports cross-major candidate release, freezes old batch against late tasks, and enforces single correction per issue', async () => {
      const wf = await createSampleWorkflow('major-switch-channel');
      const v1 = await persistence.saveReleaseVersion({
        workflowId: wf._id,
        baseRevision: wf.editRevision,
        draftHash: wf.draftHash,
        contractMajor: 1,
        actor: 'admin',
      });
      expect(v1.ok).toBe(true);
      if (!v1.ok) return;

      const v1Issue = await produceSuccessEdition({
        workflowId: wf._id,
        releaseId: v1.version._id,
        contractMajor: 1,
        occurrenceKey: 'manual/v1-first',
        asOf: new Date('2026-12-01T00:30:00Z'),
        cycleId: null,
        batchId: null,
      });

      const pubV1 = await persistence.publishOrSwitchMajor({
        workflowId: wf._id,
        baseRevision: v1.editRevision,
        releaseId: v1.version._id,
        issueId: v1Issue._id,
        deliveryMode: 'reader_and_api',
        actor: 'admin',
        now: new Date('2026-12-01T01:00:00Z'),
      });
      expect(pubV1.ok).toBe(true);
      if (!pubV1.ok) return;

      // 修改字段单位（元 -> 万元）属于语义变更：留在 v1 被拒，升 v2 进入 candidate
      const v2Spec = clone(OFFICIAL_ANNOUNCEMENTS_SPEC);
      v2Spec.output.fieldSemantics!['/updates/*/change'] = { unit: '万元' };
      const v2Hash = computeWorkflowHashes(v2Spec).draftHash;
      const draftUpdated = await workflows.updateDraft({
        workflowId: wf._id,
        baseRevision: pubV1.workflow.editRevision,
        draftSpec: v2Spec,
        draftHash: v2Hash,
        updatedBy: 'admin',
      });
      expect(draftUpdated.ok).toBe(true);
      if (!draftUpdated.ok) return;

      const badSameMajor = await persistence.saveReleaseVersion({
        workflowId: wf._id,
        baseRevision: draftUpdated.workflow.editRevision,
        draftHash: v2Hash,
        contractMajor: 1,
        actor: 'admin',
      });
      expect(badSameMajor.ok).toBe(false);
      if (!badSameMajor.ok) {
        expect(badSameMajor.code).toBe('major_contract_mismatch');
      }

      const v2 = await persistence.saveReleaseVersion({
        workflowId: wf._id,
        baseRevision: draftUpdated.workflow.editRevision,
        draftHash: v2Hash,
        contractMajor: 2,
        actor: 'admin',
      });
      expect(v2.ok).toBe(true);
      if (!v2.ok) return;
      expect(v2.activation).toBe('candidate');

      // 切换前 activeReleaseId 仍指向 v1
      const beforeSwitch = await workflows.findById(wf._id);
      expect(beforeSwitch?.activeReleaseId).toBe(v1.version._id);

      // 生成私有 v2 首期并切换主版本
      const v2Issue = await produceSuccessEdition({
        workflowId: wf._id,
        releaseId: v2.version._id,
        contractMajor: 2,
        occurrenceKey: 'manual/v2-first',
        asOf: new Date('2026-12-02T00:30:00Z'),
        cycleId: null,
        batchId: null,
      });

      const switchTime = new Date('2026-12-02T02:00:00Z');
      const switched = await persistence.publishOrSwitchMajor({
        workflowId: wf._id,
        baseRevision: v2.editRevision,
        releaseId: v2.version._id,
        issueId: v2Issue._id,
        deliveryMode: 'reader_and_api',
        actor: 'admin',
        now: switchTime,
      });
      expect(switched.ok).toBe(true);
      if (!switched.ok) return;

      // 模拟切换前入队的 v1 迟到任务在 switchTime 之后完成 -> 不能进入冻结后的 v1 历史
      const v1Batch = switched.workflow.publication.batches.find(
        (b) => b.major === 1,
      )!;
      expect(v1Batch.closedAt).toEqual(switchTime);

      const lateV1 = await produceSuccessEdition({
        workflowId: wf._id,
        releaseId: v1.version._id,
        contractMajor: 1,
        occurrenceKey: 'cron/v1-late',
        asOf: new Date('2026-12-02T01:59:00Z'),
        cycleId: switched.workflow.publication.cycleId,
        batchId: v1Batch.batchId,
        issuedAt: new Date('2026-12-02T02:05:00Z'),
      });
      expect(
        (
          await persistence.listRecentPublicEditions(switched.workflow, 1, 10)
        ).map((i) => i._id),
      ).toEqual([v1Issue._id]);
      expect(
        await persistence.findPublicEditionByIssueId(
          switched.workflow,
          lateV1._id,
        ),
      ).toBeNull();

      // 验证更正稿唯一性约束：撤回 v2Issue，两份更正并发确认，只有一份成功
      await results.withdrawIssue({
        workflowId: wf._id,
        issueId: v2Issue._id,
        reason: '需更正',
        actor: 'admin',
      });
      const v2Batch = switched.workflow.publication.batches.find(
        (b) => b.major === 2,
      )!;
      const corr1 = await produceSuccessEdition({
        workflowId: wf._id,
        releaseId: v2.version._id,
        contractMajor: 2,
        occurrenceKey: 'correction/c1',
        asOf: v2Issue.asOf,
        cycleId: null,
        batchId: null,
        payloadHash: 'sha-corr-1',
        correctsIssueId: v2Issue._id,
      });
      const corr2 = await produceSuccessEdition({
        workflowId: wf._id,
        releaseId: v2.version._id,
        contractMajor: 2,
        occurrenceKey: 'correction/c2',
        asOf: v2Issue.asOf,
        cycleId: null,
        batchId: null,
        payloadHash: 'sha-corr-2',
        correctsIssueId: v2Issue._id,
      });

      // 确认前更正稿对外不可见
      expect(
        await persistence.findPublicEditionByIssueId(
          switched.workflow,
          corr1._id,
        ),
      ).toBeNull();

      // 错误的 payloadHash 被拒
      const badHashConfirm = await results.confirmCorrection({
        workflowId: wf._id,
        runId: corr1._id,
        correctsIssueId: v2Issue._id,
        payloadHash: 'wrong-hash',
        cycleId: switched.workflow.publication.cycleId!,
        batchId: v2Batch.batchId,
        actor: 'admin',
      });
      expect(badHashConfirm).toEqual({ ok: false, reason: 'payload_mismatch' });

      // 并发确认 corr1 与 corr2：仅一份成功
      const [c1, c2] = await Promise.all([
        results.confirmCorrection({
          workflowId: wf._id,
          runId: corr1._id,
          correctsIssueId: v2Issue._id,
          payloadHash: 'sha-corr-1',
          cycleId: switched.workflow.publication.cycleId!,
          batchId: v2Batch.batchId,
          actor: 'admin',
        }),
        results.confirmCorrection({
          workflowId: wf._id,
          runId: corr2._id,
          correctsIssueId: v2Issue._id,
          payloadHash: 'sha-corr-2',
          cycleId: switched.workflow.publication.cycleId!,
          batchId: v2Batch.batchId,
          actor: 'admin',
        }),
      ]);
      expect([c1, c2].filter((x) => x.ok)).toHaveLength(1);
      expect([c1, c2].filter((x) => !x.ok)).toHaveLength(1);

      // 回滚到 v1 版本产生递增修订并记录 restoredFromReleaseId，进入 candidate
      const rolled = await persistence.rollbackVersion({
        workflowId: wf._id,
        baseRevision: switched.workflow.editRevision,
        targetReleaseId: v1.version._id,
        actor: 'admin',
      });
      expect(rolled.ok).toBe(true);
      if (rolled.ok) {
        expect(rolled.activation).toBe('candidate');
        expect(rolled.version.restoredFromReleaseId).toBe(v1.version._id);
        expect(rolled.version.releaseNo).toBe(3);
      }
    });

    it('handles multi-workflow lease claiming with E11000 skip, stale lease fencing, retry, quota buckets, and audit backfill', async () => {
      const wf1 = await createSampleWorkflow(
        'lease-wf-1',
        HOT_LIST_DIGEST_ARRAY_SPEC,
      );
      const wf2 = await createSampleWorkflow(
        'lease-wf-2',
        HOT_LIST_DIGEST_ARRAY_SPEC,
      );

      const t0 = new Date('2026-12-02T08:00:00Z');
      // 幂等入队 + 参数冲突检测
      const run1A = randomUUID();
      const firstEnqueue = await results.enqueueIdempotent({
        runId: run1A,
        workflowId: wf1._id,
        releaseId: 'rel-1',
        contractMajor: 1,
        occurrenceKey: 'manual/key-same',
        requestHash: 'req-a',
        trigger: 'manual',
        runKind: 'manual',
        actor: 'admin',
        cycleId: null,
        batchId: null,
        windowStart: new Date('2026-12-01T08:00:00Z'),
        asOf: t0,
        availableAt: t0,
      });
      expect(firstEnqueue.ok && firstEnqueue.created).toBe(true);

      const replaySame = await results.enqueueIdempotent({
        runId: randomUUID(),
        workflowId: wf1._id,
        releaseId: 'rel-1',
        contractMajor: 1,
        occurrenceKey: 'manual/key-same',
        requestHash: 'req-a',
        trigger: 'manual',
        runKind: 'manual',
        actor: 'admin',
        cycleId: null,
        batchId: null,
        windowStart: new Date('2026-12-01T08:00:00Z'),
        asOf: t0,
        availableAt: t0,
      });
      expect(
        replaySame.ok && !replaySame.created && replaySame.result._id === run1A,
      ).toBe(true);

      const replayConflict = await results.enqueueIdempotent({
        runId: randomUUID(),
        workflowId: wf1._id,
        releaseId: 'rel-1',
        contractMajor: 1,
        occurrenceKey: 'manual/key-same',
        requestHash: 'req-different',
        trigger: 'manual',
        runKind: 'manual',
        actor: 'admin',
        cycleId: null,
        batchId: null,
        windowStart: new Date('2026-12-01T08:00:00Z'),
        asOf: t0,
        availableAt: t0,
      });
      expect(replayConflict).toEqual({
        ok: false,
        reason: 'idempotency_conflict',
        existingRunId: run1A,
      });

      // 给 wf1 再排第二条任务，同时给 wf2 排一条任务
      const run1B = randomUUID();
      await results.enqueueIdempotent({
        runId: run1B,
        workflowId: wf1._id,
        releaseId: 'rel-1',
        contractMajor: 1,
        occurrenceKey: 'manual/key-1b',
        trigger: 'manual',
        runKind: 'manual',
        actor: 'admin',
        cycleId: null,
        batchId: null,
        windowStart: new Date('2026-12-01T08:00:00Z'),
        asOf: t0,
        availableAt: new Date(t0.getTime() + 1_000),
      });
      const run2A = randomUUID();
      await results.enqueueIdempotent({
        runId: run2A,
        workflowId: wf2._id,
        releaseId: 'rel-2',
        contractMajor: 1,
        occurrenceKey: 'manual/key-2a',
        trigger: 'manual',
        runKind: 'manual',
        actor: 'admin',
        cycleId: null,
        batchId: null,
        windowStart: new Date('2026-12-01T08:00:00Z'),
        asOf: t0,
        availableAt: new Date(t0.getTime() + 2_000),
      });

      // Worker 1 抢占 run1A；Worker 2 遇到 run1B 触发 wf1 running E11000 跳过并抢占 run2A
      const token1 = randomUUID();
      const token2 = randomUUID();
      const claimed1 = await results.claimNextRunnable(
        token1,
        60_000,
        180_000,
        new Date(t0.getTime() + 5_000),
      );
      expect(claimed1?._id).toBe(run1A);

      const claimed2 = await results.claimNextRunnable(
        token2,
        60_000,
        180_000,
        new Date(t0.getTime() + 5_000),
      );
      expect(claimed2?._id).toBe(run2A);

      // Worker 2 正常在租约内完成 run2A
      const completed2 = await results.completeRun({
        runId: run2A,
        leaseToken: token2,
        now: new Date(t0.getTime() + 10_000),
        state: 'success',
        outcome: 'edition',
        payload: [],
      });
      expect(completed2?.state).toBe('success');

      // 模拟 Worker 1 租约过期，Worker 3 接管；旧 token1 续租与提交均被栅栏拒绝
      const afterExpire = new Date(t0.getTime() + 70_000);
      const token3 = randomUUID();
      const reclaimed = await results.reclaimExpiredLease(
        token3,
        60_000,
        afterExpire,
      );
      expect(reclaimed?._id).toBe(run1A);
      expect(reclaimed?.attemptSeq).toBe(2);

      expect(await results.renewLease(run1A, token1, 60_000, afterExpire)).toBe(
        false,
      );
      expect(
        await results.completeRun({
          runId: run1A,
          leaseToken: token1,
          now: afterExpire,
          state: 'success',
          outcome: 'edition',
          payload: [],
        }),
      ).toBeNull();

      // Worker 3 将 run1A 记为失败，然后补写审计（attemptSeq=2）
      const failedRun = await results.completeRun({
        runId: run1A,
        leaseToken: token3,
        now: afterExpire,
        state: 'failed',
        errorCode: 'upstream_timeout',
        errorMessage: '搜索超时',
      });
      expect(failedRun?.state).toBe('failed');
      expect(failedRun?.auditPendingAttemptSeq).toBe(2);

      const backfill1 = await persistence.backfillPendingAudits(
        50,
        afterExpire,
      );
      expect(backfill1.written).toBeGreaterThanOrEqual(2);
      const auditDoc = await taskRunRepo.findById(run1A);
      expect(auditDoc?.taskKey).toBe(`workflow/${wf1._id}`);
      expect(auditDoc?.status).toBe('failed');
      expect(auditDoc?.summary?.attemptSeq).toBe(2);

      // 迟到的 attemptSeq=1 旧审计补写不得覆盖 attemptSeq=2
      const staleAudit = await taskRuns.recordWorkflowTerminalAudit(
        {
          id: run1A,
          taskKey: `workflow/${wf1._id}`,
          trigger: 'manual',
          status: 'success',
          startedAt: t0,
          finishedAt: t0,
          durationMs: 100,
          attemptSeq: 1,
          summary: { workflowName: wf1.name },
        },
        afterExpire,
      );
      expect(staleAudit).toBe('stale_skipped');
      expect((await taskRunRepo.findById(run1A))?.status).toBe('failed');

      // 管理员重试失败原期 run1A（同 retryKey 重复点击幂等）
      const retryRes = await results.retryFailedRun({
        workflowId: wf1._id,
        runId: run1A,
        expectedAttempt: 2,
        retryKey: 'retry-req-1',
        actor: 'admin',
        now: new Date(afterExpire.getTime() + 1_000),
      });
      expect(retryRes.ok && !retryRes.idempotentReplay).toBe(true);

      const retryDup = await results.retryFailedRun({
        workflowId: wf1._id,
        runId: run1A,
        expectedAttempt: 2,
        retryKey: 'retry-req-1',
        actor: 'admin',
        now: new Date(afterExpire.getTime() + 2_000),
      });
      expect(retryDup.ok && retryDup.idempotentReplay).toBe(true);

      // 验证分桶日额度账本：原子不超限、同回执幂等重入、幂等释放、跨日切分桶
      const day1 = new Date('2026-12-02T23:55:00Z');
      const q1 = await quotaUsage.reserve({
        workflowId: wf1._id,
        kind: 'model',
        limit: 2,
        receiptKey: `${run1A}:2:1`,
        now: day1,
      });
      expect(q1.ok && !q1.idempotentReplay && q1.used === 1).toBe(true);

      // 同回执重入不双扣
      const q1Replay = await quotaUsage.reserve({
        workflowId: wf1._id,
        kind: 'model',
        limit: 2,
        receiptKey: `${run1A}:2:1`,
        now: day1,
      });
      expect(
        q1Replay.ok && q1Replay.idempotentReplay && q1Replay.used === 1,
      ).toBe(true);

      const q2 = await quotaUsage.reserve({
        workflowId: wf1._id,
        kind: 'model',
        limit: 2,
        receiptKey: `${run1A}:2:2`,
        now: day1,
      });
      expect(q2.ok && q2.used === 2).toBe(true);

      const q3 = await quotaUsage.reserve({
        workflowId: wf1._id,
        kind: 'model',
        limit: 2,
        receiptKey: `${run1A}:2:3`,
        now: day1,
      });
      expect(q3.ok).toBe(false);
      if (!q3.ok) expect(q3.reason).toBe('quota_exceeded');

      // 明确未发出时幂等释放一次，再次释放无效
      expect(
        await quotaUsage.release({
          workflowId: wf1._id,
          kind: 'model',
          dateUtc: '2026-12-02',
          receiptKey: `${run1A}:2:2`,
        }),
      ).toBe(true);
      expect(
        await quotaUsage.release({
          workflowId: wf1._id,
          kind: 'model',
          dateUtc: '2026-12-02',
          receiptKey: `${run1A}:2:2`,
        }),
      ).toBe(false);

      // 跨 UTC 零点自动切新分桶
      const day2 = new Date('2026-12-03T00:01:00Z');
      const qNextDay = await quotaUsage.reserve({
        workflowId: wf1._id,
        kind: 'model',
        limit: 2,
        receiptKey: `${run1A}:3:1`,
        now: day2,
      });
      expect(
        qNextDay.ok && qNextDay.dateUtc === '2026-12-03' && qNextDay.used === 1,
      ).toBe(true);
    });

    it('supports T2 editorDraft/editorLayout CAS on legacy documents without editor fields and preserves updatedAt on layout save', async () => {
      const wfId = randomUUID();
      const compiled = compileWorkflowSpec(HOT_LIST_DIGEST_ARRAY_SPEC, {
        deliveryMode: 'api_only',
      });
      if (!compiled.ok) throw new Error('expected valid template');

      const legacyUpdatedAt = new Date('2026-11-30T12:00:00.000Z');
      // 直接写入一条缺失 editorRevision / layoutRevision / editorDraft 字段的存量 Mongo 文档
      await conn.collection('workflows').insertOne({
        _id: wfId as never,
        slug: `legacy-canvas-${wfId.slice(0, 8)}`,
        name: '存量画布测试',
        purpose: '',
        maintenanceNote: '',
        draftSpec: compiled.compiled.spec,
        draftHash: compiled.compiled.hashes.draftHash,
        editRevision: 1,
        scheduleRevision: 0,
        latestReleaseId: null,
        activeReleaseId: null,
        everPublished: false,
        archivedAt: null,
        scheduleEnabled: false,
        schedulePlan: null,
        cronExpression: null,
        timezone: 'Asia/Shanghai',
        nextRunAt: null,
        pendingSlot: null,
        dailyLimits: { searchCalls: 20, articleReads: 40, modelCalls: 10 },
        publication: {
          visible: false,
          cycleId: null,
          deliveryMode: null,
          activeMajor: null,
          batches: [],
        },
        majorContracts: {},
        updatedBy: 'admin',
        createdAt: legacyUpdatedAt,
        updatedAt: legacyUpdatedAt,
      });

      // 1. 老文档缺失修订号时，首次 saveEditorLayout（0 + 0）原子成功且不改变业务 updatedAt
      const layoutSaved = await workflows.saveEditorLayout({
        workflowId: wfId,
        baseEditorRevision: 0,
        baseLayoutRevision: 0,
        editorLayout: {
          formatVersion: 1,
          nodes: { hot: { x: 10, y: 20 }, __output__: { x: 400, y: 20 } },
        },
        now: new Date('2026-12-03T10:00:00.000Z'),
      });
      expect(layoutSaved.ok).toBe(true);
      if (layoutSaved.ok) {
        expect(layoutSaved.workflow.layoutRevision).toBe(1);
        expect(layoutSaved.workflow.updatedAt).toEqual(legacyUpdatedAt);
      }

      // 2. 首次 saveEditorDraft 兼容缺失 editorRevision=0 并进入 pending 态
      const pendingDraft = {
        ...JSON.parse(JSON.stringify(compiled.compiled.spec)),
        output: {
          ...JSON.parse(JSON.stringify(compiled.compiled.spec.output)),
          rows: null,
        },
      };
      const draftSaved = await workflows.saveEditorDraft({
        workflowId: wfId,
        baseRevision: 1,
        baseEditorRevision: 0,
        mode: 'pending',
        editorDraft: pendingDraft,
        editorBaseDraftHash: compiled.compiled.hashes.draftHash,
        updatedBy: 'admin',
      });
      expect(draftSaved.ok).toBe(true);
      if (draftSaved.ok) {
        expect(draftSaved.workflow.editorRevision).toBe(1);
      }

      // 3. pending 态下 commitReleaseHead 被仓储原子条件拦截返回 editor_draft_pending
      const blockedCommit = await workflows.commitReleaseHead({
        workflowId: wfId,
        baseRevision: 1,
        expectedLatestReleaseId: null,
        releaseId: randomUUID(),
        activateImmediately: true,
        updatedBy: 'admin',
      });
      expect(blockedCommit).toMatchObject({
        ok: false,
        reason: 'editor_draft_pending',
      });
    });
  },
);
