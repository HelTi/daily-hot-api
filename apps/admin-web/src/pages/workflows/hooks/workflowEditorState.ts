import type {
  AdminWorkflowDetail,
  AdminWorkflowSaveEditorDraftResponse,
  AdminWorkflowSaveEditorLayoutResponse,
  AdminWorkflowValidateResponse,
  WorkflowEditorDraft,
  WorkflowEditorLayout,
  WorkflowEditorStatus,
  WorkflowSpecV1,
  WorkflowValidationIssue,
} from '@contracts';
import {
  type WorkflowAutoLayoutDirection,
  cloneJsonValue,
  computeAutoLayout,
  pruneEditorLayout,
  toWorkflowEditorDraft,
} from '../utils/workflowGraphAdapter';
import { mergeLayoutForCompiledSpec } from '../utils/workflowGraphOperations';

export const WORKFLOW_EDITOR_HISTORY_LIMIT = 50;
export const WORKFLOW_EDITOR_TEXT_MERGE_MS = 600;
export const WORKFLOW_VALIDATE_DEBOUNCE_MS = 400;

export interface WorkflowEditorConflict {
  expectedRevision: number;
  expectedEditorRevision: number;
  expectedLayoutRevision: number;
  currentRevision: number | null;
  currentEditorRevision: number | null;
  currentLayoutRevision: number | null;
  message: string;
}

export interface WorkflowHistoryEntry {
  draft: WorkflowEditorDraft;
  layout: WorkflowEditorLayout;
}

export interface WorkflowHistoryMergeMeta {
  mergeKey: string;
  timestamp: number;
}

export interface WorkflowEditorState {
  status: 'loading' | 'ready' | 'error';
  loadError: string | null;
  server: AdminWorkflowDetail | null;
  /** 最近一次与服务端对齐的业务基线（`server.editorDraft ?? server.draftSpec`）。 */
  baselineDraft: WorkflowEditorDraft | null;
  /** 最近一次与服务端对齐或首次打开自动补位后的布局基线。 */
  baselineLayout: WorkflowEditorLayout | null;
  draft: WorkflowEditorDraft | null;
  layout: WorkflowEditorLayout | null;
  /** 每次本地业务变动递增，防止慢响应覆盖较新编辑。 */
  draftSeq: number;
  /** 每次本地布局变动递增，防止慢响应覆盖较新拖拽或命名。 */
  layoutSeq: number;
  /** 已通过当前会话保存/加载与 `server` 同步的序号快照。 */
  savedDraftSeq: number;
  savedLayoutSeq: number;
  /** 当前最新校验序号，用于丢弃过期校验响应。 */
  validateSeq: number;
  past: WorkflowHistoryEntry[];
  future: WorkflowHistoryEntry[];
  lastMergeMeta: WorkflowHistoryMergeMeta | null;
  validationIssues: WorkflowValidationIssue[];
  validating: boolean;
  validateError: string | null;
  savingDraft: boolean;
  savingLayout: boolean;
  saveError: string | null;
  conflict: WorkflowEditorConflict | null;
}

