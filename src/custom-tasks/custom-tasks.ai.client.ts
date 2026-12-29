import { Injectable, Logger } from '@nestjs/common';
import OpenAI from 'openai';
import { z } from 'zod';
import { fetchOpenAi } from '../daily-brief/clients/openai-fetch';
import { DailyBriefConfigService } from '../daily-brief/daily-brief.config';
import { RuntimeSettingsService } from '../runtime-settings/runtime-settings.service';
import type {
  AShareExchange,
  CustomTaskPortfolioHolding,
  CustomTaskPortfolioTradeAction,
  CustomTaskPreviousSummaryRef,
  CustomTaskPromptStylePreset,
} from './custom-tasks.types';

export interface CustomTaskHotCandidate {
  source: string;
  sourceTitle: string;
  title: string;
  desc?: string;
  url?: string;
}

export interface CustomTaskSearchCandidate {
  query: string;
  provider: string;
  title: string;
  url?: string;
  snippet: string;
}

export interface PlanQueriesInput {
  taskName: string;
  prompt: string;
  privateContext: string;
  portfolioSymbolsSummary?: string;
  portfolioExtraContext?: string;
  previousSummary?: CustomTaskPreviousSummaryRef;
  hintQueries: string[];
  recentExcludedTitles: string[];
  maxQueries: number;
  today: string;
  modelOverride?: string;
  signal?: AbortSignal;
}

export interface PlanQueriesOutput {
  queries: string[];
  modelCalls: number;
  promptTokens: number;
  completionTokens: number;
}

export interface GenerateReportInput {
  taskName: string;
  prompt: string;
  privateContext: string;
  portfolioMarkdown?: string;
  portfolioExtraContext?: string;
  previousSummary?: CustomTaskPreviousSummaryRef;
  hotItems: CustomTaskHotCandidate[];
  searchResults: CustomTaskSearchCandidate[];
  recentExcludedTitles: string[];
  recentHistoryDays: number;
  today: string;
  timezone: string;
  modelOverride?: string;
  signal?: AbortSignal;
}

export interface GenerateReportOutput {
  title: string;
  topics: string[];
  summary: string;
  markdown: string;
  usedModel: string;
  modelCalls: number;
  promptTokens: number;
  completionTokens: number;
}

const plannedQueriesSchema = z
  .object({
    queries: z.array(z.string()).catch([]),
  })
  .strip();

const generatedReportSchema = z
  .object({
    title: z.string().catch(''),
    topics: z.array(z.string()).catch([]),
    summary: z.string().catch(''),
    markdown: z.string().catch(''),
  })
  .strip();

const MAX_HOT_CANDIDATES_IN_PROMPT = 40;
const MAX_SEARCH_RESULTS_IN_PROMPT = 60;
const MAX_REPORT_ATTEMPTS = 2;
const MAX_ASSIST_HOLDINGS = 25;
const MAX_ASSIST_PRIVATE_CONTEXT_CHARS = 8000;
const MAX_ASSIST_PROMPT_CHARS = 4000;

export interface ParsedPortfolioDraftItem {
  code: string;
  exchange?: AShareExchange;
  parsedName?: string;
  shares?: number;
  costPrice?: number;
  note?: string;
}

export interface ParsePortfolioTextOutput {
  cashBalance?: number;
  items: ParsedPortfolioDraftItem[];
  warnings: string[];
  usedModel: string;
}

export interface SuggestPortfolioContextInput {
  taskName?: string;
  privateContext?: string;
  portfolioMarkdown: string;
  holdings: Array<{
    symbol: string;
    code: string;
    name: string;
    existingNote?: string;
  }>;
  modelOverride?: string;
  signal?: AbortSignal;
}

export interface SuggestPortfolioContextOutput {
  privateContext: string;
  holdingNotes: Array<{
    symbol?: string;
    code?: string;
    note: string;
  }>;
  usedModel: string;
}

export interface CraftAnalysisPromptInput {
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
  modelOverride?: string;
  signal?: AbortSignal;
}

export interface CraftAnalysisPromptOutput {
  prompt: string;
  summary: string;
  usedModel: string;
}

const PROMPT_STYLE_LABELS: Record<CustomTaskPromptStylePreset, string> = {
  fundamental: '稳健基本面（侧重公告、业绩预期、估值与行业景气度）',
  short_term: '短线异动（侧重当日涨跌归因、板块联动、量价与情绪催化）',
  concise: '极简 300 字（结论先行、三到五个短要点，快速扫读）',
  risk_first: '风控导向（优先提示仓位集中度、回撤风险与证伪条件）',
  deep_read: '深度精读（聚焦核心事件来龙去脉、技术或商业亮点与长期影响）',
  digest: '要点速览（按重要度提炼 3–5 条关键进展，结构清晰、高效扫读）',
  trend_insight: '趋势洞察（侧重行业演进脉络、竞争格局变化与前瞻判断）',
  custom: '润色当前指令（保留用户原有重点，优化结构与约束）',
};

