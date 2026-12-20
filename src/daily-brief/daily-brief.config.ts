import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { RuntimeSettingsService } from '../runtime-settings/runtime-settings.service';
import { SearchProviderName } from './interfaces/search-provider.interface';

/**
 * 一次生成运行期间使用的只读参数快照。
 *
 * 生成中途管理员保存配置不能改变正在跑的这次：候选条数、主题上限和模型
 * 都在入口读一次，随后显式传进候选抽取、模型调用与结果落库，保证同一次
 * 运行里「记录的模型」与「实际请求的模型」一致。
 */
export interface DailyBriefRuntimeParams {
  sources: string[];
  topItemsPerSource: number;
  maxTopics: number;
  aiModel: string;
  openaiBaseUrl: string;
  openaiApiKey: string;
  aiMaxRetries: number;
}

/**
 * 每日简报模块读取配置的统一入口。
 *
 * 默认值只存在于 `src/config/configuration.ts` 和 `src/config/validation.schema.ts`，
 * 这里一律用 `getOrThrow` 取值，不再在调用点重复写一遍默认值——
 * 之前同一个默认值散落在 service / scheduler / clients 里，改一处漏一处。
 *
 * `getOrThrow` 只在值为 `undefined` 时抛错，`false` 和 `0` 都能正常返回。
 */
@Injectable()
export class DailyBriefConfigService {
  constructor(
    private readonly configService: ConfigService,
    private readonly runtimeSettings: RuntimeSettingsService,
  ) {}

  /**
   * 捕获本次生成使用的运行时参数。
   *
   * 快照未就绪（读写模式首次向主库读取成功之前）时 `get()` 会抛 503，
   * 这就是任务入口的「配置未就绪则不开始」检查。
   */
  captureRuntimeParams(): DailyBriefRuntimeParams {
    return {
      sources: [...this.runtimeSettings.get('BRIEF_SOURCES')],
      topItemsPerSource: this.runtimeSettings.get('BRIEF_TOP_ITEMS_PER_SOURCE'),
      maxTopics: this.runtimeSettings.get('BRIEF_MAX_TOPICS'),
      aiModel: this.runtimeSettings.get('AI_MODEL'),
      openaiBaseUrl: this.runtimeSettings.get('OPENAI_API_BASE_URL'),
      openaiApiKey: this.runtimeSettings.get('OPENAI_API_KEY'),
      aiMaxRetries: this.runtimeSettings.get('AI_MAX_RETRIES'),
    };
  }

  /** 调度器在任务入口用：未就绪时跳过本次，而不是在未知配置下开跑。 */
  isRuntimeReady(): boolean {
    return this.runtimeSettings.isReady();
  }

  get enabled(): boolean {
    return this.configService.getOrThrow<boolean>('BRIEF_ENABLED');
  }

  get cronExpression(): string {
    return this.configService.getOrThrow<string>('BRIEF_CRON_EXPRESSION');
  }

  get timezone(): string {
    return this.configService.getOrThrow<string>('BRIEF_TIMEZONE');
  }

  /** 生效的来源列表：启动值是逗号串，后台覆盖是数组，边界统一成数组。 */
  get sources(): string[] {
    return this.runtimeSettings.get('BRIEF_SOURCES');
  }

  get lookbackHours(): number {
    return this.configService.getOrThrow<number>('BRIEF_LOOKBACK_HOURS');
  }

  get topItemsPerSource(): number {
    return this.runtimeSettings.get('BRIEF_TOP_ITEMS_PER_SOURCE');
  }

  get maxTopics(): number {
    return this.runtimeSettings.get('BRIEF_MAX_TOPICS');
  }

  get stockRankingCacheTtl(): number {
    return this.configService.getOrThrow<number>(
      'BRIEF_STOCK_RANKING_CACHE_TTL',
    );
  }

  get generatingTimeoutMinutes(): number {
    return this.configService.getOrThrow<number>(
      'BRIEF_GENERATING_TIMEOUT_MINUTES',
    );
  }

  get sourceConcurrency(): number {
    return this.configService.getOrThrow<number>('BRIEF_SOURCE_CONCURRENCY');
  }

  get searchConcurrency(): number {
    return this.configService.getOrThrow<number>('BRIEF_SEARCH_CONCURRENCY');
  }

  /** 优先级从左到右；空列表表示关闭搜索增强。 */
  get searchProviders(): SearchProviderName[] {
    return this.configService
      .getOrThrow<string>('BRIEF_SEARCH_PROVIDERS')
      .split(',')
      .map((name) => name.trim())
      .filter(Boolean) as SearchProviderName[];
  }

  get aiModel(): string {
    return this.runtimeSettings.get('AI_MODEL');
  }

  get aiTimeoutMs(): number {
    return this.configService.getOrThrow<number>('AI_TIMEOUT_MS');
  }

  get aiMaxRetries(): number {
    return this.runtimeSettings.get('AI_MAX_RETRIES');
  }

  get openaiApiKey(): string {
    return this.runtimeSettings.get('OPENAI_API_KEY');
  }

  resolveOpenAiBaseUrl(value: string): string {
    return this.runtimeSettings.resolveOpenAiBaseUrl(value);
  }

  get tavilyApiKey(): string {
    return this.configService.getOrThrow<string>('TAVILY_API_KEY');
  }

  get tavilyConfigured(): boolean {
    return Boolean(this.tavilyApiKey);
  }

  get tavilyMaxResults(): number {
    return this.configService.getOrThrow<number>('TAVILY_MAX_RESULTS');
  }

  get tavilyTimeoutMs(): number {
    return this.configService.getOrThrow<number>('TAVILY_TIMEOUT_MS');
  }

  get deepseekSearchApiKey(): string {
    return this.configService.getOrThrow<string>('DEEPSEEK_SEARCH_API_KEY');
  }

  get deepseekSearchConfigured(): boolean {
    return Boolean(this.deepseekSearchApiKey);
  }

  get deepseekSearchMaxResults(): number {
    return this.configService.getOrThrow<number>('DEEPSEEK_SEARCH_MAX_RESULTS');
  }

  get deepseekSearchTimeoutMs(): number {
    return this.configService.getOrThrow<number>('DEEPSEEK_SEARCH_TIMEOUT_MS');
  }
}
