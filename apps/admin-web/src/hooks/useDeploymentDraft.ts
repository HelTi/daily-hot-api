import { useCallback, useEffect, useMemo, useReducer } from 'react';
import type {
  AdminDeploymentCommitRequest,
  AdminDeploymentField,
  AdminDeploymentKey,
  AdminDeploymentSettingsResponse,
} from '@contracts';
import {
  AdminApiError,
  describeAdminError,
  fieldErrorsToRecord,
  getDeploymentSettings,
  updateDeploymentSettings,
} from '../api/admin';

/**
 * 部署配置草稿。
 *
 * 与运行时配置不同，这里的覆盖项写在启动层文件里，保存后必须重启进程才生效。
 * 草稿只记录用户显式改过的字段，未改过的字段按服务端状态推导：
 * - 文件里已有覆盖 -> 自定义模式，非敏感字段预填覆盖预览（敏感字段绝不回显）；
 * - 没有覆盖 -> 继承启动配置。
 *
 * 保存时构造最小 set / reset：继承且当前有覆盖才 reset；自定义非敏感字段直接
 * set；敏感字段只有输入非空才 set。Redis 密码可以显式选择「无密码」。
 */

export type DeploymentMode = 'inherit' | 'custom' | 'no-password';

export interface DeploymentDraftEntry {
  mode: DeploymentMode;
  /** 文本控件的原始输入；整数也按字符串保存，空值/非法输入留在输入框里校验。 */
  raw: string;
}

/** 保存/测试要提交的覆盖变更。 */
export interface DeploymentChanges {
  set: Record<string, string | number>;
  reset: AdminDeploymentKey[];
}

export type DeploymentSaveResult = 'saved' | 'conflict' | 'failed' | 'skipped';

export interface DeploymentConflictState {
  expectedRevision: number;
  currentRevision: number | null;
  /** 冲突后重新拉取最新值失败时的提示；草稿仍保留。 */
  refreshError: string | null;
}

type LoadStatus = 'loading' | 'ready' | 'error';

interface DeploymentDraftState {
  status: LoadStatus;
  loadError: string | null;
  server: AdminDeploymentSettingsResponse | null;
  drafts: Record<string, DeploymentDraftEntry>;
  reloading: boolean;
  saving: boolean;
  saveError: string | null;
  fieldErrors: Record<string, string>;
  conflict: DeploymentConflictState | null;
}

const EMPTY_FIELDS: AdminDeploymentField[] = [];

function initialDeploymentDraftState(): DeploymentDraftState {
  return {
    status: 'loading',
    loadError: null,
    server: null,
    drafts: {},
    reloading: false,
    saving: false,
    saveError: null,
    fieldErrors: {},
    conflict: null,
  };
}

/** 服务端状态对应的初始草稿：已有覆盖进自定义，否则继承启动配置。 */
export function initialDeploymentEntry(
  field: AdminDeploymentField,
): DeploymentDraftEntry {
  if (!field.overridden) return { mode: 'inherit', raw: '' };
  if (field.key === 'REDIS_PASSWORD' && field.overrideConfigured === false) {
    return { mode: 'no-password', raw: '' };
  }
  return {
    mode: 'custom',
    raw: field.secret ? '' : field.overridePreview,
  };
}

/** 从「继承」切到「自定义」时输入框的初始值。 */
function defaultCustomRaw(field: AdminDeploymentField): string {
  if (field.secret) return '';
  return field.overridden
    ? field.overridePreview
    : (field.baselinePreview ?? field.currentPreview);
}

function entryFor(
  field: AdminDeploymentField,
  drafts: Record<string, DeploymentDraftEntry>,
): DeploymentDraftEntry {
  return drafts[field.key] ?? initialDeploymentEntry(field);
}

function entryMatchesInitial(
  field: AdminDeploymentField,
  entry: DeploymentDraftEntry,
): boolean {
  const initial = initialDeploymentEntry(field);
  if (entry.mode !== initial.mode) return false;
  if (entry.mode === 'custom') return entry.raw === initial.raw;
  return true;
}

/**
 * 本地校验：文案尽量与后端逐键校验保持一致。只在「自定义」模式下校验，
 * 继承模式不会提交该键。
 */
