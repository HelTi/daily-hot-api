import type {
  AdminCommitRequest,
  AdminDeploymentCommitRequest,
  AdminDeploymentSettingsResponse,
  AdminDeploymentTestRequest,
  AdminDeploymentTestResponse,
  AdminErrorBody,
  AdminErrorCode,
  AdminFieldError,
  AdminHistoryResponse,
  AdminSessionInfo,
  AdminSettingsResponse,
  AdminTaskKey,
  AdminTaskRunsQuery,
  AdminTaskRunsResponse,
  AdminTaskSchedule,
  AdminTaskSchedulePatch,
  AdminTaskSchedulePreview,
  AdminTasksResponse,
  AdminTaskTriggerResponse,
  TaskSchedulePlan,
  AdminXPostAccount,
  AdminXPostAccountCreate,
  AdminXPostAccountDetail,
  AdminXPostAccountFilters,
  AdminXPostAccountPatch,
  AdminXPostAccountsResponse,
  AdminXPostFeedPage,
  AdminXPostFilters,
  AdminXPostPreview,
  XPostsPage,
} from '@contracts';

/**
 * 管理 API 客户端。
 *
 * 全部接口同源（Cookie 由浏览器携带），所以这里不拼 Origin，也不碰浏览器
 * 历史 API。CSRF 令牌只留在内存里：刷新页面后由 `GET /auth/session` 重新取回，
 * 不写 localStorage，避免安全令牌长期落在磁盘上。
 */

const API_BASE = '/api/admin';

let csrfToken: string | null = null;

type UnauthorizedListener = () => void;
const unauthorizedListeners = new Set<UnauthorizedListener>();

/** 会话失效通知：SessionProvider 订阅后把路由切回登录页。 */
export function onUnauthorized(listener: UnauthorizedListener): () => void {
  unauthorizedListeners.add(listener);
  return () => {
    unauthorizedListeners.delete(listener);
  };
}

function notifyUnauthorized(): void {
  for (const listener of [...unauthorizedListeners]) listener();
}

/** HTTP 状态码兜底文案；服务端给出统一错误体时优先使用其中的 message。 */
const STATUS_FALLBACKS: Record<number, string> = {
  400: '提交的参数不合法',
  401: '登录状态已失效，请重新登录',
  403: '操作被拒绝，可能是只读模式或安全校验未通过',
  404: '管理接口不存在或管理后台未启用',
  409: '配置已被其他管理员修改，请核对最新值后重试',
  415: '请求格式不被接受，请刷新页面后重试',
  429: '操作过于频繁，请稍后再试',
  500: '服务器内部错误，请稍后重试',
  503: '管理存储不可用（需要 MongoDB），请检查服务端数据库连接',
};

/** 类型化的管理 API 错误；页面按 status / code 决定提示方式。 */
export class AdminApiError extends Error {
  readonly status: number;
  readonly code?: AdminErrorCode;
  readonly fieldErrors?: AdminFieldError[];
  readonly currentRevision?: number;
  readonly retryAfterSeconds?: number;

  constructor(
    status: number,
    message: string,
    details: { body?: AdminErrorBody; retryAfterSeconds?: number } = {},
  ) {
    super(message);
    this.name = 'AdminApiError';
    this.status = status;
    this.code = details.body?.code;
    this.fieldErrors = details.body?.fieldErrors;
    this.currentRevision = details.body?.currentRevision;
    this.retryAfterSeconds =
      details.retryAfterSeconds ?? details.body?.retryAfterSeconds;
  }
}

