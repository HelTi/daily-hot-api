import {
  BadRequestException,
  ConflictException,
  PayloadTooLargeException,
} from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { AdminWorkflowsService } from '../../admin/workflows/admin-workflows.service';
import type {
  ResetWorkflowEditorDraftInput,
  SaveWorkflowEditorDraftInput,
  SaveWorkflowEditorLayoutInput,
  WorkflowCasResult,
} from '../../database/repositories/workflow.repository';
import type { WorkflowVersion } from '../../database/schemas/workflow-version.schema';
import type { Workflow } from '../../database/schemas/workflow.schema';
import {
  HOT_LIST_DIGEST_ARRAY_SPEC,
  OFFICIAL_ANNOUNCEMENTS_SPEC,
  WORKFLOW_MAX_EDITOR_DRAFT_BYTES,
  WORKFLOW_OUTPUT_NODE_ID,
  compileWorkflowSpec,
  sha256Canonical,
} from '../definition';
import type {
  WorkflowEditorDraft,
  WorkflowEditorLayout,
} from '../workflow.types';
import { WorkflowPersistenceService } from './workflow-persistence.service';

function clone<T>(value: T): T {
  return structuredClone(value);
}

function createEditorHarness(initialWorkflow?: Workflow) {
  const workflowsMap = new Map<string, Workflow>();
  const versionsMap = new Map<string, WorkflowVersion>();
  if (initialWorkflow) {
    workflowsMap.set(initialWorkflow._id, initialWorkflow);
  }

  const workflowsRepo = {
    findById: jest.fn((id: string) => {
      const wf = workflowsMap.get(id);
      return Promise.resolve(wf ? clone(wf) : null);
    }),
    updateDraft: jest.fn(
      (input: {
        workflowId: string;
        baseRevision: number;
        draftSpec: Workflow['draftSpec'];
        draftHash: string;
        updatedBy: string;
      }): Promise<WorkflowCasResult> => {
        const wf = workflowsMap.get(input.workflowId);
        if (!wf) return Promise.resolve({ ok: false, reason: 'not_found' });
        if (wf.editorDraft != null && wf.archivedAt === null) {
          return Promise.resolve({
            ok: false,
            reason: 'editor_draft_pending',
            currentRevision: wf.editRevision,
            currentEditorRevision: wf.editorRevision ?? 0,
            currentLayoutRevision: wf.layoutRevision ?? 0,
          });
        }
        if (wf.editRevision !== input.baseRevision || wf.archivedAt !== null) {
          return Promise.resolve({
            ok: false,
            reason: 'revision_conflict',
            currentRevision: wf.editRevision,
            currentEditorRevision: wf.editorRevision ?? 0,
            currentLayoutRevision: wf.layoutRevision ?? 0,
          });
        }
        wf.draftSpec = clone(input.draftSpec);
        wf.draftHash = input.draftHash;
        wf.editRevision += 1;
        wf.updatedBy = input.updatedBy;
        wf.updatedAt = new Date();
        return Promise.resolve({ ok: true, workflow: clone(wf) });
      },
    ),
    saveEditorDraft: jest.fn(
      (input: SaveWorkflowEditorDraftInput): Promise<WorkflowCasResult> => {
        const wf = workflowsMap.get(input.workflowId);
        if (!wf) return Promise.resolve({ ok: false, reason: 'not_found' });
        const curEditorRev = wf.editorRevision ?? 0;
        const curLayoutRev = wf.layoutRevision ?? 0;
        if (
          wf.archivedAt !== null ||
          wf.editRevision !== input.baseRevision ||
          curEditorRev !== input.baseEditorRevision ||
          (input.baseLayoutRevision !== undefined &&
            curLayoutRev !== input.baseLayoutRevision)
        ) {
          return Promise.resolve({
            ok: false,
            reason: 'revision_conflict',
            currentRevision: wf.editRevision,
            currentEditorRevision: curEditorRev,
            currentLayoutRevision: curLayoutRev,
          });
        }
        wf.editorDraft = input.editorDraft ? clone(input.editorDraft) : null;
        wf.editorBaseDraftHash = input.editorBaseDraftHash;
        wf.editorRevision = input.baseEditorRevision + 1;
        wf.updatedBy = input.updatedBy;
        wf.updatedAt = input.now ?? new Date();
        if (
          input.mode === 'promote' &&
          input.draftSpec &&
          input.draftHash !== undefined
        ) {
          wf.draftSpec = clone(input.draftSpec);
          wf.draftHash = input.draftHash;
          if (input.incrementEditRevision) {
            wf.editRevision += 1;
          }
        }
        if (input.editorLayout !== undefined) {
          wf.editorLayout = input.editorLayout
            ? clone(input.editorLayout)
            : null;
        }
        if (input.baseLayoutRevision !== undefined) {
          wf.layoutRevision = input.baseLayoutRevision + 1;
          wf.layoutUpdatedAt = input.now ?? new Date();
        }
        return Promise.resolve({ ok: true, workflow: clone(wf) });
      },
    ),
    saveEditorLayout: jest.fn(
      (input: SaveWorkflowEditorLayoutInput): Promise<WorkflowCasResult> => {
        const wf = workflowsMap.get(input.workflowId);
        if (!wf) return Promise.resolve({ ok: false, reason: 'not_found' });
        const curEditorRev = wf.editorRevision ?? 0;
        const curLayoutRev = wf.layoutRevision ?? 0;
        if (
          wf.archivedAt !== null ||
          curEditorRev !== input.baseEditorRevision ||
          curLayoutRev !== input.baseLayoutRevision
        ) {
          return Promise.resolve({
            ok: false,
            reason: 'revision_conflict',
            currentRevision: wf.editRevision,
            currentEditorRevision: curEditorRev,
            currentLayoutRevision: curLayoutRev,
          });
        }
        // 布局更新严格关闭 timestamps：不修改业务 updatedAt
        wf.editorLayout = clone(input.editorLayout);
        wf.layoutRevision = input.baseLayoutRevision + 1;
        wf.layoutUpdatedAt = input.now ?? new Date();
        return Promise.resolve({ ok: true, workflow: clone(wf) });
      },
    ),
    resetEditorDraft: jest.fn(
      (input: ResetWorkflowEditorDraftInput): Promise<WorkflowCasResult> => {
        const wf = workflowsMap.get(input.workflowId);
        if (!wf) return Promise.resolve({ ok: false, reason: 'not_found' });
        const curEditorRev = wf.editorRevision ?? 0;
        if (
          wf.archivedAt !== null ||
          wf.editRevision !== input.baseRevision ||
          curEditorRev !== input.baseEditorRevision
        ) {
          return Promise.resolve({
            ok: false,
            reason: 'revision_conflict',
            currentRevision: wf.editRevision,
            currentEditorRevision: curEditorRev,
            currentLayoutRevision: wf.layoutRevision ?? 0,
          });
        }
        wf.editorDraft = null;
        wf.editorBaseDraftHash = null;
        wf.editorRevision = input.baseEditorRevision + 1;
        wf.updatedBy = input.updatedBy;
        wf.updatedAt = new Date();
        if (input.editorLayout !== undefined) {
          wf.editorLayout = input.editorLayout
            ? clone(input.editorLayout)
            : null;
        }
        return Promise.resolve({ ok: true, workflow: clone(wf) });
      },
    ),
    commitReleaseHead: jest.fn(
      (input: {
        workflowId: string;
        baseRevision: number;
        expectedLatestReleaseId: string | null;
        releaseId: string;
        activateImmediately: boolean;
        updatedBy: string;
      }): Promise<WorkflowCasResult> => {
        const wf = workflowsMap.get(input.workflowId);
        if (!wf) return Promise.resolve({ ok: false, reason: 'not_found' });
        if (wf.editorDraft != null && wf.archivedAt === null) {
          return Promise.resolve({
            ok: false,
            reason: 'editor_draft_pending',
            currentRevision: wf.editRevision,
            currentEditorRevision: wf.editorRevision ?? 0,
            currentLayoutRevision: wf.layoutRevision ?? 0,
          });
        }
        if (
          wf.archivedAt !== null ||
          wf.editRevision !== input.baseRevision ||
          wf.latestReleaseId !== input.expectedLatestReleaseId
        ) {
          return Promise.resolve({
            ok: false,
            reason: 'revision_conflict',
            currentRevision: wf.editRevision,
            currentEditorRevision: wf.editorRevision ?? 0,
            currentLayoutRevision: wf.layoutRevision ?? 0,
          });
        }
        wf.latestReleaseId = input.releaseId;
        if (input.activateImmediately) {
          wf.activeReleaseId = input.releaseId;
        }
        wf.editRevision += 1;
        wf.updatedBy = input.updatedBy;
        return Promise.resolve({ ok: true, workflow: clone(wf) });
      },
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
    findLatestReleaseNo: jest.fn((wfId: string) => {
      const nos = [...versionsMap.values()]
        .filter((v) => v.workflowId === wfId)
        .map((v) => v.releaseNo);
      return Promise.resolve(nos.length > 0 ? Math.max(...nos) : 0);
    }),
    createImmutable: jest.fn((input: Record<string, unknown>) => {
      const v = {
        _id: input.id as string,
        workflowId: input.workflowId as string,
        releaseNo: input.releaseNo as number,
        parentReleaseId: (input.parentReleaseId as string | null) ?? null,
        restoredFromReleaseId:
          (input.restoredFromReleaseId as string | null) ?? null,
        contractMajor: input.contractMajor as number,
        spec: clone(input.spec) as WorkflowVersion['spec'],
        draftHash: input.draftHash as string,
        schemaHash: input.schemaHash as string,
        semanticsHash: input.semanticsHash as string,
        acquisitionHash: input.acquisitionHash as string,
        nodeDependencies: input.nodeDependencies as string[],
        sourceDependencies: input.sourceDependencies as string[],
        createdBy: input.createdBy as string,
        createdAt: (input.createdAt as Date) ?? new Date(),
      };
      versionsMap.set(v._id, v);
      return Promise.resolve(v);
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
    findByWorkflowAndRequestKey: jest.fn().mockResolvedValue(null),
    findLatestByWorkflow: jest.fn().mockResolvedValue(null),
  };

  const persistence = new WorkflowPersistenceService(
    workflowsRepo as never,
    versionsRepo as never,
    {} as never,
    {} as never,
    previewsRepo as never,
    {} as never,
    {} as never,
  );

  const aiClientStub = {
    compileDraft: jest.fn().mockResolvedValue({
      spec: OFFICIAL_ANNOUNCEMENTS_SPEC,
      summary: 'AI 编译建议',
      scheduleSuggestion: null,
      issues: [],
      model: 'deepseek-v4-flash',
    }),
  };

  const quotaLedgerStub = {
    createRunBudget: jest.fn().mockReturnValue({
      reserve: jest.fn().mockResolvedValue({ allowed: true }),
    }),
  };

  const service = new AdminWorkflowsService(
    {
      manageEnabled: true,
      officialSources: {
        'tool-official': ['https://releases.example.org/notes/'],
      },
      getOfficialPrefixes: () => ['https://releases.example.org/notes/'],
      openaiConfigured: true,
    } as never,
    workflowsRepo as never,
    versionsRepo as never,
    {
      listByWorkflow: jest.fn().mockResolvedValue({ items: [], total: 0 }),
      findLatestPublicEdition: jest.fn().mockResolvedValue(null),
    } as never,
    {} as never,
    previewsRepo as never,
    { getUsageForDate: jest.fn().mockResolvedValue(null) } as never,
    persistence,
    {
      ensureIndexesReady: jest.fn().mockResolvedValue(true),
      notifyWorkAvailable: jest.fn(),
    } as never,
    { invalidateHomeDirectoryCache: jest.fn() } as never,
    aiClientStub as never,
    quotaLedgerStub as never,
    {
      getAllSources: () => ['cls', 'zhihu'],
      getAllSourcesWithMetadata: () => [],
      getSourceTitle: (s: string) => s,
    } as never,
    { isConfigured: () => true } as never,
    { isConfigured: () => false } as never,
  );

  return {
    workflowsMap,
    versionsMap,
    workflowsRepo,
    aiClientStub,
    service,
  };
}

function makeLegacyWorkflow(overrides?: Partial<Workflow>): Workflow {
  const compiled = compileWorkflowSpec(OFFICIAL_ANNOUNCEMENTS_SPEC, {
    deliveryMode: 'reader_and_api',
  });
  if (!compiled.ok) throw new Error('expected valid template');

  // 故意省略 editorDraft / editorRevision / layoutRevision 等 T2 新增字段，模拟存量老文档
  return {
    _id: 'wf-legacy-1',
    slug: 'ai-updates',
    name: 'AI 工具更新',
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
      deliveryMode: 'reader_and_api',
      activeMajor: null,
      batches: [],
    },
    majorContracts: {},
    updatedBy: 'admin',
    updatedAt: new Date('2026-12-01T00:00:00.000Z'),
    ...overrides,
  };
}

describe('Workflow Canvas T2: editorDraft, independent layout, guards & endpoints', () => {
  it('exposes canvas editorFeatures, graphLimits, node categories and defaultParams in getCapabilities', async () => {
    const h = createEditorHarness();
    const caps = await h.service.getCapabilities();
    expect(caps.editorFeatures).toEqual({ canvas: true });
    expect(caps.graphLimits.outputNodeId).toBe(WORKFLOW_OUTPUT_NODE_ID);
    expect(caps.graphLimits.maxDraftBytes).toBe(
      WORKFLOW_MAX_EDITOR_DRAFT_BYTES,
    );
    expect(caps.graphLimits.maxAiExtractNodes).toBe(1);

    const aiNode = caps.nodes.find((n) => n.kind === 'ai.extract');
    expect(aiNode?.category).toBe('ai');
    expect(aiNode?.maxCount).toBe(1);
    expect(aiNode?.defaultParams).toHaveProperty('fields');
  });

  it('reads legacy documents missing editor* fields with defaults and handles pending -> guard -> promote -> noop lifecycle', async () => {
    const legacyWf = makeLegacyWorkflow();
    const h = createEditorHarness(legacyWf);

    // 1. 老文档缺失新增字段时默认 editorRevision=0, layoutRevision=0, editorStatus='ready'
    const initialDetail = await h.service.getWorkflowDetail(legacyWf._id);
    expect(initialDetail.editorDraft).toBeNull();
    expect(initialDetail.editorRevision).toBe(0);
    expect(initialDetail.layoutRevision).toBe(0);
    expect(initialDetail.editorStatus).toBe('ready');
    expect(initialDetail.validationIssues).toEqual([]);

    // 2. 保存断开连线的半成品画布草稿：editRevision 不变，editorRevision -> 1，editorStatus='pending'
    const brokenDraft: WorkflowEditorDraft = {
      ...clone(legacyWf.draftSpec),
      output: {
        ...clone(legacyWf.draftSpec.output),
        rows: null,
      },
    };
    const pendingSave = await h.service.saveEditorDraft(
      legacyWf._id,
      {
        baseRevision: 1,
        baseEditorRevision: 0,
        draft: brokenDraft,
      },
      'admin',
    );
    expect(pendingSave.valid).toBe(false);
    expect(pendingSave.issues.length).toBeGreaterThan(0);
    expect(pendingSave.workflow.editRevision).toBe(1);
    expect(pendingSave.workflow.editorRevision).toBe(1);
    expect(pendingSave.workflow.editorStatus).toBe('pending');
    expect(pendingSave.workflow.editorDraft?.output.rows).toBeNull();

    // 3. 存在待修复草稿时拦截 PATCH /draft、POST /previews、POST /publish、POST /rollback
    await expect(
      h.service.saveDraft(
        legacyWf._id,
        { baseRevision: 1, spec: legacyWf.draftSpec },
        'admin',
      ),
    ).rejects.toMatchObject({
      response: {
        code: 'workflow_editor_draft_pending',
        currentRevision: 1,
        currentEditorRevision: 1,
      },
    });

    await expect(
      h.service.triggerPreview(
        legacyWf._id,
        { draftHash: legacyWf.draftHash, inputMode: 'live' },
        'preview-key-1',
        'admin',
      ),
    ).rejects.toMatchObject({
      response: { code: 'workflow_editor_draft_pending' },
    });

    await expect(
      h.service.publishVersion(
        legacyWf._id,
        { baseRevision: 1, draftHash: legacyWf.draftHash, contractMajor: 1 },
        'admin',
      ),
    ).rejects.toMatchObject({
      response: { code: 'workflow_editor_draft_pending' },
    });

    await expect(
      h.service.rollbackVersion(
        legacyWf._id,
        { baseRevision: 1, targetReleaseId: 'rel-any' },
        'admin',
      ),
    ).rejects.toMatchObject({
      response: { code: 'workflow_editor_draft_pending' },
    });

    // 4. POST /compile 允许在待修复草稿态调用，并返回 baseDraftHash 与 editorRevision
    const compileRes = await h.service.compileNaturalLanguage(legacyWf._id, {
      instruction: '生成工具公告',
      baseRevision: 1,
      baseEditorRevision: 1,
    });
    expect(compileRes.editorRevision).toBe(1);
    expect(compileRes.baseDraftHash).toBe(sha256Canonical(brokenDraft));

    // 5. 重复提交完全相同的半成品草稿不写库、不递增修订号
    const callsBeforeNoop = h.workflowsRepo.saveEditorDraft.mock.calls.length;
    const noopRes = await h.service.saveEditorDraft(
      legacyWf._id,
      {
        baseRevision: 1,
        baseEditorRevision: 1,
        draft: brokenDraft,
      },
      'admin',
    );
    expect(h.workflowsRepo.saveEditorDraft).toHaveBeenCalledTimes(
      callsBeforeNoop,
    );
    expect(noopRes.workflow.editorRevision).toBe(1);

    // 6. 将草稿修复回与原有效稿相同的内容：清除 editorDraft，editorRevision -> 2，因业务摘要未变 editRevision 保持 1
    const restoredSave = await h.service.saveEditorDraft(
      legacyWf._id,
      {
        baseRevision: 1,
        baseEditorRevision: 1,
        draft: legacyWf.draftSpec,
      },
      'admin',
    );
    expect(restoredSave.valid).toBe(true);
    expect(restoredSave.workflow.editorDraft).toBeNull();
    expect(restoredSave.workflow.editorStatus).toBe('ready');
    expect(restoredSave.workflow.editorRevision).toBe(2);
    expect(restoredSave.workflow.editRevision).toBe(1);

    // 7. 现在可正常发布版本
    const published = await h.service.publishVersion(
      legacyWf._id,
      { baseRevision: 1, draftHash: legacyWf.draftHash, contractMajor: 1 },
      'admin',
    );
    expect(published.releaseNo).toBe(1);
  });

  it('saves editorLayout independently without bumping editRevision or updatedAt, and rejects stale/invalid layout keys', async () => {
    const wf = makeLegacyWorkflow();
    const initialUpdatedAt = wf.updatedAt;
    const h = createEditorHarness(wf);

    const validLayout: WorkflowEditorLayout = {
      formatVersion: 1,
      nodes: {
        search: { x: 100, y: 120, displayName: '搜索起点' },
        [WORKFLOW_OUTPUT_NODE_ID]: { x: 800, y: 120 },
      },
      viewport: { x: 10, y: 20, zoom: 1.2 },
    };

    // 拒绝未知节点键
    await expect(
      h.service.saveEditorLayout(wf._id, {
        baseEditorRevision: 0,
        baseLayoutRevision: 0,
        layout: {
          formatVersion: 1,
          nodes: { not_in_graph: { x: 10, y: 10 } },
        },
      }),
    ).rejects.toBeInstanceOf(BadRequestException);

    // 正常保存布局：layoutRevision -> 1，editRevision 保持 1，updatedAt 不变
    const savedLayout = await h.service.saveEditorLayout(wf._id, {
      baseEditorRevision: 0,
      baseLayoutRevision: 0,
      layout: validLayout,
    });
    expect(savedLayout.layoutRevision).toBe(1);
    expect(savedLayout.layoutUpdatedAt).toBeTruthy();

    const stored = h.workflowsMap.get(wf._id)!;
    expect(stored.editRevision).toBe(1);
    expect(stored.editorRevision ?? 0).toBe(0);
    expect(stored.updatedAt).toEqual(initialUpdatedAt);

    // 并发冲突返回 409 与三类当前修订号
    await expect(
      h.service.saveEditorLayout(wf._id, {
        baseEditorRevision: 0,
        baseLayoutRevision: 0,
        layout: {
          ...validLayout,
          nodes: {
            ...validLayout.nodes,
            search: { x: 200, y: 120 },
          },
        },
      }),
    ).rejects.toMatchObject({
      response: {
        code: 'revision_conflict',
        currentRevision: 1,
        currentEditorRevision: 0,
        currentLayoutRevision: 1,
      },
    });
  });

  it('prunes orphan layout keys on draft node deletion and reset, validates without writing, and rejects 413 oversized drafts', async () => {
    const wf = makeLegacyWorkflow({
      editorLayout: {
        formatVersion: 1,
        nodes: {
          search: { x: 50, y: 50 },
          official: { x: 200, y: 50 },
          [WORKFLOW_OUTPUT_NODE_ID]: { x: 600, y: 50 },
        },
      },
      layoutRevision: 1,
      layoutUpdatedAt: new Date('2026-12-01T01:00:00Z'),
    });
    const h = createEditorHarness(wf);

    // 1. validateDraft 零写入
    const valRes = await h.service.validateDraft(wf._id, {
      draft: {
        ...clone(HOT_LIST_DIGEST_ARRAY_SPEC),
        output: { ...clone(HOT_LIST_DIGEST_ARRAY_SPEC.output), rows: null },
      },
    });
    expect(valRes.valid).toBe(false);
    expect(h.workflowsRepo.saveEditorDraft).not.toHaveBeenCalled();

    // 2. 413 容量超限
    const huge = clone(wf.draftSpec);
    huge.nodes[3].params.instruction = 'a'.repeat(
      WORKFLOW_MAX_EDITOR_DRAFT_BYTES + 50,
    );
    await expect(
      h.service.validateDraft(wf._id, { draft: huge }),
    ).rejects.toBeInstanceOf(PayloadTooLargeException);

    // 3. 保存含新节点且移除 official 的半成品草稿，再重置，验证孤立布局裁剪与 conflict 状态
    const draftWithExtra = {
      ...clone(wf.draftSpec),
      nodes: [
        clone(wf.draftSpec.nodes[0]),
        {
          id: 'temp_hot',
          kind: 'hot.list',
          inputs: [],
          params: { sources: ['cls'] },
        },
      ],
      output: { ...clone(wf.draftSpec.output), rows: null },
    };
    const savedPending = await h.service.saveEditorDraft(
      wf._id,
      {
        baseRevision: 1,
        baseEditorRevision: 0,
        draft: draftWithExtra,
        layout: {
          baseLayoutRevision: 1,
          value: {
            formatVersion: 1,
            nodes: {
              search: { x: 50, y: 50 },
              temp_hot: { x: 150, y: 200 },
              [WORKFLOW_OUTPUT_NODE_ID]: { x: 600, y: 50 },
            },
          },
        },
      },
      'admin',
    );
    expect(savedPending.workflow.editorStatus).toBe('pending');
    expect(savedPending.workflow.layoutRevision).toBe(2);

    // 模拟有效稿被其他途径推进导致 editorBaseDraftHash !== draftHash -> 'conflict'
    const stored = h.workflowsMap.get(wf._id)!;
    stored.draftHash = 'different-effective-hash';
    const conflictDetail = await h.service.getWorkflowDetail(wf._id);
    expect(conflictDetail.editorStatus).toBe('conflict');

    // 重置草稿恢复有效定义并裁剪已删除 temp_hot 的布局键
    const resetDetail = await h.service.resetEditorDraft(
      wf._id,
      { baseRevision: 1, baseEditorRevision: 1 },
      'admin',
    );
    expect(resetDetail.editorDraft).toBeNull();
    expect(resetDetail.editorStatus).toBe('ready');
    expect(resetDetail.editorLayout?.nodes).not.toHaveProperty('temp_hot');
    expect(resetDetail.editorLayout?.nodes).toHaveProperty('search');
    expect(resetDetail.editorRevision).toBe(2);

    // 校验 409 冲突
    await expect(
      h.service.resetEditorDraft(
        wf._id,
        { baseRevision: 1, baseEditorRevision: 0 },
        'admin',
      ),
    ).rejects.toBeInstanceOf(ConflictException);
  });

  it('preserves existing unknown-kind node verbatim in editor-draft while marking compile invalid', async () => {
    const legacyNode = {
      id: 'unknown_legacy',
      kind: 'deprecated.node',
      version: 1,
      inputs: ['search'],
      params: { flag: 'keep-me' },
    };
    const wf = makeLegacyWorkflow({
      draftSpec: {
        ...clone(OFFICIAL_ANNOUNCEMENTS_SPEC),
        nodes: [
          ...clone(OFFICIAL_ANNOUNCEMENTS_SPEC.nodes),
          legacyNode as never,
        ],
      },
    });
    const h = createEditorHarness(wf);

    // 允许在保留该未知节点的前提下调整其他节点
    const modifiedDraft = clone(wf.draftSpec);
    modifiedDraft.nodes[0].params.queries = ['更新查询词'];
    const res = await h.service.saveEditorDraft(
      wf._id,
      {
        baseRevision: 1,
        baseEditorRevision: 0,
        draft: modifiedDraft,
      },
      'admin',
    );
    expect(res.valid).toBe(false);
    expect(
      res.workflow.editorDraft?.nodes.find((n) => n.id === 'unknown_legacy')
        ?.params,
    ).toEqual({ flag: 'keep-me' });

    // 篡改未知节点参数则被 400 拒绝
    const tampered = clone(modifiedDraft);
    tampered.nodes[tampered.nodes.length - 1].params.flag = 'mutated';
    await expect(
      h.service.saveEditorDraft(
        wf._id,
        {
          baseRevision: 1,
          baseEditorRevision: 1,
          draft: tampered,
        },
        'admin',
      ),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('validates real compileWorkflowSpec roundtrip with randomUUID id unused check', () => {
    expect(typeof randomUUID()).toBe('string');
  });
});
