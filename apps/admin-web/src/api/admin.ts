import type {
  AdminCommitRequest,
  AdminCustomTaskAiAssistRequest,
  AdminCustomTaskAiAssistResponse,
  AdminCustomTaskPortfolioHistoryResponse,
  AdminCustomTaskQuotePreviewResponse,
  AdminCustomTaskRunsResponse,
  AdminCustomTasksCapabilitiesResponse,
  AdminCustomTasksListResponse,
  AdminCustomTaskTriggerResponse,
  AdminDashboardResponse,
  AdminDeploymentCommitRequest,
  AdminDeploymentSettingsResponse,
  AdminDeploymentTestRequest,
  AdminDeploymentTestResponse,
  AdminErrorBody,
  AdminErrorCode,
  AdminFieldError,
  AdminHistoryResponse,
  AdminHotListInterpretRequest,
  AdminHotListInterpretResponse,
  AdminHotListResponse,
  AdminHotListSourcesResponse,
  AdminMonitorAiAssistRequest,
  AdminMonitorAiAssistResponse,
  AdminMonitorCapabilitiesResponse,
  AdminMonitorDispatchesResponse,
  AdminMonitorDryRunRequest,
  AdminMonitorDryRunResponse,
  AdminMonitorHitsResponse,
  AdminMonitorOverviewResponse,
  AdminMonitorRulesResponse,
  AdminNotificationChannelId,
  AdminNotificationTestChannelResponse,
  AdminNotificationTestEmailResponse,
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
  DashboardIngestionRange,
  DashboardIngestionResponse,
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
  AdminUpsertOfficialSourceRequest,
  AdminWorkflowAssistNodeRequest,
  AdminWorkflowAssistNodeResponse,
  AdminWorkflowCapabilitiesResponse,
  AdminWorkflowDetail,
  AdminWorkflowOfficialSourcesResponse,
  AdminWorkflowPreviewItem,
  AdminWorkflowRunDetail,
  AdminWorkflowRunItem,
  AdminWorkflowSaveEditorDraftResponse,
  AdminWorkflowSaveEditorLayoutResponse,
  AdminWorkflowSchedulePreviewResponse,
  AdminWorkflowSummary,
  AdminWorkflowValidateResponse,
  AdminWorkflowVersionItem,
  CustomTaskDetail,
  CustomTaskPayload,
  CustomTaskPortfolioHolding,
  CustomTaskPortfolioTradeRecord,
  CustomTaskRunDetail,
  MonitorDispatchDetail,
  MonitorDispatchItem,
  MonitorFeedback,
  MonitorGlobalSettings,
  MonitorGlobalSettingsPayload,
  MonitorHitDetail,
  MonitorRuleCreatePayload,
  MonitorRuleDetail,
  MonitorRuleTogglePayload,
  MonitorRuleUpdatePayload,
  WorkflowDeliveryMode,
  WorkflowEditorDraft,
  WorkflowEditorLayout,
  WorkflowSpecV1,
  WorkflowTraceDetails,
  WorkflowWindowSpec,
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
  410: '所选证据快照已过期，请重新触发实时试跑',
  413: '提交的草稿或布局数据超出大小上限，请精简后重试',
  415: '请求格式不被接受，请刷新页面后重试',
  422: '提交的定义或参数不满足语义要求，请检查后重试',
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
  readonly currentEditorRevision?: number;
  readonly currentLayoutRevision?: number;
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
    this.currentEditorRevision = details.body?.currentEditorRevision;
    this.currentLayoutRevision = details.body?.currentLayoutRevision;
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
  if (typeof record.currentEditorRevision === 'number') {
    body.currentEditorRevision = record.currentEditorRevision;
  }
  if (typeof record.currentLayoutRevision === 'number') {
    body.currentLayoutRevision = record.currentLayoutRevision;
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
  method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  body?: unknown;
  /** 可选幂等键（用于工作流试跑、手动出刊、重试）。 */
  idempotencyKey?: string;
  /** 可选 AbortSignal（用于轮询中断）。 */
  signal?: AbortSignal;
  /** 登录接口的 401 表示凭据错误，不能触发全局「回登录页」通知。 */
  redirectOnUnauthorized?: boolean;
  /**
   * 单次请求超时（毫秒）。默认 15s，避免网络挂死时 spinner 永转；
   * 需要模型生成或外部连接测试的长耗时接口会显式放宽。
   */
  timeoutMs?: number;
}

/** 普通请求的默认超时。 */
const DEFAULT_REQUEST_TIMEOUT_MS = 15_000;
/** 自然语言编译会调用模型（服务端 deadline 60s），前端留出余量。 */
const AI_COMPILE_TIMEOUT_MS = 90_000;
/** 部署配置试连同时探测 MongoDB / Redis，单目标超时 5s。 */
const CONNECTION_TEST_TIMEOUT_MS = 30_000;

/** `AbortSignal.timeout` 在目标浏览器/运行时缺失时的降级实现。 */
function createTimeoutSignal(timeoutMs: number): AbortSignal {
  if (typeof AbortSignal.timeout === 'function') {
    return AbortSignal.timeout(timeoutMs);
  }
  const controller = new AbortController();
  setTimeout(() => controller.abort(), timeoutMs);
  return controller.signal;
}

/** 合并调用方中断 signal 与超时 signal；`AbortSignal.any` 缺失时手动转发。 */
function mergeAbortSignals(signals: AbortSignal[]): AbortSignal {
  if (signals.length === 1) return signals[0];
  if (typeof AbortSignal.any === 'function') return AbortSignal.any(signals);
  const controller = new AbortController();
  const abort = () => controller.abort();
  for (const signal of signals) {
    if (signal.aborted) {
      controller.abort();
      break;
    }
    signal.addEventListener('abort', abort, { once: true });
  }
  return controller.signal;
}

/** 是否是本次请求超时（而不是调用方主动取消）。 */
function isTimeoutAbort(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    (error as { name?: unknown }).name === 'TimeoutError'
  );
}

