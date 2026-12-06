import type {
  AdminWorkflowDetail,
  AdminWorkflowSaveEditorDraftResponse,
  AdminWorkflowSaveEditorLayoutResponse,
  AdminWorkflowValidateResponse,
  WorkflowEditorDraft,
  WorkflowEditorLayout,
} from '@contracts';
import {
  BUILTIN_WORKFLOW_TEMPLATES,
  computeWorkflowHashes,
  listNodeCapabilities,
} from 'src/workflows/definition';
import {
  INITIAL_WORKFLOW_EDITOR_STATE,
  WorkflowSaveQueue,
  WorkflowValidateScheduler,
  selectCanRedo,
  selectCanUndo,
  selectEffectiveEditorStatus,
  selectIsDirty,
  selectIsDraftDirty,
  selectIsLayoutDirty,
  selectIsPreviewStale,
  workflowEditorReducer,
} from '../src/pages/workflows/hooks/workflowEditorState';
import { toWorkflowEditorDraft } from '../src/pages/workflows/utils/workflowGraphAdapter';
import { addNodeToDraft } from '../src/pages/workflows/utils/workflowGraphOperations';

function makeWorkflowDetail(
  overrides: Partial<AdminWorkflowDetail> = {},
): AdminWorkflowDetail {
  const baseSpec = BUILTIN_WORKFLOW_TEMPLATES[0].spec;
  const hashes = computeWorkflowHashes(baseSpec);
  return {
    id: 'wf-1',
    slug: 'ai-hot-daily',
    name: 'AI 热榜简报',
    purpose: '跟踪重要 AI 动态',
    maintenanceNote: '',
    editRevision: 1,
    scheduleRevision: 1,
    draftHash: hashes.draftHash,
    latestReleaseId: null,
    activeReleaseId: null,
    everPublished: false,
    archivedAt: null,
    scheduleEnabled: false,
    schedulePlan: null,
    cronExpression: null,
    timezone: 'Asia/Shanghai',
    nextRunAt: null,
    visible: false,
    deliveryMode: 'reader_and_api',
    activeMajor: null,
    attentionLevel: 'none',
    attentionReason: null,
    latestIssueId: null,
    latestIssueAsOf: null,
    latestRunState: null,
    latestRunAt: null,
    updatedBy: 'admin',
    updatedAt: '2026-12-01T00:00:00.000Z',
    draftSpec: baseSpec,
    editorDraft: null,
    editorRevision: 0,
    editorBaseDraftHash: null,
    editorLayout: null,
    layoutRevision: 0,
    layoutUpdatedAt: null,
    editorStatus: 'ready',
    validationIssues: [],
    dailyUsage: {
      dateUtc: '2026-12-01',
      resetsAt: '2026-12-02T00:00:00.000Z',
      searchUsed: 0,
      searchLimit: 20,
      articleReadUsed: 0,
      articleReadLimit: 40,
      modelUsed: 0,
      modelLimit: 20,
    },
    versions: [],
    hasRunningTask: false,
    latestPreview: {
      previewId: 'prev-1',
      workflowId: 'wf-1',
      draftHash: hashes.draftHash,
      inputMode: 'live',
      sourceSnapshotId: null,
      state: 'success',
      payload: { items: [] },
      provenance: null,
      diff: null,
      snapshotId: 'snap-1',
      snapshotExpiresAt: '2026-12-08T00:00:00.000Z',
      readerPreview: null,
      evidenceMap: null,
      diagnostics: [],
      usage: null,
      errorCode: null,
      errorMessage: null,
      createdAt: '2026-12-01T00:00:00.000Z',
      finishedAt: '2026-12-01T00:00:10.000Z',
    },
    publicEndpoints: {
      readerUrl: null,
      schemaUrl: null,
      latestUrl: null,
      statusUrl: null,
    },
    ...overrides,
  };
}