function coercePositiveOrZeroNumber(raw: unknown): number | undefined {
  if (typeof raw === 'number' && Number.isFinite(raw) && raw >= 0) {
    return raw;
  }
  if (typeof raw === 'string') {
    const cleaned = raw.replace(/[,，\s¥￥元股]/g, '');
    if (!cleaned) return undefined;
    const num = Number(cleaned);
    if (Number.isFinite(num) && num >= 0) return num;
  }
  return undefined;
}

function coerceExchange(raw: unknown): AShareExchange | undefined {
  if (typeof raw !== 'string') return undefined;
  const upper = raw.trim().toUpperCase();
  if (upper === 'SH' || upper === 'SZ' || upper === 'BJ') return upper;
  return undefined;
}

const parsedPortfolioHoldingSchema = z
  .object({
    code: z.union([z.string(), z.number()]).transform((v) => String(v).trim()),
    exchange: z.unknown().optional(),
    parsedName: z.unknown().optional(),
    name: z.unknown().optional(),
    shares: z.unknown().optional(),
    costPrice: z.unknown().optional(),
    note: z.unknown().optional(),
  })
  .strip();

const parsePortfolioResponseSchema = z
  .object({
    cashBalance: z.unknown().optional(),
    holdings: z.array(parsedPortfolioHoldingSchema).catch([]),
    warnings: z.array(z.string()).catch([]),
  })
  .strip();

const suggestContextResponseSchema = z
  .object({
    privateContext: z.string().catch(''),
    holdingNotes: z
      .array(
        z
          .object({
            symbol: z.string().optional(),
            code: z.string().optional(),
            note: z.string().catch(''),
          })
          .strip(),
      )
      .catch([]),
  })
  .strip();

const craftPromptResponseSchema = z
  .object({
    prompt: z.string().catch(''),
    summary: z.string().catch(''),
  })
  .strip();

export interface ParseTradeTextInput {
  rawText: string;
  holdings: CustomTaskPortfolioHolding[];
  cashBalance?: number;
  today: string;
  modelOverride?: string;
  signal?: AbortSignal;
}

export interface ParsedTradeDraftItem {
  action: CustomTaskPortfolioTradeAction;
  code?: string;
  exchange?: AShareExchange;
  name?: string;
  shares?: number;
  price?: number;
  amount?: number;
  date?: string;
  note?: string;
}

export interface ParseTradeTextOutput {
  trades: ParsedTradeDraftItem[];
  warnings: string[];
  usedModel: string;
}

const VALID_TRADE_ACTIONS = new Set<CustomTaskPortfolioTradeAction>([
  'buy',
  'sell',
  'dividend',
  'cash_in',
  'cash_out',
]);

const parseTradeResponseSchema = z
  .object({
    trades: z
      .array(
        z
          .object({
            action: z.string().catch(''),
            code: z.union([z.string(), z.number()]).optional(),
            exchange: z.unknown().optional(),
            name: z.unknown().optional(),
            shares: z.unknown().optional(),
            price: z.unknown().optional(),
            amount: z.unknown().optional(),
            date: z.unknown().optional(),
            note: z.unknown().optional(),
          })
          .strip(),
      )
      .catch([]),
    warnings: z.array(z.string()).catch([]),
  })
  .strip();

function stripMarkdownFences(raw: string): string {
  const trimmed = raw.trim();
  const fenced = /^```(?:json)?\s*([\s\S]*?)\s*```$/i.exec(trimmed);
  return fenced ? fenced[1].trim() : trimmed;
}

function extractFirstJsonObject(text: string): string | null {
  const start = text.indexOf('{');
  if (start < 0) return null;
  let depth = 0;
  let inString = false;
  let escaped = false;
  for (let i = start; i < text.length; i += 1) {
    const ch = text[i];
    if (inString) {
      if (escaped) escaped = false;
      else if (ch === '\\') escaped = true;
      else if (ch === '"') inString = false;
      continue;
    }
    if (ch === '"') inString = true;
    else if (ch === '{') depth += 1;
    else if (ch === '}') {
      depth -= 1;
      if (depth === 0) return text.slice(start, i + 1);
    }
  }
  return null;
}

function parseJsonObject(raw: string): unknown {
  const cleaned = stripMarkdownFences(raw);
  try {
    return JSON.parse(cleaned);
  } catch {
    const extracted = extractFirstJsonObject(cleaned);
    if (!extracted) return null;
    try {
      return JSON.parse(extracted);
    } catch {
      return null;
    }
  }
}

@Injectable()
export class CustomTasksAiClient {
  private readonly logger = new Logger(CustomTasksAiClient.name);

  constructor(
    private readonly runtimeSettings: RuntimeSettingsService,
    private readonly dailyBriefConfig: DailyBriefConfigService,
  ) {}

