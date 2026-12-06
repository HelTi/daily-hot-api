import { useCallback, useEffect, useMemo, useReducer } from 'react';
import type { AdminWorkflowDetail, WorkflowSpecV1 } from '@contracts';
import {
  AdminApiError,
  describeAdminError,
  getWorkflowDetail,
  saveWorkflowDraft,
} from '../../../api/admin';
import { useLeaveGuard } from '../../../hooks/useLeaveGuard';

export interface WorkflowDraftConflict {
  expectedRevision: number;
  currentRevision: number | null;
  message: string;
}

interface State {
  status: 'loading' | 'ready' | 'error';
  loadError: string | null;
  server: AdminWorkflowDetail | null;
  localSpec: WorkflowSpecV1 | null;
  saving: boolean;
  saveError: string | null;
  conflict: WorkflowDraftConflict | null;
}

type Action =
  | { type: 'load_start' }
  | { type: 'load_ok'; detail: AdminWorkflowDetail }
  | { type: 'load_err'; message: string }
  | {
      type: 'sync_server';
      detail: AdminWorkflowDetail;
      keepLocalDraft?: boolean;
    }
  | { type: 'edit_spec'; spec: WorkflowSpecV1 }
  | { type: 'reset_local' }
  | { type: 'save_start' }
  | { type: 'save_ok'; detail: AdminWorkflowDetail }
  | {
      type: 'save_conflict';
      expectedRevision: number;
      currentRevision: number | null;
      message: string;
    }
  | { type: 'save_err'; message: string };

const INITIAL_STATE: State = {
  status: 'loading',
  loadError: null,
  server: null,
  localSpec: null,
  saving: false,
  saveError: null,
  conflict: null,
};

function reducer(state: State, action: Action): State {
  switch (action.type) {
    case 'load_start':
      return { ...INITIAL_STATE, status: 'loading' };
    case 'load_ok':
      return {
        status: 'ready',
        loadError: null,
        server: action.detail,
        localSpec: action.detail.draftSpec,
        saving: false,
        saveError: null,
        conflict: null,
      };
    case 'load_err':
      return {
        ...state,
        status: 'error',
        loadError: action.message,
      };
    case 'sync_server':
      return {
        ...state,
        status: 'ready',
        server: action.detail,
        localSpec: action.keepLocalDraft
          ? (state.localSpec ?? action.detail.draftSpec)
          : action.detail.draftSpec,
        conflict: action.keepLocalDraft ? state.conflict : null,
      };
    case 'edit_spec':
      return {
        ...state,
        localSpec: action.spec,
        saveError: null,
      };
    case 'reset_local':
      return {
        ...state,
        localSpec: state.server?.draftSpec ?? null,
        saveError: null,
        conflict: null,
      };
    case 'save_start':
      return {
        ...state,
        saving: true,
        saveError: null,
        conflict: null,
      };
    case 'save_ok':
      return {
        ...state,
        server: action.detail,
        localSpec: action.detail.draftSpec,
        saving: false,
        saveError: null,
        conflict: null,
      };
    case 'save_conflict':
      return {
        ...state,
        saving: false,
        conflict: {
          expectedRevision: action.expectedRevision,
          currentRevision: action.currentRevision,
          message: action.message,
        },
      };
    case 'save_err':
      return {
        ...state,
        saving: false,
        saveError: action.message,
      };
  }
}

export function useWorkflowDraft(workflowId: string) {
  const [state, dispatch] = useReducer(reducer, INITIAL_STATE);
  const { setGuard } = useLeaveGuard();

  const isDirty = useMemo(() => {
    if (!state.server || !state.localSpec) return false;
    return (
      JSON.stringify(state.localSpec) !== JSON.stringify(state.server.draftSpec)
    );
  }, [state.server, state.localSpec]);

  const reload = useCallback(
    async (opts: { keepLocalDraft?: boolean } = {}) => {
      if (!opts.keepLocalDraft) dispatch({ type: 'load_start' });
      try {
        const detail = await getWorkflowDetail(workflowId);
        if (opts.keepLocalDraft) {
          dispatch({ type: 'sync_server', detail, keepLocalDraft: true });
        } else {
          dispatch({ type: 'load_ok', detail });
        }
        return detail;
      } catch (error) {
        if (!opts.keepLocalDraft) {
          dispatch({ type: 'load_err', message: describeAdminError(error) });
        }
        return null;
      }
    },
    [workflowId],
  );

  useEffect(() => {
    void reload();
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

  const updateLocalSpec = useCallback((spec: WorkflowSpecV1) => {
    dispatch({ type: 'edit_spec', spec });
  }, []);

  const resetLocalDraft = useCallback(() => {
    dispatch({ type: 'reset_local' });
  }, []);

  const syncServerDetail = useCallback(
    (detail: AdminWorkflowDetail, keepLocalDraft = false) => {
      dispatch({ type: 'sync_server', detail, keepLocalDraft });
    },
    [],
  );

  const saveDraft =
    useCallback(async (): Promise<AdminWorkflowDetail | null> => {
      if (!state.server || !state.localSpec) return null;
      dispatch({ type: 'save_start' });
      try {
        const updated = await saveWorkflowDraft(workflowId, {
          baseRevision: state.server.editRevision,
          spec: state.localSpec,
        });
        dispatch({ type: 'save_ok', detail: updated });
        return updated;
      } catch (error) {
        if (error instanceof AdminApiError && error.status === 409) {
          dispatch({
            type: 'save_conflict',
            expectedRevision: state.server.editRevision,
            currentRevision: error.currentRevision ?? null,
            message: describeAdminError(error),
          });
        } else {
          dispatch({ type: 'save_err', message: describeAdminError(error) });
        }
        return null;
      }
    }, [state.localSpec, state.server, workflowId]);

  return {
    ...state,
    isDirty,
    reload,
    updateLocalSpec,
    resetLocalDraft,
    syncServerDetail,
    saveDraft,
  };
}
