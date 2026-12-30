/**
 * 管理后台的 API 契约。
 *
 * 这里是服务端 DTO 与 `apps/admin-web` 表单共用的**纯类型**文件：不得引入任何
 * 运行时依赖（不能 import Nest、mongoose 或任何 npm 包），否则前端就必须把
 * 服务端依赖打进浏览器包。前端通过 tsconfig 路径别名 `import type` 引用。
 */
import type {
  XPostAccountInfo,
  XPostItem,
  XPostsSyncStatus,
} from '../x-posts/x-posts.types';
export type {
  XPostItem,
  XPostQuote,
  XPostQuoteAuthor,
  XPostsPage,
} from '../x-posts/x-posts.types';
import type {
  WorkflowCompiledHashes,
  WorkflowDeliveryMode,
  WorkflowEditorDraft,
  WorkflowEditorLayout,
  WorkflowEditorStatus,
  WorkflowNodeCapabilityInfo,
  WorkflowReaderViewModel,
  WorkflowSpecV1,
  WorkflowTemplateDefinition,
  WorkflowTraceStep,
  WorkflowValidationIssue,
} from '../workflows/workflow.types';
export type {
  WorkflowCompiledHashes,
  WorkflowCoverageSpec,
  WorkflowDeliveryMode,
  WorkflowEditorDraft,
  WorkflowEditorLayout,
  WorkflowEditorNodeLayout,
  WorkflowEditorNodeSpec,
  WorkflowEditorStatus,
  WorkflowEmptyPolicy,
  WorkflowEvidenceItem,
  WorkflowExtractFieldConfig,
  WorkflowExtractFieldEntry,
  WorkflowExtractFieldsMap,
  WorkflowExtractFieldType,
  WorkflowExtractScalarFieldType,
  WorkflowExtractedRow,
  WorkflowFieldSemanticSpec,
  WorkflowFixedWindowSpec,
  WorkflowGroupedReaderView,
  WorkflowIncompletePolicy,
  WorkflowJsonSchema,
  WorkflowJsonSchemaScalarType,
  WorkflowJsonSchemaType,
  WorkflowLimitsSpec,
  WorkflowListReaderView,
  WorkflowNodeCapabilityInfo,
  WorkflowNodeCategory,
  WorkflowNodeKind,
  WorkflowNodeSpec,
  WorkflowOutputSpec,
  WorkflowParamControlType,
  WorkflowParamDescriptor,
  WorkflowParamOption,
  WorkflowPortType,
  WorkflowPreviousSlotWindowSpec,
  WorkflowReaderCardItem,
  WorkflowReaderGroup,
  WorkflowReaderView,
  WorkflowReaderViewModel,
  WorkflowRowFieldValue,
  WorkflowRowScalarValue,
  WorkflowShapeNode,
  WorkflowSpecV1,
  WorkflowStepArtifact,
  WorkflowTemplateDefinition,
  WorkflowTraceDetails,
  WorkflowTraceSample,
  WorkflowTraceStatus,
  WorkflowTraceStep,
  WorkflowValidationIssue,
  WorkflowWindowBasis,
  WorkflowWindowSpec,
} from '../workflows/workflow.types';
export type {
  AShareExchange,
  AShareQuote,
  AShareQuoteProviderName,
  AdminCustomTaskAiAssistContextResponse,
  AdminCustomTaskAiAssistPortfolioResponse,
  AdminCustomTaskAiAssistPromptResponse,
  AdminCustomTaskAiAssistRequest,
  AdminCustomTaskAiAssistResponse,
  AdminCustomTaskAiAssistTradeResponse,
  AdminCustomTaskPortfolioHistoryResponse,
  AdminCustomTaskQuotePreviewResponse,
  AdminCustomTaskRunsResponse,
  AdminCustomTasksCapabilitiesResponse,
  AdminCustomTasksListResponse,
  AdminCustomTaskTriggerResponse,
  CustomTaskAiAssistHoldingNoteSuggestion,
  CustomTaskAiAssistPortfolioItem,
  CustomTaskAiAssistPortfolioVerificationStatus,
  CustomTaskAiAssistTradeDraft,
  CustomTaskAiConfig,
  CustomTaskDelivery,
  CustomTaskDeliveryChannel,
  CustomTaskDeliveryResult,
  CustomTaskDetail,
  CustomTaskEvidenceBrief,
  CustomTaskFrequency,
  CustomTaskHotSourceOption,
  CustomTaskHotSourcesInput,
  CustomTaskInputs,
  CustomTaskPayload,
  CustomTaskPortfolioAnnouncement,
  CustomTaskPortfolioBenchmarkQuote,
  CustomTaskPortfolioDisciplineAlert,
  CustomTaskPortfolioHistoryPoint,
  CustomTaskPortfolioHolding,
  CustomTaskPortfolioHoldingSnapshot,
  CustomTaskPortfolioInput,
  CustomTaskPortfolioSnapshot,
  CustomTaskPortfolioTradeAction,
  CustomTaskPortfolioTradeRecord,
  CustomTaskPreviousSummaryRef,
  CustomTaskPromptStylePreset,
  CustomTaskRunDetail,
  CustomTaskRunItem,
  CustomTaskRunStatus,
  CustomTaskRunTrigger,
  CustomTaskRunUsage,
  CustomTaskSchedule,
  CustomTaskSchedulePlan,
  CustomTaskSearchProvider,
  CustomTaskSearchTimeRange,
  CustomTaskSummary,
  CustomTaskTemplate,
  CustomTaskWebSearchInput,
} from '../custom-tasks/custom-tasks.types';