export type WorkflowEditorAction =
  | { type: 'load_start' }
  | {
      type: 'load_ok';
      detail: AdminWorkflowDetail;
      direction?: WorkflowAutoLayoutDirection;
    }
  | { type: 'load_err'; message: string }
  | {
      type: 'sync_server';
      detail: AdminWorkflowDetail;
      keepLocalDraft?: boolean;
      direction?: WorkflowAutoLayoutDirection;
    }
  | {
      type: 'apply_edit';
      draft?: WorkflowEditorDraft;
      layout?: WorkflowEditorLayout;
      recordHistory?: boolean;
      mergeKey?: string;
      now?: number;
    }
  | {
      type: 'commit_drag_end';
      layout: WorkflowEditorLayout;
      snapshotBeforeDrag?: WorkflowEditorLayout;
    }
  | {
      type: 'apply_compiled_suggestion';
      spec: WorkflowSpecV1;
      direction?: WorkflowAutoLayoutDirection;
    }
  | {
      type: 'apply_auto_layout';
      direction?: WorkflowAutoLayoutDirection;
    }
  | { type: 'undo' }
  | { type: 'redo' }
  | { type: 'validate_start'; seq: number }
  | {
      type: 'validate_ok';
      seq: number;
      issues: WorkflowValidationIssue[];
    }
  | { type: 'validate_err'; seq: number; message: string }
  | { type: 'save_start'; mode: 'draft' | 'layout' }
  | {
      type: 'save_draft_ok';
      response: AdminWorkflowSaveEditorDraftResponse;
      sentDraftSeq: number;
      sentLayoutSeq: number;
      includesLayout: boolean;
    }
  | {
      type: 'save_layout_ok';
      response: AdminWorkflowSaveEditorLayoutResponse;
      sentLayoutSeq: number;
    }
  | {
      type: 'save_conflict';
      conflict: WorkflowEditorConflict;
    }
  | { type: 'save_err'; message: string }
  | { type: 'clear_save_error' }
  | {
      type: 'reset_draft_ok';
      detail: AdminWorkflowDetail;
      direction?: WorkflowAutoLayoutDirection;
    };

export const INITIAL_WORKFLOW_EDITOR_STATE: WorkflowEditorState = {
  status: 'loading',
  loadError: null,
  server: null,
  baselineDraft: null,
  baselineLayout: null,
  draft: null,
  layout: null,
  draftSeq: 0,
  layoutSeq: 0,
  savedDraftSeq: 0,
  savedLayoutSeq: 0,
  validateSeq: 0,
  past: [],
  future: [],
  lastMergeMeta: null,
  validationIssues: [],
  validating: false,
  validateError: null,
  savingDraft: false,
  savingLayout: false,
  saveError: null,
  conflict: null,
};

function resolveInitialDraftAndLayout(
  detail: AdminWorkflowDetail,
  direction: WorkflowAutoLayoutDirection = 'LR',
): {
  baselineDraft: WorkflowEditorDraft;
  baselineLayout: WorkflowEditorLayout;
} {
  const baselineDraft = toWorkflowEditorDraft(
    detail.editorDraft ?? detail.draftSpec,
  );
  if (detail.editorLayout) {
    const pruned = pruneEditorLayout(baselineDraft, detail.editorLayout);
    const missingAny =
      baselineDraft.nodes.some((node) => !pruned.nodes[node.id]) ||
      !pruned.nodes['__output__'];
    const baselineLayout = missingAny
      ? computeAutoLayout(baselineDraft, pruned, {
          onlyMissing: true,
          direction,
        })
      : pruned;
    return { baselineDraft, baselineLayout };
  }
  const baselineLayout = computeAutoLayout(baselineDraft, null, {
    onlyMissing: true,
    direction,
  });
  return { baselineDraft, baselineLayout };
}

function pushHistoryEntry(
  past: readonly WorkflowHistoryEntry[],
  entry: WorkflowHistoryEntry,
): WorkflowHistoryEntry[] {
  const next = [...past, entry];
  if (next.length > WORKFLOW_EDITOR_HISTORY_LIMIT) {
    return next.slice(next.length - WORKFLOW_EDITOR_HISTORY_LIMIT);
  }
  return next;
}

export function selectIsDraftDirty(state: WorkflowEditorState): boolean {
  if (!state.draft || !state.baselineDraft) return false;
  return JSON.stringify(state.draft) !== JSON.stringify(state.baselineDraft);
}

export function selectIsLayoutDirty(state: WorkflowEditorState): boolean {
  if (!state.layout || !state.baselineLayout) return false;
  return JSON.stringify(state.layout) !== JSON.stringify(state.baselineLayout);
}

export function selectIsDirty(state: WorkflowEditorState): boolean {
  return selectIsDraftDirty(state) || selectIsLayoutDirty(state);
}