  isConfigured(): boolean {
    if (
      !this.runtimeSettings.isReady() &&
      this.runtimeSettings.adminMode !== 'off'
    ) {
      return false;
    }
    const key = this.runtimeSettings.isReady()
      ? this.runtimeSettings.get('OPENAI_API_KEY')
      : this.runtimeSettings.getBaseline().OPENAI_API_KEY;
    return Boolean(key?.trim());
  }

  protected createOpenAiClient(options: {
    apiKey: string;
    baseURL: string;
    timeout: number;
    maxRetries: number;
  }): OpenAI {
    return new OpenAI({
      apiKey: options.apiKey,
      baseURL: options.baseURL,
      fetch: fetchOpenAi,
      timeout: options.timeout,
      maxRetries: options.maxRetries,
    });
  }

  private resolveClient(modelOverride?: string): {
    client: OpenAI;
    model: string;
  } {
    const snapshot = this.runtimeSettings.isReady()
      ? this.runtimeSettings.requireSnapshot().values
      : this.runtimeSettings.getBaseline();

    const apiKey = snapshot.OPENAI_API_KEY.trim();
    if (!apiKey) {
      throw new Error('未配置 OPENAI_API_KEY，无法调用 AI 模型');
    }
    const baseURL = this.dailyBriefConfig.resolveOpenAiBaseUrl(
      snapshot.OPENAI_API_BASE_URL,
    );
    const model = modelOverride?.trim() || snapshot.AI_MODEL;
    const client = this.createOpenAiClient({
      apiKey,
      baseURL,
      timeout: this.dailyBriefConfig.aiTimeoutMs,
      maxRetries: snapshot.AI_MAX_RETRIES,
    });
    return { client, model };
  }

  /** 根据任务指令与个人上下文动态拆解今日搜索词。 */
  async planSearchQueries(input: PlanQueriesInput): Promise<PlanQueriesOutput> {
    const { client, model } = this.resolveClient(input.modelOverride);

    const systemPrompt = [
      '你是一个信息检索规划助手。请根据用户的定时任务指令、个人上下文与参考关键词，拆解出今天最值得联网搜索的查询词列表。',
      '要求：',
      `1. 最多输出 ${input.maxQueries} 条简洁精准的搜索词，每条不超过 60 字。`,
      '2. 若个人上下文里包含具体股票/基金/产品/关注对象，优先为其中的核心对象生成当日资讯或公告检索词（可带日期或“最新消息/公告”）。',
      '3. 若提供了近期已推送标题列表，搜索方向尽量避开完全相同的旧闻，寻找新动态。',
      '4. 必须返回合法 JSON 对象：{"queries": ["..."]}，不要附加解释文字。',
    ].join('\n');

    const userSections = [
      `当前日期：${input.today}`,
      `任务名称：${input.taskName}`,
      `任务分析指令：\n${input.prompt}`,
    ];
    if (input.privateContext) {
      userSections.push(`个人上下文：\n${input.privateContext}`);
    }
    if (input.portfolioSymbolsSummary) {
      userSections.push(
        `当前持仓 A 股标的（请优先覆盖当日明显异动 |涨跌|>=3% 或重仓 >=15% 的标的；若下方已提供系统直采官方公告，请勿浪费搜索配额重复检索相同公告）：\n${input.portfolioSymbolsSummary}`,
      );
    }
    if (input.portfolioExtraContext) {
      userSections.push(input.portfolioExtraContext);
    }
    if (input.previousSummary) {
      userSections.push(
        `上期报告摘要（${input.previousSummary.date}${
          input.previousSummary.title ? ` · ${input.previousSummary.title}` : ''
        }，请优先延续待跟踪事项并检索最新变化）：\n${input.previousSummary.summary}`,
      );
    }
    if (input.hintQueries.length > 0) {
      userSections.push(
        `参考关键词：\n${input.hintQueries.map((q) => `- ${q}`).join('\n')}`,
      );
    }
    if (input.recentExcludedTitles.length > 0) {
      userSections.push(
        `近期已推送过的标题/主题（注意避开重复）：\n${input.recentExcludedTitles
          .map((t) => `- ${t}`)
          .join('\n')}`,
      );
    }

    let promptTokens = 0;
    let completionTokens = 0;

    try {
      const response = await client.chat.completions.create(
        {
          model,
          temperature: 0.2,
          messages: [
            { role: 'system', content: systemPrompt },
            { role: 'user', content: userSections.join('\n\n') },
          ],
          response_format: { type: 'json_object' },
        },
        input.signal ? { signal: input.signal } : undefined,
      );

      promptTokens = response.usage?.prompt_tokens ?? 0;
      completionTokens = response.usage?.completion_tokens ?? 0;

      const content = response.choices[0]?.message?.content ?? '';
      const parsedObj = parseJsonObject(content);
      const parsed = plannedQueriesSchema.safeParse(parsedObj);
      const queries = parsed.success
        ? dedupeQueries(parsed.data.queries, input.maxQueries)
        : [];

      if (queries.length > 0) {
        return { queries, modelCalls: 1, promptTokens, completionTokens };
      }
    } catch (error) {
      this.logger.warn(
        `AI 规划搜索词失败，回退参考关键词：${
          error instanceof Error ? error.message : String(error)
        }`,
      );
    }

    return {
      queries: dedupeQueries(input.hintQueries, input.maxQueries),
      modelCalls: 1,
      promptTokens,
      completionTokens,
    };
  }

