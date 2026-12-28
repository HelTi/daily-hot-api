/**
 * 自定义定时任务的纯类型契约。
 *
 * 本文件不得引入任何运行时依赖（Nest / Zod / Mongoose / Node 内置模块），
 * 以便 `src/admin/contracts.ts` 安全地向 `apps/admin-web` 导出纯类型。
 */

export type CustomTaskFrequency = 'hours' | 'daily' | 'weekly' | 'monthly';

export type CustomTaskSchedulePlan =
  | { frequency: 'hours'; interval: number; minute: number }
  | { frequency: 'daily'; time: string }
  | { frequency: 'weekly'; daysOfWeek: number[]; time: string }
  | { frequency: 'monthly'; dayOfMonth: number; time: string };

export interface CustomTaskSchedule {
  plan: CustomTaskSchedulePlan;
  cronExpression: string;
  timezone: string;
  nextRunAt: string | null;
}

export interface CustomTaskHotSourcesInput {
  enabled: boolean;
  sources: string[];
  topPerSource: number;
  mode: 'live' | 'history';
  lookbackHours: number;
}

export type CustomTaskSearchProvider = 'tavily' | 'deepseek';
export type CustomTaskSearchTimeRange = 'day' | 'week' | 'month' | 'none';

export interface CustomTaskWebSearchInput {
  enabled: boolean;
  mode: 'static' | 'ai_planned';
  queries: string[];
  maxQueries: number;
  timeRange: CustomTaskSearchTimeRange;
  providers: CustomTaskSearchProvider[];
}

export type AShareExchange = 'SH' | 'SZ' | 'BJ';
export type AShareQuoteProviderName = 'eastmoney' | 'tencent';

export interface AShareQuote {
  symbol: string;
  exchange: AShareExchange;
  code: string;
  name: string;
  price: number;
  prevClose?: number;
  open?: number;
  high?: number;
  low?: number;
  change?: number;
  changePercent?: number;
  volumeHands?: number;
  amountYuan?: number;
  turnoverPercent?: number;
  quoteTime?: string;
  provider: AShareQuoteProviderName;
}

export type CustomTaskPortfolioTradeAction =
  'buy' | 'sell' | 'dividend' | 'cash_in' | 'cash_out';

export interface CustomTaskPortfolioTradeRecord {
  id: string;
  date: string;
  action: CustomTaskPortfolioTradeAction;
  code?: string;
  exchange?: AShareExchange;
  name?: string;
  shares?: number;
  price?: number;
  amount?: number;
  note?: string;
}

export interface CustomTaskPortfolioBenchmarkQuote {
  symbol: string;
  name: string;
  price?: number;
  change?: number;
  changePercent?: number;
  quoteTime?: string;
  provider?: AShareQuoteProviderName;
}

export interface CustomTaskPortfolioAnnouncement {
  symbol: string;
  code: string;
  stockName: string;
  title: string;
  publishedAt: string;
  category?: string;
  url?: string;
  source: 'eastmoney';
}

export interface CustomTaskPortfolioDisciplineAlert {
  symbol: string;
  code: string;
  name: string;
  kind: 'stop_loss' | 'take_profit';
  price: number;
  triggerPrice: number;
  diffPercent: number;
  message: string;
}

export interface CustomTaskPortfolioHistoryPoint {
  date: string;
  runId: string;
  trigger: CustomTaskRunTrigger;
  fetchedAt: string;
  totalAssetValue?: number;
  totalMarketValue?: number;
  cashBalance?: number;
  totalPnl?: number;
  totalPnlPercent?: number;
  totalDayPnl?: number;
  totalDayPnlPercent?: number;
  hs300ChangePercent?: number;
  shIndexChangePercent?: number;
}

export interface AdminCustomTaskPortfolioHistoryResponse {
  points: CustomTaskPortfolioHistoryPoint[];
}

export interface CustomTaskAiAssistTradeDraft {
  action: CustomTaskPortfolioTradeAction;
  code?: string;
  exchange?: AShareExchange;
  symbol?: string;
  name?: string;
  verifiedName?: string;
  shares?: number;
  price?: number;
  amount?: number;
  date?: string;
  note?: string;
  warning?: string;
}

export interface CustomTaskPortfolioHolding {
  code: string;
  exchange?: AShareExchange;
  name?: string;
  shares?: number;
  costPrice?: number;
  weightPercent?: number;
  stopLossPrice?: number;
  takeProfitPrice?: number;
  note?: string;
}

export interface CustomTaskPortfolioInput {
  enabled: boolean;
  cashBalance?: number;
  skipNonTradingDays?: boolean;
  recentTrades?: CustomTaskPortfolioTradeRecord[];
  holdings: CustomTaskPortfolioHolding[];
}

