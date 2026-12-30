import { Injectable, Logger } from '@nestjs/common';
import OpenAI from 'openai';
import { z } from 'zod';
import { fetchOpenAi } from '../daily-brief/clients/openai-fetch';
import { MonitorsConfigService } from './monitors.config';
import type {
  AdminMonitorAiAssistResponse,
  AdminMonitorCapabilitiesResponse,
  MonitorEvaluationSnapshot,
  MonitorItemSnapshot,
  MonitorNotificationChannel,
  MonitorRuleConfig,
  MonitorSearchProvider,
  MonitorWebCitation,
} from './monitors.types';
import { monitorRuleConfigSchema } from './monitors.validation';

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

const aiAssistRawDraftSchema = z.object({
  name: z.string().catch(''),
  description: z.string().catch(''),
  rationale: z.string().catch(''),
  sources: z
    .object({
      xPosts: z
        .object({
          enabled: z.boolean().catch(false),
          scope: z.enum(['all', 'selected']).catch('all'),
          accountIds: z.array(z.string()).catch([]),
          postType: z.enum(['all', 'original', 'quote']).catch('all'),
          includeQuoteContext: z.boolean().catch(true),
        })
        .catch({
          enabled: false,
          scope: 'all',
          accountIds: [],
          postType: 'all',
          includeQuoteContext: true,
        }),
      hotItems: z
        .object({
          enabled: z.boolean().catch(false),
          sources: z.array(z.string()).catch([]),
        })
        .catch({
          enabled: false,
          sources: [],
        }),
    })
    .catch({
      xPosts: {
        enabled: false,
        scope: 'all',
        accountIds: [],
        postType: 'all',
        includeQuoteContext: true,
      },
      hotItems: {
        enabled: false,
        sources: [],
      },
    }),
  filter: z
    .object({
      includeKeywords: z.array(z.string()).catch([]),
      excludeKeywords: z.array(z.string()).catch([]),
      maxAgeMinutes: z.number().finite().catch(360),
    })
    .catch({
      includeKeywords: [],
      excludeKeywords: [],
      maxAgeMinutes: 360,
    }),
  ai: z
    .object({
      condition: z.string().catch(''),
      minConfidence: z.enum(['high', 'medium']).catch('high'),
      webSearch: z
        .object({
          enabled: z.boolean().catch(true),
          providers: z.array(z.string()).catch([]),
          maxResults: z.number().finite().catch(5),
          focusPrompt: z.string().catch(''),
        })
        .catch({
          enabled: true,
          providers: [],
          maxResults: 5,
          focusPrompt: '',
        }),
    })
    .catch({
      condition: '',
      minConfidence: 'high',
      webSearch: {
        enabled: true,
        providers: [],
        maxResults: 5,
        focusPrompt: '',
      },
    }),
  delivery: z
    .object({
      mode: z.enum(['batch', 'immediate', 'record_only']).catch('batch'),
      batchWindowMinutes: z.number().finite().catch(15),
      batchMaxItems: z.number().finite().catch(10),
      channels: z.array(z.string()).catch([]),
      quietHoursMode: z.enum(['global', 'custom', 'off']).catch('global'),
      quietAction: z
        .enum(['defer_digest', 'record_only'])
        .catch('defer_digest'),
      bypassHighUrgency: z.boolean().catch(false),
      dailyEvalLimit: z.number().finite().optional().catch(undefined),
      dailyPushLimit: z.number().finite().catch(20),
    })
    .catch({
      mode: 'batch',
      batchWindowMinutes: 15,
      batchMaxItems: 10,
      channels: [],
      quietHoursMode: 'global',
      quietAction: 'defer_digest',
      bypassHighUrgency: false,
      dailyEvalLimit: undefined,
      dailyPushLimit: 20,
    }),
});

const CHANNEL_LABELS: Record<MonitorNotificationChannel, string> = {
  email: '邮箱',
  feishu: '飞书',
  dingtalk: '钉钉',
  telegram: 'Telegram',
  webhook: 'Webhook',
};

const CHANNEL_ORDER: readonly MonitorNotificationChannel[] = [
  'email',
  'feishu',
  'dingtalk',
  'telegram',
  'webhook',
];

const DEFAULT_FALLBACK_HOT_SOURCES = ['cls', 'jin10', '36kr', 'weibo', 'zhihu'];

function clampInt(
  value: number | undefined,
  min: number,
  max: number,
  fallback: number,
): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback;
  return Math.min(max, Math.max(min, Math.round(value)));
}

function normalizeKeywords(items: string[]): string[] {
  return [
    ...new Set(
      items
        .map((item) => item.trim().slice(0, 60))
        .filter((item) => item.length > 0),
    ),
  ].slice(0, 50);
}

