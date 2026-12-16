import { Injectable, Logger } from '@nestjs/common';
import OpenAI from 'openai';
import { z } from 'zod';
import { fetchOpenAi } from '../daily-brief/clients/openai-fetch';
import { DailyBriefConfigService } from '../daily-brief/daily-brief.config';
import { RuntimeSettingsService } from '../runtime-settings/runtime-settings.service';
import type { CustomTaskPreviousSummaryRef } from './custom-tasks.types';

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
const MAX_SEARCH_RESULTS_IN_PROMPT = 25;
const MAX_REPORT_ATTEMPTS = 2;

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
        `当前持仓 A 股标的（请优先覆盖当日明显异动或核心持仓的公告与新闻检索）：\n${input.portfolioSymbolsSummary}`,
      );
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

    const searchSlice = input.searchResults.slice(
      0,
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