export interface CustomTaskPortfolioHoldingSnapshot {
  symbol: string;
  exchange: AShareExchange;
  code: string;
  name: string;
  shares?: number;
  costPrice?: number;
  weightPercent?: number;
  stopLossPrice?: number;
  takeProfitPrice?: number;
  note?: string;
  quoteStatus: 'ok' | 'unavailable';
  provider?: AShareQuoteProviderName;
  price?: number;
  prevClose?: number;
  open?: number;
  high?: number;
  low?: number;
  change?: number;
  changePercent?: number;
  amplitudePercent?: number;
  amountYuan?: number;
  turnoverPercent?: number;
  quoteTime?: string;
  marketValue?: number;
  costValue?: number;
  dayPnl?: number;
  totalPnl?: number;
  totalPnlPercent?: number;
  actualWeightPercent?: number;
}

export interface CustomTaskPortfolioSnapshot {
  fetchedAt: string;
  providersUsed: AShareQuoteProviderName[];
  holdings: CustomTaskPortfolioHoldingSnapshot[];
  missingCodes: string[];
  cashBalance?: number;
  totalMarketValue?: number;
  totalAssetValue?: number;
  totalCostValue?: number;
  totalDayPnl?: number;
  totalDayPnlPercent?: number;
  totalPnl?: number;
  totalPnlPercent?: number;
  benchmarks?: CustomTaskPortfolioBenchmarkQuote[];
  excessDayReturnVsHs300?: number;
  announcements?: CustomTaskPortfolioAnnouncement[];
  disciplineAlerts?: CustomTaskPortfolioDisciplineAlert[];
  markdownTable: string;
}

export interface CustomTaskInputs {
  privateContext: string;
  hotSources: CustomTaskHotSourcesInput;
  webSearch: CustomTaskWebSearchInput;
  portfolio?: CustomTaskPortfolioInput;
}

export type CustomTaskDeliveryChannel =
  'email' | 'feishu' | 'dingtalk' | 'telegram' | 'webhook';

export interface CustomTaskAiConfig {
  prompt: string;
  model: string;
  avoidRecentDuplicates: boolean;
  recentHistoryDays: number;
  includePreviousSummary?: boolean;
}

export interface CustomTaskDelivery {
  channels: CustomTaskDeliveryChannel[];
  emailSubject: string;
  emailTo: string;
  onEmpty: 'send' | 'skip';
}

export interface CustomTaskPreviousSummaryRef {
  runId: string;
  date: string;
  title?: string;
  summary: string;
}

export interface CustomTaskPayload {
  name: string;
  description: string;
  enabled: boolean;
  schedule: {
    plan: CustomTaskSchedulePlan;
    timezone: string;
  };
  inputs: CustomTaskInputs;
  ai: CustomTaskAiConfig;
  delivery: CustomTaskDelivery;
}

export type CustomTaskRunTrigger = 'cron' | 'manual' | 'preview';
export type CustomTaskRunStatus = 'running' | 'success' | 'failed';

export interface CustomTaskSummary {
  id: string;
  name: string;
  description: string;
  enabled: boolean;
  revision: number;
  running: boolean;
  schedule: CustomTaskSchedule;
  inputs: CustomTaskInputs;
  ai: CustomTaskAiConfig;
  delivery: CustomTaskDelivery;
  lastRunAt: string | null;
  lastRunStatus: 'success' | 'failed' | null;
  lastRunId: string | null;
  lastReportTitle: string | null;
  createdAt: string | null;
  updatedAt: string | null;
}

export type CustomTaskDetail = CustomTaskSummary;

export interface CustomTaskEvidenceBrief {
  title: string;
  url?: string;
  source: string;
  excerpt?: string;
}

export interface CustomTaskDeliveryResult {
  channelId: string;
  ok: boolean;
  skipped?: boolean;
  recipient?: string;
  error?: string;
}

export interface CustomTaskRunUsage {
  searchCalls: number;
  modelCalls: number;
  promptTokens?: number;
  completionTokens?: number;
  durationMs?: number;
  usedModel?: string;
}

export interface CustomTaskRunItem {
  runId: string;
  taskId: string;
  taskName: string;
  trigger: CustomTaskRunTrigger;
  status: CustomTaskRunStatus;
  sendDelivery: boolean;
  plannedQueries: string[];
  recentExcludedTitles: string[];
  evidenceCount: number;
  reportTitle?: string;
  reportTopics: string[];
  reportSummary?: string;
  previousSummaryUsed?: boolean;
  deliveryResults: CustomTaskDeliveryResult[];
  usage: CustomTaskRunUsage;
  error?: string;
  startedAt: string;
  finishedAt?: string;
  durationMs?: number;
}