/** 管理模式。与 `ADMIN_MODE` 的取值一一对应。 */
export type AdminMode = 'off' | 'read' | 'manage';

/** 设置分组，决定设置页的标签页。 */
export type AdminSettingGroup =
  | 'hot'
  | 'daily-brief'
  | 'news-brief'
  | 'model'
  | 'x-posts'
  | 'monitors'
  | 'notifications';

/** 设置控件类型。 */
export type AdminSettingType = 'integer' | 'boolean' | 'string' | 'list';

/** 设置值的类型化 JSON 形态（列表统一为字符串数组，多选与排序共用）。 */
export type AdminSettingValue = number | boolean | string | string[];

/** 多选项 / 列表项的可选值。 */
export interface AdminSettingOption {
  value: string;
  label: string;
}

/** 值的来源：继承启动配置，或被后台显式覆盖。 */
export type AdminSettingSource = 'baseline' | 'override';

/** 设置表单中的一行。 */
export interface AdminSettingField {
  /** 注册表中的精确键名，也是 `set` / `reset` 使用的键。 */
  key: string;
  group: AdminSettingGroup;
  groupLabel: string;
  label: string;
  type: AdminSettingType;
  /** 整数单位，如「秒」「毫秒」「条」。 */
  unit?: string;
  min?: number;
  max?: number;
  maxLength?: number;
  /** true 表示顺序有意义，界面需要提供上下移动。 */
  ordered: boolean;
  /** true 表示允许空列表；字符串字段为空时表示「使用默认值」。 */
  allowEmpty: boolean;
  /** 字符串字段的格式约束：url / email / email-list / smtp-host。 */
  format?: 'url' | 'email' | 'email-list' | 'smtp-host';
  /** 多选项与列表的可选值；整数字段没有。 */
  options?: AdminSettingOption[];
  /** 进程启动时由环境变量 / 配置文件解析出的值。 */
  baselineValue: AdminSettingValue;
  /** 合并覆盖项后的实际生效值。 */
  effectiveValue: AdminSettingValue;
  source: AdminSettingSource;
  /** 生效时机说明。 */
  appliesOn: string;
  description?: string;
  /**
   * 密钥类字段：`baselineValue` / `effectiveValue` 已被脱敏成空串，
   * 真实值永远不返回浏览器，界面只展示是否已配置。
   */
  secret?: boolean;
  /** 密钥字段当前生效值是否非空（已配置）。仅 `secret` 字段提供。 */
  configured?: boolean;
  /** 密钥字段的启动配置是否非空（已配置）。仅 `secret` 字段提供。 */
  baselineConfigured?: boolean;
}

/** 分组元数据，决定后台页面分栏的标题、顺序与引导文案。 */
export interface AdminSettingGroupInfo {
  group: AdminSettingGroup;
  label: string;
  /** 分组说明：设置页在分组内容上方展示，帮助管理员理解这一组配置的作用。 */
  description?: string;
}

/** 分组视图：把字段按分组切好，前端无需重复实现分组逻辑。 */
export interface AdminSettingGroupView extends AdminSettingGroupInfo {
  fields: AdminSettingField[];
}

/** `GET /api/admin/settings` 与 `PATCH /api/admin/settings` 的成功响应。 */
export interface AdminSettingsResponse {
  revision: number;
  fields: AdminSettingField[];
  groups: AdminSettingGroupView[];
}

/** 通知推送渠道 ID。 */
export type AdminNotificationChannelId =
  'email' | 'feishu' | 'dingtalk' | 'telegram' | 'webhook';

/** `POST /api/admin/notifications/test-email` 的响应体。 */
export interface AdminNotificationTestEmailResponse {
  ok: boolean;
  recipient: string;
  message: string;
}

/** `POST /api/admin/notifications/test` 的响应体。 */
export interface AdminNotificationTestChannelResponse {
  channelId: AdminNotificationChannelId;
  ok: boolean;
  target: string;
  message: string;
}

/** 登录成功、会话恢复返回的信息。 */
export interface AdminSessionInfo {
  username: string;
  expiresAt: string;
  csrfToken: string;
  xPostsEnabled?: true;
  workflowsEnabled?: true;
  monitorsEnabled?: true;
}