  /** 基于采集材料、个人上下文和近 N 天已推标题生成 Markdown 报告。 */
  async generateReport(
    input: GenerateReportInput,
  ): Promise<GenerateReportOutput> {
    const { client, model } = this.resolveClient(input.modelOverride);

    const systemPrompt = [
      '你是用户的私人信息分析与简报助手。请严格基于提供的真实参考材料与用户个人上下文，按用户的任务指令输出一份高质量中文分析报告。',
      '严格规范：',
      '1. 事实忠实：不得编造新闻、公告、事件或精确实时股价/涨跌幅数字；若材料中某项信息缺失或无相关新动态，必须如实说明。',
      '2. 仅引用材料中真实存在的链接，不要捏造 URL。',
      '3. 若提供了「近 N 天已推送过的标题/主题」，请优先挑选新事件或新进展，避免重复推荐相同旧闻（除非有重大新反转或用户明确要求追踪每日持仓）。',
      '4. 若提供了「上期报告记忆摘要」，请重点对比相较上期的新增变化、进展兑现或风险演变，避免原样复述上期结论。',
      '5. 必须输出严格合法的 JSON 对象，结构如下：',
      '   {"title": "简短精准的报告标题（不含日期前缀，不超过40字）", "topics": ["本期涵盖的1-5个核心事件/标题"], "summary": "120-260字的本期核心结论与下期需持续跟踪的要点摘要", "markdown": "完整 Markdown 正文（不包含原始 HTML 标签）"}',
    ].join('\n');

    const sections: string[] = [
      `当前日期：${input.today}（时区：${input.timezone}）`,
      `任务名称：${input.taskName}`,
      `用户分析指令：\n${input.prompt}`,
    ];

    if (input.privateContext) {
      sections.push(`用户个人私有上下文：\n${input.privateContext}`);
    }

    if (input.portfolioMarkdown) {
      sections.push(
        '【系统实时采集的 A 股持仓行情与盈亏表（精确数值，严禁修改或篡改；正文中无需重复输出整张表格，请直接围绕表中标的展开行情归因与风险分析；标记为「行情暂缺」的标的严禁编造股价）】：\n' +
          input.portfolioMarkdown,
      );
    }
    if (input.portfolioExtraContext) {
      sections.push(input.portfolioExtraContext);
    }

    if (input.recentExcludedTitles.length > 0) {
      sections.push(
        `【近 ${input.recentHistoryDays} 天已推送过的标题/主题（请避免重复推荐相同内容）】：\n` +
          input.recentExcludedTitles.map((t) => `- ${t}`).join('\n'),
      );
    }

    if (input.previousSummary) {
      sections.push(
        `【上期报告记忆摘要（${input.previousSummary.date}${
          input.previousSummary.title ? ` · ${input.previousSummary.title}` : ''
        }）】：\n${input.previousSummary.summary}`,
      );
    }

    const hotSlice = input.hotItems.slice(0, MAX_HOT_CANDIDATES_IN_PROMPT);
    if (hotSlice.length > 0) {
      sections.push(
        `【热榜候选（共 ${hotSlice.length} 条）】：\n` +
          hotSlice
            .map((item, idx) => {
              const parts = [`${idx + 1}. [${item.sourceTitle}] ${item.title}`];
              if (item.desc) parts.push(`摘要：${item.desc.slice(0, 180)}`);
              if (item.url) parts.push(`链接：${item.url}`);
              return parts.join(' | ');
            })
            .join('\n'),
      );
    }

    const searchSlice = selectBalancedSearchResults(
      input.searchResults,
      MAX_SEARCH_RESULTS_IN_PROMPT,
    );
    if (searchSlice.length > 0) {
      sections.push(
        `【联网搜索结果（共 ${searchSlice.length} 条）】：\n` +
          searchSlice
            .map((item, idx) => {
              const parts = [
                `${idx + 1}. [搜索词: ${item.query}] ${item.title}`,
              ];
              if (item.snippet) {
                parts.push(`内容：${item.snippet.slice(0, 320)}`);
              }
              if (item.url) parts.push(`链接：${item.url}`);
              return parts.join(' | ');
            })
            .join('\n'),
      );
    }

    let modelCalls = 0;
    let promptTokens = 0;
    let completionTokens = 0;
    let lastRawContent = '';
    let lastError = 'AI 未返回有效内容';

    for (let attempt = 1; attempt <= MAX_REPORT_ATTEMPTS; attempt += 1) {
      modelCalls += 1;
      const response = await client.chat.completions.create(
        {
          model,
          temperature: 0.3,
          messages: [
            { role: 'system', content: systemPrompt },
            { role: 'user', content: sections.join('\n\n') },
          ],
          response_format: { type: 'json_object' },
        },
        input.signal ? { signal: input.signal } : undefined,
      );

      promptTokens += response.usage?.prompt_tokens ?? 0;
      completionTokens += response.usage?.completion_tokens ?? 0;

      const content = response.choices[0]?.message?.content?.trim() ?? '';
      if (!content) {
        lastError = 'AI 返回空响应';
        continue;
      }
      lastRawContent = content;

      const parsedObj = parseJsonObject(content);
      if (parsedObj && typeof parsedObj === 'object') {
        const parsed = generatedReportSchema.safeParse(parsedObj);
        if (parsed.success && parsed.data.markdown.trim()) {
          const title = parsed.data.title.trim() || input.taskName;
          const topics = dedupeQueries(parsed.data.topics, 8);
          const cleanMarkdown = parsed.data.markdown.trim();
          const summary =
            parsed.data.summary.trim().slice(0, 320) ||
            extractFallbackSummary(cleanMarkdown);
          return {
            title,
            topics: topics.length > 0 ? topics : [title],
            summary,
            markdown: cleanMarkdown,
            usedModel: model,
            modelCalls,
            promptTokens,
            completionTokens,
          };
        }
      }
      lastError = 'AI 返回 JSON 缺少 markdown 字段';
    }

    // 兜底：若模型直接输出了非 JSON 的 Markdown 文本且非空，也保留为可用报告。
    const fallbackText = stripMarkdownFences(lastRawContent);
    if (fallbackText && !fallbackText.startsWith('{')) {
      return {
        title: input.taskName,
        topics: [input.taskName],
        summary: extractFallbackSummary(fallbackText),
        markdown: fallbackText,
        usedModel: model,
        modelCalls,
        promptTokens,
        completionTokens,
      };
    }

    throw new Error(lastError);
  }