export type MonitorAiAssistCapabilities = Pick<
  AdminMonitorCapabilitiesResponse,
  'hotSources' | 'xAccounts' | 'channels' | 'searchProviders'
>;

export function normalizeAiRuleDraft(input: {
  raw: unknown;
  prompt: string;
  capabilities: MonitorAiAssistCapabilities;
}): { config: MonitorRuleConfig; rationale: string; warnings: string[] } {
  const parsed = aiAssistRawDraftSchema.parse(input.raw ?? {});
  const warnings: string[] = [];

  const validHotNames = new Set(
    input.capabilities.hotSources.map((s) => s.name),
  );
  const rawHotSources = [
    ...new Set(
      parsed.sources.hotItems.sources.map((s) => s.trim()).filter(Boolean),
    ),
  ];
  const filteredHotSources = rawHotSources.filter((name) =>
    validHotNames.has(name),
  );
  const droppedHotSources = rawHotSources.filter(
    (name) => !validHotNames.has(name),
  );
  if (droppedHotSources.length > 0) {
    warnings.push(
      `已剔除当前实例不存在的热榜源：${droppedHotSources.slice(0, 5).join('、')}`,
    );
  }

  let hotEnabled =
    parsed.sources.hotItems.enabled && filteredHotSources.length > 0;
  let hotSources = hotEnabled ? filteredHotSources : [];

  const validXAccountIds = new Set(
    input.capabilities.xAccounts.map((a) => a.id),
  );
  const rawAccountIds = [
    ...new Set(
      parsed.sources.xPosts.accountIds.map((id) => id.trim()).filter(Boolean),
    ),
  ];
  const filteredAccountIds = rawAccountIds.filter((id) =>
    validXAccountIds.has(id),
  );

  let xEnabled = parsed.sources.xPosts.enabled;
  let xScope = parsed.sources.xPosts.scope;
  let xAccountIds = filteredAccountIds;

  if (xEnabled && input.capabilities.xAccounts.length === 0) {
    if (hotEnabled) {
      xEnabled = false;
      xAccountIds = [];
      warnings.push(
        '当前还没有已监控的 X 账号，已先关闭 X 帖子源并保留热榜源（可在「X 帖子」添加账号后再开启）。',
      );
    } else {
      xEnabled = true;
      xScope = 'all';
      xAccountIds = [];
      warnings.push(
        '当前还没有已监控的 X 账号，保存前请先前往「X 帖子 → 监控配置」添加账号，或改选热榜来源。',
      );
    }
  } else if (xEnabled && xScope === 'selected' && xAccountIds.length === 0) {
    xScope = 'all';
    warnings.push(
      '未能匹配到你指定的 X 账号，已先改为监听「全部已监控账号」，请按需调整。',
    );
  }

  if (!xEnabled && !hotEnabled) {
    const preferred = DEFAULT_FALLBACK_HOT_SOURCES.filter((name) =>
      validHotNames.has(name),
    ).slice(0, 3);
    const fallbackHot =
      preferred.length > 0
        ? preferred
        : input.capabilities.hotSources.slice(0, 3).map((s) => s.name);
    if (fallbackHot.length > 0) {
      hotEnabled = true;
      hotSources = fallbackHot;
      warnings.push(
        '未识别出有效监控来源，已为你默认选取常用热榜/快讯源，请按需增删。',
      );
    } else {
      xEnabled = true;
      xScope = 'all';
      xAccountIds = [];
      warnings.push(
        '当前实例暂无可用热榜源，已回退为监听「全部已监控 X 账号」。',
      );
    }
  }

  const configuredChannels = CHANNEL_ORDER.filter(
    (ch) => input.capabilities.channels[ch],
  );
  const validChannelSet = new Set<string>(CHANNEL_ORDER);
  const requestedChannels = [
    ...new Set(
      parsed.delivery.channels
        .map((ch) => ch.trim().toLowerCase())
        .filter((ch): ch is MonitorNotificationChannel =>
          validChannelSet.has(ch),
        ),
    ),
  ];

  let finalChannels: MonitorNotificationChannel[];
  if (configuredChannels.length > 0) {
    const usableRequested = requestedChannels.filter(
      (ch) => input.capabilities.channels[ch],
    );
    const skippedUnconfigured = requestedChannels.filter(
      (ch) => !input.capabilities.channels[ch],
    );
    if (usableRequested.length > 0) {
      finalChannels = usableRequested;
      if (skippedUnconfigured.length > 0) {
        warnings.push(
          `你提到的「${skippedUnconfigured.map((ch) => CHANNEL_LABELS[ch]).join('、')}」尚未配置，已先保留已配置的「${finalChannels.map((ch) => CHANNEL_LABELS[ch]).join('、')}」。`,
        );
      }
    } else {
      const preferredChannel = configuredChannels.includes('email')
        ? 'email'
        : configuredChannels[0];
      finalChannels = [preferredChannel];
      if (skippedUnconfigured.length > 0) {
        warnings.push(
          `你提到的「${skippedUnconfigured.map((ch) => CHANNEL_LABELS[ch]).join('、')}」尚未配置，已先选用已配置的「${CHANNEL_LABELS[preferredChannel]}」。`,
        );
      }
    }
  } else {
    finalChannels =
      requestedChannels.length > 0 ? requestedChannels : ['email'];
    warnings.push(
      '当前尚未配置任何通知渠道，可先使用「仅记录观察」模式，或前往「运行时配置 → 消息通知」配置后再发送。',
    );
  }

  const configuredSearchProviders = (['tavily', 'deepseek'] as const).filter(
    (p) => input.capabilities.searchProviders[p],
  );
  const rawProviders = parsed.ai.webSearch.providers.filter(
    (p): p is MonitorSearchProvider => p === 'tavily' || p === 'deepseek',
  );
  const usableProviders =
    configuredSearchProviders.length > 0
      ? rawProviders.filter((p) => configuredSearchProviders.includes(p))
      : rawProviders;
  const searchProviders: MonitorSearchProvider[] =
    usableProviders.length > 0
      ? [...new Set(usableProviders)]
      : configuredSearchProviders.length > 0
        ? [...configuredSearchProviders]
        : ['tavily', 'deepseek'];

  if (parsed.ai.webSearch.enabled && configuredSearchProviders.length === 0) {
    warnings.push(
      '当前未配置 Tavily / DeepSeek 搜索密钥，命中时会自动降级为纯 AI 摘要推送。',
    );
  }

  const cleanPrompt = input.prompt.trim();
  const rawCondition = parsed.ai.condition.trim().slice(0, 2000);
  const condition =
    rawCondition.length >= 4
      ? rawCondition
      : `当内容与以下需求实质相关时触发：${cleanPrompt.slice(0, 400)}；忽略广告、玩梗、寒暄或无关提及。`;

  const candidate: MonitorRuleConfig = {
    name: parsed.name.trim().slice(0, 80) || 'AI 生成监控规则',
    description: parsed.description.trim().slice(0, 300),
    enabled: true,
    sources: {
      xPosts: {
        enabled: xEnabled,
        scope: xScope,
        accountIds: xScope === 'selected' ? xAccountIds : [],
        postType: parsed.sources.xPosts.postType,
        includeQuoteContext: parsed.sources.xPosts.includeQuoteContext,
      },
      hotItems: {
        enabled: hotEnabled,
        sources: hotSources,
      },
    },
    filter: {
      includeKeywords: normalizeKeywords(parsed.filter.includeKeywords),
      excludeKeywords: normalizeKeywords(parsed.filter.excludeKeywords),
      maxAgeMinutes: clampInt(parsed.filter.maxAgeMinutes, 10, 10080, 360),
    },
    ai: {
      condition,
      minConfidence: parsed.ai.minConfidence,
      webSearch: {
        enabled: parsed.ai.webSearch.enabled,
        providers: searchProviders,
        maxResults: clampInt(parsed.ai.webSearch.maxResults, 1, 10, 5),
        focusPrompt: parsed.ai.webSearch.focusPrompt.trim().slice(0, 600),
      },
    },
    delivery: {
      mode: parsed.delivery.mode,
      batchWindowMinutes: clampInt(
        parsed.delivery.batchWindowMinutes,
        5,
        120,
        15,
      ),
      batchMaxItems: clampInt(parsed.delivery.batchMaxItems, 1, 30, 10),
      channels: finalChannels,
      emailTo: '',
      quietHoursMode: parsed.delivery.quietHoursMode,
      customQuietHours: {
        enabled: true,
        start: '23:00',
        end: '07:30',
        timezone: 'Asia/Shanghai',
      },
      quietAction: parsed.delivery.quietAction,
      bypassHighUrgency: parsed.delivery.bypassHighUrgency,
      dailyEvalLimit: clampInt(
        parsed.delivery.dailyEvalLimit,
        1,
        5000,
        hotEnabled ? 150 : 100,
      ),
      dailyPushLimit: clampInt(parsed.delivery.dailyPushLimit, 1, 500, 20),
    },
  };

  if (hotEnabled && candidate.filter.includeKeywords.length === 0) {
    warnings.push(
      '当前热榜/快讯未设置包含关键词，建议补充 3–10 个粗筛词以控制 AI 调用成本。',
    );
  }

  const validated = monitorRuleConfigSchema.parse(candidate);
  const rationale =
    parsed.rationale.trim().slice(0, 400) ||
    '已根据你的描述生成监控来源、判定条件与默认推送策略，建议先试跑验证再正式启用。';

  return { config: validated, rationale, warnings };
}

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

  /** 根据用户的一句话自然语言需求生成可微调的监控规则草稿。 */
  async generateRuleDraft(input: {
    prompt: string;
    capabilities: MonitorAiAssistCapabilities;
    signal?: AbortSignal;
  }): Promise<AdminMonitorAiAssistResponse> {
    const { client, model } = this.createClient();

    const hotSourcesText =
      input.capabilities.hotSources.length > 0
        ? input.capabilities.hotSources
            .slice(0, 100)
            .map((s) => `${s.name}: ${s.title}`)
            .join('\n')
        : '（当前无可用热榜源）';

    const xAccountsText =
      input.capabilities.xAccounts.length > 0
        ? input.capabilities.xAccounts
            .slice(0, 100)
            .map(
              (a) =>
                `${a.id} | @${a.username} | ${a.displayName}${a.enabled ? '' : ' [已停用]'}`,
            )
            .join('\n')
        : '（当前无已监控 X 账号）';

    const channelsText = CHANNEL_ORDER.map(
      (ch) =>
        `${ch}(${CHANNEL_LABELS[ch]}): ${input.capabilities.channels[ch] ? '已配置' : '未配置'}`,
    ).join('，');

    const searchText = (['tavily', 'deepseek'] as const)
      .map(
        (p) =>
          `${p}: ${input.capabilities.searchProviders[p] ? '已配置' : '未配置'}`,
      )
      .join('，');

    const systemPrompt = [
      '你是资深的智能内容监控规则配置助手。请根据用户的一句话需求，从给定的真实可用数据源、X 账号和通知渠道中生成一份高质量、低噪音、成本可控的监控规则草稿。',
      '严格要求：',
      '1. 只输出合法 JSON 对象，禁止 Markdown 代码块或任何额外解释文字。',
      '2. 只能使用下方列表里真实存在的 hotItems.sources 英文 name 和 xPosts.accountIds 的 id，严禁编造。',
      '3. 若用户提到某具体人物/公司且列表里有对应 X 账号，优先启用 xPosts(scope="selected")；若无已监控 X 账号则优先选相关热榜/快讯源。',
      '4. 启用 hotItems 时务必在 filter.includeKeywords 中给出 3–10 个高质量粗筛包含词（覆盖中英文常用简称），并视场景给出 1–4 个排除词（如广告、抽奖、直播回放、周报）。',
      '5. ai.condition 必须用清晰的简体中文写明两件事：① 什么实质内容应该触发；② 什么噪音应该忽略。',
      '6. delivery.channels 优先选择状态为「已配置」的渠道；若用户需求明确强调「立即/紧急/突发」，可将 urgency 相关策略设 bypassHighUrgency=true 或 mode="immediate"，默认优先 mode="batch"。',
      '7. JSON 结构：',
      JSON.stringify({
        name: '简短规则名（8-20字）',
        description: '一句备注说明',
        rationale: '2-3句向用户解释为何这样选源、写条件与设推送',
        sources: {
          xPosts: {
            enabled: false,
            scope: 'all',
            accountIds: [],
            postType: 'all',
            includeQuoteContext: true,
          },
          hotItems: {
            enabled: true,
            sources: ['cls', 'jin10'],
          },
        },
        filter: {
          includeKeywords: ['关键词1', '关键词2'],
          excludeKeywords: ['广告'],
          maxAgeMinutes: 360,
        },
        ai: {
          condition: '当内容涉及...时触发；忽略...',
          minConfidence: 'high',
          webSearch: {
            enabled: true,
            providers: ['tavily', 'deepseek'],
            maxResults: 5,
            focusPrompt: '命中后重点补充哪些背景信息',
          },
        },
        delivery: {
          mode: 'batch',
          batchWindowMinutes: 15,
          batchMaxItems: 10,
          channels: ['email'],
          quietHoursMode: 'global',
          quietAction: 'defer_digest',
          bypassHighUrgency: false,
          dailyEvalLimit: 150,
          dailyPushLimit: 20,
        },
      }),
    ].join('\n');

    const userPrompt = [
      `用户需求：\n${input.prompt.trim()}`,
      `可用热榜/快讯源（name: 标题）：\n${hotSourcesText}`,
      `已监控 X 账号（id | @username | 名称）：\n${xAccountsText}`,
      `通知渠道状态：${channelsText}`,
      `联网搜索状态：${searchText}`,
    ].join('\n\n');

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
    const parsedJson = parseMonitorJsonObject(content);
    if (!parsedJson || typeof parsedJson !== 'object') {
      throw new Error('AI 未返回合法的监控规则草稿 JSON');
    }

    const normalized = normalizeAiRuleDraft({
      raw: parsedJson,
      prompt: input.prompt,
      capabilities: input.capabilities,
    });

    return {
      ...normalized,
      usedModel: model,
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