function toErrorBody(raw: unknown): AdminErrorBody | undefined {
  if (typeof raw !== 'object' || raw === null) return undefined;
  const record = raw as Record<string, unknown>;
  if (typeof record.code !== 'string' || typeof record.message !== 'string') {
    return undefined;
  }
  const body: AdminErrorBody = {
    code: record.code as AdminErrorCode,
    message: record.message,
  };
  if (Array.isArray(record.fieldErrors)) {
    const fieldErrors: AdminFieldError[] = [];
    for (const item of record.fieldErrors) {
      if (typeof item !== 'object' || item === null) continue;
      const field = item as Record<string, unknown>;
      if (
        typeof field.field === 'string' &&
        typeof field.message === 'string'
      ) {
        fieldErrors.push({ field: field.field, message: field.message });
      }
    }
    if (fieldErrors.length > 0) body.fieldErrors = fieldErrors;
  }
  if (typeof record.currentRevision === 'number') {
    body.currentRevision = record.currentRevision;
  }
  if (typeof record.retryAfterSeconds === 'number') {
    body.retryAfterSeconds = record.retryAfterSeconds;
  }
  return body;
}

async function readErrorBody(
  response: Response,
): Promise<AdminErrorBody | undefined> {
  try {
    const text = await response.text();
    if (!text) return undefined;
    return toErrorBody(JSON.parse(text) as unknown);
  } catch {
    return undefined;
  }
}

function parseRetryAfter(value: string | null): number | undefined {
  if (!value) return undefined;
  const seconds = Number(value);
  if (!Number.isFinite(seconds) || seconds < 0) return undefined;
  return Math.ceil(seconds);
}

interface RequestOptions {
  method?: 'GET' | 'POST' | 'PATCH' | 'DELETE';
  body?: unknown;
  /** 登录接口的 401 表示凭据错误，不能触发全局「回登录页」通知。 */
  redirectOnUnauthorized?: boolean;
}

async function request<T>(
  path: string,
  options: RequestOptions = {},
): Promise<T> {
  const method = options.method ?? 'GET';
  const headers: Record<string, string> = {
    Accept: 'application/json',
  };
  const init: RequestInit = {
    method,
    headers,
    credentials: 'same-origin',
  };
  if (options.body !== undefined) {
    headers['Content-Type'] = 'application/json';
    init.body = JSON.stringify(options.body);
  }
  // 写请求统一带 CSRF 头；登录响应和会话恢复都会刷新内存中的令牌。
  if (method !== 'GET' && csrfToken) {
    headers['X-CSRF-Token'] = csrfToken;
  }

  let response: Response;
  try {
    response = await fetch(`${API_BASE}${path}`, init);
  } catch {
    // fetch 只在网络层失败时抛错；HTTP 错误码统一走下面的错误体解析。
    throw new AdminApiError(0, '无法连接服务器，请检查网络或服务状态');
  }

  if (response.ok) {
    if (response.status === 204) return undefined as T;
    const text = await response.text();
    if (!text) return undefined as T;
    try {
      return JSON.parse(text) as T;
    } catch {
      throw new AdminApiError(response.status, '服务器返回了无法解析的响应');
    }
  }

  const body = await readErrorBody(response);
  if (response.status === 401 && options.redirectOnUnauthorized !== false) {
    notifyUnauthorized();
  }
  const retryAfterSeconds =
    parseRetryAfter(response.headers.get('Retry-After')) ??
    body?.retryAfterSeconds;
  throw new AdminApiError(
    response.status,
    body?.message ??
      STATUS_FALLBACKS[response.status] ??
      `请求失败（HTTP ${response.status}）`,
    { body, retryAfterSeconds },
  );
}

/** 把错误映射成可直接展示的中文提示。 */
export function describeAdminError(error: unknown): string {
  if (error instanceof AdminApiError) {
    if (error.status === 429) {
      return error.retryAfterSeconds
        ? `操作过于频繁，请在 ${error.retryAfterSeconds} 秒后重试`
        : '操作过于频繁，请稍后重试';
    }
    if (error.status === 403) {
      return '操作被拒绝（403）：Origin 或 CSRF 校验未通过。请通过配置的地址重新加载页面后再试。';
    }
    if (error.status === 404) {
      return '管理入口不存在或已关闭（ADMIN_MODE 不是 manage 时不可用）。';
    }
    if (error.status === 409) {
      return '配置版本冲突：其他管理员已提交修改，请核对最新值后重试';
    }
    if (error.status === 415) {
      return '请求格式不被接受（415），请刷新页面后重试。';
    }
    if (error.status === 429) {
      return error.retryAfterSeconds
        ? `操作过于频繁，请在 ${error.retryAfterSeconds} 秒后重试`
        : '操作过于频繁，请稍后重试';
    }
    return error.message || `请求失败（HTTP ${error.status}）`;
  }
  if (error instanceof Error && error.message) return error.message;
  return '请求失败，请稍后重试';
}