export type {
  AdminMonitorCapabilitiesResponse,
  AdminMonitorDispatchesResponse,
  AdminMonitorDryRunItem,
  AdminMonitorDryRunRequest,
  AdminMonitorAiAssistRequest,
  AdminMonitorAiAssistResponse,
  AdminMonitorDryRunResponse,
  AdminMonitorHitsResponse,
  AdminMonitorOverviewResponse,
  AdminMonitorRulesResponse,
  MonitorAiConfig,
  MonitorCandidateStatus,
  MonitorCapabilityHotSource,
  MonitorCapabilityXAccount,
  MonitorConfidence,
  MonitorDeliveryConfig,
  MonitorDeliveryMode,
  MonitorDeliveryStatus,
  MonitorDispatchChannelReceipt,
  MonitorDispatchDetail,
  MonitorDispatchItem,
  MonitorDispatchKind,
  MonitorDispatchStatus,
  MonitorEvaluationSnapshot,
  MonitorFeedback,
  MonitorFilterConfig,
  MonitorGlobalSettings,
  MonitorGlobalSettingsPayload,
  MonitorHitDetail,
  MonitorHitItem,
  MonitorHotItemsSourceConfig,
  MonitorItemSnapshot,
  MonitorNotificationChannel,
  MonitorQuietAction,
  MonitorQuietHoursConfig,
  MonitorQuietHoursMode,
  MonitorQuoteSnapshot,
  MonitorRawConfidence,
  MonitorRuleConfig,
  MonitorRuleCreatePayload,
  MonitorRuleDetail,
  MonitorRuleSummary,
  MonitorRuleTemplate,
  MonitorRuleTogglePayload,
  MonitorRuleUpdatePayload,
  MonitorRuleUsageToday,
  MonitorSearchProvider,
  MonitorSourceType,
  MonitorSourcesConfig,
  MonitorUrgency,
  MonitorWebCitation,
  MonitorWebSearchConfig,
  MonitorWebSearchResult,
  MonitorXPostScope,
  MonitorXPostTypeFilter,
  MonitorXPostsSourceConfig,
} from '../monitors/monitors.types';

/** 提交一组变更。省略的键保留原有覆盖状态。 */
export interface AdminCommitRequest {
  baseRevision: number;
  set?: Record<string, AdminSettingValue>;
  reset?: string[];
}

/**
 * 服务端接收的提交形状：JSON 反序列化后 `set` 的值是 `unknown`，
 * 类型与范围由注册表逐键校验，不能在这里断言成类型化值。
 */
export interface AdminCommitRequestInput {
  baseRevision: number;
  set?: Record<string, unknown>;
  reset?: string[];
}

/** 变更记录中的一条。 */
export interface AdminHistoryItem {
  revision: number;
  at: string;
  actor: string;
  setKeys: string[];
  resetKeys: string[];
}

/** `GET /api/admin/settings/history` 的成功响应。 */
export interface AdminHistoryResponse {
  items: AdminHistoryItem[];
}

export type AdminErrorCode =
  | 'invalid_request'
  | 'unauthenticated'
  | 'forbidden'
  | 'not_found'
  | 'revision_conflict'
  | 'unsupported_media_type'
  | 'rate_limited'
  | 'task_running'
  | 'unavailable'
  | 'internal_error'
  | `x_${string}`
  | `workflow_${string}`
  | `custom_task_${string}`;

/** 字段级错误，客户端据此定位表单行。 */
export interface AdminFieldError {
  field: string;
  message: string;
}

/** 统一错误体。任何管理 API 的非 2xx 响应都是这个形状。 */
export interface AdminErrorBody {
  code: AdminErrorCode;
  message: string;
  fieldErrors?: AdminFieldError[];
  /** `409` 时给出主库当前版本，客户端据此重新拉取。 */
  currentRevision?: number;
  currentEditorRevision?: number;
  currentLayoutRevision?: number;
  /** `429` 时给出可重试的秒数，同时写入 `Retry-After` 响应头。 */
  retryAfterSeconds?: number;
}

/** 定时任务中心支持的任务键。 */
export type AdminTaskKey =
  | 'hot-data-fetch'
  | 'daily-brief'
  | 'news-brief'
  | 'x-posts-sync'
  | 'workflow-dispatch';

/** 一次任务执行的状态。 */
export type AdminTaskRunStatus = 'running' | 'success' | 'failed';

/** 触发方式：Cron 自动调度，或管理员手动触发。 */
export type AdminTaskRunTrigger = 'cron' | 'manual';

/** 任务执行记录中的任务键（系统定时任务、单栏目工作流或自定义任务审计键）。 */
export type AdminTaskRunKey =
  AdminTaskKey | `workflow/${string}` | `custom-task/${string}`;

/** 一次任务执行记录。 */
export interface AdminTaskRun {
  id: string;
  taskKey: AdminTaskRunKey;
  taskLabel: string;
  trigger: AdminTaskRunTrigger;
  status: AdminTaskRunStatus;
  /** ISO 时间。 */
  startedAt: string;
  finishedAt?: string;
  durationMs?: number;
  /** `scheduler` 或 `admin`。 */
  actor?: string;
  /** 任务相关的结构化摘要（各任务字段不同）。 */
  summary?: Record<string, unknown>;
  error?: string;
}

export interface TaskScheduleNotifications {
  /** 执行成功时发送通知（默认 false）。 */
  onSuccess: boolean;
  /** 执行失败时发送通知（默认 true）。 */
  onFailure: boolean;
  /** 指定推送渠道；为空数组时向全部已配置渠道推送。 */
  channels: AdminNotificationChannelId[];
  /** 管理员手动触发完成时是否同样推送（默认 false，仅 cron 自动调度）。 */
  includeManual: boolean;
}

