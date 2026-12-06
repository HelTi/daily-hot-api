import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  type AdminModeValue,
  parseWorkflowsOfficialSources,
} from '../config/validation.schema';
import { RuntimeSettingsService } from '../runtime-settings/runtime-settings.service';

export interface WorkflowRuntimeModelSnapshot {
  apiKey: string;
  baseUrl: string;
  model: string;
  timeoutMs: number;
}

@Injectable()
export class WorkflowsConfigService {
  private readonly officialSourcesMap: Record<string, string[]>;

  constructor(
    private readonly configService: ConfigService,
    private readonly runtimeSettings: RuntimeSettingsService,
  ) {
    this.officialSourcesMap = parseWorkflowsOfficialSources(
      this.configService.getOrThrow<string>('WORKFLOWS_OFFICIAL_SOURCES'),
    );
  }

  get enabledFlag(): boolean {
    return this.configService.getOrThrow<boolean>('WORKFLOWS_ENABLED');
  }

  get adminMode(): AdminModeValue {
    return this.configService.getOrThrow<AdminModeValue>('ADMIN_MODE');
  }

  /**
   * 工作流仅在 WORKFLOWS_ENABLED=true 且 ADMIN_MODE 为 read 或 manage 时真正生效。
   * ADMIN_MODE=off 时跳过索引、调度与公开接口。
   */
  get active(): boolean {
    return this.enabledFlag && this.adminMode !== 'off';
  }

  get manageEnabled(): boolean {
    return this.enabledFlag && this.adminMode === 'manage';
  }

  isRuntimeReady(): boolean {
    return this.runtimeSettings.isReady();
  }

  get officialSources(): Record<string, string[]> {
    const copy: Record<string, string[]> = {};
    for (const [policy, prefixes] of Object.entries(this.officialSourcesMap)) {
      copy[policy] = [...prefixes];
    }
    return copy;
  }

  getOfficialPrefixes(policy: string): string[] {
    return [...(this.officialSourcesMap[policy] ?? [])];
  }

  get openaiConfigured(): boolean {
    return Boolean(this.configService.getOrThrow<string>('OPENAI_API_KEY'));
  }

  /**
   * 入口处一次性捕获本次运行的模型配置快照，并用 RuntimeSettingsService 校验
   * OPENAI_API_BASE_URL 与启动配置同源。
   */
  captureModelSnapshot(): WorkflowRuntimeModelSnapshot {
    const apiKey = this.configService.getOrThrow<string>('OPENAI_API_KEY');
    const rawBaseUrl = this.runtimeSettings.get('OPENAI_API_BASE_URL');
    const baseUrl = this.runtimeSettings.resolveOpenAiBaseUrl(rawBaseUrl);
    const model = this.runtimeSettings.get('AI_MODEL');
    const timeoutMs = this.configService.getOrThrow<number>('AI_TIMEOUT_MS');

    return {
      apiKey,
      baseUrl,
      model,
      timeoutMs,
    };
  }
}
