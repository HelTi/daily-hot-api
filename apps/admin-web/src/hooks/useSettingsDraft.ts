import { useCallback, useEffect, useMemo, useReducer } from 'react';
import type {
  AdminCommitRequest,
  AdminSettingField,
  AdminSettingSource,
  AdminSettingValue,
  AdminSettingsResponse,
} from '@contracts';
import {
  AdminApiError,
  describeAdminError,
  fieldErrorsToRecord,
  getSettings,
  updateSettings,
} from '../api/admin';
import { formatFieldValue, formatSecretState } from '../utils/format';

/**
 * 设置页草稿。
 *
 * 服务端的 `field.source` 只说明「当下」是继承还是后台覆盖；用户在表单里新做的
 * 选择必须单独记录：即使自定义值恰好等于启动值，也要提交 `set` 把它固定为
 * 后台覆盖。因此草稿按「键 -> 期望状态」保存，只有用户显式改过的键才存在，
 * 归一到与服务端一致时自动删除（这样「保存按钮可用」等价于「存在差异」）。
 */

export type DraftMode = AdminSettingSource;

/** 控件里的原始输入：整数/字符串用文本，布尔用布尔，列表用选中值数组。 */
export type DraftRaw = string | boolean | string[];

export interface DraftEntry {
  mode: DraftMode;
  raw: DraftRaw;
}

export type SettingsDrafts = Record<string, DraftEntry>;

export interface DraftChanges {
  set: Record<string, AdminSettingValue>;
  reset: string[];
}

/**
 * 一次保存的范围：只提交这些键，成功后也只清理这些键的草稿。
 *
 * 设置页按模块分组独立保存，因此保存必须带范围；所有键都提交会误伤其他
 * 分组里尚未确认的草稿。
 */
export interface SaveScope {
  keys: string[];
  /** 分组名，用于保存成功提示；省略时使用通用文案。 */
  label?: string;
}

export interface ConflictState {
  expectedRevision: number;
  currentRevision: number | null;
  refreshing: boolean;
  refreshError: string | null;
}

type LoadStatus = 'loading' | 'ready' | 'error';

interface SettingsDraftState {
  status: LoadStatus;
  loadError: string | null;
  server: AdminSettingsResponse | null;
  drafts: SettingsDrafts;
  saving: boolean;
  saveError: string | null;
  saveNotice: string | null;
  fieldErrors: Record<string, string>;
  conflict: ConflictState | null;
}

const EMPTY_FIELDS: AdminSettingField[] = [];

function initialSettingsDraftState(): SettingsDraftState {
  return {
    status: 'loading',
    loadError: null,
    server: null,
    drafts: {},
    saving: false,
    saveError: null,
    saveNotice: null,
    fieldErrors: {},
    conflict: null,
  };
}

function emptyChanges(): DraftChanges {
  return { set: {}, reset: [] };
}

function rawFromValue(value: AdminSettingValue): DraftRaw {
  if (Array.isArray(value)) return [...value];
  if (typeof value === 'number') return String(value);
  return value;
}

/**
 * 把控件原始值解析成类型化 JSON 值，并做与服务端一致的本地校验。
 * 提前校验只是为了让保存按钮和错误定位更及时，最终仍以服务端校验为准。
 */
export type ParsedDraft =
  { ok: true; value: AdminSettingValue } | { ok: false; message: string };

function validateUrlDraft(value: string): string | null {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return '必须是合法的 URL（例如 https://api.openai.com/v1）';
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    return '只支持 http/https 地址';
  }
  if (url.username || url.password) {
    return '地址不能包含用户名或密码';
  }
  return null;
}

const HOSTNAME_PATTERN =
  /^[a-zA-Z0-9](?:[a-zA-Z0-9-]*[a-zA-Z0-9])?(?:\.[a-zA-Z0-9](?:[a-zA-Z0-9-]*[a-zA-Z0-9])?)*$/;

// eslint-disable-next-line no-control-regex
const CONTROL_OR_WHITESPACE_PATTERN = /[\s\x00-\x1f\x7f]/u;