export interface TaskScheduleSettings {
  enabled: boolean;
  cronExpression: string;
  /** null 表示使用调度进程的时区。 */
  timezone: string | null;
  notifications?: TaskScheduleNotifications;
}

export interface AdminTaskSchedule extends TaskScheduleSettings {
  revision: number;
  notifications: TaskScheduleNotifications;
}

export type TaskSchedulePlan =
  | { frequency: 'minutes'; interval: number }
  | { frequency: 'hours'; interval: number; minute: number }
  | { frequency: 'daily'; time: string }
  | { frequency: 'weekly'; daysOfWeek: number[]; time: string }
  | { frequency: 'monthly'; dayOfMonth: number; time: string };

export interface AdminTaskSchedulePatch {
  baseRevision: number;
  enabled: boolean;
  /** 省略时只切换启停或更新通知策略。提供计划时按服务器时间执行。 */
  plan?: TaskSchedulePlan;
  /** 省略时保留现有通知策略。 */
  notifications?: TaskScheduleNotifications;
}

export interface AdminTaskSchedulePreview {
  nextRunAt: string;
}

/** 任务概览的当前调度配置与最近一次执行。 */
export interface AdminTaskSummary {
  key: AdminTaskKey;
  label: string;
  description: string;
  /** 当前有可执行的自动调度。 */
  enabled: boolean;
  /** 调度开关。X 帖子还需要启用模块并配置供应商。 */
  scheduleEnabled: boolean;
  scheduleRevision: number;
  /** 是否已有执行中的记录（跨实例，来自数据库）。 */
  running: boolean;
  cronExpression: string | null;
  timezone: string | null;
  /** 原计划无法用时间选择器准确表示时为 null。 */
  schedulePlan: TaskSchedulePlan | null;
  /** 下一次自动执行时间（ISO），没有可运行的调度时为 null。 */
  nextRunAt: string | null;
  /** 该任务的消息通知策略。 */
  notifications: TaskScheduleNotifications;
  lastRun: AdminTaskRun | null;
}

/** `GET /api/admin/tasks` 的成功响应。 */
export interface AdminTasksResponse {
  serverTimezone: string;
  tasks: AdminTaskSummary[];
  notificationChannels?: Record<AdminNotificationChannelId, boolean>;
}

/** 执行记录列表的查询参数。 */
export interface AdminTaskRunsQuery {
  page?: number;
  limit?: number;
  taskKey?: AdminTaskKey;
  status?: AdminTaskRunStatus;
  /** 只看自动执行（cron）或手动触发（manual）。 */
  trigger?: AdminTaskRunTrigger;
}

/** `GET /api/admin/tasks/runs` 的成功响应（分页）。 */
export interface AdminTaskRunsResponse {
  items: AdminTaskRun[];
  total: number;
  page: number;
  limit: number;
}

/** `POST /api/admin/tasks/:taskKey/run` 的成功响应（202）。 */
export interface AdminTaskTriggerResponse {
  runId: string;
  taskKey: AdminTaskKey;
  status: 'running';
}

export interface AdminXPostAccount extends XPostAccountInfo {
  id: string;
  enabled: boolean;
  visible: boolean;
  removedAt: string | null;
  intervalMinutes: number;
  availability: 'public' | 'review_required';
  revision: number;
  status: XPostsSyncStatus;
  pendingPages: boolean;
  lastAttemptAt: string | null;
  lastSuccessAt: string | null;
  nextSyncAt: string | null;
  consecutiveFailures: number;
  lastErrorCode: string | null;
}

export interface AdminXPostProviderState {
  providerConfigured: boolean;
  usage: {
    day: string;
    requests: number;
    requestLimit: number;
    returnedPosts: number;
    emptySearches: number;
    estimatedUsd: number;
    resetsAt: string;
    blockedUntil: string | null;
    blockCode: string | null;
  };
}

export interface AdminXPostAccountFilters {
  scope?: 'monitored' | 'all';
  q?: string;
  state?: 'enabled' | 'paused' | 'review_required';
  visibility?: 'public' | 'hidden';
}

export interface AdminXPostAccountsResponse extends AdminXPostProviderState {
  items: AdminXPostAccount[];
  total: number;
  page: number;
  limit: number;
}

export interface AdminXPostAccountDetail extends AdminXPostProviderState {
  account: AdminXPostAccount;
  postCount: number;
  lastProfileCheckedAt: string | null;
}

export interface AdminXPostFilters {
  q?: string;
  type?: XPostItem['type'];
  media?: 'with';
}

export interface AdminXPostFeedItem extends XPostItem {
  author: XPostAccountInfo & { id: string };
}

export interface AdminXPostFeedPage {
  items: AdminXPostFeedItem[];
  nextCursor: string | null;
}

export interface AdminXPostAccountCreate {
  username: string;
  intervalMinutes?: number;
  enabled?: boolean;
  visible?: boolean;
}

export interface AdminXPostAccountPatch extends Omit<
  AdminXPostAccountCreate,
  'username'
> {
  baseRevision: number;
}

export interface AdminXPostPreview {
  account: XPostAccountInfo;
  items: XPostItem[];
  monitoredAccountId: string | null;
}