export function selectCanUndo(state: WorkflowEditorState): boolean {
  return state.past.length > 0 && state.status === 'ready';
}

export function selectCanRedo(state: WorkflowEditorState): boolean {
  return state.future.length > 0 && state.status === 'ready';
}

export function selectEffectiveEditorStatus(
  state: WorkflowEditorState,
): WorkflowEditorStatus {
  if (state.conflict || state.server?.editorStatus === 'conflict') {
    return 'conflict';
  }
  if (
    state.server?.editorStatus === 'pending' ||
    (state.server?.editorDraft !== null &&
      state.server?.editorDraft !== undefined)
  ) {
    return 'pending';
  }
  if (selectIsDraftDirty(state) && state.validationIssues.length > 0) {
    return 'pending';
  }
  return state.server?.editorStatus ?? 'ready';
}

/**
 * 试跑是否过期：存在待修复草稿或本地业务内容已变时为 true；
 * 仅拖动布局不使试跑过期。
 */
export function selectIsPreviewStale(state: WorkflowEditorState): boolean {
  if (!state.server) return false;
  if (state.server.editorDraft !== null) return true;
  if (selectIsDraftDirty(state)) return true;
  const preview = state.server.latestPreview;
  if (!preview) return false;
  return preview.draftHash !== state.server.draftHash;
}

