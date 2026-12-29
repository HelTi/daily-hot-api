import type {
  AShareExchange,
  AShareQuoteProviderName,
  CustomTaskAiAssistHoldingNoteSuggestion,
  CustomTaskDeliveryChannel,
  CustomTaskPayload,
  CustomTaskPortfolioHolding,
  CustomTaskPortfolioHoldingSnapshot,
  CustomTaskPortfolioInput,
  CustomTaskSchedulePlan,
  CustomTaskSummary,
} from '@contracts';
import type { ScheduleFrequency } from './TaskSchedulePicker';

export const MAX_PORTFOLIO_HOLDINGS = 25;
export const MAX_COST_PRICE_DECIMALS = 3;
export const MAX_WEB_SEARCH_QUERIES = 15;
export const PORTFOLIO_TEMPLATE_ID = 'portfolio-daily-review';
const MAX_PORTFOLIO_HOLDING_NAME_LENGTH = 32;

export function hasAtMostDecimals(value: number, maxDecimals: number): boolean {
  if (!Number.isFinite(value)) return false;
  const factor = 10 ** maxDecimals;
  return Math.round(value * factor) / factor === value;
}

export function roundMaxDecimals(
  value: number,
  maxDecimals: number = MAX_COST_PRICE_DECIMALS,
): number {
  const factor = 10 ** maxDecimals;
  return Math.round((value + Number.EPSILON) * factor) / factor;
}

export function sanitizeDecimalInput(
  raw: string | number | null | undefined,
  maxDecimals: number = MAX_COST_PRICE_DECIMALS,
): string {
  if (raw === null || raw === undefined) return '';
  const cleaned = String(raw).replace(/[^\d.]/g, '');
  if (!cleaned) return '';
  const dotIndex = cleaned.indexOf('.');
  if (dotIndex === -1) return cleaned;
  const intPart = cleaned.slice(0, dotIndex);
  const fracPart = cleaned
    .slice(dotIndex + 1)
    .replaceAll('.', '')
    .slice(0, Math.max(0, maxDecimals));
  return `${intPart}.${fracPart}`;
}

export interface CustomTaskFormSections {
  showPortfolio: boolean;
  showPrivateContext: boolean;
}

export function resolveCustomTaskFormSections(params: {
  isCreate: boolean;
  selectedTemplateId: string | null;
  editingTask: CustomTaskSummary | null;
  payload: CustomTaskPayload;
}): CustomTaskFormSections {
  const { isCreate, selectedTemplateId, editingTask, payload } = params;
  if (isCreate) {
    const isPortfolioMode =
      selectedTemplateId === PORTFOLIO_TEMPLATE_ID ||
      Boolean(payload.inputs.portfolio?.enabled);
    return {
      showPortfolio: isPortfolioMode,
      showPrivateContext: isPortfolioMode,
    };
  }
  const hadPortfolio =
    Boolean(editingTask?.inputs.portfolio?.enabled) ||
    (editingTask?.inputs.portfolio?.holdings?.length ?? 0) > 0 ||
    Boolean(payload.inputs.portfolio?.enabled);
  const hadPrivateContext =
    Boolean(editingTask?.inputs.privateContext?.trim()) ||
    Boolean(payload.inputs.privateContext?.trim());
  return {
    showPortfolio: hadPortfolio,
    showPrivateContext: hadPortfolio || hadPrivateContext,
  };
}

export const DELIVERY_CHANNEL_OPTIONS: ReadonlyArray<{
  value: CustomTaskDeliveryChannel;
  label: string;
}> = [
  { value: 'email', label: '邮箱' },
  { value: 'feishu', label: '飞书' },
  { value: 'dingtalk', label: '钉钉' },
  { value: 'telegram', label: 'Telegram' },
  { value: 'webhook', label: 'Webhook' },
];

export const DELIVERY_CHANNEL_LABELS: Record<
  CustomTaskDeliveryChannel,
  string
> = {
  email: '邮箱',
  feishu: '飞书',
  dingtalk: '钉钉',
  telegram: 'Telegram',
  webhook: 'Webhook',
};

export const QUOTE_PROVIDER_LABELS: Record<AShareQuoteProviderName, string> = {
  eastmoney: '东方财富',
  tencent: '腾讯财经',
};

const A_SHARE_CODE_PATTERN =
  /^(?:(?:SH|SZ|BJ)[._-]?)?\d{6}$|^\d{6}[._-]?(?:SH|SZ|BJ)$|^[01]\.\d{6}$/i;

