import { useCallback, useEffect, useMemo, useReducer, useRef } from 'react';
import type {
  AdminWorkflowDetail,
  AdminWorkflowSaveEditorDraftResponse,
  AdminWorkflowSaveEditorLayoutResponse,
  AdminWorkflowValidateResponse,
  WorkflowEditorDraft,
  WorkflowEditorLayout,
  WorkflowSpecV1,
} from '@contracts';
import {
  AdminApiError,
  describeAdminError,
  getWorkflowDetail,
  resetWorkflowEditorDraft,
  saveWorkflowEditorDraft,
  saveWorkflowEditorLayout,
  validateWorkflowDraft,
} from '../../../api/admin';
import { useLeaveGuard } from '../../../hooks/useLeaveGuard';
import {
  type WorkflowAutoLayoutDirection,
  pruneEditorLayout,
} from '../utils/workflowGraphAdapter';
import {
  INITIAL_WORKFLOW_EDITOR_STATE,
  type SaveQueueMode,
  type SaveQueueOutcome,
  WORKFLOW_VALIDATE_DEBOUNCE_MS,
  type WorkflowEditorAction,
  type WorkflowEditorConflict,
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
} from './workflowEditorState';

export type { WorkflowEditorConflict };

export interface UseWorkflowEditorOptions {
  /** 是否在业务草稿变动后自动防抖调用 `POST /:id/validate`，默认 true。 */
  autoValidate?: boolean;
  validateDebounceMs?: number;
  layoutDirection?: WorkflowAutoLayoutDirection;
}