/** 部署配置分组：MongoDB / Redis。 */
export type AdminDeploymentGroup = 'mongodb' | 'redis';

/** 部署配置键（启动层，重启生效）。 */
export type AdminDeploymentKey =
  'MONGODB_URI' | 'REDIS_HOST' | 'REDIS_PORT' | 'REDIS_PASSWORD';

/**
 * 部署配置的一行。
 *
 * 这些值不在 MongoDB 运行时快照里：`current*` 是当前进程启动时的生效值，
 * `baseline*` 来自启动环境，`override*` 来自部署文件。敏感字段只返回脱敏预览与「已配置」。
 */
export interface AdminDeploymentField {
  key: AdminDeploymentKey;
  group: AdminDeploymentGroup;
  groupLabel: string;
  label: string;
  type: 'string' | 'integer';
  /** 含凭据/密码：真实值不下发浏览器。 */
  secret: boolean;
  min?: number;
  max?: number;
  maxLength?: number;
  appliesOn: string;
  description?: string;
  /** 当前进程实际生效值的展示值（敏感字段已脱敏）。 */
  currentPreview: string;
  /** 敏感字段：当前进程生效值是否已配置。 */
  currentConfigured?: boolean;
  /** 删除文件覆盖后，启动配置会提供的值。 */
  baselinePreview: string;
  /** 敏感字段：是否有可继承的启动配置。 */
  baselineConfigured?: boolean;
  /** 启动层文件里是否存在显式覆盖。 */
  overridden: boolean;
  /** 文件覆盖值的展示值（敏感字段已脱敏；无覆盖时为空串）。 */
  overridePreview: string;
  /** 敏感字段：文件覆盖值是否已配置；无覆盖时为 undefined。 */
  overrideConfigured?: boolean;
}

/** `GET /api/admin/deployment-settings` 的成功响应。 */
export interface AdminDeploymentSettingsResponse {
  /** 启动层配置文件绝对路径，方便运维挂载/恢复。 */
  file: string;
  revision: number;
  updatedAt: string | null;
  updatedBy: string | null;
  /** 文件里的覆盖值与当前进程生效值是否不同（即重启后才会变化）。 */
  requiresRestart: boolean;
  fields: AdminDeploymentField[];
}

/** `PATCH /api/admin/deployment-settings` 的请求体。 */
export interface AdminDeploymentCommitRequest {
  baseRevision: number;
  set?: Record<string, unknown>;
  reset?: string[];
}

/** `POST /api/admin/deployment-settings/test` 的请求体。 */
export interface AdminDeploymentTestRequest {
  set?: Record<string, unknown>;
  reset?: string[];
}

/** 单个连接目标的测试结果。 */
export interface AdminDeploymentTestResult {
  target: AdminDeploymentGroup;
  ok: boolean;
  message: string;
}

/** `POST /api/admin/deployment-settings/test` 的成功响应。 */
export interface AdminDeploymentTestResponse {
  mongodb: AdminDeploymentTestResult;
  redis: AdminDeploymentTestResult;
}

/** 管理端自定义简报工作流契约（纯类型，供前后端共用）。 */

export type AdminWorkflowAttentionLevel = 'blocking' | 'notice' | 'none';

export interface AdminWorkflowDailyUsage {
  dateUtc: string;
  resetsAt: string;
  searchUsed: number;
  searchLimit: number;
  articleReadUsed: number;
  articleReadLimit: number;
  modelUsed: number;
  modelLimit: number;
}

export interface AdminWorkflowSummary {
  id: string;
  slug: string;
  name: string;
  purpose: string;
  maintenanceNote: string;
  editRevision: number;
  scheduleRevision: number;
  draftHash: string;
  latestReleaseId: string | null;
  activeReleaseId: string | null;
  everPublished: boolean;
  archivedAt: string | null;
  scheduleEnabled: boolean;
  schedulePlan: TaskSchedulePlan | null;
  cronExpression: string | null;
  timezone: string;
  nextRunAt: string | null;
  visible: boolean;
  deliveryMode: WorkflowDeliveryMode | null;
  activeMajor: number | null;
  attentionLevel: AdminWorkflowAttentionLevel;
  attentionReason: string | null;
  latestIssueId: string | null;
  latestIssueAsOf: string | null;
  latestRunState: string | null;
  latestRunAt: string | null;
  updatedBy: string;
  updatedAt: string | null;
}

export interface AdminWorkflowVersionItem {
  releaseId: string;
  releaseNo: number;
  parentReleaseId: string | null;
  restoredFromReleaseId: string | null;
  contractMajor: number;
  draftHash: string;
  schemaHash: string;
  semanticsHash: string;
  acquisitionHash: string;
  nodeDependencies: string[];
  sourceDependencies: string[];
  createdBy: string;
  createdAt: string;
}

export interface AdminWorkflowEvidenceBrief {
  ref: string;
  source: string;
  sourceName: string | null;
  canonicalUrl: string;
  title: string;
  excerpt: string | null;
  publishedAt: string | null;
  observedAt: string;
}