const EMAIL_PATTERN =
  /^[^\s@<>(),;:"\\[\]]+@[^\s@<>(),;:"\\[\]]+\.[^\s@<>(),;:"\\[\]]+$/;

function isValidPortDraft(raw: string): boolean {
  if (!/^\d{1,5}$/.test(raw)) return false;
  const port = Number(raw);
  return Number.isInteger(port) && port >= 1 && port <= 65535;
}

function isValidIpv4Draft(host: string): boolean {
  const parts = host.split('.');
  if (parts.length !== 4) return false;
  return parts.every((part) => {
    if (!/^(?:0|[1-9]\d{0,2})$/.test(part)) return false;
    return Number(part) <= 255;
  });
}

function validateSmtpHostDraft(value: string): string | null {
  const error =
    '必须是合法的 SMTP 主机名或 主机:端口（例如 smtp.qq.com 或 smtp.gmail.com:587）';
  if (
    !value ||
    value.length > 255 ||
    CONTROL_OR_WHITESPACE_PATTERN.test(value) ||
    value.includes('://') ||
    value.includes('/') ||
    value.includes('@') ||
    value.includes('?') ||
    value.includes('#')
  ) {
    return error;
  }

  if (value.startsWith('[')) {
    const closeIndex = value.indexOf(']');
    if (closeIndex <= 1) return error;
    const ipv6 = value.slice(1, closeIndex);
    if (!ipv6.includes(':') || !/^[0-9a-fA-F:]+$/.test(ipv6)) return error;
    const rest = value.slice(closeIndex + 1);
    if (rest.length > 0) {
      if (!rest.startsWith(':') || !isValidPortDraft(rest.slice(1))) {
        return error;
      }
    }
    return null;
  }

  const colonIndex = value.indexOf(':');
  let hostPart = value;
  if (colonIndex !== -1) {
    if (value.indexOf(':', colonIndex + 1) !== -1) return error;
    hostPart = value.slice(0, colonIndex);
    if (!isValidPortDraft(value.slice(colonIndex + 1))) return error;
  }
  if (!hostPart) return error;
  if (/^\d+(?:\.\d+)*$/.test(hostPart)) {
    return isValidIpv4Draft(hostPart) ? null : error;
  }
  return HOSTNAME_PATTERN.test(hostPart) ? null : error;
}

function validateEmailDraft(value: string): string | null {
  if (
    !value ||
    value.length > 254 ||
    CONTROL_OR_WHITESPACE_PATTERN.test(value) ||
    !EMAIL_PATTERN.test(value)
  ) {
    return '必须是合法的邮箱地址';
  }
  const domain = value.slice(value.lastIndexOf('@') + 1);
  if (domain.startsWith('.') || domain.endsWith('.') || domain.includes('..')) {
    return '必须是合法的邮箱地址';
  }
  return null;
}

const MAX_EMAIL_RECIPIENTS = 20;

function validateEmailListDraft(value: string): string | null {
  if (CONTROL_OR_WHITESPACE_PATTERN.test(value.replace(/[ ]/g, ''))) {
    return '收件邮箱不能包含换行或控制字符';
  }
  const parts = value.split(',');
  const seen = new Set<string>();
  for (const part of parts) {
    const email = part.trim();
    if (!email) {
      return '收件邮箱列表不能包含空项或多余逗号';
    }
    if (validateEmailDraft(email) !== null) {
      return `存在无效的邮箱地址：${email}`;
    }
    const lower = email.toLowerCase();
    if (seen.has(lower)) {
      return `存在重复的收件邮箱：${email}`;
    }
    seen.add(lower);
  }
  if (seen.size > MAX_EMAIL_RECIPIENTS) {
    return `最多支持 ${MAX_EMAIL_RECIPIENTS} 个收件邮箱`;
  }
  return null;
}

export function parseDraftRaw(
  field: AdminSettingField,
  raw: DraftRaw,
): ParsedDraft {
  switch (field.type) {
    case 'integer': {
      if (typeof raw !== 'string') return { ok: false, message: '请输入整数' };
      const text = raw.trim();
      if (text === '') return { ok: false, message: '请输入整数' };
      const value = Number(text);
      if (!Number.isInteger(value)) return { ok: false, message: '必须是整数' };
      if (field.min !== undefined && value < field.min) {
        return {
          ok: false,
          message: `不能小于 ${field.min}${field.unit ? ` ${field.unit}` : ''}`,
        };
      }
      if (field.max !== undefined && value > field.max) {
        return {
          ok: false,
          message: `不能大于 ${field.max}${field.unit ? ` ${field.unit}` : ''}`,
        };
      }
      return { ok: true, value };
    }
    case 'boolean':
      return typeof raw === 'boolean'
        ? { ok: true, value: raw }
        : { ok: false, message: '请选择开启或关闭' };
    case 'string': {
      if (typeof raw !== 'string') return { ok: false, message: '请输入文本' };
      const value = raw.trim();
      if (value.length === 0) {
        if (field.allowEmpty && !field.secret) return { ok: true, value: '' };
        return {
          ok: false,
          message: field.secret ? `请输入新的${field.label}` : '不能为空',
        };
      }
      if (field.maxLength !== undefined && value.length > field.maxLength) {
        return {
          ok: false,
          message: `长度不能超过 ${field.maxLength} 个字符`,
        };
      }
      if (field.format === 'url') {
        const error = validateUrlDraft(value);
        if (error) return { ok: false, message: error };
      } else if (field.format === 'smtp-host') {
        const error = validateSmtpHostDraft(value);
        if (error) return { ok: false, message: error };
      } else if (field.format === 'email') {
        const error = validateEmailDraft(value);
        if (error) return { ok: false, message: error };
      } else if (field.format === 'email-list') {
        const error = validateEmailListDraft(value);
        if (error) return { ok: false, message: error };
      }
      return { ok: true, value };
    }
    case 'list': {
      if (!Array.isArray(raw)) return { ok: false, message: '请选择列表项' };
      if (raw.length === 0 && !field.allowEmpty) {
        return { ok: false, message: '至少需要选择一项' };
      }
      const values: string[] = [];
      const seen = new Set<string>();
      for (const item of raw) {
        const value = item.trim();
        if (value === '') return { ok: false, message: '列表项不能为空' };
        if (seen.has(value)) {
          return { ok: false, message: `存在重复项：${value}` };
        }
        seen.add(value);
        values.push(value);
      }
      if (field.options) {
        const allowed = new Set(field.options.map((option) => option.value));
        const unknown = values.find((value) => !allowed.has(value));
        if (unknown !== undefined) {
          return { ok: false, message: `不在可选范围内：${unknown}` };
        }
      }
      return { ok: true, value: values };
    }
    default:
      return { ok: false, message: '不支持的字段类型' };
  }
}

function settingValuesEqual(
  left: AdminSettingValue,
  right: AdminSettingValue,
): boolean {
  if (Array.isArray(left) && Array.isArray(right)) {
    return (
      left.length === right.length &&
      left.every((item, index) => item === right[index])
    );
  }
  return left === right;
}

function entryFromField(field: AdminSettingField): DraftEntry {
  return { mode: field.source, raw: rawFromValue(field.effectiveValue) };
}

/** 某个字段当前应显示的草稿；没改过的字段直接用服务端状态。 */
export function draftEntryFor(
  field: AdminSettingField,
  drafts: SettingsDrafts,
): DraftEntry {
  return drafts[field.key] ?? entryFromField(field);
}

/** 草稿是否与服务端完全一致（模式、值都一致；显式覆盖等于启动值也算差异）。 */
function entryMatchesServer(
  field: AdminSettingField,
  entry: DraftEntry,
): boolean {
  if (entry.mode !== field.source) return false;
  if (entry.mode === 'baseline') return true;
  const parsed = parseDraftRaw(field, entry.raw);
  return parsed.ok && settingValuesEqual(parsed.value, field.effectiveValue);
}

/** 保存草稿：与服务端一致时删除该键，保证「无修改」= 草稿为空。 */
function withEntry(
  drafts: SettingsDrafts,
  field: AdminSettingField,
  entry: DraftEntry,
): SettingsDrafts {
  const next = { ...drafts };
  if (entryMatchesServer(field, entry)) {
    delete next[field.key];
  } else {
    next[field.key] = entry;
  }
  return next;
}

/** 服务端快照刷新后重新归一份草稿，丢弃已不存在或已不再有差异的键。 */
function normalizeDrafts(
  fields: AdminSettingField[],
  drafts: SettingsDrafts,
): SettingsDrafts {
  const byKey = new Map(fields.map((field) => [field.key, field]));
  const next: SettingsDrafts = {};
  for (const [key, entry] of Object.entries(drafts)) {
    const field = byKey.get(key);
    if (!field || entryMatchesServer(field, entry)) continue;
    next[key] = entry;
  }
  return next;
}

/** 单个字段是否存在未保存差异。 */
export function isFieldDirty(
  field: AdminSettingField,
  drafts: SettingsDrafts,
): boolean {
  const entry = drafts[field.key];
  return entry !== undefined && !entryMatchesServer(field, entry);
}

/** 本次保存要提交的 set / reset；只包含真正有差异的键。 */
export function buildDraftChanges(
  fields: AdminSettingField[],
  drafts: SettingsDrafts,
): DraftChanges {
  const changes = emptyChanges();
  for (const field of fields) {
    const entry = drafts[field.key];
    if (!entry) continue;
    if (entry.mode === 'baseline') {
      // 只有服务端当前是覆盖时才需要显式恢复继承。
      if (field.source === 'override') changes.reset.push(field.key);
      continue;
    }
    const parsed = parseDraftRaw(field, entry.raw);
    if (!parsed.ok) continue;
    if (
      field.source === 'baseline' ||
      !settingValuesEqual(parsed.value, field.effectiveValue)
    ) {
      changes.set[field.key] = parsed.value;
    }
  }
  return changes;
}

/** 本地校验错误：用户输入非法时阻止提交并标红对应行。 */
export function collectDraftErrors(
  fields: AdminSettingField[],
  drafts: SettingsDrafts,
): Record<string, string> {
  const errors: Record<string, string> = {};
  for (const field of fields) {
    const entry = drafts[field.key];
    if (!entry || entry.mode !== 'override') continue;
    const parsed = parseDraftRaw(field, entry.raw);
    if (!parsed.ok) errors[field.key] = parsed.message;
  }
  return errors;
}

/** 草稿值的可读文本，用于冲突时与服务器值并排展示。 */
export function formatDraftValue(
  field: AdminSettingField,
  entry: DraftEntry,
): string {
  if (entry.mode === 'baseline') {
    const baselineText = field.secret
      ? formatSecretState(field.baselineConfigured)
      : formatFieldValue(field, field.baselineValue);
    return `继承启动配置（${baselineText}）`;
  }
  if (field.secret) {
    // 草稿里是新输入的密钥，不能把它回显到页面文案里。
    const parsed = parseDraftRaw(field, entry.raw);
    return parsed.ok ? '自定义（将设置新密钥）' : '自定义（未填写密钥）';
  }
  const parsed = parseDraftRaw(field, entry.raw);
  return parsed.ok
    ? `自定义（${formatFieldValue(field, parsed.value)}）`
    : '自定义（输入不完整）';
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
  | { type: 'loaded'; server: AdminSettingsResponse }
  | { type: 'loadFailed'; message: string }
  | { type: 'modeChanged'; field: AdminSettingField; mode: DraftMode }
  | { type: 'rawChanged'; field: AdminSettingField; raw: DraftRaw }
  | { type: 'draftsDiscarded'; keys: string[] }
  | { type: 'saving' }
  | {
      type: 'saveFailed';
      message: string;
      fieldErrors: Record<string, string>;
    }
  | {
      type: 'saveConflict';
      expectedRevision: number;
      currentRevision: number | null;
    }
  | { type: 'refreshing' }
  | { type: 'serverRefreshed'; server: AdminSettingsResponse }
  | { type: 'serverRefreshFailed'; message: string }
  | {
      type: 'saveSucceeded';
      server: AdminSettingsResponse;
      keys: string[];
      label?: string;
    };

function reducer(
  state: SettingsDraftState,
  action: Action,
): SettingsDraftState {
  switch (action.type) {
    case 'loading':
      return initialSettingsDraftState();
    case 'loaded':
      return {
        ...state,
        status: 'ready',
        loadError: null,
        server: action.server,
        drafts: {},
        fieldErrors: {},
        saveError: null,
        saveNotice: null,
        conflict: null,
      };
    case 'loadFailed':
      return { ...state, status: 'error', loadError: action.message };
    case 'modeChanged': {
      const current = draftEntryFor(action.field, state.drafts);
      const entry: DraftEntry =
        action.mode === 'baseline'
          ? { mode: 'baseline', raw: current.raw }
          : {
              mode: 'override',
              raw:
                current.mode === 'override'
                  ? current.raw
                  : rawFromValue(action.field.effectiveValue),
            };
      return {
        ...state,
        drafts: withEntry(state.drafts, action.field, entry),
        fieldErrors: omitKey(state.fieldErrors, action.field.key),
        saveNotice: null,
      };
    }
    case 'rawChanged': {
      // 不能用 state.drafts[key]：服务器上已经是「后台覆盖」的字段在本次会话里
      // 还没有草稿条目，直接读会拿到 undefined，导致删除/上下移/输入全部被丢弃
      // （修复前 BRIEF_SOURCES 这类已被覆盖的字段完全无法编辑）。
      const current = draftEntryFor(action.field, state.drafts);
      // 继承状态下控件是禁用的，这里再兜一层，避免将来误改状态。
      if (current.mode !== 'override') return state;
      return {
        ...state,
        drafts: withEntry(state.drafts, action.field, {
          mode: 'override',
          raw: action.raw,
        }),
        fieldErrors: omitKey(state.fieldErrors, action.field.key),
        saveNotice: null,
      };
    }
    case 'draftsDiscarded': {
      const discarded = new Set(action.keys);
      const keep = <T>(record: Record<string, T>) =>
        Object.fromEntries(
          Object.entries(record).filter(([key]) => !discarded.has(key)),
        );
      return {
        ...state,
        drafts: keep(state.drafts),
        fieldErrors: keep(state.fieldErrors),
        saveNotice: null,
      };
    }
    case 'saving':
      return { ...state, saving: true, saveError: null, saveNotice: null };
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
          refreshing: true,
          refreshError: null,
        },
      };
    case 'refreshing':
      if (!state.conflict) return state;
      return {
        ...state,
        conflict: { ...state.conflict, refreshing: true, refreshError: null },
      };
    case 'serverRefreshed': {
      const conflict = state.conflict
        ? {
            ...state.conflict,
            currentRevision: action.server.revision,
            refreshing: false,
            refreshError: null,
          }
        : null;
      return {
        ...state,
        server: action.server,
        drafts: normalizeDrafts(action.server.fields, state.drafts),
        conflict,
      };
    }
    case 'serverRefreshFailed':
      if (!state.conflict) {
        return { ...state, saveError: action.message };
      }
      return {
        ...state,
        conflict: {
          ...state.conflict,
          refreshing: false,
          refreshError: action.message,
        },
      };
    case 'saveSucceeded': {
      // 只清理本次保存涉及的分组草稿：设置页按模块分别保存，其他模块的
      // 未保存草稿必须保留，否则切到另一页再保存会把它们的修改一起清掉。
      const saved = new Set(action.keys);
      const keep = <T>(record: Record<string, T>) =>
        Object.fromEntries(
          Object.entries(record).filter(([key]) => !saved.has(key)),
        );
      return {
        ...state,
        server: action.server,
        drafts: normalizeDrafts(action.server.fields, keep(state.drafts)),
        fieldErrors: keep(state.fieldErrors),
        saving: false,
        saveError: null,
        saveNotice: action.label
          ? `「${action.label}」已保存，当前版本 v${action.server.revision}。`
          : `已保存，当前版本 v${action.server.revision}。`,
        conflict: null,
      };
    }
    default:
      return state;
  }
}

