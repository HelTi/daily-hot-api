import { ConflictException } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { AdminWorkflowsService } from '../../admin/workflows/admin-workflows.service';
import type { WorkflowEvidence } from '../../database/schemas/workflow-evidence.schema';
import type { WorkflowPreview } from '../../database/schemas/workflow-preview.schema';
import type { WorkflowResult } from '../../database/schemas/workflow-result.schema';
import type { WorkflowVersion } from '../../database/schemas/workflow-version.schema';
import type { Workflow } from '../../database/schemas/workflow.schema';
import {
  HOT_LIST_DIGEST_ARRAY_SPEC,
  OFFICIAL_ANNOUNCEMENTS_SPEC,
  OFFICIAL_SAMPLE_PAYLOAD,
  compileWorkflowSpec,
  computeWorkflowHashes,
  sha256Canonical,
} from '../definition';
import type { WorkflowSpecV1 } from '../workflow.types';
import { WorkflowRunnerService } from './workflow-runner.service';

function clone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

function createInMemoryHarness() {
  const workflowsMap = new Map<string, Workflow>();
  const versionsMap = new Map<string, WorkflowVersion>();
  const previewsMap = new Map<string, WorkflowPreview>();
  const resultsMap = new Map<string, WorkflowResult>();
  const evidenceMap = new Map<string, WorkflowEvidence>();

  const workflowsRepo = {
    findById: jest.fn((id: string) =>
      Promise.resolve(workflowsMap.get(id) ?? null),
    ),
  };

  const versionsRepo = {
    findById: jest.fn((id: string) =>
      Promise.resolve(versionsMap.get(id) ?? null),
    ),
    findByWorkflowAndId: jest.fn((wfId: string, id: string) => {
      const v = versionsMap.get(id);
      return Promise.resolve(v && v.workflowId === wfId ? v : null);
    }),
    findByWorkflowAndDraftHash: jest.fn((wfId: string, draftHash: string) => {
      const matched = [...versionsMap.values()]
        .filter((v) => v.workflowId === wfId && v.draftHash === draftHash)
        .sort((a, b) => b.releaseNo - a.releaseNo);
      return Promise.resolve(matched[0] ?? null);
    }),
    listByWorkflow: jest.fn((wfId: string) =>
      Promise.resolve(
        [...versionsMap.values()]
          .filter((v) => v.workflowId === wfId)
          .sort((a, b) => b.releaseNo - a.releaseNo),
      ),
    ),
  };

  const previewsRepo = {
    findByWorkflowAndRequestKey: jest.fn((wfId: string, requestKey: string) => {
      const found = [...previewsMap.values()].find(
        (p) => p.workflowId === wfId && p.requestKey === requestKey,
      );
      return Promise.resolve(found ?? null);
    }),
    findByWorkflowAndId: jest.fn((wfId: string, previewId: string) => {
      const p = previewsMap.get(previewId);
      return Promise.resolve(p && p.workflowId === wfId ? p : null);
    }),
    findLatestByWorkflow: jest.fn((wfId: string) => {
      const list = [...previewsMap.values()]
        .filter((p) => p.workflowId === wfId)
        .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
      return Promise.resolve(list[0] ?? null);
    }),
    findLatestSuccessBySnapshot: jest.fn((wfId: string, snapshotId: string) => {
      const list = [...previewsMap.values()]
        .filter(
          (p) =>
            p.workflowId === wfId &&
            p.state === 'success' &&
            p.snapshotId === snapshotId,
        )
        .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
      return Promise.resolve(list[0] ?? null);
    }),
    enqueueIdempotent: jest.fn(
      (input: {
        previewId: string;
        workflowId: string;
        requestKey: string;
        requestHash: string;
        draftHash: string;
        inputMode: 'live' | 'replay';
        sourceSnapshotId?: string | null;
        specSnapshotVersion?: number | null;
        specSnapshot?: WorkflowSpecV1 | null;
        windowStart?: Date | null;
        asOf?: Date | null;
        createdBy: string;
        now?: Date;
      }) => {
        const existing = [...previewsMap.values()].find(
          (p) =>
            p.workflowId === input.workflowId &&
            p.requestKey === input.requestKey,
        );
        if (existing) {
          if (existing.requestHash !== input.requestHash) {
            return Promise.resolve({
              ok: false as const,
              reason: 'idempotency_conflict' as const,
              existingPreviewId: existing._id,
            });
          }
          return Promise.resolve({
            ok: true as const,
            created: false,
            preview: existing,
          });
        }
        const now = input.now ?? new Date();
        const doc: WorkflowPreview = {
          _id: input.previewId,
          workflowId: input.workflowId,
          requestKey: input.requestKey,
          requestHash: input.requestHash,
          draftHash: input.draftHash,
          inputMode: input.inputMode,
          sourceSnapshotId: input.sourceSnapshotId ?? null,
          specSnapshotVersion: input.specSnapshotVersion ?? null,
          specSnapshot: input.specSnapshot ?? null,
          windowStart: input.windowStart ?? null,
          asOf: input.asOf ?? null,
          usedModel: null,
          state: 'queued',
          payload: null,
          provenance: null,
          diff: null,
          snapshotId: null,
          usage: null,
          errorCode: null,
          errorMessage: null,
          createdBy: input.createdBy,
          createdAt: now,
          finishedAt: null,
          expiresAt: new Date(now.getTime() + 7 * 86_400_000),
        };
        previewsMap.set(doc._id, doc);
        return Promise.resolve({
          ok: true as const,
          created: true,
          preview: doc,
        });
      },
    ),
    claimNextQueued: jest.fn(() => {
      const next = [...previewsMap.values()]
        .filter((p) => p.state === 'queued')
        .sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime())[0];
      if (!next) return Promise.resolve(null);
      next.state = 'running';
      return Promise.resolve({ ...next });
    }),
    completePreview: jest.fn(
      (input: {
        previewId: string;
        state: 'success' | 'failed';
        payload?: unknown;
        provenance?: Record<string, string[]> | null;
        diff?: unknown;
        snapshotId?: string | null;
        usage?: WorkflowPreview['usage'];
        usedModel?: string | null;
        errorCode?: string | null;
        errorMessage?: string | null;
        now?: Date;
      }) => {
        const doc = previewsMap.get(input.previewId);
        if (!doc) return Promise.resolve(null);
        doc.state = input.state;
        doc.payload = input.payload ?? null;
        doc.provenance = input.provenance ?? null;
        doc.diff = input.diff ?? null;
        doc.snapshotId = input.snapshotId ?? null;
        doc.usage = input.usage ?? null;
        doc.usedModel = input.usedModel ?? null;
        doc.errorCode = input.errorCode ?? null;
        doc.errorMessage = input.errorMessage ?? null;
        doc.finishedAt = input.now ?? new Date();
        return Promise.resolve({ ...doc });
      },
    ),
  };

  const resultsRepo = {
    createPromotedIdempotent: jest.fn((input: Record<string, unknown>) => {
      const doc = {
        _id: input.runId as string,
        workflowId: input.workflowId as string,
        releaseId: input.releaseId as string,
        contractMajor: input.contractMajor as number,
        occurrenceKey: input.occurrenceKey as string,
        requestHash: input.requestHash as string,
        trigger: 'manual' as const,
        runKind: input.runKind as WorkflowResult['runKind'],
        actor: input.actor as string,
        cycleId: (input.cycleId as string | null) ?? null,
        batchId: (input.batchId as string | null) ?? null,
        windowStart: input.windowStart as Date,
        asOf: input.asOf as Date,
        state: 'success' as const,
        outcome: 'edition' as const,
        attemptSeq: 1,
        payload: input.payload,
        payloadHash: input.payloadHash as string,
        provenance:
          (input.provenance as Record<string, string[]> | null) ?? null,
        snapshotId: (input.snapshotId as string | null) ?? null,
      } as WorkflowResult;
      resultsMap.set(doc._id, doc);
      return Promise.resolve({ ok: true as const, created: true, result: doc });
    }),
    listByWorkflow: jest.fn().mockResolvedValue({ items: [], total: 0 }),
    findLatestPublicEdition: jest.fn().mockResolvedValue(null),
  };

  const evidenceRepo = {
    findRawByWorkflowAndId: jest.fn((wfId: string, snapId: string) => {
      const snap = evidenceMap.get(snapId);
      return Promise.resolve(snap && snap.workflowId === wfId ? snap : null);
    }),
  };

  const executorStub = {
    execute: jest.fn().mockResolvedValue({
      state: 'success',
      outcome: 'edition',
      coverage: 'complete',
      partialReasons: [],
      checkedSourceNames: ['tool-official'],
      validItemCount: 1,
      payload: OFFICIAL_SAMPLE_PAYLOAD,
      payloadHash: sha256Canonical(OFFICIAL_SAMPLE_PAYLOAD),
      provenance: { '/updates/0/product': ['E1'] },
      snapshotId: null,
      observedThrough: null,
      usage: { searchCalls: 1, articleReads: 1, modelCalls: 1, durationMs: 20 },
      diagnostics: [],
      errorCode: null,
      errorMessage: null,
      model: 'deepseek-v4-flash',
    }),
    replayFromSnapshot: jest.fn().mockResolvedValue({
      ok: true,
      execution: {
        state: 'success',
        outcome: 'edition',
        coverage: 'complete',
        partialReasons: [],
        checkedSourceNames: [],
        validItemCount: 1,
        payload: OFFICIAL_SAMPLE_PAYLOAD,
        payloadHash: sha256Canonical(OFFICIAL_SAMPLE_PAYLOAD),
        provenance: { '/updates/0/product': ['E1'] },
        snapshotId: 'snap-replay-1',
        observedThrough: null,
        usage: {
          searchCalls: 0,
          articleReads: 0,
          modelCalls: 1,
          durationMs: 15,
        },
        diagnostics: [],
        errorCode: null,
        errorMessage: null,
        model: 'deepseek-v4-flash',
      },
      diff: [],
    }),
  };

  const persistenceStub = {
    ensureAllIndexes: jest.fn().mockResolvedValue(undefined),
    backfillPendingAudits: jest.fn().mockResolvedValue(0),
  };

  const runner = new WorkflowRunnerService(
    { active: true, isRuntimeReady: () => true } as never,
    workflowsRepo as never,
    versionsRepo as never,
    resultsRepo as never,
    previewsRepo as never,
    { ensureWorkflowFirstSeenIndex: jest.fn() } as never,
    persistenceStub as never,
    executorStub as never,
  );

  const service = new AdminWorkflowsService(
    {
      manageEnabled: true,
      officialSources: {
        'tool-official': ['https://releases.example.org/notes/'],
      },
      getOfficialPrefixes: (policy: string) =>
        policy === 'tool-official'
          ? ['https://releases.example.org/notes/']
          : [],
      openaiConfigured: true,
    } as never,
    workflowsRepo as never,
    versionsRepo as never,
    resultsRepo as never,
    evidenceRepo as never,
    previewsRepo as never,
    { getUsageForDate: jest.fn().mockResolvedValue(null) } as never,
    persistenceStub as never,
    {
      ensureIndexesReady: jest.fn().mockResolvedValue(true),
      notifyWorkAvailable: jest.fn(),
    } as never,
    { invalidateHomeDirectoryCache: jest.fn() } as never,
    {} as never,
    {} as never,
    {
      getAllSources: () => [],
      getAllSourcesWithMetadata: () => [],
      getSourceTitle: (s: string) => s,
    } as never,
    { isConfigured: () => true } as never,
    { isConfigured: () => false } as never,
  );

  return {
    workflowsMap,
    versionsMap,
    previewsMap,
    resultsMap,
    evidenceMap,
    executorStub,
    runner,
    service,
  };
}