  /** 从自然语言、备忘录或券商复制文本中提取 A 股持仓草稿（后续由服务端拉取实时行情核验）。 */
  async parsePortfolioText(input: {
    rawText: string;
    modelOverride?: string;
    signal?: AbortSignal;
  }): Promise<ParsePortfolioTextOutput> {
    const { client, model } = this.resolveClient(input.modelOverride);

    const systemPrompt = [
      '你是 A 股持仓文本解析助手。请从用户粘贴的备忘录、微信记录或券商表格文本中提取沪/深/北 A 股及场内 ETF 持仓信息。',
      '严格规范：',
      '1. 仅提取文本中明确出现的股票/ETF；美股、港股、场外基金等非 A 股标的跳过，并在 warnings 中说明。',
      '2. 若文本未写 6 位代码只写了股票名称，仅当你高度确信时填写对应 6 位 A 股代码，否则 code 留空并在 warnings 中提醒用户手动补代码。',
      '3. 严禁编造文本中未提及的股数（shares）或成本价（costPrice）；未出现时请省略该字段或填 null。',
      '4. 现金余额（cashBalance）统一换算为人民币「元」的纯数字（例如“5万”→ 50000，“1.2w”→ 12000）。',
      `5. 最多输出 ${MAX_ASSIST_HOLDINGS} 条持仓；note 仅保留简短投资备注（不超过 60 字）。`,
      '6. 必须返回严格合法的 JSON 对象：',
      '   {"cashBalance": 50000, "holdings": [{"code": "688018", "exchange": "SH", "parsedName": "乐鑫科技", "shares": 1000, "costPrice": 165.31, "note": "核心底仓"}], "warnings": []}',
    ].join('\n');

    const response = await client.chat.completions.create(
      {
        model,
        temperature: 0.1,
        messages: [
          { role: 'system', content: systemPrompt },
          { role: 'user', content: `待解析持仓文本：\n${input.rawText}` },
        ],
        response_format: { type: 'json_object' },
      },
      input.signal ? { signal: input.signal } : undefined,
    );

    const content = response.choices[0]?.message?.content?.trim() ?? '';
    const parsedObj = parseJsonObject(content);
    const parsed = parsePortfolioResponseSchema.safeParse(parsedObj);
    if (!parsed.success) {
      throw new Error('AI 未返回合法的持仓解析 JSON');
    }

    const cashBalance = coercePositiveOrZeroNumber(parsed.data.cashBalance);
    const items: ParsedPortfolioDraftItem[] = parsed.data.holdings
      .slice(0, MAX_ASSIST_HOLDINGS)
      .map((row) => {
        const rawName = row.parsedName ?? row.name;
        const parsedName =
          typeof rawName === 'string' && rawName.trim()
            ? rawName.trim().slice(0, 32)
            : undefined;
        const shares = coercePositiveOrZeroNumber(row.shares);
        const costRaw = coercePositiveOrZeroNumber(row.costPrice);
        const costPrice =
          costRaw !== undefined && costRaw > 0
            ? Math.round((costRaw + Number.EPSILON) * 1000) / 1000
            : undefined;
        const note =
          typeof row.note === 'string' && row.note.trim()
            ? row.note.trim().slice(0, 120)
            : undefined;
        const exchange = coerceExchange(row.exchange);

        return {
          code: row.code,
          ...(exchange ? { exchange } : {}),
          ...(parsedName ? { parsedName } : {}),
          ...(shares !== undefined ? { shares } : {}),
          ...(costPrice !== undefined ? { costPrice } : {}),
          ...(note ? { note } : {}),
        };
      });

    const warnings = parsed.data.warnings
      .map((w) => w.trim())
      .filter(Boolean)
      .slice(0, 10);

    return {
      ...(cashBalance !== undefined ? { cashBalance } : {}),
      items,
      warnings,
      usedModel: model,
    };
  }