export interface CustomTaskRunDetail extends CustomTaskRunItem {
  evidenceBriefs: CustomTaskEvidenceBrief[];
  reportMarkdown?: string;
  portfolioSnapshot?: CustomTaskPortfolioSnapshot;
  previousRunSummary?: CustomTaskPreviousSummaryRef;
}

export interface CustomTaskTemplate {
  id: string;
  name: string;
  description: string;
  payload: CustomTaskPayload;
}

export interface CustomTaskHotSourceOption {
  name: string;
  title: string;
  type?: string;
}

export interface AdminCustomTasksCapabilitiesResponse {
  templates: CustomTaskTemplate[];
  hotSources: CustomTaskHotSourceOption[];
  providers: {
    aiConfigured: boolean;
    tavilyConfigured: boolean;
    deepseekSearchConfigured: boolean;
    emailConfigured: boolean;
    channels: Record<CustomTaskDeliveryChannel, boolean>;
    defaultModel: string;
  };
  serverTimezone: string;
  maxTasks: number;
}

export interface AdminCustomTasksListResponse {
  items: CustomTaskSummary[];
  serverTimezone: string;
}

export interface AdminCustomTaskRunsResponse {
  items: CustomTaskRunItem[];
  total: number;
  page: number;
  limit: number;
}

export interface AdminCustomTaskTriggerResponse {
  runId: string;
  taskId: string;
  status: 'running';
  sendDelivery: boolean;
}

export type AdminCustomTaskQuotePreviewResponse = CustomTaskPortfolioSnapshot;

export type CustomTaskPromptStylePreset =
  | 'fundamental'
  | 'short_term'
  | 'concise'
  | 'risk_first'
  | 'deep_read'
  | 'digest'
  | 'trend_insight'
  | 'custom';

export type CustomTaskAiAssistPortfolioVerificationStatus =
  'verified' | 'name_mismatch' | 'quote_missing' | 'invalid_code';

export interface CustomTaskAiAssistPortfolioItem {
  code: string;
  exchange?: AShareExchange;
  symbol?: string;
  parsedName?: string;
  verifiedName?: string;
  price?: number;
  shares?: number;
  costPrice?: number;
  note?: string;
  status: CustomTaskAiAssistPortfolioVerificationStatus;
  warning?: string;
}

export interface CustomTaskAiAssistHoldingNoteSuggestion {
  symbol: string;
  code: string;
  name: string;
  note: string;
}

export type AdminCustomTaskAiAssistRequest =
  | {
      scope: 'portfolio';
      rawText: string;
      model?: string;
    }
  | {
      scope: 'context';
      taskName?: string;
      privateContext?: string;
      portfolio: {
        cashBalance?: number;
        holdings: CustomTaskPortfolioHolding[];
      };
      model?: string;
    }
  | {
      scope: 'prompt';
      style: CustomTaskPromptStylePreset;
      userInstruction?: string;
      currentPrompt?: string;
      taskName?: string;
      privateContext?: string;
      hasPortfolio: boolean;
      holdingNames?: string[];
      hasHotSources: boolean;
      hasWebSearch: boolean;
      includePreviousSummary: boolean;
      model?: string;
    }
  | {
      scope: 'trade';
      rawText: string;
      portfolio: {
        cashBalance?: number;
        holdings: CustomTaskPortfolioHolding[];
      };
      model?: string;
    };

export interface AdminCustomTaskAiAssistPortfolioResponse {
  scope: 'portfolio';
  cashBalance?: number;
  items: CustomTaskAiAssistPortfolioItem[];
  warnings: string[];
  usedModel: string;
}

export interface AdminCustomTaskAiAssistContextResponse {
  scope: 'context';
  privateContext: string;
  holdingNotes: CustomTaskAiAssistHoldingNoteSuggestion[];
  usedModel: string;
}

export interface AdminCustomTaskAiAssistPromptResponse {
  scope: 'prompt';
  prompt: string;
  summary: string;
  usedModel: string;
}

export interface AdminCustomTaskAiAssistTradeResponse {
  scope: 'trade';
  trades: CustomTaskAiAssistTradeDraft[];
  warnings: string[];
  usedModel: string;
}

export type AdminCustomTaskAiAssistResponse =
  | AdminCustomTaskAiAssistPortfolioResponse
  | AdminCustomTaskAiAssistContextResponse
  | AdminCustomTaskAiAssistPromptResponse
  | AdminCustomTaskAiAssistTradeResponse;