export const CUSTOM_TASK_FREQUENCIES: ScheduleFrequency[] = [
  'hours',
  'daily',
  'weekly',
  'monthly',
];

export const COMMON_TIMEZONES = [
  'Asia/Shanghai',
  'Asia/Hong_Kong',
  'Asia/Tokyo',
  'Asia/Singapore',
  'UTC',
  'America/New_York',
  'Europe/London',
];

export function createEmptyCustomTaskPayload(): CustomTaskPayload {
  return {
    name: '',
    description: '',
    enabled: true,
    schedule: {
      plan: { frequency: 'daily', time: '08:30' },
      timezone: 'Asia/Shanghai',
    },
    inputs: {
      privateContext: '',
      hotSources: {
        enabled: true,
        sources: ['36kr'],
        topPerSource: 8,
        mode: 'live',
        lookbackHours: 24,
      },
      webSearch: {
        enabled: false,
        mode: 'ai_planned',
        queries: [],
        maxQueries: 3,
        timeRange: 'day',
        providers: ['tavily', 'deepseek'],
      },
      portfolio: {
        enabled: false,
        holdings: [],
      },
    },
    ai: {
      prompt: '',
      model: '',
      avoidRecentDuplicates: true,
      recentHistoryDays: 3,
      includePreviousSummary: false,
    },
    delivery: {
      channels: ['email'],
      emailSubject: '【自定义简报】{{today}} - {{title}}',
      emailTo: '',
      onEmpty: 'skip',
    },
  };
}

export function payloadFromSummary(task: CustomTaskSummary): CustomTaskPayload {
  return {
    name: task.name,
    description: task.description,
    enabled: task.enabled,
    schedule: {
      plan: task.schedule.plan,
      timezone: task.schedule.timezone,
    },
    inputs: {
      privateContext: task.inputs.privateContext,
      hotSources: {
        ...task.inputs.hotSources,
        sources: [...task.inputs.hotSources.sources],
      },
      webSearch: {
        ...task.inputs.webSearch,
        queries: [...task.inputs.webSearch.queries],
        providers: [...task.inputs.webSearch.providers],
      },
      portfolio: normalizePortfolioInput(task.inputs.portfolio),
    },
    ai: {
      ...task.ai,
      includePreviousSummary: task.ai.includePreviousSummary ?? false,
    },
    delivery: {
      ...task.delivery,
      channels: [...task.delivery.channels],
    },
  };
}

export function switchCustomTaskFrequency(
  current: CustomTaskSchedulePlan,
  frequency: ScheduleFrequency,
): CustomTaskSchedulePlan {
  const time = 'time' in current ? current.time : '08:30';
  switch (frequency) {
    case 'hours':
      return { frequency: 'hours', interval: 4, minute: 0 };
    case 'daily':
      return { frequency: 'daily', time };
    case 'weekly':
      return { frequency: 'weekly', daysOfWeek: [1, 2, 3, 4, 5], time };
    case 'monthly':
      return { frequency: 'monthly', dayOfMonth: 1, time };
    default:
      return { frequency: 'daily', time };
  }
}

export function normalizePortfolioInput(
  raw?: CustomTaskPortfolioInput,
): CustomTaskPortfolioInput {
  if (!raw) {
    return { enabled: false, holdings: [] };
  }
  return {
    enabled: Boolean(raw.enabled),
    ...(raw.cashBalance !== undefined ? { cashBalance: raw.cashBalance } : {}),
    ...(raw.skipNonTradingDays !== undefined
      ? { skipNonTradingDays: Boolean(raw.skipNonTradingDays) }
      : {}),
    ...(raw.recentTrades && raw.recentTrades.length > 0
      ? { recentTrades: raw.recentTrades.map((t) => ({ ...t })) }
      : {}),
    holdings: (raw.holdings ?? []).map((item) => ({ ...item })),
  };
}

export function isValidAShareCodeDraft(raw: string): boolean {
  return A_SHARE_CODE_PATTERN.test(raw.trim());
}

function inferDraftAShareExchange(code: string): AShareExchange | null {
  if (!/^\d{6}$/.test(code)) return null;
  if (code.startsWith('92') || code.startsWith('8') || code.startsWith('4')) {
    return 'BJ';
  }
  if (code.startsWith('6') || code.startsWith('5') || code.startsWith('9')) {
    return 'SH';
  }
  if (
    code.startsWith('0') ||
    code.startsWith('3') ||
    code.startsWith('1') ||
    code.startsWith('2')
  ) {
    return 'SZ';
  }
  return null;
}