  /** 基于当前持仓结构生成个人私有上下文与逐只标的备注建议。 */
  async suggestPortfolioContextAndNotes(
    input: SuggestPortfolioContextInput,
  ): Promise<SuggestPortfolioContextOutput> {
    const { client, model } = this.resolveClient(input.modelOverride);

    const systemPrompt = [
      '你是 A 股组合配置与复盘助手。请基于用户当前持仓表，生成贴合实际标的与仓位结构的「个人私有上下文」和逐只持仓的「跟踪备注」。',
      '要求：',
      '1. privateContext：150–350 字中文，分点概括当前组合风格/行业分布、仓位与现金结构特点以及每日复盘重点关注维度（不要编造具体股价或业绩数字）。',
      '2. holdingNotes：为每只持仓提供 1 条简洁跟踪备注（10–35 字，聚焦该标的真实核心业务指标、催化或风险点；例如消费看批价/动销，芯片看 AIoT/毛利率/订单，宽基 ETF 看指数估值与资金流，避免串台）。',
      '3. 必须返回严格合法的 JSON 对象：',
      '   {"privateContext": "...", "holdingNotes": [{"symbol": "SH688018", "code": "688018", "note": "..."}]}',
    ].join('\n');

    const userSections = [
      ...(input.taskName ? [`任务名称：${input.taskName}`] : []),
      `当前持仓快照：\n${input.portfolioMarkdown}`,
      `持仓标的清单：\n${input.holdings
        .map(
          (h) =>
            `- ${h.symbol} | ${h.name}${h.existingNote ? ` | 原备注：${h.existingNote}` : ''}`,
        )
        .join('\n')}`,
    ];
    if (input.privateContext?.trim()) {
      userSections.push(
        `用户现有个人上下文（供参考）：\n${input.privateContext}`,
      );
    }

    const response = await client.chat.completions.create(
      {
        model,
        temperature: 0.3,
        messages: [
          { role: 'system', content: systemPrompt },
          { role: 'user', content: userSections.join('\n\n') },
        ],
        response_format: { type: 'json_object' },
      },
      input.signal ? { signal: input.signal } : undefined,
    );

    const content = response.choices[0]?.message?.content?.trim() ?? '';
    const parsedObj = parseJsonObject(content);
    const parsed = suggestContextResponseSchema.safeParse(parsedObj);
    if (!parsed.success || !parsed.data.privateContext.trim()) {
      throw new Error('AI 未返回有效的关注点建议');
    }

    return {
      privateContext: parsed.data.privateContext
        .trim()
        .slice(0, MAX_ASSIST_PRIVATE_CONTEXT_CHARS),
      holdingNotes: parsed.data.holdingNotes
        .map((row) => ({
          ...(row.symbol?.trim()
            ? { symbol: row.symbol.trim().toUpperCase() }
            : {}),
          ...(row.code?.trim() ? { code: row.code.trim() } : {}),
          note: row.note.trim().slice(0, 120),
        }))
        .filter((row) => row.note.length > 0),
      usedModel: model,
    };
  }