export function workflowEditorReducer(
  state: WorkflowEditorState,
  action: WorkflowEditorAction,
): WorkflowEditorState {
  switch (action.type) {
    case 'load_start':
      return { ...INITIAL_WORKFLOW_EDITOR_STATE, status: 'loading' };

    case 'load_ok': {
      const { baselineDraft, baselineLayout } = resolveInitialDraftAndLayout(
        action.detail,
        action.direction,
      );
      return {
        status: 'ready',
        loadError: null,
        server: action.detail,
        baselineDraft,
        baselineLayout,
        draft: cloneJsonValue(baselineDraft),
        layout: cloneJsonValue(baselineLayout),
        draftSeq: 0,
        layoutSeq: 0,
        savedDraftSeq: 0,
        savedLayoutSeq: 0,
        validateSeq: 0,
        past: [],
        future: [],
        lastMergeMeta: null,
        validationIssues: [...action.detail.validationIssues],
        validating: false,
        validateError: null,
        savingDraft: false,
        savingLayout: false,
        saveError: null,
        conflict: null,
      };
    }

    case 'load_err':
      return {
        ...state,
        status: 'error',
        loadError: action.message,
      };

    case 'sync_server': {
      const { baselineDraft, baselineLayout } = resolveInitialDraftAndLayout(
        action.detail,
        action.direction,
      );
      const keepDraft = Boolean(action.keepLocalDraft && state.draft);
      const keepLayout = Boolean(action.keepLocalDraft && state.layout);
      return {
        ...state,
        status: 'ready',
        server: action.detail,
        baselineDraft,
        baselineLayout:
          action.detail.editorLayout || !state.baselineLayout
            ? baselineLayout
            : state.baselineLayout,
        draft: keepDraft ? state.draft : cloneJsonValue(baselineDraft),
        layout: keepLayout ? state.layout : cloneJsonValue(baselineLayout),
        validationIssues: keepDraft
          ? state.validationIssues
          : [...action.detail.validationIssues],
        conflict: keepDraft ? state.conflict : null,
      };
    }

    case 'apply_edit': {
      if (!state.draft || !state.layout) return state;
      const nextDraft = action.draft ?? state.draft;
      const nextLayout = action.layout ?? state.layout;
      const draftChanged =
        action.draft !== undefined &&
        JSON.stringify(action.draft) !== JSON.stringify(state.draft);
      const layoutChanged =
        action.layout !== undefined &&
        JSON.stringify(action.layout) !== JSON.stringify(state.layout);

      if (!draftChanged && !layoutChanged) {
        return state;
      }

      const recordHistory = action.recordHistory ?? true;
      const now = action.now ?? Date.now();
      let nextPast = state.past;
      let nextFuture = state.future;
      let nextMergeMeta = state.lastMergeMeta;

      if (recordHistory) {
        const canCoalesce =
          Boolean(action.mergeKey) &&
          Boolean(state.lastMergeMeta) &&
          state.lastMergeMeta!.mergeKey === action.mergeKey &&
          now - state.lastMergeMeta!.timestamp <=
            WORKFLOW_EDITOR_TEXT_MERGE_MS &&
          state.past.length > 0;

        if (canCoalesce) {
          nextMergeMeta = {
            mergeKey: action.mergeKey!,
            timestamp: now,
          };
        } else {
          nextPast = pushHistoryEntry(state.past, {
            draft: cloneJsonValue(state.draft),
            layout: cloneJsonValue(state.layout),
          });
          nextMergeMeta = action.mergeKey
            ? { mergeKey: action.mergeKey, timestamp: now }
            : null;
        }
        nextFuture = [];
      }

      return {
        ...state,
        draft: nextDraft,
        layout: nextLayout,
        draftSeq: draftChanged ? state.draftSeq + 1 : state.draftSeq,
        layoutSeq: layoutChanged ? state.layoutSeq + 1 : state.layoutSeq,
        past: nextPast,
        future: nextFuture,
        lastMergeMeta: nextMergeMeta,
        saveError: null,
      };
    }

    case 'commit_drag_end': {
      if (!state.draft || !state.layout) return state;
      const snapshotLayout = action.snapshotBeforeDrag ?? state.layout;
      const nextLayout = pruneEditorLayout(state.draft, action.layout);
      if (JSON.stringify(snapshotLayout) === JSON.stringify(nextLayout)) {
        return state;
      }
      return {
        ...state,
        layout: nextLayout,
        layoutSeq: state.layoutSeq + 1,
        past: pushHistoryEntry(state.past, {
          draft: cloneJsonValue(state.draft),
          layout: cloneJsonValue(snapshotLayout),
        }),
        future: [],
        lastMergeMeta: null,
        saveError: null,
      };
    }

    case 'apply_compiled_suggestion': {
      if (!state.draft || !state.layout) return state;
      const nextDraft = toWorkflowEditorDraft(action.spec);
      const nextLayout = mergeLayoutForCompiledSpec(
        nextDraft,
        state.layout,
        action.direction,
      );
      const draftChanged =
        JSON.stringify(nextDraft) !== JSON.stringify(state.draft);
      const layoutChanged =
        JSON.stringify(nextLayout) !== JSON.stringify(state.layout);
      if (!draftChanged && !layoutChanged) return state;

      return {
        ...state,
        draft: nextDraft,
        layout: nextLayout,
        draftSeq: draftChanged ? state.draftSeq + 1 : state.draftSeq,
        layoutSeq: layoutChanged ? state.layoutSeq + 1 : state.layoutSeq,
        past: pushHistoryEntry(state.past, {
          draft: cloneJsonValue(state.draft),
          layout: cloneJsonValue(state.layout),
        }),
        future: [],
        lastMergeMeta: null,
        saveError: null,
      };
    }

    case 'apply_auto_layout': {
      if (!state.draft || !state.layout) return state;
      const nextLayout = computeAutoLayout(state.draft, state.layout, {
        onlyMissing: false,
        direction: action.direction,
      });
      if (JSON.stringify(nextLayout) === JSON.stringify(state.layout)) {
        return state;
      }
      return {
        ...state,
        layout: nextLayout,
        layoutSeq: state.layoutSeq + 1,
        past: pushHistoryEntry(state.past, {
          draft: cloneJsonValue(state.draft),
          layout: cloneJsonValue(state.layout),
        }),
        future: [],
        lastMergeMeta: null,
        saveError: null,
      };
    }

    case 'undo': {
      if (!state.draft || !state.layout || state.past.length === 0) {
        return state;
      }
      const previous = state.past[state.past.length - 1];
      const nextPast = state.past.slice(0, -1);
      const draftChanged =
        JSON.stringify(previous.draft) !== JSON.stringify(state.draft);
      const layoutChanged =
        JSON.stringify(previous.layout) !== JSON.stringify(state.layout);

      return {
        ...state,
        draft: cloneJsonValue(previous.draft),
        layout: cloneJsonValue(previous.layout),
        draftSeq: draftChanged ? state.draftSeq + 1 : state.draftSeq,
        layoutSeq: layoutChanged ? state.layoutSeq + 1 : state.layoutSeq,
        past: nextPast,
        future: [
          ...state.future,
          {
            draft: cloneJsonValue(state.draft),
            layout: cloneJsonValue(state.layout),
          },
        ],
        lastMergeMeta: null,
        saveError: null,
      };
    }

    case 'redo': {
      if (!state.draft || !state.layout || state.future.length === 0) {
        return state;
      }
      const next = state.future[state.future.length - 1];
      const nextFuture = state.future.slice(0, -1);
      const draftChanged =
        JSON.stringify(next.draft) !== JSON.stringify(state.draft);
      const layoutChanged =
        JSON.stringify(next.layout) !== JSON.stringify(state.layout);

      return {
        ...state,
        draft: cloneJsonValue(next.draft),
        layout: cloneJsonValue(next.layout),
        draftSeq: draftChanged ? state.draftSeq + 1 : state.draftSeq,
        layoutSeq: layoutChanged ? state.layoutSeq + 1 : state.layoutSeq,
        past: pushHistoryEntry(state.past, {
          draft: cloneJsonValue(state.draft),
          layout: cloneJsonValue(state.layout),
        }),
        future: nextFuture,
        lastMergeMeta: null,
        saveError: null,
      };
    }

    case 'validate_start':
      return {
        ...state,
        validateSeq: Math.max(state.validateSeq, action.seq),
        validating: true,
        validateError: null,
      };

    case 'validate_ok':
      if (action.seq < state.validateSeq) {
        return state;
      }
      return {
        ...state,
        validating: false,
        validateError: null,
        validationIssues: [...action.issues],
      };

    case 'validate_err':
      if (action.seq < state.validateSeq) {
        return state;
      }
      return {
        ...state,
        validating: false,
        validateError: action.message,
      };

    case 'save_start':
      return {
        ...state,
        savingDraft: action.mode === 'draft',
        savingLayout: action.mode === 'layout',
        saveError: null,
        conflict: null,
      };

    case 'save_draft_ok': {
      const nextWorkflow = action.response.workflow;
      const nextBaselineDraft = toWorkflowEditorDraft(
        nextWorkflow.editorDraft ?? nextWorkflow.draftSpec,
      );
      const draftUpToDate = state.draftSeq === action.sentDraftSeq;
      const layoutUpToDate =
        action.includesLayout && state.layoutSeq === action.sentLayoutSeq;

      const serverLayout = nextWorkflow.editorLayout
        ? pruneEditorLayout(nextBaselineDraft, nextWorkflow.editorLayout)
        : state.baselineLayout;

      return {
        ...state,
        server: nextWorkflow,
        baselineDraft: nextBaselineDraft,
        baselineLayout:
          action.includesLayout && serverLayout
            ? serverLayout
            : state.baselineLayout,
        draft: draftUpToDate ? cloneJsonValue(nextBaselineDraft) : state.draft,
        layout:
          layoutUpToDate && serverLayout
            ? cloneJsonValue(serverLayout)
            : state.layout,
        savedDraftSeq: draftUpToDate
          ? action.sentDraftSeq
          : state.savedDraftSeq,
        savedLayoutSeq:
          layoutUpToDate && serverLayout
            ? action.sentLayoutSeq
            : state.savedLayoutSeq,
        validationIssues: draftUpToDate
          ? [...action.response.issues]
          : state.validationIssues,
        savingDraft: false,
        savingLayout: false,
        saveError: null,
        conflict: null,
      };
    }

    case 'save_layout_ok': {
      const nextBaselineLayout = pruneEditorLayout(
        state.baselineDraft ?? state.draft ?? ({ nodes: [] } as never),
        action.response.editorLayout,
      );
      const layoutUpToDate = state.layoutSeq === action.sentLayoutSeq;
      const nextServer: AdminWorkflowDetail | null = state.server
        ? {
            ...state.server,
            editorLayout: cloneJsonValue(nextBaselineLayout),
            layoutRevision: action.response.layoutRevision,
            layoutUpdatedAt: action.response.layoutUpdatedAt,
          }
        : null;

      return {
        ...state,
        server: nextServer,
        baselineLayout: nextBaselineLayout,
        layout: layoutUpToDate
          ? cloneJsonValue(nextBaselineLayout)
          : state.layout,
        savedLayoutSeq: layoutUpToDate
          ? action.sentLayoutSeq
          : state.savedLayoutSeq,
        savingDraft: false,
        savingLayout: false,
        saveError: null,
        conflict: null,
      };
    }

    case 'save_conflict':
      return {
        ...state,
        savingDraft: false,
        savingLayout: false,
        conflict: action.conflict,
      };

    case 'save_err':
      return {
        ...state,
        savingDraft: false,
        savingLayout: false,
        saveError: action.message,
      };

    case 'clear_save_error':
      return {
        ...state,
        saveError: null,
      };

    case 'reset_draft_ok': {
      const { baselineDraft, baselineLayout } = resolveInitialDraftAndLayout(
        action.detail,
        action.direction,
      );
      return {
        ...state,
        status: 'ready',
        server: action.detail,
        baselineDraft,
        baselineLayout,
        draft: cloneJsonValue(baselineDraft),
        layout: cloneJsonValue(baselineLayout),
        draftSeq: state.draftSeq + 1,
        layoutSeq: state.layoutSeq + 1,
        savedDraftSeq: state.draftSeq + 1,
        savedLayoutSeq: state.layoutSeq + 1,
        past: [],
        future: [],
        lastMergeMeta: null,
        validationIssues: [...action.detail.validationIssues],
        savingDraft: false,
        savingLayout: false,
        saveError: null,
        conflict: null,
      };
    }
  }
}