export function normalizeDraftAShareSymbol(
  rawCode: string,
  explicitExchange?: AShareExchange,
): string | null {
  const cleaned = rawCode.trim().toUpperCase();
  if (!cleaned) return null;

  let code: string | null = null;
  let embeddedExchange: AShareExchange | undefined;

  const prefixMatch = cleaned.match(/^(SH|SZ|BJ)[._-]?(\d{6})$/);
  const suffixMatch = cleaned.match(/^(\d{6})[._-]?(SH|SZ|BJ)$/);
  const secidMatch = cleaned.match(/^([01])\.(\d{6})$/);
  const bareMatch = cleaned.match(/^(\d{6})$/);

  if (prefixMatch) {
    embeddedExchange = prefixMatch[1] as AShareExchange;
    code = prefixMatch[2];
  } else if (suffixMatch) {
    code = suffixMatch[1];
    embeddedExchange = suffixMatch[2] as AShareExchange;
  } else if (secidMatch) {
    code = secidMatch[2];
    if (secidMatch[1] === '1') {
      embeddedExchange = 'SH';
    }
  } else if (bareMatch) {
    code = bareMatch[1];
  }

  if (!code) return null;

  const exchange =
    explicitExchange ?? embeddedExchange ?? inferDraftAShareExchange(code);
  if (!exchange) return null;

  return `${exchange}${code}`;
}

export function patchPortfolioHolding(
  holding: CustomTaskPortfolioHolding,
  patch: Partial<CustomTaskPortfolioHolding>,
): CustomTaskPortfolioHolding {
  const shouldClearName =
    ('code' in patch && patch.code !== holding.code) ||
    ('exchange' in patch && patch.exchange !== holding.exchange);
  const merged: CustomTaskPortfolioHolding = {
    ...holding,
    ...patch,
  };
  if (shouldClearName && !('name' in patch)) {
    delete merged.name;
  }
  const next: CustomTaskPortfolioHolding = { code: merged.code };
  if (merged.exchange !== undefined) next.exchange = merged.exchange;
  if (merged.name !== undefined) next.name = merged.name;
  if (merged.shares !== undefined) next.shares = merged.shares;
  if (merged.costPrice !== undefined) next.costPrice = merged.costPrice;
  if (merged.weightPercent !== undefined) {
    next.weightPercent = merged.weightPercent;
  }
  if (merged.stopLossPrice !== undefined) {
    next.stopLossPrice = merged.stopLossPrice;
  }
  if (merged.takeProfitPrice !== undefined) {
    next.takeProfitPrice = merged.takeProfitPrice;
  }
  if (merged.note !== undefined) next.note = merged.note;
  return next;
}

export function applyPortfolioQuotePreviewNames(
  holdings: CustomTaskPortfolioHolding[],
  snapshotHoldings: CustomTaskPortfolioHoldingSnapshot[],
): CustomTaskPortfolioHolding[] {
  const nameBySymbol = new Map<string, string>();
  for (const item of snapshotHoldings) {
    if (item.quoteStatus !== 'ok') continue;
    const trimmed = item.name?.trim();
    if (!trimmed || trimmed === item.symbol) continue;
    nameBySymbol.set(
      item.symbol,
      trimmed.slice(0, MAX_PORTFOLIO_HOLDING_NAME_LENGTH),
    );
  }
  if (nameBySymbol.size === 0) return holdings;

  return holdings.map((holding) => {
    const symbol = normalizeDraftAShareSymbol(holding.code, holding.exchange);
    if (!symbol) return holding;
    const matchedName = nameBySymbol.get(symbol);
    if (!matchedName || holding.name === matchedName) return holding;
    return { ...holding, name: matchedName };
  });
}

function mergeHoldingFields(
  base: CustomTaskPortfolioHolding,
  incoming: CustomTaskPortfolioHolding,
): CustomTaskPortfolioHolding {
  const next: CustomTaskPortfolioHolding = {
    ...base,
    code: base.code || incoming.code,
  };
  if (incoming.exchange !== undefined) next.exchange = incoming.exchange;
  if (incoming.name !== undefined && incoming.name.trim()) {
    next.name = incoming.name
      .trim()
      .slice(0, MAX_PORTFOLIO_HOLDING_NAME_LENGTH);
  }
  if (incoming.shares !== undefined) next.shares = incoming.shares;
  if (incoming.costPrice !== undefined) {
    next.costPrice = roundMaxDecimals(
      incoming.costPrice,
      MAX_COST_PRICE_DECIMALS,
    );
  }
  if (incoming.weightPercent !== undefined) {
    next.weightPercent = incoming.weightPercent;
  }
  if (incoming.note !== undefined && incoming.note.trim()) {
    next.note = incoming.note.trim().slice(0, 120);
  }
  return next;
}

