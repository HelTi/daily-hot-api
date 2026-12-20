import { createHash } from 'crypto';
import {
  BadRequestException,
  Injectable,
  Logger,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import OpenAI from 'openai';
import { z } from 'zod';
import { CacheData, CacheService } from '../../cache/cache.service';
import { DeepseekSearchClient } from '../../daily-brief/clients/deepseek-search.client';
import { fetchOpenAi } from '../../daily-brief/clients/openai-fetch';
import { TavilySearchClient } from '../../daily-brief/clients/tavily-search.client';
import { DailyBriefConfigService } from '../../daily-brief/daily-brief.config';
import { BriefSearchResult } from '../../daily-brief/interfaces/daily-brief.interface';
import {
  SearchProvider,
  SearchProviderName,
} from '../../daily-brief/interfaces/search-provider.interface';
import { HotListsService } from '../../host-lists/hot-lists.service';
import { RouterData } from '../../host-lists/interfaces/router-data.interface';
import { GetListOptions } from '../../host-lists/sources/source.types';
import { RuntimeSettingsService } from '../../runtime-settings/runtime-settings.service';
import type {
  AdminHotListInterpretReference,
  AdminHotListInterpretResponse,
  AdminHotListParamGroup,
  AdminHotListResponse,
  AdminHotListSourcesResponse,
} from '../contracts';
import {
  AdminHotListInterpretDto,
  AdminHotListQueryDto,
} from '../dto/hot-list.dto';

const INTERPRET_CACHE_TTL_SECONDS = 60 * 60 * 6;
const INTERPRET_MAX_ATTEMPTS = 2;
const INTERPRET_MAX_TIMEOUT_MS = 60_000;
const INTERPRET_SEARCH_MAX_RESULTS = 4;

const interpretPayloadSchema = z
  .object({
    summary: z.string().catch(''),
    background: z.string().catch(''),
    keyPoints: z.array(z.string()).catch([]),
    impact: z.string().catch(''),
    tags: z.array(z.string()).catch([]),
  })
  .strip();

type CachedInterpretData = Omit<AdminHotListInterpretResponse, 'fromCache'>;

/**
 * 管理后台实时热点服务。
 *
 * - 平台与榜单查询直接复用 `HotListsService`，始终输出 JSON（不受 `RSS_MODE` 影响）；
 * - 单条热点 AI 解读复用每日简报的模型与搜索客户端，严格校验 `OPENAI_API_BASE_URL`
 *   同源策略并禁止重定向，且不向响应泄露任何密钥或模型地址。
 */
@Injectable()
export class AdminHotListsService {
  private readonly logger = new Logger(AdminHotListsService.name);
  private readonly searchProviders: Record<SearchProviderName, SearchProvider>;
  private readonly inFlightInterpretations = new Map<
    string,
    Promise<CachedInterpretData>
  >();

  constructor(
    private readonly hotListsService: HotListsService,
    private readonly runtimeSettings: RuntimeSettingsService,
    private readonly dailyBriefConfig: DailyBriefConfigService,
    private readonly cacheService: CacheService,
    tavily: TavilySearchClient,
    deepseek: DeepseekSearchClient,
  ) {
    this.searchProviders = { tavily, deepseek };
  }

  /** 返回所有已注册热榜平台及 AI 解读可用性（不泄露密钥或模型地址）。 */
  getSources(): AdminHotListSourcesResponse {
    const snapshot = this.runtimeSettings.requireSnapshot();
    const blockedSet = new Set(snapshot.values.NOT_ALLOWED_REFRESH_SOURCE);
    const sources = this.hotListsService
      .getAllSourcesDetail()
      .map((source) => ({
        ...source,
        refreshBlocked: blockedSet.has(source.name),
      }));

    const searchAvailable = this.dailyBriefConfig.searchProviders.some((name) =>
      this.searchProviders[name]?.isConfigured(),
    );

    return {
      sources,
      aiInterpret: {
        available: Boolean(this.dailyBriefConfig.openaiApiKey),
        model: snapshot.values.AI_MODEL,
        searchAvailable,
      },
    };
  }

  /** 拉取指定来源的实时热点榜单，始终返回 JSON。 */
  async getHotList(
    source: string,
    query: AdminHotListQueryDto,
  ): Promise<AdminHotListResponse> {
    const snapshot = this.runtimeSettings.requireSnapshot();
    if (!this.hotListsService.getAllSources().includes(source)) {
      throw new NotFoundException({
        code: 'not_found',
        message: '未找到指定的热榜来源',
      });
    }

    const refreshBlocked =
      snapshot.values.NOT_ALLOWED_REFRESH_SOURCE.includes(source);
    const effectiveNoCache = refreshBlocked ? false : Boolean(query.noCache);

    const { limit, ...otherParams } = query;
    delete (otherParams as { noCache?: unknown }).noCache;
    const parsedLimit = this.parseLimit(limit);

    const options: GetListOptions = {
      ...(parsedLimit !== undefined ? { limit: parsedLimit } : {}),
      ...otherParams,
    };

    const listData = await this.hotListsService.getHotList(
      source,
      options,
      effectiveNoCache,
    );

    const data =
      parsedLimit !== undefined
        ? listData.data.slice(0, parsedLimit)
        : listData.data;

    const normalizedParams = this.normalizeParams(listData.params);

    return {
      name: listData.name,
      title: listData.title,
      type: listData.type,
      ...(listData.description ? { description: listData.description } : {}),
      ...(listData.link ? { link: listData.link } : {}),
      total: data.length,
      fromCache: Boolean(listData.fromCache),
      refreshBlocked,
      updateTime: this.normalizeUpdateTime(listData.updateTime),
      ...(listData.message ? { message: listData.message } : {}),
      ...(normalizedParams ? { params: normalizedParams } : {}),
      data: data.map((item) => ({
        id: item.id,
        title: item.title,
        ...(item.desc ? { desc: item.desc } : {}),
        ...(item.cover ? { cover: item.cover } : {}),
        ...(item.author ? { author: item.author } : {}),
        ...(item.hot !== undefined ? { hot: item.hot } : {}),
        ...(item.timestamp !== undefined ? { timestamp: item.timestamp } : {}),
        url: item.url,
        ...(item.mobileUrl ? { mobileUrl: item.mobileUrl } : {}),
      })),
    };
  }

  /** 对单条热点执行 AI 解读（支持 6 小时缓存、并发去重与可选搜索增强）。 */
  async interpretItem(
    dto: AdminHotListInterpretDto,
  ): Promise<AdminHotListInterpretResponse> {
    const snapshot = this.runtimeSettings.requireSnapshot();
    const source = dto.source.trim();
    if (!this.hotListsService.getAllSources().includes(source)) {
      throw new BadRequestException({
        code: 'invalid_request',
        message: '不支持的热榜来源',
      });
    }

    const apiKey = this.dailyBriefConfig.openaiApiKey;
    if (!apiKey) {
      throw new ServiceUnavailableException({
        code: 'unavailable',
        message: '未配置 OPENAI_API_KEY，暂无法使用 AI 解读',
      });
    }

    const aiModel = snapshot.values.AI_MODEL;
    const openaiBaseUrl = snapshot.values.OPENAI_API_BASE_URL;
    const aiMaxRetries = snapshot.values.AI_MAX_RETRIES;

    const title = dto.title.trim();
    const url = (dto.url ?? '').trim();
    const cacheKey = this.buildInterpretCacheKey(aiModel, source, title, url);

    if (!dto.forceRefresh) {
      const cached =
        await this.cacheService.get<CacheData<CachedInterpretData>>(cacheKey);
      if (cached?.data && cached.data.summary) {
        return {
          ...cached.data,
          fromCache: true,
        };
      }

      const existing = this.inFlightInterpretations.get(cacheKey);
      if (existing) {
        const result = await existing;
        return { ...result, fromCache: false };
      }
    }

    const task = this.runInterpretation(
      {
        source,
        sourceTitle: this.hotListsService.getSourceTitle(source),
        title,
        desc: dto.desc?.trim(),
        url,
        author: dto.author?.trim(),
        hot: dto.hot?.trim(),
      },
      {
        apiKey,
        model: aiModel,
        baseUrl: openaiBaseUrl,
        maxRetries: aiMaxRetries,
      },
      cacheKey,
    );

    if (!dto.forceRefresh) {
      this.inFlightInterpretations.set(cacheKey, task);
    }

    try {
      const result = await task;
      return { ...result, fromCache: false };
    } finally {
      if (
        !dto.forceRefresh &&
        this.inFlightInterpretations.get(cacheKey) === task
      ) {
        this.inFlightInterpretations.delete(cacheKey);
      }
    }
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

  private async runInterpretation(
    item: {
      source: string;
      sourceTitle: string;
      title: string;
      desc?: string;
      url?: string;
      author?: string;
      hot?: string;
    },
    modelOptions: {
      apiKey: string;
      model: string;
      baseUrl: string;
      maxRetries: number;
    },
    cacheKey: string,
  ): Promise<CachedInterpretData> {
    const baseURL = this.dailyBriefConfig.resolveOpenAiBaseUrl(
      modelOptions.baseUrl,
    );
    const isDeepseek = new URL(baseURL).hostname === 'api.deepseek.com';
    const client = this.createOpenAiClient({
      apiKey: modelOptions.apiKey,
      baseURL,
      timeout: Math.min(
        this.dailyBriefConfig.aiTimeoutMs,
        INTERPRET_MAX_TIMEOUT_MS,
      ),
      maxRetries: modelOptions.maxRetries,
    });

    const { provider: searchProvider, results: searchResults } =
      await this.fetchSearchEvidence(item.title);
    const references = this.toValidReferences(searchResults);

    let parsed: z.infer<typeof interpretPayloadSchema> | null = null;
    let lastError: Error | undefined;

    for (let attempt = 1; attempt <= INTERPRET_MAX_ATTEMPTS; attempt++) {
      try {
        const content = await this.requestInterpretation(
          client,
          modelOptions.model,
          isDeepseek,
          item,
          searchResults,
        );
        if (!content) {
          throw new Error('AI returned empty content');
        }
        const candidate = this.parseInterpretPayload(content);
        if (!candidate.summary.trim()) {
          throw new Error('AI returned interpretation without summary');
        }
        parsed = candidate;
        break;
      } catch (error) {
        lastError = error instanceof Error ? error : new Error(String(error));
        this.logger.warn(
          `Hot item AI interpret rejected (attempt ${attempt}/${INTERPRET_MAX_ATTEMPTS}): ${lastError.message}`,
        );
      }
    }

    if (!parsed) {
      this.logger.error(
        `Hot item AI interpret failed for [${item.source}] ${item.title}: ${lastError?.message ?? 'unknown'}`,
      );
      throw new ServiceUnavailableException({
        code: 'unavailable',
        message: 'AI 解读生成失败，请稍后重试',
      });
    }

    const generatedAt = new Date().toISOString();
    const payload: CachedInterpretData = {
      source: item.source,
      sourceTitle: item.sourceTitle,
      title: item.title,
      summary: parsed.summary.trim(),
      background: parsed.background.trim(),
      keyPoints: parsed.keyPoints
        .map((point) => point.trim())
        .filter(Boolean)
        .slice(0, 6),
      impact: parsed.impact.trim(),
      tags: parsed.tags
        .map((tag) => tag.trim())
        .filter(Boolean)
        .slice(0, 5),
      references,
      model: modelOptions.model,
      searchProvider,
      generatedAt,
    };

    await this.cacheService.set(
      cacheKey,
      { data: payload, updateTime: generatedAt },
      INTERPRET_CACHE_TTL_SECONDS,
    );

    return payload;
  }

  private async requestInterpretation(
    client: OpenAI,
    model: string,
    isDeepseek: boolean,
    item: {
      sourceTitle: string;
      title: string;
      desc?: string;
      url?: string;
      author?: string;
      hot?: string;
    },
    searchResults: BriefSearchResult[],
  ): Promise<string | null> {
    const completion = await client.chat.completions.create({
      model,
      temperature: 0.2,
      response_format: { type: 'json_object' },
      ...(isDeepseek
        ? { thinking: { type: 'disabled' as const }, max_tokens: 2048 }
        : {}),
      messages: [
        {
          role: 'system',
          content: [
            '你是一名中文资讯编辑与热点分析师，负责为管理员快速解读单条实时热点。',
            '要求：',
            '1. 严格基于输入条目与提供的搜索证据进行客观、克制的梳理；未在输入或证据中出现的数据、时间、因果或结论，不得编造或臆测，如信息不足请明确说明。',
            '2. 仅输出合法 JSON 对象，字段结构固定为：',
            '{"summary":"2-3句话高度概括事件核心","background":"1段简明来龙去脉（信息不足时说明仅基于标题与摘要）","keyPoints":["关键事实或看点1","关键事实或看点2"],"impact":"影响面与后续值得关注的动向","tags":["标签1","标签2"]}',
            '3. keyPoints 2-5 条，tags 2-4 个简短中文标签，不要输出 Markdown 或额外解释文字。',
          ].join('\n'),
        },
        {
          role: 'user',
          content: JSON.stringify({
            platform: item.sourceTitle,
            title: item.title,
            ...(item.desc ? { desc: item.desc } : {}),
            ...(item.author ? { author: item.author } : {}),
            ...(item.hot ? { hot: item.hot } : {}),
            ...(item.url ? { url: item.url } : {}),
            ...(searchResults.length > 0
              ? {
                  searchEvidence: searchResults.map((entry) => ({
                    title: entry.title,
                    snippet: entry.content,
                  })),
                }
              : {}),
          }),
        },
      ],
    });

    return completion.choices[0]?.message?.content ?? null;
  }

  private async fetchSearchEvidence(title: string): Promise<{
    provider: SearchProviderName | null;
    results: BriefSearchResult[];
  }> {
    const query = title.trim();
    if (!query) return { provider: null, results: [] };

    for (const name of this.dailyBriefConfig.searchProviders) {
      const provider = this.searchProviders[name];
      if (!provider?.isConfigured()) continue;

      try {
        const results = await provider.search(query, {
          maxResults: INTERPRET_SEARCH_MAX_RESULTS,
        });
        if (results.length > 0) {
          return { provider: name, results };
        }
      } catch (error) {
        const reason = error instanceof Error ? error.message : String(error);
        this.logger.warn(
          `Hot item search enrichment via ${name} failed: ${reason}`,
        );
      }
    }

    return { provider: null, results: [] };
  }

  private toValidReferences(
    results: BriefSearchResult[],
  ): AdminHotListInterpretReference[] {
    const refs: AdminHotListInterpretReference[] = [];
    const seen = new Set<string>();

    for (const entry of results) {
      const safeUrl = this.sanitizeHttpUrl(entry.url);
      if (!safeUrl || seen.has(safeUrl)) continue;
      seen.add(safeUrl);
      refs.push({
        title: (entry.title || safeUrl).trim(),
        url: safeUrl,
      });
      if (refs.length >= INTERPRET_SEARCH_MAX_RESULTS) break;
    }

    return refs;
  }

  private sanitizeHttpUrl(raw: string): string | undefined {
    try {
      const parsed = new URL(raw);
      if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
        return parsed.href;
      }
    } catch {
      return undefined;
    }
    return undefined;
  }

  private parseInterpretPayload(
    content: string,
  ): z.infer<typeof interpretPayloadSchema> {
    const base = this.stripCodeFence(content).trim();
    const candidates = [base, this.extractFirstJsonObject(base)];

    let lastError: Error | undefined;
    for (const candidate of candidates) {
      if (!candidate) continue;
      try {
        const raw: unknown = JSON.parse(candidate);
        const parsed = interpretPayloadSchema.safeParse(raw);
        if (parsed.success) return parsed.data;
        lastError = new Error(parsed.error.message);
      } catch (error) {
        lastError = error instanceof Error ? error : new Error(String(error));
      }
    }

    throw new Error(
      `AI returned invalid JSON: ${lastError?.message ?? 'empty response'}`,
    );
  }

  private stripCodeFence(content: string): string {
    const trimmed = content.trim();
    const fenced = /^```[a-zA-Z]*\s*\n?([\s\S]*?)\n?```\s*$/.exec(trimmed);
    return fenced ? fenced[1].trim() : trimmed;
  }

  private extractFirstJsonObject(content: string): string | null {
    const start = content.indexOf('{');
    if (start < 0) return null;

    let depth = 0;
    let inString = false;
    let escaped = false;
    for (let i = start; i < content.length; i++) {
      const ch = content[i];
      if (inString) {
        if (escaped) {
          escaped = false;
        } else if (ch === '\\') {
          escaped = true;
        } else if (ch === '"') {
          inString = false;
        }
        continue;
      }
      if (ch === '"') {
        inString = true;
      } else if (ch === '{') {
        depth++;
      } else if (ch === '}') {
        depth--;
        if (depth === 0) return content.slice(start, i + 1);
      }
    }
    return null;
  }

  private buildInterpretCacheKey(
    model: string,
    source: string,
    title: string,
    url: string,
  ): string {
    const digest = createHash('sha256')
      .update(`${model}|${source}|${title}|${url}`)
      .digest('hex')
      .slice(0, 32);
    return `admin:hot-interpret:v1:${digest}`;
  }

  private parseLimit(raw?: string): number | undefined {
    if (!raw) return undefined;
    const parsed = Number.parseInt(raw, 10);
    if (!Number.isFinite(parsed) || parsed <= 0) return undefined;
    return Math.min(parsed, 200);
  }

  private normalizeParams(
    rawParams?: RouterData['params'],
  ): Record<string, AdminHotListParamGroup> | undefined {
    if (!rawParams || typeof rawParams !== 'object') return undefined;

    const normalized: Record<string, AdminHotListParamGroup> = {};
    for (const [key, group] of Object.entries(rawParams)) {
      if (!group || typeof group !== 'object') continue;
      const entries = Object.entries(group.type ?? {}).filter(
        ([optKey, optLabel]) => Boolean(optKey) && Boolean(optLabel),
      );
      if (entries.length === 0) continue;
      normalized[key] = {
        name: group.name || key,
        options: Object.fromEntries(entries),
      };
    }

    return Object.keys(normalized).length > 0 ? normalized : undefined;
  }

  private normalizeUpdateTime(raw: unknown): string {
    if (typeof raw === 'number' && Number.isFinite(raw) && raw > 0) {
      const ms = raw < 1e12 ? raw * 1000 : raw;
      const date = new Date(ms);
      if (!Number.isNaN(date.getTime())) return date.toISOString();
    }
    if (typeof raw === 'string' && raw.trim()) {
      const date = new Date(raw.trim());
      if (!Number.isNaN(date.getTime())) return date.toISOString();
    }
    return new Date().toISOString();
  }
}