  /** 根据风格预设与任务输入源定制 AI 分析指令（Prompt）。 */
  async craftAnalysisPrompt(
    input: CraftAnalysisPromptInput,
  ): Promise<CraftAnalysisPromptOutput> {
    const { client, model } = this.resolveClient(input.modelOverride);

    const enabledSources: string[] = [];
    if (input.hasPortfolio) enabledSources.push('A 股持仓自动行情与盈亏表');
    if (input.hasHotSources) {
      enabledSources.push(input.hasPortfolio ? '财经/科技热榜' : '站内热榜');
    }
    if (input.hasWebSearch) enabledSources.push('当日联网搜索结果');
    if (input.includePreviousSummary) enabledSources.push('上期报告记忆摘要');

    const systemPrompt = [
      input.hasPortfolio
        ? '你是定时复盘任务的 Prompt 工程师。请根据用户选定的复盘风格、补充要求和任务已开启的数据源，撰写一段清晰、可直接用于定时任务的中文 AI 分析指令（prompt）。'
        : '你是定时简报任务的 Prompt 工程师。请根据用户选定的内容风格、补充要求和任务已开启的数据源，撰写一段清晰、可直接用于定时任务的中文 AI 分析指令（prompt）。',
      '要求：',
      '1. 输出结构清晰的 3–5 条分析维度与篇幅要求，语气简洁专业，长度控制在 180–600 字。',
      input.hasPortfolio
        ? '2. 该任务已开启 A 股持仓行情，prompt 必须保留这些核心护栏：正文中无需重复输出整张持仓表格、严禁编造或篡改股价与盈亏数字、无新催化时如实注明「今日无重大公开催化」、仅引用真实提供的参考链接。'
        : '2. prompt 需强调仅基于真实提供的材料与链接撰写，严禁编造未出现的事实或 URL。',
      input.includePreviousSummary
        ? '3. 任务已开启上期报告记忆，请提醒 AI 对比上期跟踪事项的新增变化，避免重复上期结论。'
        : '3. 聚焦本期新信息与可执行观察点。',
      '4. 必须返回严格合法的 JSON 对象：{"prompt": "...", "summary": "一句话说明本次定制重点（不超过 60 字）"}',
    ].join('\n');

    const userSections = [
      `目标风格：${PROMPT_STYLE_LABELS[input.style]}`,
      `已开启的数据源：${enabledSources.join('、') || '无'}`,
    ];
    if (input.taskName) userSections.push(`任务名称：${input.taskName}`);
    if (input.holdingNames && input.holdingNames.length > 0) {
      userSections.push(`当前持仓标的：${input.holdingNames.join('、')}`);
    }
    if (input.privateContext?.trim()) {
      userSections.push(
        `用户个人上下文摘要：\n${input.privateContext.trim().slice(0, 800)}`,
      );
    }
    if (input.currentPrompt?.trim()) {
      userSections.push(
        `当前已有指令（供参考或润色）：\n${input.currentPrompt.trim()}`,
      );
    }
    if (input.userInstruction?.trim()) {
      userSections.push(`用户补充要求：${input.userInstruction.trim()}`);
    }

    const response = await client.chat.completions.create(
      {
        model,
        temperature: 0.3,
        messages: [
          { role: 'system', content: systemPrompt },
          { role: 'user', content: userSections.join('\n\n') },
        ],
        response_format: { type: 'json_object' },
      },
      input.signal ? { signal: input.signal } : undefined,
    );

    const content = response.choices[0]?.message?.content?.trim() ?? '';
    const parsedObj = parseJsonObject(content);
    const parsed = craftPromptResponseSchema.safeParse(parsedObj);
    if (!parsed.success || !parsed.data.prompt.trim()) {
      throw new Error('AI 未返回有效的分析指令');
    }

    return {
      prompt: parsed.data.prompt.trim().slice(0, MAX_ASSIST_PROMPT_CHARS),
      summary:
        parsed.data.summary.trim().slice(0, 120) ||
        `已按「${PROMPT_STYLE_LABELS[input.style].split('（')[0]}」生成分析指令`,
      usedModel: model,
    };
  }

