/**
 * 智能监控（Monitors）纯类型契约。
 *
 * 禁止引入任何运行时依赖（Nest / Mongoose / Zod / Node 内置模块），
 * 以便 `src/admin/contracts.ts` 安全地向 `apps/admin-web` 导出纯类型。
 */

export type MonitorSourceType = 'x_post' | 'hot_item';
export type MonitorXPostScope = 'all' | 'selected';
export type MonitorXPostTypeFilter = 'all' | 'original' | 'quote';
export type MonitorConfidence = 'high' | 'medium';
export type MonitorRawConfidence = 'high' | 'medium' | 'low';
export type MonitorUrgency = 'high' | 'normal';
export type MonitorSearchProvider = 'tavily' | 'deepseek';
export type MonitorDeliveryMode = 'batch' | 'immediate' | 'record_only';
export type MonitorQuietHoursMode = 'global' | 'custom' | 'off';
export type MonitorQuietAction = 'defer_digest' | 'record_only';
export type MonitorNotificationChannel =
  'email' | 'feishu' | 'dingtalk' | 'telegram' | 'webhook';

export type MonitorCandidateStatus =
  'pending' | 'evaluating' | 'done' | 'skipped' | 'failed';

export type MonitorDeliveryStatus =
  'queued_batch' | 'deferred_quiet' | 'sent' | 'failed' | 'record_only';

export type MonitorDispatchKind =
  'immediate' | 'batch' | 'quiet_digest' | 'manual_resend';

export type MonitorDispatchStatus =
  'collecting' | 'sending' | 'sent' | 'failed';

export type MonitorFeedback = 'accurate' | 'false_positive' | null;

export interface MonitorQuietHoursConfig {
  enabled: boolean;
  /** 24 小时制 HH:mm */
  start: string;
  /** 24 小时制 HH:mm（允许小于 start，表示跨零点，如 23:00–07:30） */
  end: string;
  /** IANA 时区，如 Asia/Shanghai */
  timezone: string;
}

export interface MonitorGlobalSettings {
  revision: number;
  updatedBy: string;
  updatedAt: string | null;
  quietHours: MonitorQuietHoursConfig;
  dailyEvalLimit: number;
  dailySearchLimit: number;
  dailyPushLimit: number;
}

export interface MonitorGlobalSettingsPayload {
  baseRevision: number;
  quietHours: MonitorQuietHoursConfig;
  dailyEvalLimit: number;
  dailySearchLimit: number;
  dailyPushLimit: number;
}

export interface MonitorXPostsSourceConfig {
  enabled: boolean;
  scope: MonitorXPostScope;
  accountIds: string[];
  postType: MonitorXPostTypeFilter;
  includeQuoteContext: boolean;
}

export interface MonitorHotItemsSourceConfig {
  enabled: boolean;
  sources: string[];
}

export interface MonitorSourcesConfig {
  xPosts: MonitorXPostsSourceConfig;
  hotItems: MonitorHotItemsSourceConfig;
}

export interface MonitorFilterConfig {
  includeKeywords: string[];
  excludeKeywords: string[];
  /** 仅分析最近 N 分钟内发布的新内容，避免停机恢复后推爆旧闻 */
  maxAgeMinutes: number;
}

export interface MonitorWebSearchConfig {
  enabled: boolean;
  providers: MonitorSearchProvider[];
  maxResults: number;
  /** 可选：引导 AI 联网补充背景时的关注点 */
  focusPrompt: string;
}

export interface MonitorAiConfig {
  condition: string;
  minConfidence: MonitorConfidence;
  webSearch: MonitorWebSearchConfig;
}

export interface MonitorDeliveryConfig {
  mode: MonitorDeliveryMode;
  batchWindowMinutes: number;
  batchMaxItems: number;
  channels: MonitorNotificationChannel[];
  /** 可选：仅用于邮件渠道覆盖收件人 */
  emailTo: string;
  quietHoursMode: MonitorQuietHoursMode;
  customQuietHours: MonitorQuietHoursConfig;
  quietAction: MonitorQuietAction;
  bypassHighUrgency: boolean;
  dailyEvalLimit: number;
  dailyPushLimit: number;
}

export interface MonitorRuleConfig {
  name: string;
  description: string;
  enabled: boolean;
  sources: MonitorSourcesConfig;
  filter: MonitorFilterConfig;
  ai: MonitorAiConfig;
  delivery: MonitorDeliveryConfig;
}

export interface MonitorRuleDetail extends MonitorRuleConfig {
  id: string;
  revision: number;
  updatedBy: string;
  createdAt: string;
  updatedAt: string;
}

export interface MonitorRuleUsageToday {
  dateKey: string;
  ingested: number;
  prefiltered: number;
  evaluated: number;
  matched: number;
  searched: number;
  dispatched: number;
}

export interface MonitorRuleSummary extends MonitorRuleDetail {
  today: MonitorRuleUsageToday;
}

export type MonitorRuleCreatePayload = MonitorRuleConfig;

export interface MonitorRuleUpdatePayload extends MonitorRuleConfig {
  baseRevision: number;
}

export interface MonitorRuleTogglePayload {
  baseRevision: number;
  enabled: boolean;
}

export interface MonitorQuoteSnapshot {
  authorUsername: string;
  authorDisplayName: string;
  text: string;
  url: string;
}