async function request<T>(
  path: string,
  options: RequestOptions = {},
  basePath = API_BASE,
): Promise<T> {
  const method = options.method ?? 'GET';
  const timeoutMs = options.timeoutMs ?? DEFAULT_REQUEST_TIMEOUT_MS;
  const timeoutSignal = createTimeoutSignal(timeoutMs);
  const headers: Record<string, string> = {
    Accept: 'application/json',
  };
  const init: RequestInit = {
    method,
    headers,
    credentials: 'same-origin',
    cache: basePath === '' ? 'no-store' : undefined,
    signal: options.signal
      ? mergeAbortSignals([options.signal, timeoutSignal])
      : timeoutSignal,
  };
  if (options.body !== undefined) {
    headers['Content-Type'] = 'application/json';
    init.body = JSON.stringify(options.body);
  }
  if (options.idempotencyKey) {
    headers['Idempotency-Key'] = options.idempotencyKey;
  }
  // 写请求统一带 CSRF 头；登录响应和会话恢复都会刷新内存中的令牌。
  if (method !== 'GET' && csrfToken) {
    headers['X-CSRF-Token'] = csrfToken;
  }

  let response: Response;
  try {
    response = await fetch(`${basePath}${path}`, init);
  } catch (error) {
    // fetch 只在网络层失败/中断时抛错；HTTP 错误码统一走下面的错误体解析。
    if (options.signal?.aborted) {
      throw new AdminApiError(0, '请求已取消');
    }
    if (isTimeoutAbort(error)) {
      throw new AdminApiError(
        0,
        `请求超时（${Math.round(timeoutMs / 1000)} 秒未响应），请检查网络或服务状态`,
      );
    }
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

  if (basePath === '') throw new Error(`请求失败（HTTP ${response.status}）`);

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

/** 复用管理端鉴权、超时与错误映射的通用 GET JSON 查询。 */
export function getAdminJson<T>(path: string): Promise<T> {
  return request<T>(path);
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
      return (
        error.message ||
        '配置版本冲突：其他管理员已提交修改，请核对最新值后重试'
      );
    }
    if (error.status === 410) {
      return error.message || '所选证据快照已过期，请改用实时试跑';
    }
    if (error.status === 415) {
      return '请求格式不被接受（415），请刷新页面后重试。';
    }
    if (error.status === 422) {
      return error.message || '提交的定义或参数不满足语义要求，请修正后重试';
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

/**
 * 是否属于可安全重试的瞬时错误：网络层失败（status 0，含超时）或服务端 5xx。
 * 401/403/404/409/422 等明确业务错误不重试；轮询据此做有限退避。
 */
export function isRetryableAdminError(error: unknown): boolean {
  if (!(error instanceof AdminApiError)) return false;
  return error.status === 0 || error.status >= 500;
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

export function sendTestEmail(): Promise<AdminNotificationTestEmailResponse> {
  return request<AdminNotificationTestEmailResponse>(
    '/notifications/test-email',
    {
      method: 'POST',
      timeoutMs: CONNECTION_TEST_TIMEOUT_MS,
    },
  );
}

export function sendTestNotificationChannel(
  channelId: AdminNotificationChannelId,
): Promise<AdminNotificationTestChannelResponse> {
  return request<AdminNotificationTestChannelResponse>('/notifications/test', {
    method: 'POST',
    body: { channelId },
    timeoutMs: CONNECTION_TEST_TIMEOUT_MS,
  });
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
    timeoutMs: CONNECTION_TEST_TIMEOUT_MS,
  });
}

/** 管理后台总览页（Dashboard）聚合快照。 */
export function getDashboard(options?: {
  refresh?: boolean;
}): Promise<AdminDashboardResponse> {
  const query = options?.refresh ? '?refresh=1' : '';
  return request<AdminDashboardResponse>(`/dashboard${query}`);
}

/** 总览页采集遥测（支持切换 24h / 7d）。 */
export function getDashboardIngestion(
  range: DashboardIngestionRange,
  options?: { refresh?: boolean },
): Promise<DashboardIngestionResponse> {
  const params = new URLSearchParams({ range });
  if (options?.refresh) params.set('refresh', '1');
  return request<DashboardIngestionResponse>(
    `/dashboard/ingestion?${params.toString()}`,
  );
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

/** 自定义定时任务（AI 定时助手）。 */
export function getCustomTasksCapabilities(): Promise<AdminCustomTasksCapabilitiesResponse> {
  return request<AdminCustomTasksCapabilitiesResponse>(
    '/custom-tasks/capabilities',
  );
}

export function listCustomTasks(): Promise<AdminCustomTasksListResponse> {
  return request<AdminCustomTasksListResponse>('/custom-tasks');
}

export function getCustomTask(id: string): Promise<CustomTaskDetail> {
  return request<CustomTaskDetail>(`/custom-tasks/${encodeURIComponent(id)}`);
}

export function createCustomTask(
  payload: CustomTaskPayload,
): Promise<CustomTaskDetail> {
  return request<CustomTaskDetail>('/custom-tasks', {
    method: 'POST',
    body: payload,
  });
}

export function updateCustomTask(
  id: string,
  payload: CustomTaskPayload & { baseRevision: number },
): Promise<CustomTaskDetail> {
  return request<CustomTaskDetail>(`/custom-tasks/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    body: payload,
  });
}

export function deleteCustomTask(id: string): Promise<void> {
  return request<void>(`/custom-tasks/${encodeURIComponent(id)}`, {
    method: 'DELETE',
  });
}

export function runCustomTask(
  id: string,
): Promise<AdminCustomTaskTriggerResponse> {
  return request<AdminCustomTaskTriggerResponse>(
    `/custom-tasks/${encodeURIComponent(id)}/run`,
    { method: 'POST', body: {} },
  );
}

export function previewCustomTask(
  id: string,
): Promise<AdminCustomTaskTriggerResponse> {
  return request<AdminCustomTaskTriggerResponse>(
    `/custom-tasks/${encodeURIComponent(id)}/preview`,
    { method: 'POST', body: {} },
  );
}

export function listCustomTaskRuns(
  id: string,
  page = 1,
  limit = 20,
): Promise<AdminCustomTaskRunsResponse> {
  return request<AdminCustomTaskRunsResponse>(
    `/custom-tasks/${encodeURIComponent(id)}/runs?page=${page}&limit=${limit}`,
  );
}

export function getCustomTaskRunDetail(
  id: string,
  runId: string,
): Promise<CustomTaskRunDetail> {
  return request<CustomTaskRunDetail>(
    `/custom-tasks/${encodeURIComponent(id)}/runs/${encodeURIComponent(runId)}`,
  );
}

export function getCustomTaskPortfolioHistory(
  id: string,
): Promise<AdminCustomTaskPortfolioHistoryResponse> {
  return request<AdminCustomTaskPortfolioHistoryResponse>(
    `/custom-tasks/${encodeURIComponent(id)}/portfolio-history`,
  );
}

export function previewCustomTaskQuotes(body: {
  holdings: CustomTaskPortfolioHolding[];
  cashBalance?: number;
  recentTrades?: CustomTaskPortfolioTradeRecord[];
}): Promise<AdminCustomTaskQuotePreviewResponse> {
  return request<AdminCustomTaskQuotePreviewResponse>(
    '/custom-tasks/quotes/preview',
    { method: 'POST', body },
  );
}

export function assistCustomTaskForm(
  body: AdminCustomTaskAiAssistRequest,
): Promise<AdminCustomTaskAiAssistResponse> {
  return request<AdminCustomTaskAiAssistResponse>('/custom-tasks/ai-assist', {
    method: 'POST',
    body,
    timeoutMs: AI_COMPILE_TIMEOUT_MS,
  });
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

/* ==================== 自定义简报工作流 ==================== */

function workflowPath(id: string): string {
  return '/workflows/' + encodeURIComponent(id);
}

export function getWorkflowCapabilities(): Promise<AdminWorkflowCapabilitiesResponse> {
  return request<AdminWorkflowCapabilitiesResponse>('/workflows/capabilities');
}

export function listWorkflowOfficialSources(): Promise<AdminWorkflowOfficialSourcesResponse> {
  return request<AdminWorkflowOfficialSourcesResponse>(
    '/workflows/official-sources',
  );
}

export function upsertWorkflowOfficialSource(
  policy: string,
  body: AdminUpsertOfficialSourceRequest,
): Promise<AdminWorkflowOfficialSourcesResponse> {
  return request<AdminWorkflowOfficialSourcesResponse>(
    `/workflows/official-sources/${encodeURIComponent(policy)}`,
    { method: 'PUT', body },
  );
}

export function deleteWorkflowOfficialSource(
  policy: string,
): Promise<AdminWorkflowOfficialSourcesResponse> {
  return request<AdminWorkflowOfficialSourcesResponse>(
    `/workflows/official-sources/${encodeURIComponent(policy)}`,
    { method: 'DELETE' },
  );
}

export function previewWorkflowSchedule(body: {
  plan: TaskSchedulePlan;
  timezone: string;
  window: WorkflowWindowSpec;
}): Promise<AdminWorkflowSchedulePreviewResponse> {
  return request<AdminWorkflowSchedulePreviewResponse>(
    '/workflows/schedule-preview',
    { method: 'POST', body },
  );
}

export function listWorkflows(
  filters: { includeArchived?: boolean; sourceDependency?: string } = {},
): Promise<{ items: AdminWorkflowSummary[] }> {
  const query = new URLSearchParams();
  if (filters.includeArchived) query.set('includeArchived', 'true');
  if (filters.sourceDependency) {
    query.set('sourceDependency', filters.sourceDependency);
  }
  const qs = query.toString();
  return request<{ items: AdminWorkflowSummary[] }>(
    '/workflows' + (qs ? `?${qs}` : ''),
  );
}

export function createWorkflow(body: {
  slug: string;
  name: string;
  purpose?: string;
  maintenanceNote?: string;
  templateId?: string;
  copyFromReleaseId?: string;
  timezone?: string;
}): Promise<AdminWorkflowDetail> {
  return request<AdminWorkflowDetail>('/workflows', { method: 'POST', body });
}

export function getWorkflowDetail(id: string): Promise<AdminWorkflowDetail> {
  return request<AdminWorkflowDetail>(workflowPath(id));
}

/**
 * 删除从未公开的私有草稿。
 *
 * 服务端已移除 `force` 参数：只允许删除 `everPublished=false && visible=false`
 * 的草稿，曾公开或在线栏目会返回 409，需要改用下线 / 归档。
 */
export function deleteWorkflowDraft(
  id: string,
  baseRevision: number,
): Promise<void> {
  return request<void>(`${workflowPath(id)}?baseRevision=${baseRevision}`, {
    method: 'DELETE',
  });
}

export function updateWorkflowSettings(
  id: string,
  body: {
    baseRevision: number;
    name?: string;
    purpose?: string;
    maintenanceNote?: string;
    dailyLimits?: {
      searchCalls: number;
      articleReads: number;
      modelCalls: number;
    };
  },
): Promise<AdminWorkflowDetail> {
  return request<AdminWorkflowDetail>(`${workflowPath(id)}/settings`, {
    method: 'PATCH',
    body,
  });
}

export function saveWorkflowDraft(
  id: string,
  body: { baseRevision: number; spec: WorkflowSpecV1 },
): Promise<AdminWorkflowDetail> {
  return request<AdminWorkflowDetail>(`${workflowPath(id)}/draft`, {
    method: 'PATCH',
    body,
  });
}

export function saveWorkflowEditorDraft(
  id: string,
  body: {
    baseRevision: number;
    baseEditorRevision: number;
    draft: WorkflowEditorDraft;
    layout?: { baseLayoutRevision: number; value: WorkflowEditorLayout };
  },
): Promise<AdminWorkflowSaveEditorDraftResponse> {
  return request<AdminWorkflowSaveEditorDraftResponse>(
    `${workflowPath(id)}/editor-draft`,
    { method: 'PATCH', body },
  );
}

export function saveWorkflowEditorLayout(
  id: string,
  body: {
    baseEditorRevision: number;
    baseLayoutRevision: number;
    layout: WorkflowEditorLayout;
  },
): Promise<AdminWorkflowSaveEditorLayoutResponse> {
  return request<AdminWorkflowSaveEditorLayoutResponse>(
    `${workflowPath(id)}/editor-layout`,
    { method: 'PATCH', body },
  );
}

export function resetWorkflowEditorDraft(
  id: string,
  body: { baseRevision: number; baseEditorRevision: number },
): Promise<AdminWorkflowDetail> {
  return request<AdminWorkflowDetail>(
    `${workflowPath(id)}/editor-draft/reset`,
    {
      method: 'POST',
      body,
    },
  );
}

export function validateWorkflowDraft(
  id: string,
  body: { draft: WorkflowEditorDraft },
  signal?: AbortSignal,
): Promise<AdminWorkflowValidateResponse> {
  return request<AdminWorkflowValidateResponse>(
    `${workflowPath(id)}/validate`,
    {
      method: 'POST',
      body,
      signal,
    },
  );
}

export function compileWorkflowDraft(
  id: string,
  body: {
    instruction: string;
    baseRevision: number;
    baseEditorRevision?: number;
    sampleJson?: unknown;
  },
): Promise<{
  draftHash: string;
  baseDraftHash?: string;
  editorRevision?: number;
  spec: WorkflowSpecV1 | null;
  summary: string;
  scheduleSuggestion?: {
    plan: Record<string, unknown>;
    timezone: string;
  } | null;
  issues: Array<{ path: string; code: string; message: string }>;
}> {
  return request(`${workflowPath(id)}/compile`, {
    method: 'POST',
    body,
    timeoutMs: AI_COMPILE_TIMEOUT_MS,
  });
}

export function assistWorkflowNode(
  id: string,
  body: AdminWorkflowAssistNodeRequest,
): Promise<AdminWorkflowAssistNodeResponse> {
  return request<AdminWorkflowAssistNodeResponse>(
    `${workflowPath(id)}/assist-node`,
    {
      method: 'POST',
      body,
      timeoutMs: AI_COMPILE_TIMEOUT_MS,
    },
  );
}

export function triggerWorkflowPreview(
  id: string,
  body: {
    draftHash: string;
    inputMode: 'live' | 'replay';
    snapshotId?: string;
  },
  idempotencyKey: string,
  signal?: AbortSignal,
): Promise<{ previewId: string; state: string }> {
  return request(`${workflowPath(id)}/previews`, {
    method: 'POST',
    body,
    idempotencyKey,
    signal,
  });
}

export function getWorkflowPreview(
  id: string,
  previewId: string,
  signal?: AbortSignal,
): Promise<AdminWorkflowPreviewItem> {
  return request<AdminWorkflowPreviewItem>(
    `${workflowPath(id)}/previews/${encodeURIComponent(previewId)}`,
    { signal },
  );
}

export function getWorkflowPreviewNode(
  id: string,
  previewId: string,
  nodeId: string,
  signal?: AbortSignal,
): Promise<WorkflowTraceDetails> {
  return request(
    `${workflowPath(id)}/previews/${encodeURIComponent(previewId)}/nodes/${encodeURIComponent(nodeId)}`,
    { signal },
  );
}

export function publishWorkflowVersion(
  id: string,
  body: { baseRevision: number; draftHash: string; contractMajor: number },
): Promise<{
  releaseId: string;
  releaseNo: number;
  contractMajor: number;
  activation: string;
  editRevision: number;
}> {
  return request(`${workflowPath(id)}/publish`, { method: 'POST', body });
}

export function listWorkflowVersions(
  id: string,
): Promise<{ items: AdminWorkflowVersionItem[] }> {
  return request(`${workflowPath(id)}/versions`);
}

export function rollbackWorkflowVersion(
  id: string,
  body: { baseRevision: number; targetReleaseId: string },
): Promise<{
  releaseId: string;
  releaseNo: number;
  contractMajor: number;
  activation: string;
  editRevision: number;
}> {
  return request(`${workflowPath(id)}/rollback`, { method: 'POST', body });
}

export function updateWorkflowVisibility(
  id: string,
  body: {
    baseRevision: number;
    visible: boolean;
    releaseId?: string;
    issueId?: string;
    deliveryMode?: WorkflowDeliveryMode;
    schedule?: {
      enabled: boolean;
      plan: TaskSchedulePlan | null;
      timezone: string;
    };
  },
): Promise<AdminWorkflowDetail> {
  return request<AdminWorkflowDetail>(`${workflowPath(id)}/visibility`, {
    method: 'PATCH',
    body,
  });
}

export function updateWorkflowSchedule(
  id: string,
  body: {
    baseRevision: number;
    enabled: boolean;
    plan: TaskSchedulePlan | null;
    timezone: string;
  },
): Promise<AdminWorkflowDetail> {
  return request<AdminWorkflowDetail>(`${workflowPath(id)}/schedule`, {
    method: 'PATCH',
    body,
  });
}

export function updateWorkflowLifecycle(
  id: string,
  body: { baseRevision: number; action: 'archive' | 'restore' },
): Promise<AdminWorkflowDetail> {
  return request<AdminWorkflowDetail>(`${workflowPath(id)}/lifecycle`, {
    method: 'PATCH',
    body,
  });
}

export function triggerWorkflowRun(
  id: string,
  body: {
    releaseId?: string;
    correctsIssueId?: string;
    snapshotId?: string;
    fromPreviewId?: string;
  },
  idempotencyKey: string,
): Promise<{ runId: string; state: string }> {
  return request(`${workflowPath(id)}/runs`, {
    method: 'POST',
    body,
    idempotencyKey,
  });
}

export function listWorkflowRuns(
  id: string,
  query: { page?: number; limit?: number } = {},
): Promise<{
  items: AdminWorkflowRunItem[];
  total: number;
  page: number;
  limit: number;
}> {
  const params = new URLSearchParams();
  if (query.page !== undefined) params.set('page', String(query.page));
  if (query.limit !== undefined) params.set('limit', String(query.limit));
  const qs = params.toString();
  return request(`${workflowPath(id)}/runs${qs ? `?${qs}` : ''}`);
}

export function getWorkflowRunDetail(
  id: string,
  runId: string,
  signal?: AbortSignal,
): Promise<AdminWorkflowRunDetail> {
  return request<AdminWorkflowRunDetail>(
    `${workflowPath(id)}/runs/${encodeURIComponent(runId)}`,
    { signal },
  );
}

export function retryWorkflowRun(
  id: string,
  runId: string,
  body: { expectedAttempt: number; reason?: string },
  idempotencyKey: string,
): Promise<{ runId: string; attemptSeq: number; state: string }> {
  return request(
    `${workflowPath(id)}/runs/${encodeURIComponent(runId)}/retry`,
    { method: 'POST', body, idempotencyKey },
  );
}

export function withdrawWorkflowRun(
  id: string,
  runId: string,
  body: { reason: string },
): Promise<AdminWorkflowRunItem> {
  return request(
    `${workflowPath(id)}/runs/${encodeURIComponent(runId)}/withdraw`,
    { method: 'POST', body },
  );
}

export function confirmWorkflowCorrection(
  id: string,
  runId: string,
  body: { payloadHash: string },
): Promise<AdminWorkflowRunItem> {
  return request(
    `${workflowPath(id)}/runs/${encodeURIComponent(runId)}/confirm-correction`,
    { method: 'POST', body },
  );
}

/* ==================== 实时热点 ==================== */

export function getAdminHotListSources(): Promise<AdminHotListSourcesResponse> {
  return request<AdminHotListSourcesResponse>('/hot-lists/sources');
}

export function getAdminHotList(
  source: string,
  params: Record<string, string | boolean | undefined> = {},
  signal?: AbortSignal,
): Promise<AdminHotListResponse> {
  const query = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== '') {
      query.set(key, String(value));
    }
  }
  const qs = query.toString();
  return request<AdminHotListResponse>(
    `/hot-lists/${encodeURIComponent(source)}${qs ? `?${qs}` : ''}`,
    { signal },
  );
}

export function interpretAdminHotListItem(
  payload: AdminHotListInterpretRequest,
  signal?: AbortSignal,
): Promise<AdminHotListInterpretResponse> {
  return request<AdminHotListInterpretResponse>('/hot-lists/interpret', {
    method: 'POST',
    body: payload,
    signal,
    timeoutMs: AI_COMPILE_TIMEOUT_MS,
  });
}

/* ==================== 智能监控 ==================== */

export function getMonitorCapabilities(): Promise<AdminMonitorCapabilitiesResponse> {
  return request<AdminMonitorCapabilitiesResponse>('/monitors/capabilities');
}

export function getMonitorOverview(): Promise<AdminMonitorOverviewResponse> {
  return request<AdminMonitorOverviewResponse>('/monitors/overview');
}

export function getMonitorSettings(): Promise<MonitorGlobalSettings> {
  return request<MonitorGlobalSettings>('/monitors/settings');
}

export function saveMonitorSettings(
  payload: MonitorGlobalSettingsPayload,
): Promise<MonitorGlobalSettings> {
  return request<MonitorGlobalSettings>('/monitors/settings', {
    method: 'PATCH',
    body: payload,
  });
}

export function listMonitorRules(): Promise<AdminMonitorRulesResponse> {
  return request<AdminMonitorRulesResponse>('/monitors/rules');
}

export function getMonitorRule(id: string): Promise<MonitorRuleDetail> {
  return request<MonitorRuleDetail>(
    `/monitors/rules/${encodeURIComponent(id)}`,
  );
}

export function createMonitorRule(
  payload: MonitorRuleCreatePayload,
): Promise<MonitorRuleDetail> {
  return request<MonitorRuleDetail>('/monitors/rules', {
    method: 'POST',
    body: payload,
  });
}

export function updateMonitorRule(
  id: string,
  payload: MonitorRuleUpdatePayload,
): Promise<MonitorRuleDetail> {
  return request<MonitorRuleDetail>(
    `/monitors/rules/${encodeURIComponent(id)}`,
    {
      method: 'PATCH',
      body: payload,
    },
  );
}

export function toggleMonitorRule(
  id: string,
  payload: MonitorRuleTogglePayload,
): Promise<MonitorRuleDetail> {
  return request<MonitorRuleDetail>(
    `/monitors/rules/${encodeURIComponent(id)}/toggle`,
    { method: 'PATCH', body: payload },
  );
}

export function deleteMonitorRule(
  id: string,
  baseRevision: number,
): Promise<void> {
  return request<void>(
    `/monitors/rules/${encodeURIComponent(id)}?baseRevision=${encodeURIComponent(String(baseRevision))}`,
    { method: 'DELETE' },
  );
}

export function assistMonitorRuleDraft(
  payload: AdminMonitorAiAssistRequest,
): Promise<AdminMonitorAiAssistResponse> {
  return request<AdminMonitorAiAssistResponse>('/monitors/ai-assist', {
    method: 'POST',
    body: payload,
    timeoutMs: AI_COMPILE_TIMEOUT_MS,
  });
}

export function dryRunMonitorDraft(
  payload: AdminMonitorDryRunRequest,
): Promise<AdminMonitorDryRunResponse> {
  return request<AdminMonitorDryRunResponse>('/monitors/dry-run', {
    method: 'POST',
    body: payload,
    timeoutMs: AI_COMPILE_TIMEOUT_MS,
  });
}

export function dryRunMonitorRule(
  id: string,
  payload: { sampleLimit?: number; includeWebSearch?: boolean },
): Promise<AdminMonitorDryRunResponse> {
  return request<AdminMonitorDryRunResponse>(
    `/monitors/rules/${encodeURIComponent(id)}/dry-run`,
    {
      method: 'POST',
      body: payload,
      timeoutMs: AI_COMPILE_TIMEOUT_MS,
    },
  );
}

export function listMonitorHits(
  params: Record<string, string | number | undefined> = {},
): Promise<AdminMonitorHitsResponse> {
  const query = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== '') query.set(key, String(value));
  }
  const qs = query.toString();
  return request<AdminMonitorHitsResponse>(
    `/monitors/hits${qs ? `?${qs}` : ''}`,
  );
}

export function getMonitorHit(id: string): Promise<MonitorHitDetail> {
  return request<MonitorHitDetail>(`/monitors/hits/${encodeURIComponent(id)}`);
}

export function updateMonitorHitFeedback(
  id: string,
  feedback: MonitorFeedback,
): Promise<MonitorHitDetail> {
  return request<MonitorHitDetail>(
    `/monitors/hits/${encodeURIComponent(id)}/feedback`,
    { method: 'PATCH', body: { feedback } },
  );
}

export function resendMonitorHit(id: string): Promise<MonitorDispatchItem> {
  return request<MonitorDispatchItem>(
    `/monitors/hits/${encodeURIComponent(id)}/resend`,
    { method: 'POST', body: {} },
  );
}

export function listMonitorDispatches(
  params: Record<string, string | number | undefined> = {},
): Promise<AdminMonitorDispatchesResponse> {
  const query = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== '') query.set(key, String(value));
  }
  const qs = query.toString();
  return request<AdminMonitorDispatchesResponse>(
    `/monitors/dispatches${qs ? `?${qs}` : ''}`,
  );
}

export function getMonitorDispatch(id: string): Promise<MonitorDispatchDetail> {
  return request<MonitorDispatchDetail>(
    `/monitors/dispatches/${encodeURIComponent(id)}`,
  );
}

export function resendMonitorDispatch(
  id: string,
): Promise<MonitorDispatchItem> {
  return request<MonitorDispatchItem>(
    `/monitors/dispatches/${encodeURIComponent(id)}/resend`,
    { method: 'POST', body: {} },
  );
}