export type SaveQueueMode = 'draft' | 'layout';

export interface SaveQueueOutcome<T = unknown> {
  ok: boolean;
  aborted?: boolean;
  result?: T;
  error?: unknown;
}

/**
 * 单飞保存队列：
 * - 任一时刻最多一个进行中的写请求；
 * - 保存期间收到新请求时合入待发送队列（`draft` 优先级高于 `layout`）；
 * - 前序成功后自动以最新修订号与最新草稿继续派发后续保存；
 * - 遇到 409 冲突或异常时清空待发送队列，防止重复撞车。
 */
export class WorkflowSaveQueue {
  private active = false;
  private generation = 0;
  private pendingMode: SaveQueueMode | null = null;
  private currentWaiters: Array<(outcome: SaveQueueOutcome) => void> = [];
  private nextWaiters: Array<(outcome: SaveQueueOutcome) => void> = [];

  constructor(
    private readonly executor: (
      mode: SaveQueueMode,
    ) => Promise<SaveQueueOutcome>,
  ) {}

  isInFlight(): boolean {
    return this.active;
  }

  hasPending(): boolean {
    return this.pendingMode !== null;
  }

  reset(): void {
    this.generation += 1;
    this.active = false;
    this.pendingMode = null;
    for (const resolve of this.currentWaiters) {
      resolve({ ok: false, aborted: true });
    }
    for (const resolve of this.nextWaiters) {
      resolve({ ok: false, aborted: true });
    }
    this.currentWaiters = [];
    this.nextWaiters = [];
  }