  /** 将自然语言调仓描述解析为结构化交易草稿（不计算最终仓位与现金余额）。 */
  async parseTradeText(
    input: ParseTradeTextInput,
  ): Promise<ParseTradeTextOutput> {
    const { client, model } = this.resolveClient(input.modelOverride);

    const systemPrompt = [
      '你是 A 股交易流水解析助手。请把用户的自然语言调仓描述解析为结构化交易动作列表。',
      '合法 action 仅限：buy（买入/加仓）、sell（卖出/减仓/清仓）、dividend（现金分红）、cash_in（银证转入/加现金）、cash_out（银证转出/取现金）。',
      '严格规范：',
      '1. 优先对照用户现有持仓清单，把简称准确映射到已有 6 位代码和市场。',
      '2. “5万”→50000，“今天”→传入的当前日期 YYYY-MM-DD。',
      '3. buy/sell 尽量提取 shares（股数）与 price（成交均价）；dividend/cash_in/cash_out 提取 amount（人民币元）。未提及的数值省略，严禁编造。',
      '4. 不要自行计算新的持仓股数、成本价或现金余额（由系统代码确定性重算）。',
      '5. 非 A 股或无法识别的内容跳过并在 warnings 中说明。',
      '6. 必须返回合法 JSON 对象：{"trades": [{"action": "sell", "code": "688018", "exchange": "SH", "name": "乐鑫科技", "shares": 200, "price": 158, "date": "2026-12-25", "note": ""}], "warnings": []}',
    ].join('\n');

    const holdingsSummary =
      input.holdings.length > 0
        ? input.holdings
            .map(
              (h) =>
                `- ${h.name || h.code} (${h.exchange ?? 'AUTO'}${h.code})：${h.shares ?? 0}股`,
            )
            .join('\n')
        : '（当前无持仓）';

    const userPrompt = [
      `当前日期：${input.today}`,
      `当前现金及货基：${input.cashBalance !== undefined ? `¥${input.cashBalance}` : '未填'}`,
      `当前持仓清单：\n${holdingsSummary}`,
      `用户调仓描述：\n${input.rawText}`,
    ].join('\n\n');

    const response = await client.chat.completions.create(
      {
        model,
        temperature: 0.1,
        messages: [
          { role: 'system', content: systemPrompt },
          { role: 'user', content: userPrompt },
        ],
        response_format: { type: 'json_object' },
      },
      input.signal ? { signal: input.signal } : undefined,
    );

    const content = response.choices[0]?.message?.content?.trim() ?? '';
    const parsedObj = parseJsonObject(content);
    const parsed = parseTradeResponseSchema.safeParse(parsedObj);
    if (!parsed.success) {
      throw new Error('AI 未返回合法的交易解析 JSON');
    }

    const warnings = parsed.data.warnings
      .map((w) => w.trim())
      .filter(Boolean)
      .slice(0, 10);

    const trades: ParsedTradeDraftItem[] = [];
    for (const row of parsed.data.trades.slice(0, 20)) {
      const action = row.action
        .trim()
        .toLowerCase() as CustomTaskPortfolioTradeAction;
      if (!VALID_TRADE_ACTIONS.has(action)) continue;

      const code =
        row.code !== undefined
          ? String(row.code).trim() || undefined
          : undefined;
      const exchange = coerceExchange(row.exchange);
      const name =
        typeof row.name === 'string' && row.name.trim()
          ? row.name.trim().slice(0, 32)
          : undefined;
      const shares = coercePositiveOrZeroNumber(row.shares);
      const rawPrice = coercePositiveOrZeroNumber(row.price);
      const price =
        rawPrice !== undefined && rawPrice > 0 ? rawPrice : undefined;
      const amount = coercePositiveOrZeroNumber(row.amount);
      const dateStr =
        typeof row.date === 'string' &&
        /^\d{4}-\d{2}-\d{2}$/.test(row.date.trim())
          ? row.date.trim()
          : input.today;
      const note =
        typeof row.note === 'string' && row.note.trim()
          ? row.note.trim().slice(0, 120)
          : undefined;

      trades.push({
        action,
        ...(code ? { code } : {}),
        ...(exchange ? { exchange } : {}),
        ...(name ? { name } : {}),
        ...(shares !== undefined ? { shares } : {}),
        ...(price !== undefined ? { price } : {}),
        ...(amount !== undefined ? { amount } : {}),
        date: dateStr,
        ...(note ? { note } : {}),
      });
    }

    return { trades, warnings, usedModel: model };
  }
}

function extractFallbackSummary(markdown: string): string {
  return markdown
    .replace(/^#+\s*/gm, '')
    .replace(/[*_`>|[\]]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 260);
}

function dedupeQueries(raw: string[], maxCount: number): string[] {
  const result: string[] = [];
  const seen = new Set<string>();
  for (const entry of raw) {
    const cleaned = entry.trim().slice(0, 200);
    if (!cleaned) continue;
    const key = cleaned.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    result.push(cleaned);
    if (result.length >= maxCount) break;
  }
  return result;
}

/**
 * 按搜索词分组后轮询抽取结果，确保多持仓 / 多查询场景下每条查询词
 * 都有高相关结果进入最终报告 Prompt，避免被前几条查询挤占配额。
 */
export function selectBalancedSearchResults(
  results: readonly CustomTaskSearchCandidate[],
  limit: number,
): CustomTaskSearchCandidate[] {
  if (results.length <= limit) return [...results];
  const buckets = new Map<string, CustomTaskSearchCandidate[]>();
  for (const item of results) {
    const key = item.query;
    const bucket = buckets.get(key);
    if (bucket) {
      bucket.push(item);
    } else {
      buckets.set(key, [item]);
    }
  }

  const orderedBuckets = [...buckets.values()];
  const selected: CustomTaskSearchCandidate[] = [];
  let round = 0;
  while (selected.length < limit) {
    let addedInRound = false;
    for (const bucket of orderedBuckets) {
      if (round < bucket.length) {
        selected.push(bucket[round]);
        addedInRound = true;
        if (selected.length >= limit) break;
      }
    }
    if (!addedInRound) break;
    round += 1;
  }
  return selected;
}