export interface AdminWorkflowDiagnosticItem {
  nodeId: string;
  kind: string;
  status: 'ok' | 'empty' | 'partial' | 'failed' | 'disabled';
  candidateCount?: number;
  truncatedCount?: number;
  checkedCount?: number;
  detail?: string;
}

export interface AdminWorkflowHotSourceOption {
  name: string;
  title: string;
}

export interface AdminWorkflowDetail extends AdminWorkflowSummary {
  draftSpec: WorkflowSpecV1;
  editorDraft: WorkflowEditorDraft | null;
  editorRevision: number;
  editorBaseDraftHash: string | null;
  editorLayout: WorkflowEditorLayout | null;
  layoutRevision: number;
  layoutUpdatedAt: string | null;
  editorStatus: WorkflowEditorStatus;
  validationIssues: WorkflowValidationIssue[];
  dailyUsage: AdminWorkflowDailyUsage;
  versions: AdminWorkflowVersionItem[];
  hasRunningTask: boolean;
  latestPreview: AdminWorkflowPreviewItem | null;
  publicEndpoints: {
    readerUrl: string | null;
    schemaUrl: string | null;
    latestUrl: string | null;
    statusUrl: string | null;
  };
}

export interface AdminWorkflowValidateResponse {
  valid: boolean;
  issues: WorkflowValidationIssue[];
}

export type AdminWorkflowAssistNodeKind = 'ai.extract' | 'web.search';

export interface AdminWorkflowAssistNodeRequest {
  nodeKind: AdminWorkflowAssistNodeKind;
  prompt: string;
  currentParams: Record<string, unknown>;
  targets?: {
    fields?: boolean;
    instruction?: boolean;
  };
  context?: {
    upstreamQueries?: string[];
    outputMode?: 'list' | 'single_object';
    maxSearchCalls?: number;
  };
}

export interface AdminWorkflowAssistNodeResponse {
  nodeKind: AdminWorkflowAssistNodeKind;
  summary: string;
  params: Record<string, unknown> | null;
  issues: WorkflowValidationIssue[];
  model: string;
  promptTokens?: number;
  completionTokens?: number;
}

export interface AdminWorkflowSaveEditorDraftResponse {
  valid: boolean;
  issues: WorkflowValidationIssue[];
  normalizedSpec?: WorkflowSpecV1;
  hashes?: WorkflowCompiledHashes;
  workflow: AdminWorkflowDetail;
}

export interface AdminWorkflowSaveEditorLayoutResponse {
  editorLayout: WorkflowEditorLayout;
  layoutRevision: number;
  layoutUpdatedAt: string | null;
}

export interface AdminWorkflowRunItem {
  runId: string;
  workflowId: string;
  releaseId: string;
  contractMajor: number;
  occurrenceKey: string;
  trigger: 'cron' | 'manual';
  runKind: string;
  actor: string;
  state: string;
  outcome: string | null;
  attemptSeq: number;
  windowStart: string;
  asOf: string;
  issuedAt: string | null;
  lastCheckedAt: string | null;
  coverage: string | null;
  partialReasons: string[];
  validItemCount: number;
  snapshotId: string | null;
  payloadHash: string | null;
  withdrawnAt: string | null;
  withdrawReason: string | null;
  correctsIssueId: string | null;
  correctionConfirmedAt: string | null;
  errorCode: string | null;
  errorMessage: string | null;
  usage: {
    searchCalls: number;
    articleReads: number;
    modelCalls: number;
    promptTokens?: number;
    completionTokens?: number;
    durationMs?: number;
  } | null;
  createdAt: string | null;
  finishedAt: string | null;
}

export interface AdminWorkflowRunDetail extends AdminWorkflowRunItem {
  payload: unknown;
  provenance: Record<string, string[]> | null;
  readerPreview: WorkflowReaderViewModel | null;
  evidenceMap: Record<string, AdminWorkflowEvidenceBrief> | null;
  diagnostics: AdminWorkflowDiagnosticItem[];
  snapshotExpiresAt: string | null;
}

export interface AdminWorkflowPreviewItem {
  previewId: string;
  workflowId: string;
  draftHash: string;
  inputMode: 'live' | 'replay';
  sourceSnapshotId: string | null;
  windowStart?: string | null;
  asOf?: string | null;
  state: 'queued' | 'running' | 'success' | 'failed';
  payload: unknown;
  provenance: Record<string, string[]> | null;
  diff: Array<{ path: string; before: unknown; after: unknown }> | null;
  snapshotId: string | null;
  snapshotExpiresAt: string | null;
  readerPreview: WorkflowReaderViewModel | null;
  readerPreviewUnavailableReason?: string | null;
  evidenceMap: Record<string, AdminWorkflowEvidenceBrief> | null;
  diagnostics: AdminWorkflowDiagnosticItem[];
  nodeSteps?: WorkflowTraceStep[] | null;
  usage: AdminWorkflowRunItem['usage'];
  usedModel?: string | null;
  errorCode: string | null;
  errorMessage: string | null;
  createdAt: string;
  finishedAt: string | null;
}

export type AdminWorkflowOfficialSourceOrigin = 'managed' | 'env' | 'override';

export interface AdminWorkflowOfficialSourceReference {
  workflowId: string;
  slug: string;
  name: string;
  archived: boolean;
}