function validateCustomRaw(
  field: AdminDeploymentField,
  raw: string,
): string | null {
  switch (field.key) {
    case 'MONGODB_URI': {
      const value = raw.trim();
      if (value === '') {
        // 已有覆盖时留空表示保留现有覆盖，不算错误。
        return field.overridden
          ? null
          : '不能为空；恢复启动配置请使用「继承启动配置」';
      }
      const maxLength = field.maxLength ?? 2048;
      if (value.length > maxLength) {
        return `长度不能超过 ${maxLength} 个字符`;
      }
      if (/\s/.test(value)) return '连接串不能包含空白字符';
      if (
        !value.startsWith('mongodb://') &&
        !value.startsWith('mongodb+srv://')
      ) {
        return '必须以 mongodb:// 或 mongodb+srv:// 开头';
      }
      return null;
    }
    case 'REDIS_HOST': {
      const value = raw.trim();
      if (value === '') return '不能为空';
      const maxLength = field.maxLength ?? 255;
      if (value.length > maxLength) {
        return `长度不能超过 ${maxLength} 个字符`;
      }
      if (/[\s/]/.test(value)) {
        return '只填写主机名或 IP，不要包含协议、端口或路径';
      }
      return null;
    }
    case 'REDIS_PORT': {
      const text = raw.trim();
      if (text === '') return '必须是整数';
      const port = Number(text);
      const min = field.min ?? 1;
      const max = field.max ?? 65535;
      if (!Number.isInteger(port)) return '必须是整数';
      if (port < min || port > max) return `取值范围 ${min}–${max}`;
      return null;
    }
    case 'REDIS_PASSWORD': {
      if (raw === '' && !field.overrideConfigured)
        return '请输入密码，或选择「无密码」';
      if (/[\r\n]/.test(raw)) return '不能包含换行';
      const maxLength = field.maxLength ?? 512;
      if (raw.length > maxLength) {
        return `长度不能超过 ${maxLength} 个字符`;
      }
      return null;
    }
    default:
      return null;
  }
}

function collectValidationErrors(
  fields: AdminDeploymentField[],
  drafts: Record<string, DeploymentDraftEntry>,
): Record<string, string> {
  const errors: Record<string, string> = {};
  for (const field of fields) {
    const entry = entryFor(field, drafts);
    if (entry.mode !== 'custom') continue;
    const message = validateCustomRaw(field, entry.raw);
    if (message) errors[field.key] = message;
  }
  return errors;
}

/** 构造本次要提交的最小 set / reset；本地校验不通过的键不提交。 */
function buildChanges(
  fields: AdminDeploymentField[],
  drafts: Record<string, DeploymentDraftEntry>,
): DeploymentChanges {
  const changes: DeploymentChanges = { set: {}, reset: [] };
  for (const field of fields) {
    const entry = entryFor(field, drafts);
    if (entry.mode === 'inherit') {
      if (field.overridden) changes.reset.push(field.key);
      continue;
    }
    if (entry.mode === 'no-password') {
      if (
        field.key === 'REDIS_PASSWORD' &&
        !entryMatchesInitial(field, entry)
      ) {
        changes.set[field.key] = '';
      }
      continue;
    }
    if (validateCustomRaw(field, entry.raw) !== null) continue;
    if (field.secret) {
      const raw = field.key === 'MONGODB_URI' ? entry.raw.trim() : entry.raw;
      if (raw !== '') changes.set[field.key] = raw;
      continue;
    }
    if (field.key === 'REDIS_PORT') {
      const port = Number(entry.raw.trim());
      const overridePort = Number(field.overridePreview);
      // 覆盖值没变时不重复提交，避免「保存成功但版本没变」的困惑。
      if (
        field.overridden &&
        Number.isInteger(overridePort) &&
        overridePort === port
      ) {
        continue;
      }
      changes.set[field.key] = port;
      continue;
    }
    const value = entry.raw.trim();
    if (field.overridden && field.overridePreview === value) continue;
    changes.set[field.key] = value;
  }
  return changes;
}

function omitKey(
  record: Record<string, string>,
  key: string,
): Record<string, string> {
  if (!(key in record)) return record;
  const next = { ...record };
  delete next[key];
  return next;
}

