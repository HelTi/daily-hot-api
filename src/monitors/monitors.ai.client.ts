import { Injectable, Logger } from '@nestjs/common';
import OpenAI from 'openai';
import { z } from 'zod';
import { fetchOpenAi } from '../daily-brief/clients/openai-fetch';
import { MonitorsConfigService } from './monitors.config';
import type {
  MonitorEvaluationSnapshot,
  MonitorItemSnapshot,
  MonitorRuleConfig,
  MonitorWebCitation,
} from './monitors.types';

const batchEvalResponseSchema = z.object({
  results: z
    .array(
      z.object({
        index: z.number().int().min(0),
        matched: z.boolean(),
        confidence: z.enum(['high', 'medium', 'low']).catch('low'),
        urgency: z.enum(['high', 'normal']).catch('normal'),
        headline: z.string().catch(''),
        summaryZh: z.string().catch(''),
        reason: z.string().catch(''),
        searchQuery: z.string().catch(''),
      }),
    )
    .default([]),
});

const enrichResponseSchema = z.object({
  headline: z.string().catch(''),
  summaryZh: z.string().catch(''),
  contextBullets: z.array(z.string()).catch([]),
  impactNote: z.string().catch(''),
  citationIndexes: z.array(z.number().int().min(0)).catch([]),
});

const overviewResponseSchema = z.object({
  overview: z.string().catch(''),
});