export interface AdminWorkflowOfficialSourcePolicy {
  policy: string;
  prefixes: string[];
  description: string;
  origin: AdminWorkflowOfficialSourceOrigin;
  envPrefixes?: string[];
  updatedAt: string | null;
  updatedBy: string | null;
  referencedWorkflows: AdminWorkflowOfficialSourceReference[];
}

export interface AdminWorkflowOfficialSourcesResponse {
  items: AdminWorkflowOfficialSourcePolicy[];
}

export interface AdminUpsertOfficialSourceRequest {
  prefixes: string[];
  description?: string;
}

export interface AdminWorkflowCapabilitiesResponse {
  nodes: WorkflowNodeCapabilityInfo[];
  templates: WorkflowTemplateDefinition[];
  officialPolicies: Array<{ policy: string; prefixes: string[] }>;
  hotSources: string[];
  hotSourceCatalog: AdminWorkflowHotSourceOption[];
  providers: {
    openaiConfigured: boolean;
    tavilyConfigured: boolean;
    deepseekSearchConfigured: boolean;
  };
  editorFeatures: {
    canvas: boolean;
  };
  graphLimits: {
    maxNodes: number;
    maxFields: number;
    maxDepth: number;
    maxAiExtractNodes: number;
    maxDraftBytes: number;
    maxLayoutBytes: number;
    maxSchemaBytes: number;
    outputNodeId: string;
  };
}

export interface AdminWorkflowSchedulePreviewResponse {
  cronExpression: string;
  timezone: string;
  slots: Array<{
    scheduledFor: string;
    windowStart: string;
    asOf: string;
    truncatedByMaxHours: boolean;
  }>;
  runsInNext7Days: number;
}

/** 管理后台总览页（Dashboard）契约（纯类型，供前后端共用）。 */

export type DashboardSectionStatus = 'ok' | 'degraded';

export type DashboardOverallStatus = 'healthy' | 'warning' | 'blocking';

export interface DashboardAttentionItem {
  id: string;
  level: 'blocking' | 'warning';
  category:
    'deployment' | 'infra' | 'task' | 'workflow' | 'x-posts' | 'sources';
  title: string;
  detail: string;
  occurredAt?: string;
  actionLabel: string;
  /** 站内 hash 路由，如 `/tasks?taskKey=daily-brief`。 */
  actionRoute: string;
}

export interface DashboardKpiSummary {
  hotItems24h: {
    count: number;
    previousCount: number;
    deltaPercent: number | null;
    totalCount: number;
    /** 最近 7 天每日入库量（从旧到新，共 7 个 24h 桶），用于 Sparkline。 */
    sparkline7d: number[];
  };
  sourcesHealth: {
    active24h: number;
    enabledCount: number;
    disabledCount: number;
    staleCount: number;
    lastFetchAt: string | null;
    lastFetchDurationMs: number | null;
  };
  contentToday: {
    delivered: number;
    expected: number;
    breakdown: string;
  };
  taskReliability24h: {
    successCount: number;
    totalCount: number;
    successRate: number | null;
    runningCount: number;
    lastFailureAt: string | null;
  };
}

export interface DashboardDailyBriefSnapshot {
  date: string;
  status: 'success' | 'generating' | 'failed' | 'missing';
  topicCount: number;
  summaryPreview: string | null;
  model: string | null;
  updatedAt: string | null;
  error: string | null;
}

export interface DashboardNewsBriefCategorySnapshot {
  category: string;
  label: string;
  status: 'success' | 'generating' | 'failed' | 'missing';
  itemCount: number;
  title: string | null;
  updatedAt: string | null;
  error: string | null;
}

export interface DashboardWorkflowItemSnapshot {
  id: string;
  slug: string;
  name: string;
  activeMajor: number | null;
  deliveryMode: WorkflowDeliveryMode | null;
  attentionLevel: AdminWorkflowAttentionLevel;
  attentionReason: string | null;
  latestRunState: string | null;
  latestIssueAsOf: string | null;
  latestRunAt: string | null;
  timezone: string;
  visible: boolean;
  scheduleEnabled: boolean;
}

export interface DashboardXPostsSummarySnapshot {
  providerConfigured: boolean;
  monitoredAccounts: number;
  publicAccounts: number;
  reviewRequiredAccounts: number;
  todayReturnedPosts: number;
  requests: number;
  requestLimit: number;
  estimatedUsd: number;
  resetsAt: string;
  blockedUntil: string | null;
  blockCode: string | null;
  lastSyncAt: string | null;
}

export interface DashboardTaskPulseRun {
  id: string;
  status: AdminTaskRunStatus;
  trigger: AdminTaskRunTrigger;
  startedAt: string;
  durationMs?: number;
  error?: string;
  summaryPreview?: string;
}

export interface DashboardTaskPulseItem {
  key: AdminTaskKey;
  label: string;
  enabled: boolean;
  scheduleEnabled: boolean;
  running: boolean;
  cronExpression: string | null;
  schedulePlan: TaskSchedulePlan | null;
  nextRunAt: string | null;
  /** 最近最多 14 次执行，按时间升序（左旧右新）。 */
  recentRuns: DashboardTaskPulseRun[];
}