describe('workflowEditorState', () => {
  const capabilities = listNodeCapabilities();

  it('opens legacy workflow without editorLayout as clean (not dirty) and separates business vs layout dirtiness', () => {
    const detail = makeWorkflowDetail({ editorLayout: null });
    let state = workflowEditorReducer(INITIAL_WORKFLOW_EDITOR_STATE, {
      type: 'load_ok',
      detail,
    });

    expect(state.status).toBe('ready');
    expect(state.layout).not.toBeNull();
    expect(selectIsDraftDirty(state)).toBe(false);
    expect(selectIsLayoutDirty(state)).toBe(false);
    expect(selectIsDirty(state)).toBe(false);
    expect(selectIsPreviewStale(state)).toBe(false);

    // 仅拖动布局：layout 变脏，业务不脏，试跑不过期
    const movedLayout: WorkflowEditorLayout = {
      ...state.layout!,
      nodes: {
        ...state.layout!.nodes,
        hot: { ...state.layout!.nodes.hot, x: 500, y: 240 },
      },
    };
    state = workflowEditorReducer(state, {
      type: 'commit_drag_end',
      layout: movedLayout,
    });
    expect(selectIsLayoutDirty(state)).toBe(true);
    expect(selectIsDraftDirty(state)).toBe(false);
    expect(selectIsDirty(state)).toBe(true);
    expect(selectIsPreviewStale(state)).toBe(false);

    // 修改业务草稿：业务变脏且试跑标为过期
    const editedDraft: WorkflowEditorDraft = {
      ...state.draft!,
      window: { hours: 12, basis: 'observedAt' },
    };
    state = workflowEditorReducer(state, {
      type: 'apply_edit',
      draft: editedDraft,
    });
    expect(selectIsDraftDirty(state)).toBe(true);
    expect(selectIsPreviewStale(state)).toBe(true);
  });

  it('manages undo/redo stack cleanly for drag-end, AI suggestion, and debounced text edits', () => {
    const detail = makeWorkflowDetail();
    let state = workflowEditorReducer(INITIAL_WORKFLOW_EDITOR_STATE, {
      type: 'load_ok',
      detail,
    });

    // 1. 连续文本输入在 600ms 窗口内合并为一步历史
    const editText = (instruction: string): WorkflowEditorDraft => ({
      ...state.draft!,
      nodes: state.draft!.nodes.map((n) =>
        n.id === 'rows' ? { ...n, params: { ...n.params, instruction } } : n,
      ),
    });

    state = workflowEditorReducer(state, {
      type: 'apply_edit',
      draft: editText('文本一'),
      mergeKey: 'node:rows:instruction',
      now: 1000,
    });
    state = workflowEditorReducer(state, {
      type: 'apply_edit',
      draft: editText('文本一二'),
      mergeKey: 'node:rows:instruction',
      now: 1250,
    });
    state = workflowEditorReducer(state, {
      type: 'apply_edit',
      draft: editText('文本一二三'),
      mergeKey: 'node:rows:instruction',
      now: 1500,
    });
    expect(state.past).toHaveLength(1);

    // 超过合并窗口再编辑记第 2 步
    state = workflowEditorReducer(state, {
      type: 'apply_edit',
      draft: editText('文本四'),
      mergeKey: 'node:rows:instruction',
      now: 2500,
    });
    expect(state.past).toHaveLength(2);

    // 2. 单次拖动（含瞬态更新 + drag_end 提交）只记 1 步
    const beforeDrag = state.layout!;
    state = workflowEditorReducer(state, {
      type: 'apply_edit',
      layout: {
        ...beforeDrag,
        nodes: { ...beforeDrag.nodes, hot: { x: 20, y: 20 } },
      },
      recordHistory: false,
    });
    state = workflowEditorReducer(state, {
      type: 'commit_drag_end',
      snapshotBeforeDrag: beforeDrag,
      layout: {
        ...beforeDrag,
        nodes: { ...beforeDrag.nodes, hot: { x: 320, y: 180 } },
      },
    });
    expect(state.past).toHaveLength(3);

    // 3. 应用 AI 编译建议记 1 步，并保留同名节点坐标、给新节点补位
    const altSpec = BUILTIN_WORKFLOW_TEMPLATES[2].spec; // official-announcements
    state = workflowEditorReducer(state, {
      type: 'apply_compiled_suggestion',
      spec: altSpec,
    });
    expect(state.past).toHaveLength(4);
    expect(state.layout!.nodes.selected).toBeDefined();
    expect(state.layout!.nodes.search).toBeDefined();

    // 撤销 / 重做链路校验
    expect(selectCanUndo(state)).toBe(true);
    state = workflowEditorReducer(state, { type: 'undo' });
    expect(state.draft!.nodes.map((n) => n.id)).toContain('hot');
    expect(state.layout!.nodes.hot).toEqual({ x: 320, y: 180 });
    expect(selectCanRedo(state)).toBe(true);

    state = workflowEditorReducer(state, { type: 'undo' });
    expect(state.layout!.nodes.hot).toEqual(beforeDrag.nodes.hot);

    state = workflowEditorReducer(state, { type: 'undo' });
    expect(
      (
        state.draft!.nodes.find((n) => n.id === 'rows')?.params as {
          instruction: string;
        }
      ).instruction,
    ).toBe('文本一二三');

    state = workflowEditorReducer(state, { type: 'undo' });
    expect(state.draft).toEqual(state.baselineDraft);

    state = workflowEditorReducer(state, { type: 'redo' });
    expect(
      (
        state.draft!.nodes.find((n) => n.id === 'rows')?.params as {
          instruction: string;
        }
      ).instruction,
    ).toBe('文本一二三');
  });

  it('preserves newer local edits when an older save_draft_ok / save_layout_ok response returns later', () => {
    const detail = makeWorkflowDetail();
    let state = workflowEditorReducer(INITIAL_WORKFLOW_EDITOR_STATE, {
      type: 'load_ok',
      detail,
    });

    // 用户进行了第一次编辑 (seq=1) 并发起保存
    const added = addNodeToDraft(
      state.draft!,
      state.layout,
      'hot.list',
      capabilities,
    );
    expect(added.ok).toBe(true);
    if (!added.ok) return;
    state = workflowEditorReducer(state, {
      type: 'apply_edit',
      draft: added.draft,
      layout: added.layout,
    });
    const sentDraftSeq = state.draftSeq;
    const sentLayoutSeq = state.layoutSeq;

    // 请求还在路上时，用户又连续编辑了 window=48 和拖动节点 (seq=2)
    state = workflowEditorReducer(state, {
      type: 'apply_edit',
      draft: { ...state.draft!, window: { hours: 48, basis: 'observedAt' } },
      layout: {
        ...state.layout!,
        nodes: {
          ...state.layout!.nodes,
          hot: { x: 777, y: 333 },
        },
      },
    });
    expect(state.draftSeq).toBeGreaterThan(sentDraftSeq);
    expect(state.layoutSeq).toBeGreaterThan(sentLayoutSeq);

    // 较早那次保存返回：只能更新 server 基线与修订号，绝对不能覆盖用户新输入
    const oldSaveResponse: AdminWorkflowSaveEditorDraftResponse = {
      valid: true,
      issues: [],
      workflow: {
        ...detail,
        editRevision: 2,
        editorRevision: 1,
        layoutRevision: 1,
        draftSpec: {
          ...(added.draft as AdminWorkflowDetail['draftSpec']),
        },
        editorDraft: null,
        editorLayout: added.layout,
      },
    };
    state = workflowEditorReducer(state, {
      type: 'save_draft_ok',
      response: oldSaveResponse,
      sentDraftSeq,
      sentLayoutSeq,
      includesLayout: true,
    });

    expect(state.server?.editRevision).toBe(2);
    expect(state.server?.editorRevision).toBe(1);
    expect(state.server?.layoutRevision).toBe(1);
    expect(state.draft!.window).toMatchObject({ hours: 48 });
    expect(state.layout!.nodes.hot).toEqual({ x: 777, y: 333 });
    expect(selectIsDraftDirty(state)).toBe(true);
    expect(selectIsLayoutDirty(state)).toBe(true);

    // 同理验证 save_layout_ok 的序号保护
    const sentOnlyLayoutSeq = state.layoutSeq;
    state = workflowEditorReducer(state, {
      type: 'commit_drag_end',
      layout: {
        ...state.layout!,
        nodes: { ...state.layout!.nodes, hot: { x: 999, y: 111 } },
      },
    });
    const oldLayoutResponse: AdminWorkflowSaveEditorLayoutResponse = {
      editorLayout: {
        ...state.layout!,
        nodes: { ...state.layout!.nodes, hot: { x: 777, y: 333 } },
      },
      layoutRevision: 2,
      layoutUpdatedAt: '2026-12-01T00:01:00.000Z',
    };
    state = workflowEditorReducer(state, {
      type: 'save_layout_ok',
      response: oldLayoutResponse,
      sentLayoutSeq: sentOnlyLayoutSeq,
    });
    expect(state.server?.layoutRevision).toBe(2);
    expect(state.layout!.nodes.hot).toEqual({ x: 999, y: 111 });
    expect(selectIsLayoutDirty(state)).toBe(true);
  });

  it('serializes saves in single-flight WorkflowSaveQueue and halts queue on 409 conflict without losing local draft', async () => {
    const calls: string[] = [];
    let releaseFirst!: () => void;

    const queue = new WorkflowSaveQueue(async (mode) => {
      calls.push(`start:${mode}`);
      if (calls.length === 1) {
        await new Promise<void>((resolve) => {
          releaseFirst = resolve;
        });
        calls.push(`done:${mode}`);
        return { ok: true, result: { pass: 1 } };
      }
      if (mode === 'draft') {
        calls.push('conflict:draft');
        return { ok: false, error: { status: 409 } };
      }
      calls.push(`done:${mode}`);
      return { ok: true };
    });

    const p1 = queue.enqueue('layout');
    // 在第一个保存进行中，先后触发 layout 与 draft，合并为一次后续 draft
    const p2 = queue.enqueue('layout');
    const p3 = queue.enqueue('draft');

    expect(queue.isInFlight()).toBe(true);
    expect(queue.hasPending()).toBe(true);
    expect(calls).toEqual(['start:layout']);

    releaseFirst();
    const [r1, r2, r3] = await Promise.all([p1, p2, p3]);
    expect(r1.ok).toBe(true);
    expect(r2.ok).toBe(false);
    expect(r3.ok).toBe(false);
    expect(calls).toEqual([
      'start:layout',
      'done:layout',
      'start:draft',
      'conflict:draft',
    ]);
    expect(queue.isInFlight()).toBe(false);
    expect(queue.hasPending()).toBe(false);

    // 409 状态写回后仍保留本地 draft，并给出冲突状态
    const detail = makeWorkflowDetail();
    let state = workflowEditorReducer(INITIAL_WORKFLOW_EDITOR_STATE, {
      type: 'load_ok',
      detail,
    });
    const modifiedDraft = {
      ...state.draft!,
      window: { hours: 72, basis: 'observedAt' as const },
    };
    state = workflowEditorReducer(state, {
      type: 'apply_edit',
      draft: modifiedDraft,
    });
    state = workflowEditorReducer(state, {
      type: 'save_conflict',
      conflict: {
        expectedRevision: 1,
        expectedEditorRevision: 0,
        expectedLayoutRevision: 0,
        currentRevision: 2,
        currentEditorRevision: 1,
        currentLayoutRevision: 0,
        message: '修订冲突',
      },
    });
    expect(state.draft?.window).toMatchObject({ hours: 72 });
    expect(selectEffectiveEditorStatus(state)).toBe('conflict');
  });

  it('drops stale out-of-order validation responses in WorkflowValidateScheduler', async () => {
    const pending: Array<{
      draft: WorkflowEditorDraft;
      signal: AbortSignal;
      resolve: (res: AdminWorkflowValidateResponse) => void;
    }> = [];

    const scheduler = new WorkflowValidateScheduler(
      (draft, signal) =>
        new Promise<AdminWorkflowValidateResponse>((resolve) => {
          pending.push({ draft, signal, resolve });
        }),
      0,
    );

    const detail = makeWorkflowDetail();
    let state = workflowEditorReducer(INITIAL_WORKFLOW_EDITOR_STATE, {
      type: 'load_ok',
      detail,
    });

    const draftA = toWorkflowEditorDraft(detail.draftSpec);
    const draftB = {
      ...draftA,
      window: { hours: 12, basis: 'observedAt' as const },
    };

    const p1 = scheduler.runNow(draftA, {
      onStart: (seq) => {
        state = workflowEditorReducer(state, { type: 'validate_start', seq });
      },
      onResult: (seq, res) => {
        state = workflowEditorReducer(state, {
          type: 'validate_ok',
          seq,
          issues: res.issues,
        });
      },
    });

    // 第二次校验立即打断第一次
    const p2 = scheduler.runNow(draftB, {
      onStart: (seq) => {
        state = workflowEditorReducer(state, { type: 'validate_start', seq });
      },
      onResult: (seq, res) => {
        state = workflowEditorReducer(state, {
          type: 'validate_ok',
          seq,
          issues: res.issues,
        });
      },
    });

    expect(pending).toHaveLength(2);
    expect(pending[0].signal.aborted).toBe(true);
    expect(pending[1].signal.aborted).toBe(false);

    // 先返回第 2 个结果（新结果），再返回第 1 个结果（旧结果应被丢弃）
    pending[1].resolve({ valid: true, issues: [] });
    await p2;
    expect(state.validationIssues).toEqual([]);

    pending[0].resolve({
      valid: false,
      issues: [{ path: '/window', code: 'stale', message: '旧请求问题' }],
    });
    const r1 = await p1;
    expect(r1).toBeNull();
    expect(state.validationIssues).toEqual([]);
  });

  it('advances baseEditorRevision synchronously between queued saves without losing in-flight edits', async () => {
    const detail = makeWorkflowDetail({ editRevision: 1, editorRevision: 0 });
    let state = workflowEditorReducer(INITIAL_WORKFLOW_EDITOR_STATE, {
      type: 'load_ok',
      detail,
    });
    const dispatchSync = (
      action: Parameters<typeof workflowEditorReducer>[1],
    ) => {
      state = workflowEditorReducer(state, action);
    };

    const requests: Array<{
      baseRevision: number;
      baseEditorRevision: number;
      hours: number;
    }> = [];
    let releaseFirst!: () => void;

    const queue = new WorkflowSaveQueue(async () => {
      const server = state.server!;
      const draft = state.draft!;
      const sentDraftSeq = state.draftSeq;
      const sentLayoutSeq = state.layoutSeq;
      const hours = (draft.window as { hours: number }).hours;

      requests.push({
        baseRevision: server.editRevision,
        baseEditorRevision: server.editorRevision,
        hours,
      });

      if (requests.length === 1) {
        await new Promise<void>((resolve) => {
          releaseFirst = resolve;
        });
      }

      const nextEditorRev = server.editorRevision + 1;
      const nextEditRev = server.editRevision + 1;
      dispatchSync({
        type: 'save_draft_ok',
        sentDraftSeq,
        sentLayoutSeq,
        includesLayout: false,
        response: {
          valid: true,
          issues: [],
          workflow: {
            ...server,
            editRevision: nextEditRev,
            editorRevision: nextEditorRev,
            draftSpec: draft as AdminWorkflowDetail['draftSpec'],
            editorDraft: null,
          },
        },
      });
      return { ok: true };
    });

    // 第 1 次编辑并入队保存
    dispatchSync({
      type: 'apply_edit',
      draft: { ...state.draft!, window: { hours: 12, basis: 'observedAt' } },
    });
    const p1 = queue.enqueue('draft');

    // 第 1 次尚在请求中时，用户继续修改并触发第 2 次保存
    dispatchSync({
      type: 'apply_edit',
      draft: { ...state.draft!, window: { hours: 36, basis: 'observedAt' } },
    });
    const p2 = queue.enqueue('draft');

    expect(requests).toEqual([
      { baseRevision: 1, baseEditorRevision: 0, hours: 12 },
    ]);

    releaseFirst();
    const [r1, r2] = await Promise.all([p1, p2]);
    expect(r1.ok).toBe(true);
    expect(r2.ok).toBe(true);
    expect(requests).toEqual([
      { baseRevision: 1, baseEditorRevision: 0, hours: 12 },
      { baseRevision: 2, baseEditorRevision: 1, hours: 36 },
    ]);
    expect(state.draft!.window).toMatchObject({ hours: 36 });
    expect(selectIsDraftDirty(state)).toBe(false);
  });

  it('isolates WorkflowSaveQueue across reset() when switching workflows mid-save', async () => {
    const calls: string[] = [];
    let releaseOld!: () => void;

    const queue = new WorkflowSaveQueue(async (mode) => {
      calls.push(`start:${mode}`);
      if (calls.length === 1) {
        await new Promise<void>((resolve) => {
          releaseOld = resolve;
        });
        calls.push(`resolve_old:${mode}`);
        return { ok: false, error: { status: 409 } };
      }
      calls.push(`resolve_new:${mode}`);
      return { ok: true, result: { ok: true } };
    });

    const oldSave = queue.enqueue('draft');
    expect(queue.isInFlight()).toBe(true);

    // 切换栏目时 reset()，应立即解锁队列并中止旧等待者
    queue.reset();
    expect(queue.isInFlight()).toBe(false);
    expect(queue.hasPending()).toBe(false);

    const oldOutcome = await oldSave;
    expect(oldOutcome).toEqual({ ok: false, aborted: true });

    // 新栏目立刻入队保存不应被旧请求阻塞或被其后续 resolve 错误影响
    const newSave = queue.enqueue('layout');
    const newOutcome = await newSave;
    expect(newOutcome).toEqual({ ok: true, result: { ok: true } });

    releaseOld();
    await Promise.resolve();
    expect(queue.isInFlight()).toBe(false);
    expect(calls).toEqual([
      'start:draft',
      'start:layout',
      'resolve_new:layout',
      'resolve_old:draft',
    ]);
  });
});
