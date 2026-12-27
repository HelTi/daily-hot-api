import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { AdminModeValue } from '../config/validation.schema';
import { DailyBriefConfigService } from '../daily-brief/daily-brief.config';
import { RuntimeSettingsService } from '../runtime-settings/runtime-settings.service';
import type { MonitorSearchProvider } from './monitors.types';

export interface MonitorRuntimeModelSnapshot {
  apiKey: string;
  baseUrl: string;
  model: string;
  timeoutMs: number;
  maxRetries: number;
}

@Injectable()
export class MonitorsConfigService implements OnModuleInit {
  private readonly logger = new Logger(MonitorsConfigService.name);

  constructor(
    private readonly configService: ConfigService,
    private readonly runtimeSettings: RuntimeSettingsService,
    private readonly dailyBriefConfig: DailyBriefConfigService,
  ) {}

  onModuleInit(): void {
    if (this.enabledFlag && this.adminMode === 'off') {
      this.logger.warn(
        'MONITORS_ENABLED=true 但 ADMIN_MODE=off，智能监控模块已跳过索引、监听与后台调度（请将 ADMIN_MODE 设为 read 或 manage）。',
      );
    }
  }

  /** 后台运行时覆盖优先；未覆盖或未就绪时回退启动配置（默认 false）。 */
  get enabledFlag(): boolean {
    if (this.runtimeSettings.isReady()) {
      const overrides = this.runtimeSettings.getCurrentOverrides();
      if (Object.prototype.hasOwnProperty.call(overrides, 'MONITORS_ENABLED')) {
        return Boolean(overrides.MONITORS_ENABLED);
      }
    }
    return this.configService.getOrThrow<boolean>('MONITORS_ENABLED');
  }

  get adminMode(): AdminModeValue {
    return this.configService.getOrThrow<AdminModeValue>('ADMIN_MODE');
  }

  /** 智能监控后台运行开关：需 MONITORS_ENABLED=true 且 ADMIN_MODE=read|manage。 */
  get active(): boolean {
    return this.enabledFlag && this.adminMode !== 'off';
  }

  /** 管理后台操作入口开关：需 MONITORS_ENABLED=true 且 ADMIN_MODE=manage。 */
  get manageEnabled(): boolean {
    return this.enabledFlag && this.adminMode === 'manage';
  }

  isRuntimeReady(): boolean {
    return this.runtimeSettings.isReady();
  }

  private getSnapshotValues() {
    return this.runtimeSettings.isReady()
      ? this.runtimeSettings.requireSnapshot().values
      : this.runtimeSettings.getBaseline();
  }

  isAiConfigured(): boolean {
    if (!this.runtimeSettings.isReady() && this.adminMode !== 'off') {
      return false;
    }
    return Boolean(this.getSnapshotValues().OPENAI_API_KEY?.trim());
  }

  getAiModel(): string {
    if (!this.runtimeSettings.isReady() && this.adminMode !== 'off') {
      return this.runtimeSettings.getBaseline().AI_MODEL;
    }
    return this.getSnapshotValues().AI_MODEL;
  }

  getRuntimeModelSnapshot(): MonitorRuntimeModelSnapshot {
    const snapshot = this.getSnapshotValues();
    const apiKey = snapshot.OPENAI_API_KEY.trim();
    if (!apiKey) {
      throw new Error('未配置 OPENAI_API_KEY，无法调用 AI 模型');
    }
    const baseUrl = this.dailyBriefConfig.resolveOpenAiBaseUrl(
      snapshot.OPENAI_API_BASE_URL,
    );
    const timeoutMs = this.configService.getOrThrow<number>('AI_TIMEOUT_MS');
    const maxRetries = snapshot.AI_MAX_RETRIES;
    return {
      apiKey,
      baseUrl,
      model: snapshot.AI_MODEL,
      timeoutMs,
      maxRetries,
    };
  }

  getSearchProvidersConfigured(): Record<MonitorSearchProvider, boolean> {
    const tavilyKey = this.configService.get<string>('TAVILY_API_KEY') ?? '';
    const deepseekKey =
      this.configService.get<string>('DEEPSEEK_SEARCH_API_KEY') ?? '';
    return {
      tavily: Boolean(tavilyKey.trim()),
      deepseek: Boolean(deepseekKey.trim()),
    };
  }
}