export function mergeImportedPortfolioHoldings(
  existing: CustomTaskPortfolioHolding[],
  imported: CustomTaskPortfolioHolding[],
  mode: 'append' | 'replace',
): { holdings: CustomTaskPortfolioHolding[]; truncatedCount: number } {
  const dedupedImported: CustomTaskPortfolioHolding[] = [];
  const importedIndexBySymbol = new Map<string, number>();

  for (const item of imported) {
    const symbol = normalizeDraftAShareSymbol(item.code, item.exchange);
    if (!symbol) continue;
    const prevIdx = importedIndexBySymbol.get(symbol);
    if (prevIdx !== undefined) {
      dedupedImported[prevIdx] = mergeHoldingFields(
        dedupedImported[prevIdx],
        item,
      );
      continue;
    }
    importedIndexBySymbol.set(symbol, dedupedImported.length);
    dedupedImported.push({
      ...item,
      ...(item.costPrice !== undefined
        ? {
            costPrice: roundMaxDecimals(
              item.costPrice,
              MAX_COST_PRICE_DECIMALS,
            ),
          }
        : {}),
      ...(item.name
        ? { name: item.name.trim().slice(0, MAX_PORTFOLIO_HOLDING_NAME_LENGTH) }
        : {}),
      ...(item.note ? { note: item.note.trim().slice(0, 120) } : {}),
    });
  }

  if (mode === 'replace') {
    const sliced = dedupedImported.slice(0, MAX_PORTFOLIO_HOLDINGS);
    return {
      holdings: sliced,
      truncatedCount: Math.max(0, dedupedImported.length - sliced.length),
    };
  }

  const next = existing.map((item) => ({ ...item }));
  const indexBySymbol = new Map<string, number>();
  next.forEach((item, idx) => {
    const symbol = normalizeDraftAShareSymbol(item.code, item.exchange);
    if (symbol) indexBySymbol.set(symbol, idx);
  });

  let truncatedCount = 0;
  for (const item of dedupedImported) {
    const symbol = normalizeDraftAShareSymbol(item.code, item.exchange);
    if (!symbol) continue;
    const existingIdx = indexBySymbol.get(symbol);
    if (existingIdx !== undefined) {
      next[existingIdx] = mergeHoldingFields(next[existingIdx], item);
      continue;
    }
    if (next.length >= MAX_PORTFOLIO_HOLDINGS) {
      truncatedCount += 1;
      continue;
    }
    indexBySymbol.set(symbol, next.length);
    next.push(item);
  }

  return { holdings: next, truncatedCount };
}

export function applySuggestedHoldingNotes(
  holdings: CustomTaskPortfolioHolding[],
  suggestions: CustomTaskAiAssistHoldingNoteSuggestion[],
  overwriteExisting: boolean,
): CustomTaskPortfolioHolding[] {
  const suggestionBySymbol = new Map<
    string,
    CustomTaskAiAssistHoldingNoteSuggestion
  >();
  for (const item of suggestions) {
    const sym =
      item.symbol.trim().toUpperCase() ||
      normalizeDraftAShareSymbol(item.code) ||
      '';
    if (!sym || !item.note.trim()) continue;
    suggestionBySymbol.set(sym, item);
  }
  if (suggestionBySymbol.size === 0) return holdings;

  return holdings.map((holding) => {
    const symbol = normalizeDraftAShareSymbol(holding.code, holding.exchange);
    if (!symbol) return holding;
    const suggestion = suggestionBySymbol.get(symbol);
    if (!suggestion) return holding;

    const next: CustomTaskPortfolioHolding = { ...holding };
    const shouldWriteNote = overwriteExisting || !holding.note?.trim();
    if (shouldWriteNote) {
      next.note = suggestion.note.trim().slice(0, 120);
    }
    const suggestedName = suggestion.name?.trim();
    if (
      !next.name?.trim() &&
      suggestedName &&
      suggestedName !== suggestion.symbol
    ) {
      next.name = suggestedName.slice(0, MAX_PORTFOLIO_HOLDING_NAME_LENGTH);
    }
    return next;
  });
}