  enqueue(mode: SaveQueueMode): Promise<SaveQueueOutcome> {
    return new Promise((resolve) => {
      if (this.active) {
        this.pendingMode =
          this.pendingMode === 'draft' || mode === 'draft' ? 'draft' : 'layout';
        this.nextWaiters.push(resolve);
        return;
      }

      this.active = true;
      this.currentWaiters = [resolve];
      void this.drain(mode, this.generation);
    });
  }

  private async drain(mode: SaveQueueMode, gen: number): Promise<void> {
    let outcome: SaveQueueOutcome;
    try {
      outcome = await this.executor(mode);
    } catch (error) {
      outcome = { ok: false, error };
    }

    if (gen !== this.generation) {
      return;
    }

    const waiters = this.currentWaiters;
    this.currentWaiters = [];
    for (const resolve of waiters) {
      resolve(outcome);
    }

    if (gen !== this.generation) {
      return;
    }

    if (!outcome.ok) {
      // 409 冲突或失败时放弃后续队列，等待用户解决
      this.active = false;
      this.pendingMode = null;
      const dropped = this.nextWaiters;
      this.nextWaiters = [];
      for (const resolve of dropped) {
        resolve(outcome);
      }
      return;
    }

    const followUp = this.pendingMode;
    if (!followUp) {
      this.active = false;
      return;
    }

    this.pendingMode = null;
    this.currentWaiters = this.nextWaiters;
    this.nextWaiters = [];
    await this.drain(followUp, gen);
  }
}