/** 把字段级错误摊平成 `key -> message`，便于设置页定位到具体行。 */
export function fieldErrorsToRecord(
  fieldErrors: AdminFieldError[] | undefined,
): Record<string, string> {
  const record: Record<string, string> = {};
  for (const item of fieldErrors ?? []) record[item.field] = item.message;
  return record;
}

function rememberSession(info: AdminSessionInfo): AdminSessionInfo {
  csrfToken = info.csrfToken;
  return info;
}

function forgetCsrfToken(): void {
  csrfToken = null;
}

/** 刷新页面后恢复登录态，同时重新拿到内存中的 CSRF 令牌。 */
export async function getSession(): Promise<AdminSessionInfo> {
  const info = await request<AdminSessionInfo>('/auth/session', {
    redirectOnUnauthorized: false,
  });
  return rememberSession(info);
}

export async function login(credentials: {
  username: string;
  password: string;
}): Promise<AdminSessionInfo> {
  const info = await request<AdminSessionInfo>('/auth/login', {
    method: 'POST',
    body: credentials,
    redirectOnUnauthorized: false,
  });
  return rememberSession(info);
}

export async function logout(): Promise<void> {
  try {
    await request<void>('/auth/logout', { method: 'POST', body: {} });
  } finally {
    forgetCsrfToken();
  }
}

export function getSettings(): Promise<AdminSettingsResponse> {
  return request<AdminSettingsResponse>('/settings');
}

export function updateSettings(
  payload: AdminCommitRequest,
): Promise<AdminSettingsResponse> {
  return request<AdminSettingsResponse>('/settings', {
    method: 'PATCH',
    body: payload,
  });
}

export function getHistory(limit = 20): Promise<AdminHistoryResponse> {
  const safeLimit = Math.min(Math.max(Math.trunc(limit), 1), 100);
  return request<AdminHistoryResponse>(`/settings/history?limit=${safeLimit}`);
}

/**
 * 部署配置：MongoDB / Redis 连接参数。
 *
 * 这些值不在 MongoDB 运行时快照里，而是启动层文件；保存只写文件，
 * 必须重启进程才生效，响应带 `requiresRestart` 供页面提示。
 */
export function getDeploymentSettings(): Promise<AdminDeploymentSettingsResponse> {
  return request<AdminDeploymentSettingsResponse>('/deployment-settings');
}

export function updateDeploymentSettings(
  payload: AdminDeploymentCommitRequest,
): Promise<AdminDeploymentSettingsResponse> {
  return request<AdminDeploymentSettingsResponse>('/deployment-settings', {
    method: 'PATCH',
    body: payload,
  });
}

/** 试连「文件覆盖 + 本次草稿」合并后的连接；只建立临时连接，不写文件。 */
export function testDeploymentSettings(
  payload: AdminDeploymentTestRequest,
): Promise<AdminDeploymentTestResponse> {
  return request<AdminDeploymentTestResponse>('/deployment-settings/test', {
    method: 'POST',
    body: payload,
  });
}

/** 定时任务概览：实时调度状态 + 每个任务最近一次执行。 */
export function getTasks(): Promise<AdminTasksResponse> {
  return request<AdminTasksResponse>('/tasks');
}

export function updateTaskSchedule(
  taskKey: AdminTaskKey,
  input: AdminTaskSchedulePatch,
): Promise<AdminTaskSchedule> {
  return request(`/tasks/${encodeURIComponent(taskKey)}/schedule`, {
    method: 'PATCH',
    body: input,
  });
}