function stripMarkdownFences(raw: string): string {
  const trimmed = raw.trim();
  const match = trimmed.match(/^```(?:json)?\s*([\s\S]*?)\s*```$/i);
  return match ? match[1].trim() : trimmed;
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

export function parseMonitorJsonObject(raw: string): unknown {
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

export function formatItemForPrompt(
  item: MonitorItemSnapshot,
  includeQuoteContext: boolean,
): string {
  const parts: string[] = [
    `来源：${item.sourceLabel}（${item.sourceType === 'x_post' ? 'X 帖子' : '热榜/快讯'}）`,
    `发布时间：${item.publishedAt}`,
  ];
  if (item.title && item.title !== item.text) {
    parts.push(`标题：${item.title.slice(0, 240)}`);
  }
  parts.push(`正文：${(item.text || item.title).slice(0, 1000)}`);
  if (includeQuoteContext && item.quote?.text) {
    parts.push(
      `引用帖 @${item.quote.authorUsername}（${item.quote.authorDisplayName}）：${item.quote.text.slice(0, 600)}`,
    );
  }
  return parts.join('\n');
}

export interface BatchEvaluateResult {
  usedModel: string;
  evaluations: MonitorEvaluationSnapshot[];
}

export interface EnrichHitResult {
  headline: string;
  summaryZh: string;
  contextBullets: string[];
  impactNote: string;
  citations: MonitorWebCitation[];
}

@Injectable()
export class MonitorsAiClient {
  private readonly logger = new Logger(MonitorsAiClient.name);

  constructor(private readonly config: MonitorsConfigService) {}

  protected createClient(): { client: OpenAI; model: string } {
    const snapshot = this.config.getRuntimeModelSnapshot();
    const client = new OpenAI({
      apiKey: snapshot.apiKey,
      baseURL: snapshot.baseUrl,
      timeout: snapshot.timeoutMs,
      maxRetries: snapshot.maxRetries,
      fetch: fetchOpenAi,
    });
    return { client, model: snapshot.model };
  }

  /** Stage 1：批量初筛判定（单批最多 10 条合并为 1 次 LLM 调用）。 */
  async evaluateBatch(input: {
    rule: Pick<MonitorRuleConfig, 'name' | 'sources' | 'ai'>;
    items: MonitorItemSnapshot[];
    signal?: AbortSignal;
  }): Promise<BatchEvaluateResult> {
    if (input.items.length === 0) {
      return { usedModel: this.config.getAiModel(), evaluations: [] };
    }
    const { client, model } = this.createClient();
    const includeQuote = input.rule.sources.xPosts.includeQuoteContext;

    const systemPrompt = [
      '你是精准的内容监控分析器。请严格依据用户设定的监控条件，对每条候选内容逐一判断是否命中。',
      '要求：',
      '1. 输出严格 JSON 对象：{"results": [{"index": 0, "matched": true|false, "confidence": "high"|"medium"|"low", "urgency": "high"|"normal", "headline": "15-30字中文标题", "summaryZh": "中文翻译或核心速览（1-2句）", "reason": "简短说明命中或未命中的理由", "searchQuery": "仅在 matched=true 时给出适合网页搜索补充背景的简洁关键词，否则空字符串"}]}',
      '2. 必须覆盖输入的每一个 index（0 到 N-1），不要遗漏。',
      '3. 若 X 帖子附带「引用帖」，务必结合原帖与引用帖共同判断语境。',
      '4. 仅当内容包含与监控条件实质相关的信息时才判 matched=true；纯表情、玩梗、寒暄或仅字面偶然提及应判 false。',
      '5. urgency 仅在属于重大突发、重要官宣、重大政策或足以引起市场/行业显著波动时设为 "high"。',
      '6. 不要输出任何额外说明文字或 Markdown。',
    ].join('\n');

    const candidateBlocks = input.items
      .map(
        (item, index) =>
          `--- 条目 [${index}] ---\n${formatItemForPrompt(item, includeQuote)}`,
      )
      .join('\n\n');

    const userPrompt = [
      `监控规则名称：${input.rule.name}`,
      `监控触发条件：\n${input.rule.ai.condition}`,
      `待判定条目（共 ${input.items.length} 条）：\n\n${candidateBlocks}`,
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
    const parsedJson = parseMonitorJsonObject(content);
    const parsed = batchEvalResponseSchema.safeParse(parsedJson);
    if (!parsed.success) {
      throw new Error('AI 未返回合法的批量监控判定 JSON');
    }

    const byIndex = new Map(parsed.data.results.map((r) => [r.index, r]));
    const evaluations: MonitorEvaluationSnapshot[] = input.items.map(
      (item, index) => {
        const hit = byIndex.get(index);
        if (!hit) {
          return {
            matched: false,
            confidence: 'low',
            urgency: 'normal',
            headline: (item.title || item.text).slice(0, 40),
            summaryZh: '',
            reason: 'AI 响应未包含该条目结果',
            searchQuery: '',
            usedModel: model,
          };
        }
        return {
          matched: hit.matched,
          confidence: hit.confidence,
          urgency: hit.urgency,
          headline: hit.headline.trim().slice(0, 80),
          summaryZh: hit.summaryZh.trim().slice(0, 400),
          reason: hit.reason.trim().slice(0, 300),
          searchQuery: hit.searchQuery.trim().slice(0, 120),
          usedModel: model,
        };
      },
    );

    return { usedModel: model, evaluations };
  }

  /** Stage 2：结合联网检索证据生成中文速览、背景要点与严格白名单引用的参考链接。 */
  async enrichHitWithContext(input: {
    rule: Pick<MonitorRuleConfig, 'name' | 'sources' | 'ai'>;
    item: MonitorItemSnapshot;
    evaluation: MonitorEvaluationSnapshot;
    searchResults: MonitorWebCitation[];
    signal?: AbortSignal;
  }): Promise<EnrichHitResult> {
    if (input.searchResults.length === 0) {
      return {
        headline: input.evaluation.headline,
        summaryZh: input.evaluation.summaryZh,
        contextBullets: [],
        impactNote: '',
        citations: [],
      };
    }

    const { client, model } = this.createClient();
    const systemPrompt = [
      '你是信息监控与背景研究助手。请仅依据提供的「原内容」与「联网检索证据」做客观整理，严禁编造证据中不存在的事实或链接。',
      '输出严格 JSON 对象：',
      '{"headline": "精准的中文一句话标题", "summaryZh": "原内容的中文翻译或核心速览（2-3句）", "contextBullets": ["背景要点1", "背景要点2", "背景要点3（最多4条，简洁有力）"], "impactNote": "1-2句说明潜在影响或后续关注点", "citationIndexes": [0, 1]}',
      'citationIndexes 只能引用证据列表中的编号。不要输出任何额外文字。',
    ].join('\n');

    const evidenceBlock = input.searchResults
      .map(
        (ev, idx) =>
          `[${idx}] ${ev.title}\n摘要：${ev.snippet}\nURL：${ev.url}`,
      )
      .join('\n\n');

    const userPrompt = [
      `规则名称：${input.rule.name}`,
      `监控条件：${input.rule.ai.condition}`,
      input.rule.ai.webSearch.focusPrompt
        ? `背景补充关注点：${input.rule.ai.webSearch.focusPrompt}`
        : '',
      `原内容：\n${formatItemForPrompt(input.item, input.rule.sources.xPosts.includeQuoteContext)}`,
      `初筛判定：${input.evaluation.reason}`,
      `联网检索证据：\n${evidenceBlock}`,
    ]
      .filter(Boolean)
      .join('\n\n');

    const response = await client.chat.completions.create(
      {
        model,
        temperature: 0.2,
        messages: [
          { role: 'system', content: systemPrompt },
          { role: 'user', content: userPrompt },
        ],
        response_format: { type: 'json_object' },
      },
      input.signal ? { signal: input.signal } : undefined,
    );

    const content = response.choices[0]?.message?.content?.trim() ?? '';
    const parsed = enrichResponseSchema.safeParse(
      parseMonitorJsonObject(content),
    );
    if (!parsed.success) {
      throw new Error('AI 未返回合法的背景补充 JSON');
    }

    const pickedIndexes = [...new Set(parsed.data.citationIndexes)].filter(
      (idx) => idx >= 0 && idx < input.searchResults.length,
    );
    const citations =
      pickedIndexes.length > 0
        ? pickedIndexes.map((idx) => input.searchResults[idx])
        : input.searchResults.slice(0, 3);

    return {
      headline:
        parsed.data.headline.trim().slice(0, 80) || input.evaluation.headline,
      summaryZh:
        parsed.data.summaryZh.trim().slice(0, 500) ||
        input.evaluation.summaryZh,
      contextBullets: parsed.data.contextBullets
        .map((b) => b.trim().slice(0, 220))
        .filter(Boolean)
        .slice(0, 4),
      impactNote: parsed.data.impactNote.trim().slice(0, 300),
      citations,
    };
  }

  /** 多条命中合并邮件的总览概括（失败时优雅降级返回空字符串，绝不阻断发送）。 */
  async summarizeBatchOverview(input: {
    ruleName: string;
    hits: Array<{
      item: MonitorItemSnapshot;
      evaluation: MonitorEvaluationSnapshot;
    }>;
    signal?: AbortSignal;
  }): Promise<string> {
    if (input.hits.length < 2) return '';
    try {
      const { client, model } = this.createClient();
      const list = input.hits
        .slice(0, 15)
        .map(
          (h, idx) =>
            `${idx + 1}. [${h.item.sourceLabel}] ${h.evaluation.headline || h.item.title} — ${h.evaluation.summaryZh || h.item.text.slice(0, 120)}`,
        )
        .join('\n');

      const response = await client.chat.completions.create(
        {
          model,
          temperature: 0.2,
          messages: [
            {
              role: 'system',
              content:
                '请用 2-4 句简体中文概括这批监控命中动态的核心脉络；若多条快讯描述的是同一事件，请合并归纳并指出共同主题。输出严格 JSON：{"overview": "..."}。',
            },
            {
              role: 'user',
              content: `监控规则：${input.ruleName}\n本批命中列表：\n${list}`,
            },
          ],
          response_format: { type: 'json_object' },
        },
        input.signal ? { signal: input.signal } : undefined,
      );

      const content = response.choices[0]?.message?.content?.trim() ?? '';
      const parsed = overviewResponseSchema.safeParse(
        parseMonitorJsonObject(content),
      );
      if (parsed.success && parsed.data.overview.trim()) {
        return parsed.data.overview.trim().slice(0, 500);
      }
      return '';
    } catch (error) {
      this.logger.warn(
        `生成监控合并总览失败，已降级跳过：${error instanceof Error ? error.message : String(error)}`,
      );
      return '';
    }
  }
}