type Action =
  | { type: 'loading' }
  | { type: 'loaded'; server: AdminDeploymentSettingsResponse }
  | { type: 'loadFailed'; message: string }
  | { type: 'reloading' }
  | { type: 'reloaded'; server: AdminDeploymentSettingsResponse }
  | { type: 'reloadFailed' }
  | { type: 'modeChanged'; field: AdminDeploymentField; mode: DeploymentMode }
  | { type: 'rawChanged'; field: AdminDeploymentField; raw: string }
  | { type: 'discarded' }
  | { type: 'saving' }
  | { type: 'saveFailed'; message: string; fieldErrors: Record<string, string> }
  | {
      type: 'saveConflict';
      expectedRevision: number;
      currentRevision: number | null;
    }
  | { type: 'conflictRefreshed'; server: AdminDeploymentSettingsResponse }
  | { type: 'conflictRefreshFailed'; message: string }
  | { type: 'saveSucceeded'; server: AdminDeploymentSettingsResponse }
  | { type: 'saveErrorCleared' };

function reducer(
  state: DeploymentDraftState,
  action: Action,
): DeploymentDraftState {
  switch (action.type) {
    case 'loading':
      return initialDeploymentDraftState();
    case 'loaded':
      return {
        status: 'ready',
        loadError: null,
        server: action.server,
        drafts: {},
        reloading: false,
        saving: false,
        saveError: null,
        fieldErrors: {},
        conflict: null,
      };
    case 'loadFailed':
      return { ...state, status: 'error', loadError: action.message };
    case 'reloading':
      return { ...state, reloading: true };
    case 'reloaded':
      return {
        ...state,
        server: action.server,
        drafts: {},
        reloading: false,
        saveError: null,
        fieldErrors: {},
        conflict: null,
      };
    case 'reloadFailed':
      return { ...state, reloading: false };
    case 'modeChanged': {
      const current = entryFor(action.field, state.drafts);
      const raw =
        action.mode === 'custom' && current.mode !== 'custom'
          ? current.raw !== ''
            ? current.raw
            : defaultCustomRaw(action.field)
          : current.raw;
      return {
        ...state,
        drafts: {
          ...state.drafts,
          [action.field.key]: { mode: action.mode, raw },
        },
        saveError: null,
        fieldErrors: omitKey(state.fieldErrors, action.field.key),
      };
    }
    case 'rawChanged': {
      const current = entryFor(action.field, state.drafts);
      // 继承模式下控件是只读的；这里再兜一层，避免将来误改状态。
      if (current.mode !== 'custom') return state;
      return {
        ...state,
        drafts: {
          ...state.drafts,
          [action.field.key]: { mode: 'custom', raw: action.raw },
        },
        saveError: null,
        fieldErrors: omitKey(state.fieldErrors, action.field.key),
      };
    }
    case 'discarded':
      return {
        ...state,
        drafts: {},
        saveError: null,
        fieldErrors: {},
        conflict: null,
      };
    case 'saving':
      return {
        ...state,
        saving: true,
        saveError: null,
        fieldErrors: {},
        conflict: null,
      };
    case 'saveFailed':
      return {
        ...state,
        saving: false,
        saveError: action.message,
        fieldErrors: action.fieldErrors,
      };
    case 'saveConflict':
      return {
        ...state,
        saving: false,
        saveError: null,
        fieldErrors: {},
        conflict: {
          expectedRevision: action.expectedRevision,
          currentRevision: action.currentRevision,
          refreshError: null,
        },
      };
    case 'conflictRefreshed':
      return {
        ...state,
        server: action.server,
        conflict: state.conflict
          ? {
              ...state.conflict,
              currentRevision: action.server.revision,
              refreshError: null,
            }
          : null,
      };
    case 'conflictRefreshFailed':
      return {
        ...state,
        conflict: state.conflict
          ? { ...state.conflict, refreshError: action.message }
          : null,
      };
    case 'saveSucceeded':
      return {
        ...state,
        server: action.server,
        drafts: {},
        saving: false,
        saveError: null,
        fieldErrors: {},
        conflict: null,
      };
    case 'saveErrorCleared':
      return { ...state, saveError: null };
    default:
      return state;
  }
}