export interface ValidateSchedulerCallbacks {
  onStart?: (seq: number) => void;
  onResult: (seq: number, result: AdminWorkflowValidateResponse) => void;
  onError?: (seq: number, error: unknown) => void;
}

/**
 * 带防抖、`AbortController` 取消和单调序号保护的校验调度器。
 */
export class WorkflowValidateScheduler {
  private seq = 0;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private controller: AbortController | null = null;

  constructor(
    private readonly validateFn: (
      draft: WorkflowEditorDraft,
      signal: AbortSignal,
    ) => Promise<AdminWorkflowValidateResponse>,
    private readonly delayMs = WORKFLOW_VALIDATE_DEBOUNCE_MS,
  ) {}

  getLatestSeq(): number {
    return this.seq;
  }

  cancel(): void {
    if (this.timer !== null) {
      clearTimeout(this.timer);
      this.timer = null;
    }
    if (this.controller) {
      this.controller.abort();
      this.controller = null;
    }
  }

  schedule(
    draft: WorkflowEditorDraft,
    callbacks: ValidateSchedulerCallbacks,
  ): number {
    this.cancel();
    const assignedSeq = this.seq + 1;
    this.seq = assignedSeq;
    this.timer = setTimeout(() => {
      this.timer = null;
      void this.executeWithSeq(assignedSeq, cloneJsonValue(draft), callbacks);
    }, this.delayMs);
    return assignedSeq;
  }

  runNow(
    draft: WorkflowEditorDraft,
    callbacks: ValidateSchedulerCallbacks,
  ): Promise<AdminWorkflowValidateResponse | null> {
    this.cancel();
    const assignedSeq = this.seq + 1;
    this.seq = assignedSeq;
    return this.executeWithSeq(assignedSeq, cloneJsonValue(draft), callbacks);
  }

  private async executeWithSeq(
    assignedSeq: number,
    draftSnapshot: WorkflowEditorDraft,
    callbacks: ValidateSchedulerCallbacks,
  ): Promise<AdminWorkflowValidateResponse | null> {
    const controller = new AbortController();
    this.controller = controller;
    callbacks.onStart?.(assignedSeq);

    try {
      const response = await this.validateFn(draftSnapshot, controller.signal);
      if (assignedSeq !== this.seq || controller.signal.aborted) {
        return null;
      }
      callbacks.onResult(assignedSeq, response);
      return response;
    } catch (error) {
      if (assignedSeq !== this.seq || controller.signal.aborted) {
        return null;
      }
      callbacks.onError?.(assignedSeq, error);
      return null;
    } finally {
      if (this.controller === controller) {
        this.controller = null;
      }
    }
  }
}