export function previewTaskSchedule(
  plan: TaskSchedulePlan,
): Promise<AdminTaskSchedulePreview> {
  return request('/tasks/schedule/preview', { method: 'POST', body: { plan } });
}

/** 定时任务执行记录（服务端分页 + 任务/状态过滤）。 */
export function getTaskRuns(
  query: AdminTaskRunsQuery = {},
): Promise<AdminTaskRunsResponse> {
  const params = new URLSearchParams();
  if (query.page !== undefined) params.set('page', String(query.page));
  if (query.limit !== undefined) params.set('limit', String(query.limit));
  if (query.taskKey) params.set('taskKey', query.taskKey);
  if (query.status) params.set('status', query.status);
  if (query.trigger) params.set('trigger', query.trigger);
  const search = params.toString();
  return request<AdminTaskRunsResponse>(
    `/tasks/runs${search ? `?${search}` : ''}`,
  );
}

/**
 * 手动触发一次任务：服务端先写 running 记录并立即返回 202，执行结果需要
 * 通过轮询执行记录查看；任务已在执行中时返回 409。
 */
export function triggerTask(
  taskKey: AdminTaskKey,
): Promise<AdminTaskTriggerResponse> {
  return request<AdminTaskTriggerResponse>(
    `/tasks/${encodeURIComponent(taskKey)}/run`,
    { method: 'POST', body: {} },
  );
}

export function listXPostAccounts(
  page: number,
  limit: number,
  filters: AdminXPostAccountFilters = {},
): Promise<AdminXPostAccountsResponse> {
  const query = new URLSearchParams({
    page: String(page),
    limit: String(limit),
  });
  if (filters.scope) query.set('scope', filters.scope);
  if (filters.q) query.set('q', filters.q);
  if (filters.state) query.set('state', filters.state);
  if (filters.visibility) query.set('visibility', filters.visibility);
  return request('/x-posts/accounts?' + query.toString());
}

export function getXPostAccount(id: string): Promise<AdminXPostAccountDetail> {
  return request(xPostAccountPath(id));
}

export function getXPostFeed(
  filters: AdminXPostFilters,
  cursor?: string,
): Promise<AdminXPostFeedPage> {
  return request('/x-posts/posts?' + xPostQuery(filters, cursor));
}

export function previewXPosts(username: string): Promise<AdminXPostPreview> {
  return request('/x-posts/preview', { method: 'POST', body: { username } });
}

export function addXPostAccount(
  input: AdminXPostAccountCreate,
): Promise<AdminXPostAccount> {
  return request('/x-posts/accounts', { method: 'POST', body: input });
}

export function editXPostAccount(
  id: string,
  input: AdminXPostAccountPatch,
): Promise<AdminXPostAccount> {
  return request(xPostAccountPath(id), { method: 'PATCH', body: input });
}

export function removeXPostAccount(
  id: string,
  baseRevision: number,
): Promise<void> {
  return request(xPostAccountPath(id) + '?baseRevision=' + baseRevision, {
    method: 'DELETE',
  });
}

export function getXPostArchive(
  id: string,
  filters: AdminXPostFilters,
  cursor?: string,
): Promise<XPostsPage> {
  return request(
    xPostAccountPath(id) + '/posts?' + xPostQuery(filters, cursor),
  );
}

function xPostQuery(filters: AdminXPostFilters, cursor?: string): string {
  const query = new URLSearchParams();
  if (filters.q) query.set('q', filters.q);
  if (filters.type) query.set('type', filters.type);
  if (filters.media) query.set('media', filters.media);
  if (cursor) query.set('cursor', cursor);
  return query.toString();
}

export function syncXPostAccount(
  id: string,
): Promise<AdminTaskTriggerResponse> {
  return request(xPostAccountPath(id) + '/sync', { method: 'POST' });
}

export function revalidateXPostAccount(id: string): Promise<AdminXPostAccount> {
  return request(xPostAccountPath(id) + '/revalidate', { method: 'POST' });
}

function xPostAccountPath(id: string): string {
  return '/x-posts/accounts/' + encodeURIComponent(id);
}