export function useDeploymentDraft() {
  const [state, dispatch] = useReducer(
    reducer,
    undefined,
    initialDeploymentDraftState,
  );

  const load = useCallback(() => {
    dispatch({ type: 'loading' });
    void (async () => {
      try {
        dispatch({ type: 'loaded', server: await getDeploymentSettings() });
      } catch (error) {
        dispatch({ type: 'loadFailed', message: describeAdminError(error) });
      }
    })();
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  /** 放弃草稿后重新读取；返回中文错误文案，调用方决定用 message 展示。 */
  const reload = useCallback(async (): Promise<string | null> => {
    dispatch({ type: 'reloading' });
    try {
      dispatch({ type: 'reloaded', server: await getDeploymentSettings() });
      return null;
    } catch (error) {
      dispatch({ type: 'reloadFailed' });
      return describeAdminError(error);
    }
  }, []);

  const fields = state.server?.fields ?? EMPTY_FIELDS;

  const entries = useMemo(() => {
    // 契约固定返回四个字段；这里补齐成完整映射，页面直接按 key 取用。
    const map = {} as Record<AdminDeploymentKey, DeploymentDraftEntry>;
    for (const field of fields) map[field.key] = entryFor(field, state.drafts);
    return map;
  }, [fields, state.drafts]);

  const validationErrors = useMemo(
    () => collectValidationErrors(fields, state.drafts),
    [fields, state.drafts],
  );

  const changes = useMemo(
    () => buildChanges(fields, state.drafts),
    [fields, state.drafts],
  );

  const dirtyKeys = useMemo(
    () =>
      fields
        .filter(
          (field) => !entryMatchesInitial(field, entryFor(field, state.drafts)),
        )
        .map((field) => field.key),
    [fields, state.drafts],
  );

  const save = useCallback(async (): Promise<DeploymentSaveResult> => {
    const server = state.server;
    if (!server || state.saving) return 'skipped';
    if (Object.keys(validationErrors).length > 0) {
      dispatch({
        type: 'saveFailed',
        message: '有字段未通过本地校验，请修正后再保存。',
        fieldErrors: {},
      });
      return 'failed';
    }
    const payload: AdminDeploymentCommitRequest = {
      baseRevision: server.revision,
    };
    if (Object.keys(changes.set).length > 0) payload.set = changes.set;
    if (changes.reset.length > 0) payload.reset = changes.reset;
    // set / reset 都为空时不发请求（保存按钮此时也是禁用的）。
    if (!payload.set && !payload.reset) return 'skipped';

    dispatch({ type: 'saving' });
    try {
      dispatch({
        type: 'saveSucceeded',
        server: await updateDeploymentSettings(payload),
      });
      return 'saved';
    } catch (error) {
      if (error instanceof AdminApiError && error.status === 409) {
        dispatch({
          type: 'saveConflict',
          expectedRevision: server.revision,
          currentRevision: error.currentRevision ?? null,
        });
        // 冲突后自动拉取最新值，但保留草稿，让管理员核对后重提。
        try {
          dispatch({
            type: 'conflictRefreshed',
            server: await getDeploymentSettings(),
          });
        } catch (refreshError) {
          dispatch({
            type: 'conflictRefreshFailed',
            message: describeAdminError(refreshError),
          });
        }
        return 'conflict';
      }
      dispatch({
        type: 'saveFailed',
        message: describeAdminError(error),
        fieldErrors:
          error instanceof AdminApiError
            ? fieldErrorsToRecord(error.fieldErrors)
            : {},
      });
      return 'failed';
    }
  }, [changes, state.saving, state.server, validationErrors]);

  const discard = useCallback(() => {
    dispatch({ type: 'discarded' });
  }, []);

  const setMode = useCallback(
    (field: AdminDeploymentField, mode: DeploymentMode) => {
      dispatch({ type: 'modeChanged', field, mode });
    },
    [],
  );

  const setValue = useCallback((field: AdminDeploymentField, raw: string) => {
    dispatch({ type: 'rawChanged', field, raw });
  }, []);

  const clearSaveError = useCallback(() => {
    dispatch({ type: 'saveErrorCleared' });
  }, []);

  return {
    status: state.status,
    loadError: state.loadError,
    server: state.server,
    fields,
    entries,
    changes,
    validationErrors,
    dirtyKeys,
    dirtyCount: dirtyKeys.length,
    saving: state.saving,
    reloading: state.reloading,
    saveError: state.saveError,
    fieldErrors: state.fieldErrors,
    conflict: state.conflict,
    load,
    reload,
    save,
    discard,
    setMode,
    setValue,
    clearSaveError,
  };
}