export interface DashboardSystemHealth {
  uptimeSeconds: number;
  nodeVersion: string;
  serverTimezone: string;
  memory: {
    heapUsedBytes: number;
    heapTotalBytes: number;
  };
  mongodb: {
    connected: boolean;
    targetPreview: string;
  };
  redis: {
    connected: boolean;
    mode: 'redis' | 'memory-fallback';
    defaultCacheTtlSeconds: number | null;
  };
  runtimeSettings: {
    state: 'pending' | 'ready' | 'unavailable' | 'incompatible';
    revision: number;
    overrideCount: number;
    lastSuccessAt: string | null;
    requiresRestart: boolean;
  };
  providers: {
    aiModel: string;
    openaiConfigured: boolean;
    tavilyConfigured: boolean;
    deepseekSearchConfigured: boolean;
    socialDataConfigured: boolean;
  };
}

export type DashboardIngestionRange = '24h' | '7d';

export interface DashboardIngestionBucket {
  startAt: string;
  endAt: string;
  label: string;
  count: number;
}

export interface DashboardIngestionTopSource {
  source: string;
  title: string;
  count: number;
  lastFetchAt: string | null;
}

export interface DashboardIngestionStaleSource {
  source: string;
  title: string;
  intervalMinutes: number;
  lastFetchAt: string | null;
  count24h: number;
  reason: 'overdue' | 'empty_24h';
}

export interface DashboardIngestionResponse {
  range: DashboardIngestionRange;
  generatedAt: string;
  status: DashboardSectionStatus;
  error?: string;
  buckets: DashboardIngestionBucket[];
  topSources: DashboardIngestionTopSource[];
  staleSources: DashboardIngestionStaleSource[];
}

export interface DashboardQuotasSnapshot {
  xPosts?: DashboardXPostsSummarySnapshot;
  workflows?: {
    dateUtc: string;
    resetsAt: string;
    totals: {
      searchUsed: number;
      searchLimit: number;
      articleReadUsed: number;
      articleReadLimit: number;
      modelUsed: number;
      modelLimit: number;
    };
    tightWorkflows: Array<{
      id: string;
      name: string;
      highestKind: 'search' | 'articleRead' | 'model';
      used: number;
      limit: number;
    }>;
  };
}

export interface DashboardActivityItem {
  id: string;
  kind: 'setting_change' | 'manual_task_run';
  at: string;
  actor: string;
  title: string;
  detail?: string;
  status?: AdminTaskRunStatus;
  route: string;
}

export interface AdminDashboardResponse {
  generatedAt: string;
  serverTimezone: string;
  overallStatus: DashboardOverallStatus;
  headline: string;
  attention: DashboardAttentionItem[];
  kpi: DashboardKpiSummary;
  content: {
    status: DashboardSectionStatus;
    error?: string;
    dailyBrief: DashboardDailyBriefSnapshot;
    newsBrief: {
      date: string;
      categories: DashboardNewsBriefCategorySnapshot[];
    };
    workflows?: {
      totalCount: number;
      publishedCount: number;
      blockingCount: number;
      items: DashboardWorkflowItemSnapshot[];
    };
    xPosts?: DashboardXPostsSummarySnapshot;
  };
  tasks: {
    status: DashboardSectionStatus;
    error?: string;
    items: DashboardTaskPulseItem[];
  };
  ingestion: DashboardIngestionResponse;
  system: DashboardSystemHealth;
  quotas: DashboardQuotasSnapshot;
  recentActivity: DashboardActivityItem[];
}

/* ==================== 实时热点 ==================== */

export interface AdminHotListSourceInfo {
  name: string;
  title: string;
  type: string;
  link?: string;
  description?: string;
  refreshBlocked: boolean;
}

export interface AdminHotListSourcesResponse {
  sources: AdminHotListSourceInfo[];
  aiInterpret: {
    available: boolean;
    model: string;
    searchAvailable: boolean;
  };
}

export interface AdminHotListItem {
  id: string | number;
  title: string;
  desc?: string;
  cover?: string;
  author?: string;
  hot?: number | string;
  timestamp?: number;
  url: string;
  mobileUrl?: string;
}

export interface AdminHotListParamGroup {
  name: string;
  options: Record<string, string>;
}

export interface AdminHotListResponse {
  name: string;
  title: string;
  type: string;
  description?: string;
  link?: string;
  total: number;
  fromCache: boolean;
  refreshBlocked: boolean;
  updateTime: string;
  message?: string;
  params?: Record<string, AdminHotListParamGroup>;
  data: AdminHotListItem[];
}

export interface AdminHotListInterpretRequest {
  source: string;
  title: string;
  desc?: string;
  url?: string;
  author?: string;
  hot?: string;
  forceRefresh?: boolean;
}

export interface AdminHotListInterpretReference {
  title: string;
  url: string;
}

export interface AdminHotListInterpretResponse {
  source: string;
  sourceTitle: string;
  title: string;
  summary: string;
  background: string;
  keyPoints: string[];
  impact: string;
  tags: string[];
  references: AdminHotListInterpretReference[];
  model: string;
  searchProvider: string | null;
  fromCache: boolean;
  generatedAt: string;
}