export function formatCurrencyYuan(
  value: number | undefined,
  signed = false,
): string {
  if (value === undefined) return '—';
  const sign = signed && value > 0 ? '+' : value < 0 ? '-' : '';
  return `${sign}¥${Math.abs(value).toLocaleString('zh-CN', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

export function formatSignedPercent(value: number | undefined): string {
  if (value === undefined) return '—';
  const sign = value > 0 ? '+' : '';
  return `${sign}${value.toFixed(2)}%`;
}

export function parseQueriesText(text: string): string[] {
  return text
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean);
}

export function formatQueriesText(queries: string[]): string {
  return queries.join('\n');
}

export function validateCustomTaskDraft(
  payload: CustomTaskPayload,
  options?: { includePortfolioAndContext?: boolean },
): string | null {
  const includePortfolioAndContext =
    options?.includePortfolioAndContext ?? true;
  if (!payload.name.trim()) return '请填写任务名称';
  if (payload.name.trim().length > 64) return '任务名称最多 64 字';
  if (
    payload.schedule.plan.frequency === 'weekly' &&
    payload.schedule.plan.daysOfWeek.length === 0
  ) {
    return '按周执行时请至少选择一天';
  }
  const portfolioEnabled = Boolean(payload.inputs.portfolio?.enabled);
  const holdings = payload.inputs.portfolio?.holdings ?? [];
  if (
    !payload.inputs.privateContext.trim() &&
    !payload.inputs.hotSources.enabled &&
    !payload.inputs.webSearch.enabled &&
    !portfolioEnabled
  ) {
    return includePortfolioAndContext
      ? '请至少开启热榜、联网搜索、A 股持仓行情或填写个人上下文中的一项输入'
      : '请至少开启热榜数据源或联网搜索中的一项';
  }
  if (portfolioEnabled) {
    if (holdings.length === 0) {
      return '开启 A 股持仓行情时请至少添加 1 个持仓标的';
    }
    if (holdings.length > MAX_PORTFOLIO_HOLDINGS) {
      return `最多配置 ${MAX_PORTFOLIO_HOLDINGS} 个持仓标的`;
    }
    for (let i = 0; i < holdings.length; i += 1) {
      if (!isValidAShareCodeDraft(holdings[i].code)) {
        return `第 ${i + 1} 行持仓代码「${holdings[i].code || '空'}」不是合法的 6 位 A 股代码`;
      }
      if (holdings[i].costPrice !== undefined && holdings[i].costPrice! <= 0) {
        return `第 ${i + 1} 行持仓成本价须大于 0`;
      }
      if (
        holdings[i].costPrice !== undefined &&
        !hasAtMostDecimals(holdings[i].costPrice!, MAX_COST_PRICE_DECIMALS)
      ) {
        return `第 ${i + 1} 行持仓成本价最多保留 ${MAX_COST_PRICE_DECIMALS} 位小数`;
      }
    }
  }
  if (
    payload.inputs.hotSources.enabled &&
    payload.inputs.hotSources.sources.length === 0
  ) {
    return '开启热榜输入时请至少选择 1 个来源';
  }
  if (
    payload.inputs.webSearch.enabled &&
    payload.inputs.webSearch.mode === 'static' &&
    payload.inputs.webSearch.queries.length === 0
  ) {
    return '固定关键词搜索模式下请至少填写 1 条搜索词';
  }
  if (
    payload.inputs.webSearch.enabled &&
    payload.inputs.webSearch.queries.length > MAX_WEB_SEARCH_QUERIES
  ) {
    return `最多配置 ${MAX_WEB_SEARCH_QUERIES} 条搜索词`;
  }
  if (
    payload.inputs.webSearch.enabled &&
    payload.inputs.webSearch.providers.length === 0
  ) {
    return '开启联网搜索时请至少选择 1 个搜索供应商';
  }
  if (!payload.ai.prompt.trim()) return '请填写 AI 分析指令';
  if (payload.delivery.channels.length === 0) return '请至少选择一种推送渠道';
  if (!payload.delivery.emailSubject.trim()) return '请填写推送标题模板';
  return null;
}

export function isSafeHttpUrl(raw: string | undefined): boolean {
  if (!raw) return false;
  try {
    const url = new URL(raw);
    return url.protocol === 'http:' || url.protocol === 'https:';
  } catch {
    return false;
  }
}