export interface MonitorItemSnapshot {
  sourceType: MonitorSourceType;
  itemId: string;
  /** 热榜源名（如 cls）或 X 用户名（如 elonmusk） */
  sourceKey: string;
  /** 来源展示名（如 财联社 / Elon Musk (@elonmusk)） */
  sourceLabel: string;
  /** X 账号 ID（仅 x_post） */
  xAccountId?: string;
  /** X 帖子类型（仅 x_post） */
  xPostType?: 'original' | 'quote';
  title: string;
  text: string;
  url: string;
  publishedAt: string;
  quote?: MonitorQuoteSnapshot | null;
}

export interface MonitorEvaluationSnapshot {
  matched: boolean;
  confidence: MonitorRawConfidence;
  urgency: MonitorUrgency;
  headline: string;
  summaryZh: string;
  reason: string;
  searchQuery: string;
  usedModel: string;
}

export interface MonitorWebCitation {
  title: string;
  url: string;
  snippet: string;
  provider: MonitorSearchProvider;
}

export interface MonitorWebSearchResult {
  status: 'disabled' | 'skipped' | 'ok' | 'degraded';
  query: string;
  provider: MonitorSearchProvider | null;
  contextBullets: string[];
  impactNote: string;
  citations: MonitorWebCitation[];
  error?: string;
}

export interface MonitorDispatchChannelReceipt {
  channelId: MonitorNotificationChannel;
  ok: boolean;
  recipient?: string;
  error?: string;
}

export interface MonitorHitItem {
  id: string;
  ruleId: string;
  ruleName: string;
  sourceType: MonitorSourceType;
  itemId: string;
  item: MonitorItemSnapshot;
  evaluation: MonitorEvaluationSnapshot;
  webSearch: MonitorWebSearchResult;
  deliveryStatus: MonitorDeliveryStatus;
  dispatchId: string | null;
  feedback: MonitorFeedback;
  createdAt: string;
  updatedAt: string;
}

export interface MonitorDispatchItem {
  id: string;
  ruleId: string;
  ruleName: string;
  kind: MonitorDispatchKind;
  status: MonitorDispatchStatus;
  hitCount: number;
  hitIds: string[];
  channels: MonitorNotificationChannel[];
  emailTo: string;
  scheduledSendAt: string;
  sentAt: string | null;
  subject: string;
  overviewSummary: string;
  results: MonitorDispatchChannelReceipt[];
  error: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface MonitorDispatchDetail extends MonitorDispatchItem {
  text: string;
  html: string;
  hits: MonitorHitItem[];
}

export interface MonitorHitDetail extends MonitorHitItem {
  dispatch: Pick<
    MonitorDispatchItem,
    | 'id'
    | 'kind'
    | 'status'
    | 'scheduledSendAt'
    | 'sentAt'
    | 'subject'
    | 'results'
    | 'error'
  > | null;
  emailPreviewHtml: string;
}

export interface MonitorRuleTemplate {
  key: string;
  name: string;
  description: string;
  config: MonitorRuleConfig;
}

export interface MonitorCapabilityHotSource {
  name: string;
  title: string;
  type: string;
}

export interface MonitorCapabilityXAccount {
  id: string;
  username: string;
  displayName: string;
  enabled: boolean;
}

export interface AdminMonitorCapabilitiesResponse {
  aiConfigured: boolean;
  aiModel: string;
  searchProviders: Record<MonitorSearchProvider, boolean>;
  channels: Record<MonitorNotificationChannel, boolean>;
  hotSources: MonitorCapabilityHotSource[];
  xAccounts: MonitorCapabilityXAccount[];
  templates: MonitorRuleTemplate[];
  defaultSettings: Omit<
    MonitorGlobalSettings,
    'revision' | 'updatedBy' | 'updatedAt'
  >;
}

export interface AdminMonitorOverviewResponse {
  dateKey: string;
  timezone: string;
  active: boolean;
  rulesCount: number;
  enabledRulesCount: number;
  queue: {
    pending: number;
    evaluating: number;
    failedToday: number;
  };
  funnel: {
    ingested: number;
    prefiltered: number;
    evaluated: number;
    matched: number;
    searched: number;
    dispatched: number;
  };
  limits: {
    dailyEvalLimit: number;
    dailySearchLimit: number;
    dailyPushLimit: number;
  };
  recentDispatches: MonitorDispatchItem[];
}

export interface AdminMonitorRulesResponse {
  items: MonitorRuleSummary[];
}

export interface AdminMonitorHitsResponse {
  items: MonitorHitItem[];
  total: number;
  page: number;
  limit: number;
}

export interface AdminMonitorDispatchesResponse {
  items: MonitorDispatchItem[];
  total: number;
  page: number;
  limit: number;
}

export interface AdminMonitorDryRunRequest {
  rule: MonitorRuleConfig;
  sampleLimit?: number;
  includeWebSearch?: boolean;
}

export interface AdminMonitorDryRunItem {
  item: MonitorItemSnapshot;
  prefilterPassed: boolean;
  prefilterSkipReason?: string;
  evaluation?: MonitorEvaluationSnapshot;
  webSearch?: MonitorWebSearchResult;
}

export interface AdminMonitorDryRunResponse {
  testedAt: string;
  sampleCount: number;
  prefilterPassedCount: number;
  matchedCount: number;
  usedModel: string | null;
  items: AdminMonitorDryRunItem[];
  emailPreviewSubject: string | null;
  emailPreviewHtml: string | null;
  warnings: string[];
}

export interface AdminMonitorAiAssistRequest {
  prompt: string;
}

export interface AdminMonitorAiAssistResponse {
  config: MonitorRuleConfig;
  rationale: string;
  warnings: string[];
  usedModel: string;
}