export function useWorkflowEditor(
  workflowId: string,
  options: UseWorkflowEditorOptions = {},
) {
  const autoValidate = options.autoValidate ?? true;
  const validateDebounceMs =
    options.validateDebounceMs ?? WORKFLOW_VALIDATE_DEBOUNCE_MS;
  const layoutDirection: WorkflowAutoLayoutDirection =
    options.layoutDirection ?? 'LR';

  const [state, rawDispatch] = useReducer(
    workflowEditorReducer,
    INITIAL_WORKFLOW_EDITOR_STATE,
  );
  const { setGuard } = useLeaveGuard();

  const stateRef = useRef(INITIAL_WORKFLOW_EDITOR_STATE);
  const dispatch = useCallback((action: WorkflowEditorAction) => {
    stateRef.current = workflowEditorReducer(stateRef.current, action);
    rawDispatch(action);
  }, []);

  const workflowIdRef = useRef(workflowId);
  workflowIdRef.current = workflowId;

  const isDraftDirty = useMemo(() => selectIsDraftDirty(state), [state]);
  const isLayoutDirty = useMemo(() => selectIsLayoutDirty(state), [state]);
  const isDirty = useMemo(() => selectIsDirty(state), [state]);
  const canUndo = useMemo(() => selectCanUndo(state), [state]);
  const canRedo = useMemo(() => selectCanRedo(state), [state]);
  const effectiveEditorStatus = useMemo(
    () => selectEffectiveEditorStatus(state),
    [state],
  );
  const isPreviewStale = useMemo(() => selectIsPreviewStale(state), [state]);

  const executeSave = useCallback(
    async (mode: SaveQueueMode): Promise<SaveQueueOutcome> => {
      const current = stateRef.current;
      const server = current.server;
      const draft = current.draft;
      const layout = current.layout;
      if (!server || !draft || !layout) {
        return { ok: false, aborted: true };
      }

      const activeId = workflowIdRef.current;
      const sentDraftSeq = current.draftSeq;
      const sentLayoutSeq = current.layoutSeq;
      const draftDirtyNow = selectIsDraftDirty(current);
      const layoutDirtyNow = selectIsLayoutDirty(current);

      // 若存在未保存业务改动或新节点坐标尚未落盘，布局保存合并为 editor-draft 原子提交
      const effectiveMode: SaveQueueMode =
        mode === 'layout' && draftDirtyNow ? 'draft' : mode;

      dispatch({ type: 'save_start', mode: effectiveMode });

      try {
        if (effectiveMode === 'draft') {
          const includesLayout = layoutDirtyNow || server.editorLayout === null;
          const cleanLayout = includesLayout
            ? pruneEditorLayout(draft, layout)
            : undefined;
          const response = await saveWorkflowEditorDraft(activeId, {
            baseRevision: server.editRevision,
            baseEditorRevision: server.editorRevision,
            draft,
            ...(cleanLayout
              ? {
                  layout: {
                    baseLayoutRevision: server.layoutRevision,
                    value: cleanLayout,
                  },
                }
              : {}),
          });
          if (workflowIdRef.current !== activeId) {
            return { ok: false, aborted: true };
          }
          dispatch({
            type: 'save_draft_ok',
            response,
            sentDraftSeq,
            sentLayoutSeq,
            includesLayout,
          });
          return { ok: true, result: response };
        }

        const cleanLayout = pruneEditorLayout(draft, layout);
        const response = await saveWorkflowEditorLayout(activeId, {
          baseEditorRevision: server.editorRevision,
          baseLayoutRevision: server.layoutRevision,
          layout: cleanLayout,
        });
        if (workflowIdRef.current !== activeId) {
          return { ok: false, aborted: true };
        }
        dispatch({
          type: 'save_layout_ok',
          response,
          sentLayoutSeq,
        });
        return { ok: true, result: response };
      } catch (error) {
        if (workflowIdRef.current !== activeId) {
          return { ok: false, aborted: true };
        }
        if (error instanceof AdminApiError && error.status === 409) {
          dispatch({
            type: 'save_conflict',
            conflict: {
              expectedRevision: server.editRevision,
              expectedEditorRevision: server.editorRevision,
              expectedLayoutRevision: server.layoutRevision,
              currentRevision: error.currentRevision ?? null,
              currentEditorRevision: error.currentEditorRevision ?? null,
              currentLayoutRevision: error.currentLayoutRevision ?? null,
              message: describeAdminError(error),
            },
          });
        } else {
          dispatch({ type: 'save_err', message: describeAdminError(error) });
        }
        return { ok: false, error };
      }
    },
    [],
  );

  const saveQueueRef = useRef<WorkflowSaveQueue | null>(null);
  if (!saveQueueRef.current) {
    saveQueueRef.current = new WorkflowSaveQueue(executeSave);
  }

  const validateSchedulerRef = useRef<WorkflowValidateScheduler | null>(null);
  if (!validateSchedulerRef.current) {
    validateSchedulerRef.current = new WorkflowValidateScheduler(
      (draft, signal) =>
        validateWorkflowDraft(workflowIdRef.current, { draft }, signal),
      validateDebounceMs,
    );
  }

  const reload = useCallback(
    async (opts: { keepLocalDraft?: boolean } = {}) => {
      if (!opts.keepLocalDraft) {
        validateSchedulerRef.current?.cancel();
        saveQueueRef.current?.reset();
        dispatch({ type: 'load_start' });
      }
      try {
        const detail = await getWorkflowDetail(workflowId);
        if (workflowIdRef.current !== workflowId) return null;
        if (opts.keepLocalDraft) {
          dispatch({
            type: 'sync_server',
            detail,
            keepLocalDraft: true,
            direction: layoutDirection,
          });
        } else {
          dispatch({
            type: 'load_ok',
            detail,
            direction: layoutDirection,
          });
        }
        return detail;
      } catch (error) {
        if (workflowIdRef.current !== workflowId) return null;
        if (!opts.keepLocalDraft) {
          dispatch({ type: 'load_err', message: describeAdminError(error) });
        }
        return null;
      }
    },
    [layoutDirection, workflowId],
  );

  useEffect(() => {
    void reload();
    return () => {
      validateSchedulerRef.current?.cancel();
      saveQueueRef.current?.reset();
    };
  }, [reload]);

  useEffect(() => {
    setGuard(() => isDirty);
    return () => setGuard(null);
  }, [isDirty, setGuard]);

  useEffect(() => {
    if (!isDirty) return;
    const handler = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = '';
    };
    window.addEventListener('beforeunload', handler);
    return () => window.removeEventListener('beforeunload', handler);
  }, [isDirty]);

  useEffect(() => {
    if (!autoValidate) return;
    if (state.status !== 'ready' || !state.draft || state.draftSeq === 0) {
      return;
    }
    const scheduler = validateSchedulerRef.current;
    if (!scheduler) return;
    scheduler.schedule(state.draft, {
      onStart: (seq) => dispatch({ type: 'validate_start', seq }),
      onResult: (seq, result) =>
        dispatch({ type: 'validate_ok', seq, issues: result.issues }),
      onError: (seq, error) =>
        dispatch({
          type: 'validate_err',
          seq,
          message: describeAdminError(error),
        }),
    });
  }, [autoValidate, state.draft, state.draftSeq, state.status]);

  const applyDraftChange = useCallback(
    (
      nextDraft: WorkflowEditorDraft,
      opts?: {
        layout?: WorkflowEditorLayout;
        recordHistory?: boolean;
        mergeKey?: string;
      },
    ) => {
      dispatch({
        type: 'apply_edit',
        draft: nextDraft,
        layout: opts?.layout,
        recordHistory: opts?.recordHistory,
        mergeKey: opts?.mergeKey,
      });
    },
    [],
  );

  const applyLayoutChange = useCallback(
    (
      nextLayout: WorkflowEditorLayout,
      opts?: { recordHistory?: boolean; mergeKey?: string },
    ) => {
      dispatch({
        type: 'apply_edit',
        layout: nextLayout,
        recordHistory: opts?.recordHistory,
        mergeKey: opts?.mergeKey,
      });
    },
    [],
  );

  const commitDragEnd = useCallback(
    (
      nextLayout: WorkflowEditorLayout,
      snapshotBeforeDrag?: WorkflowEditorLayout,
    ) => {
      dispatch({
        type: 'commit_drag_end',
        layout: nextLayout,
        snapshotBeforeDrag,
      });
    },
    [],
  );

  const applyCompiledSuggestion = useCallback(
    (spec: WorkflowSpecV1) => {
      dispatch({
        type: 'apply_compiled_suggestion',
        spec,
        direction: layoutDirection,
      });
    },
    [layoutDirection],
  );

  const applyAutoLayout = useCallback(
    (direction?: WorkflowAutoLayoutDirection) => {
      dispatch({
        type: 'apply_auto_layout',
        direction: direction ?? layoutDirection,
      });
    },
    [layoutDirection],
  );

  const undo = useCallback(() => {
    dispatch({ type: 'undo' });
  }, []);

  const redo = useCallback(() => {
    dispatch({ type: 'redo' });
  }, []);

  const syncServerDetail = useCallback(
    (detail: AdminWorkflowDetail, keepLocalDraft = false) => {
      dispatch({
        type: 'sync_server',
        detail,
        keepLocalDraft,
        direction: layoutDirection,
      });
    },
    [layoutDirection],
  );

  const validateNow =
    useCallback(async (): Promise<AdminWorkflowValidateResponse | null> => {
      const currentDraft = stateRef.current.draft;
      const scheduler = validateSchedulerRef.current;
      if (!currentDraft || !scheduler) return null;
      return scheduler.runNow(currentDraft, {
        onStart: (seq) => dispatch({ type: 'validate_start', seq }),
        onResult: (seq, result) =>
          dispatch({ type: 'validate_ok', seq, issues: result.issues }),
        onError: (seq, error) =>
          dispatch({
            type: 'validate_err',
            seq,
            message: describeAdminError(error),
          }),
      });
    }, []);

  const saveDraft =
    useCallback(async (): Promise<AdminWorkflowSaveEditorDraftResponse | null> => {
      const queue = saveQueueRef.current;
      if (!queue) return null;
      const outcome = await queue.enqueue('draft');
      if (!outcome.ok) return null;
      return (outcome.result as AdminWorkflowSaveEditorDraftResponse) ?? null;
    }, []);

  const saveLayout = useCallback(async (): Promise<
    | AdminWorkflowSaveEditorLayoutResponse
    | AdminWorkflowSaveEditorDraftResponse
    | null
  > => {
    const queue = saveQueueRef.current;
    if (!queue) return null;
    const outcome = await queue.enqueue('layout');
    if (!outcome.ok) return null;
    return (
      (outcome.result as
        | AdminWorkflowSaveEditorLayoutResponse
        | AdminWorkflowSaveEditorDraftResponse) ?? null
    );
  }, []);

  const resetPendingDraft =
    useCallback(async (): Promise<AdminWorkflowDetail | null> => {
      const server = stateRef.current.server;
      if (!server) return null;
      validateSchedulerRef.current?.cancel();
      const activeId = workflowIdRef.current;
      dispatch({ type: 'save_start', mode: 'draft' });
      try {
        const detail = await resetWorkflowEditorDraft(activeId, {
          baseRevision: server.editRevision,
          baseEditorRevision: server.editorRevision,
        });
        if (workflowIdRef.current !== activeId) return null;
        dispatch({
          type: 'reset_draft_ok',
          detail,
          direction: layoutDirection,
        });
        return detail;
      } catch (error) {
        if (workflowIdRef.current !== activeId) return null;
        if (error instanceof AdminApiError && error.status === 409) {
          dispatch({
            type: 'save_conflict',
            conflict: {
              expectedRevision: server.editRevision,
              expectedEditorRevision: server.editorRevision,
              expectedLayoutRevision: server.layoutRevision,
              currentRevision: error.currentRevision ?? null,
              currentEditorRevision: error.currentEditorRevision ?? null,
              currentLayoutRevision: error.currentLayoutRevision ?? null,
              message: describeAdminError(error),
            },
          });
        } else {
          dispatch({ type: 'save_err', message: describeAdminError(error) });
        }
        return null;
      }
    }, [layoutDirection]);

  return {
    ...state,
    isDraftDirty,
    isLayoutDirty,
    isDirty,
    canUndo,
    canRedo,
    effectiveEditorStatus,
    isPreviewStale,
    reload,
    syncServerDetail,
    applyDraftChange,
    applyLayoutChange,
    commitDragEnd,
    applyCompiledSuggestion,
    applyAutoLayout,
    undo,
    redo,
    validateNow,
    saveDraft,
    saveLayout,
    resetPendingDraft,
  };
}