export function useSettingsDraft() {
  const [state, dispatch] = useReducer(
    reducer,
    undefined,
    initialSettingsDraftState,
  );

  const load = useCallback(() => {
    dispatch({ type: 'loading' });
    void (async () => {
      try {
        dispatch({ type: 'loaded', server: await getSettings() });
      } catch (error) {
        dispatch({ type: 'loadFailed', message: describeAdminError(error) });
      }
    })();
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const fields = state.server?.fields ?? EMPTY_FIELDS;

  const entries = useMemo(() => {
    const map: Record<string, DraftEntry> = {};
    for (const field of fields) {
      map[field.key] = draftEntryFor(field, state.drafts);
    }
    return map;
  }, [fields, state.drafts]);

  const dirtyKeys = useMemo(
    () =>
      fields
        .filter((field) => isFieldDirty(field, state.drafts))
        .map((field) => field.key),
    [fields, state.drafts],
  );

  const validationErrors = useMemo(
    () => collectDraftErrors(fields, state.drafts),
    [fields, state.drafts],
  );

  const dirtyCount = dirtyKeys.length;

  /** 409 后重新拉取服务器最新值；草稿保留，仅重新归一。 */
  const refreshServer = useCallback(async () => {
    dispatch({ type: 'refreshing' });
    try {
      dispatch({ type: 'serverRefreshed', server: await getSettings() });
    } catch (error) {
      dispatch({
        type: 'serverRefreshFailed',
        message: describeAdminError(error),
      });
    }
  }, []);

  const save = useCallback(
    async (scope: SaveScope): Promise<boolean> => {
      if (!state.server || state.saving) return false;
      const requested = new Set(scope.keys);
      const scopedFields = fields.filter((field) => requested.has(field.key));
      // 客户端的保存按钮已按分组禁用，这里再兜一层：只校验本次要提交的键。
      const scopedErrors = collectDraftErrors(scopedFields, state.drafts);
      if (Object.keys(scopedErrors).length > 0) {
        dispatch({
          type: 'saveFailed',
          message: '本页有未通过校验的字段，请先修正后再保存。',
          fieldErrors: scopedErrors,
        });
        return false;
      }
      const scopedChanges = buildDraftChanges(scopedFields, state.drafts);
      const setCount = Object.keys(scopedChanges.set).length;
      if (setCount === 0 && scopedChanges.reset.length === 0) return false;
      const payload: AdminCommitRequest = {
        baseRevision: state.server.revision,
      };
      if (setCount > 0) payload.set = scopedChanges.set;
      if (scopedChanges.reset.length > 0) payload.reset = scopedChanges.reset;
      dispatch({ type: 'saving' });
      try {
        const server = await updateSettings(payload);
        dispatch({
          type: 'saveSucceeded',
          server,
          keys: scope.keys,
          ...(scope.label !== undefined ? { label: scope.label } : {}),
        });
        return true;
      } catch (error) {
        if (error instanceof AdminApiError && error.status === 409) {
          dispatch({
            type: 'saveConflict',
            expectedRevision: state.server.revision,
            currentRevision: error.currentRevision ?? null,
          });
          await refreshServer();
          return false;
        }
        dispatch({
          type: 'saveFailed',
          message:
            error instanceof AdminApiError &&
            (error.fieldErrors?.length ?? 0) > 0
              ? `${describeAdminError(error)}（部分字段未通过校验，请按标红提示修改）`
              : describeAdminError(error),
          fieldErrors:
            error instanceof AdminApiError
              ? fieldErrorsToRecord(error.fieldErrors)
              : {},
        });
        return false;
      }
    },
    [fields, refreshServer, state.drafts, state.saving, state.server],
  );

  /** 放弃指定键的草稿（设置页的「放弃本页修改」）。 */
  const discard = useCallback((keys: string[]) => {
    dispatch({ type: 'draftsDiscarded', keys });
  }, []);

  const setMode = useCallback((field: AdminSettingField, mode: DraftMode) => {
    dispatch({ type: 'modeChanged', field, mode });
  }, []);

  const setRaw = useCallback((field: AdminSettingField, raw: DraftRaw) => {
    dispatch({ type: 'rawChanged', field, raw });
  }, []);

  return {
    status: state.status,
    loadError: state.loadError,
    server: state.server,
    fields,
    entries,
    saving: state.saving,
    saveError: state.saveError,
    saveNotice: state.saveNotice,
    fieldErrors: state.fieldErrors,
    conflict: state.conflict,
    dirtyKeys,
    dirtyCount,
    validationErrors,
    load,
    save,
    discard,
    refreshServer,
    setMode,
    setRaw,
  };
}