describe('Workflow Canvas T1: immutable preview snapshots & window pinning', () => {
  it('captures specSnapshot and computed window at enqueue time and keeps idempotency after draft edits', async () => {
    const h = createInMemoryHarness();
    const spec = clone(OFFICIAL_ANNOUNCEMENTS_SPEC);
    spec.window = {
      mode: 'previous_slot',
      initialHours: 24,
      maxHours: 96,
      basis: 'publishedAt',
    };
    const compiled = compileWorkflowSpec(spec, {
      deliveryMode: 'reader_and_api',
    });
    expect(compiled.ok).toBe(true);
    if (!compiled.ok) return;

    const wf: Workflow = {
      _id: 'wf-1',
      slug: 'ai-updates',
      name: 'AI 更新',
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
      scheduleEnabled: true,
      schedulePlan: {
        frequency: 'weekly',
        daysOfWeek: [1, 2, 3, 4, 5],
        time: '08:30',
      },
      cronExpression: '30 8 * * 1,2,3,4,5',
      timezone: 'Asia/Shanghai',
      nextRunAt: null,
      pendingSlot: null,
      dailyLimits: { searchCalls: 20, articleReads: 40, modelCalls: 10 },
      publication: {
        visible: false,
        cycleId: null,
        deliveryMode: 'reader_and_api',
        activeMajor: null,
        batches: [],
      },
      majorContracts: {},
      updatedBy: 'admin',
    };
    h.workflowsMap.set(wf._id, wf);

    const enqueued = await h.service.triggerPreview(
      wf._id,
      { draftHash: wf.draftHash, inputMode: 'live' },
      'idem-key-1',
      'admin',
    );
    const stored = h.previewsMap.get(enqueued.previewId)!;
    expect(stored.specSnapshotVersion).toBe(1);
    expect(stored.specSnapshot).toEqual(compiled.compiled.spec);
    expect(stored.windowStart).toBeInstanceOf(Date);
    expect(stored.asOf).toBeInstanceOf(Date);

    // 排队期间管理员修改了草稿，甚至切换成另一个模板结构
    const changedSpec = clone(HOT_LIST_DIGEST_ARRAY_SPEC);
    const changedHashes = computeWorkflowHashes(changedSpec);
    wf.draftSpec = changedSpec;
    wf.draftHash = changedHashes.draftHash;
    wf.editRevision = 2;

    // 重放相同 Idempotency-Key + 旧 draftHash 仍返回已受理预览
    const replayed = await h.service.triggerPreview(
      wf._id,
      { draftHash: stored.draftHash, inputMode: 'live' },
      'idem-key-1',
      'admin',
    );
    expect(replayed.previewId).toBe(enqueued.previewId);

    // 同键异参返回 409
    await expect(
      h.service.triggerPreview(
        wf._id,
        { draftHash: changedHashes.draftHash, inputMode: 'live' },
        'idem-key-1',
        'admin',
      ),
    ).rejects.toBeInstanceOf(ConflictException);

    // Runner 消费时严格执行入队时固化的 specSnapshot 与窗口，并记录 usedModel（无 apiKey）
    const finished = await h.runner.runOncePreview(
      new Date(stored.asOf!.getTime() + 60_000),
    );
    expect(finished?.state).toBe('success');
    expect(finished?.usedModel).toBe('deepseek-v4-flash');
    expect(h.executorStub.execute).toHaveBeenCalledTimes(1);
    const execCall = h.executorStub.execute.mock.calls[0][0] as {
      spec: WorkflowSpecV1;
      windowStart: Date;
      asOf: Date;
      bypassSearchCache?: boolean;
    };
    expect(execCall.spec).toEqual(stored.specSnapshot);
    expect(execCall.windowStart).toEqual(stored.windowStart);
    expect(execCall.asOf).toEqual(stored.asOf);
    expect(execCall.bypassSearchCache).toBe(true);

    // 即使草稿已改，详情仍按快照的 readerView 渲染
    const dto = await h.service.getPreview(wf._id, enqueued.previewId);
    expect(dto.usedModel).toBe('deepseek-v4-flash');
    expect(dto.windowStart).toBe(stored.windowStart?.toISOString());
    expect(dto.asOf).toBe(stored.asOf?.toISOString());
    expect(dto.readerPreview).toEqual({
      layout: 'list',
      items: [
        {
          title: '示例工具',
          summary: '新增批量导出功能',
          publishedAt: '2026-11-30T10:00:00+08:00',
          sourceUrl: 'https://releases.example.org/notes/2-1',
        },
      ],
    });
  });

  it('keeps replay specSnapshot and window immutable and preserves preview window on fromPreviewId promotion', async () => {
    const h = createInMemoryHarness();
    const compiled = compileWorkflowSpec(OFFICIAL_ANNOUNCEMENTS_SPEC, {
      deliveryMode: 'reader_and_api',
    });
    expect(compiled.ok).toBe(true);
    if (!compiled.ok) return;

    const snapWindowStart = new Date('2026-12-01T00:00:00.000Z');
    const snapAsOf = new Date('2026-12-02T00:00:00.000Z');
    h.evidenceMap.set('snap-1', {
      _id: 'snap-1',
      workflowId: 'wf-2',
      runId: 'prev-0',
      attemptSeq: 1,
      acquisitionHash: compiled.compiled.hashes.acquisitionHash,
      windowStart: snapWindowStart,
      asOf: snapAsOf,
      coverage: 'complete',
      partialReasons: [],
      sourcePolicySnapshot: {},
      sourceDiagnostics: [],
      items: [],
      createdAt: snapAsOf,
      expiresAt: new Date(Date.now() + 86_400_000),
    });

    const wf: Workflow = {
      _id: 'wf-2',
      slug: 'ai-replay',
      name: 'AI 回放',
      purpose: '',
      maintenanceNote: '',
      draftSpec: compiled.compiled.spec,
      draftHash: compiled.compiled.hashes.draftHash,
      editRevision: 1,
      scheduleRevision: 0,
      latestReleaseId: 'rel-1',
      activeReleaseId: 'rel-1',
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
        deliveryMode: 'reader_and_api',
        activeMajor: null,
        batches: [],
      },
      majorContracts: {},
      updatedBy: 'admin',
    };
    h.workflowsMap.set(wf._id, wf);

    h.versionsMap.set('rel-1', {
      _id: 'rel-1',
      workflowId: wf._id,
      releaseNo: 1,
      parentReleaseId: null,
      restoredFromReleaseId: null,
      contractMajor: 1,
      spec: compiled.compiled.spec,
      draftHash: compiled.compiled.hashes.draftHash,
      schemaHash: compiled.compiled.hashes.schemaHash,
      semanticsHash: compiled.compiled.hashes.semanticsHash,
      acquisitionHash: compiled.compiled.hashes.acquisitionHash,
      nodeDependencies: [],
      sourceDependencies: [],
      createdBy: 'admin',
      createdAt: snapAsOf,
    });

    const enqueued = await h.service.triggerPreview(
      wf._id,
      {
        draftHash: wf.draftHash,
        inputMode: 'replay',
        snapshotId: 'snap-1',
      },
      'replay-key-1',
      'admin',
    );
    const stored = h.previewsMap.get(enqueued.previewId)!;
    expect(stored.windowStart).toEqual(snapWindowStart);
    expect(stored.asOf).toEqual(snapAsOf);

    // 排队期间修改草稿，replay 仍必须使用入队快照
    wf.draftSpec = clone(HOT_LIST_DIGEST_ARRAY_SPEC);
    wf.draftHash = computeWorkflowHashes(wf.draftSpec).draftHash;

    await h.runner.runOncePreview();
    expect(h.executorStub.replayFromSnapshot).toHaveBeenCalledTimes(1);
    const replayCall = h.executorStub.replayFromSnapshot.mock.calls[0][0] as {
      draftSpec: WorkflowSpecV1;
    };
    expect(replayCall.draftSpec).toEqual(stored.specSnapshot);

    // 删除证据快照模拟过期清理后，通过 fromPreviewId 晋升正式期次仍严格沿用 preview 固化窗口
    h.evidenceMap.clear();
    const promoted = await h.service.triggerFormalRun(
      wf._id,
      { fromPreviewId: enqueued.previewId },
      'promote-key-1',
      'admin',
    );
    const runDoc = h.resultsMap.get(promoted.runId)!;
    expect(runDoc.windowStart).toEqual(snapWindowStart);
    expect(runDoc.asOf).toEqual(snapAsOf);
  });

  it('safely handles legacy previews without specSnapshot (recovers matched version or fails cleanly without applying latest readerView)', async () => {
    const h = createInMemoryHarness();
    const v1Compiled = compileWorkflowSpec(OFFICIAL_ANNOUNCEMENTS_SPEC, {
      deliveryMode: 'reader_and_api',
    });
    const v2Spec = clone(HOT_LIST_DIGEST_ARRAY_SPEC);
    const v2Compiled = compileWorkflowSpec(v2Spec, {
      deliveryMode: 'reader_and_api',
    });
    expect(v1Compiled.ok && v2Compiled.ok).toBe(true);
    if (!v1Compiled.ok || !v2Compiled.ok) return;

    const wf: Workflow = {
      _id: 'wf-legacy',
      slug: 'legacy-wf',
      name: '旧试跑兼容',
      purpose: '',
      maintenanceNote: '',
      draftSpec: v2Compiled.compiled.spec,
      draftHash: v2Compiled.compiled.hashes.draftHash,
      editRevision: 2,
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
        deliveryMode: 'reader_and_api',
        activeMajor: null,
        batches: [],
      },
      majorContracts: {},
      updatedBy: 'admin',
    };
    h.workflowsMap.set(wf._id, wf);

    // 1. 历史已完成预览无 specSnapshot 且无匹配版本：不强套最新草稿 readerView，返回提示原因
    const doneNoSnapshotId = randomUUID();
    h.previewsMap.set(doneNoSnapshotId, {
      _id: doneNoSnapshotId,
      workflowId: wf._id,
      requestKey: 'legacy-done',
      requestHash: 'r1',
      draftHash: v1Compiled.compiled.hashes.draftHash,
      inputMode: 'live',
      sourceSnapshotId: null,
      specSnapshotVersion: null,
      specSnapshot: null,
      windowStart: null,
      asOf: null,
      usedModel: null,
      state: 'success',
      payload: OFFICIAL_SAMPLE_PAYLOAD,
      provenance: null,
      diff: null,
      snapshotId: null,
      usage: null,
      errorCode: null,
      errorMessage: null,
      createdBy: 'admin',
      createdAt: new Date('2026-12-01T00:00:00Z'),
      finishedAt: new Date('2026-12-01T00:00:10Z'),
      expiresAt: new Date('2026-12-08T00:00:00Z'),
    });

    const dtoNoSnap = await h.service.getPreview(wf._id, doneNoSnapshotId);
    expect(dtoNoSnap.readerPreview).toBeNull();
    expect(dtoNoSnap.readerPreviewUnavailableReason).toContain('缺少定义快照');

    // 2. 历史排队中预览无 specSnapshot 且无匹配版本：消费时以 workflow_preview_definition_unavailable 失败
    const queuedUnmatchedId = randomUUID();
    h.previewsMap.set(queuedUnmatchedId, {
      _id: queuedUnmatchedId,
      workflowId: wf._id,
      requestKey: 'legacy-queued-unmatched',
      requestHash: 'r2',
      draftHash: 'unmatched-hash',
      inputMode: 'live',
      sourceSnapshotId: null,
      specSnapshotVersion: null,
      specSnapshot: null,
      windowStart: null,
      asOf: null,
      usedModel: null,
      state: 'queued',
      payload: null,
      provenance: null,
      diff: null,
      snapshotId: null,
      usage: null,
      errorCode: null,
      errorMessage: null,
      createdBy: 'admin',
      createdAt: new Date('2026-12-01T00:01:00Z'),
      finishedAt: null,
      expiresAt: new Date('2026-12-08T00:00:00Z'),
    });

    const unmatchedRes = await h.runner.runOncePreview();
    expect(unmatchedRes?.state).toBe('failed');
    expect(unmatchedRes?.errorCode).toBe(
      'workflow_preview_definition_unavailable',
    );

    // 3. 若存在匹配 draftHash 的已保存版本，可安全恢复并执行
    h.versionsMap.set('rel-v1', {
      _id: 'rel-v1',
      workflowId: wf._id,
      releaseNo: 1,
      parentReleaseId: null,
      restoredFromReleaseId: null,
      contractMajor: 1,
      spec: v1Compiled.compiled.spec,
      draftHash: v1Compiled.compiled.hashes.draftHash,
      schemaHash: v1Compiled.compiled.hashes.schemaHash,
      semanticsHash: v1Compiled.compiled.hashes.semanticsHash,
      acquisitionHash: v1Compiled.compiled.hashes.acquisitionHash,
      nodeDependencies: [],
      sourceDependencies: [],
      createdBy: 'admin',
      createdAt: new Date('2026-12-01T00:00:00Z'),
    });

    const queuedMatchedId = randomUUID();
    h.previewsMap.set(queuedMatchedId, {
      _id: queuedMatchedId,
      workflowId: wf._id,
      requestKey: 'legacy-queued-matched',
      requestHash: 'r3',
      draftHash: v1Compiled.compiled.hashes.draftHash,
      inputMode: 'live',
      sourceSnapshotId: null,
      specSnapshotVersion: null,
      specSnapshot: null,
      windowStart: null,
      asOf: null,
      usedModel: null,
      state: 'queued',
      payload: null,
      provenance: null,
      diff: null,
      snapshotId: null,
      usage: null,
      errorCode: null,
      errorMessage: null,
      createdBy: 'admin',
      createdAt: new Date('2026-12-01T00:02:00Z'),
      finishedAt: null,
      expiresAt: new Date('2026-12-08T00:00:00Z'),
    });

    const matchedRes = await h.runner.runOncePreview();
    expect(matchedRes?.state).toBe('success');
    expect(h.executorStub.execute).toHaveBeenCalledTimes(1);
    const recoveredCall = h.executorStub.execute.mock.calls[0][0] as {
      spec: WorkflowSpecV1;
    };
    expect(recoveredCall.spec).toEqual(v1Compiled.compiled.spec);
  });
});
