import {
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
  Optional,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectConnection } from '@nestjs/mongoose';
import { Connection, ConnectionStates } from 'mongoose';
import {
  type AdminModeValue,
  parseWorkflowsOfficialSources,
  validateOfficialSourcePolicyName,
  validateOfficialSourcePrefixes,
} from '../config/validation.schema';
import { WorkflowOfficialSourceRepository } from '../database/repositories/workflow-official-source.repository';
import { RuntimeSettingsService } from '../runtime-settings/runtime-settings.service';

const OFFICIAL_SOURCES_REFRESH_INTERVAL_MS = 15_000;

export interface WorkflowRuntimeModelSnapshot {
  apiKey: string;
  baseUrl: string;
  model: string;
  timeoutMs: number;
}

export interface ManagedOfficialSourceRecord {
  prefixes: string[];
  description: string;
  updatedAt: Date;
  updatedBy: string;
}

@Injectable()
export class WorkflowsConfigService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(WorkflowsConfigService.name);
  private readonly envOfficialSourcesMap: Record<string, string[]>;
  private managedOfficialSourcesMap: Record<
    string,
    ManagedOfficialSourceRecord
  > = Object.create(null) as Record<string, ManagedOfficialSourceRecord>;
  private refreshTimer: NodeJS.Timeout | null = null;
  private refreshing: Promise<void> | null = null;
  private readonly onConnectionRestored = (): void => {
    void this.refreshOfficialSources();
  };

  constructor(
    private readonly configService: ConfigService,
    private readonly runtimeSettings: RuntimeSettingsService,
    @Optional()
    private readonly officialSourceRepo?: WorkflowOfficialSourceRepository,
    @Optional() @InjectConnection() private readonly connection?: Connection,
  ) {
    this.envOfficialSourcesMap = parseWorkflowsOfficialSources(
      this.configService.getOrThrow<string>('WORKFLOWS_OFFICIAL_SOURCES'),
    );
  }

  onModuleInit(): void {
    if (!this.active || !this.officialSourceRepo) return;
    this.connection?.on('connected', this.onConnectionRestored);
    void this.refreshOfficialSources();
    this.refreshTimer = setInterval(() => {
      void this.refreshOfficialSources();
    }, OFFICIAL_SOURCES_REFRESH_INTERVAL_MS);
    this.refreshTimer.unref();
  }

  onModuleDestroy(): void {
    if (this.refreshTimer) {
      clearInterval(this.refreshTimer);
      this.refreshTimer = null;
    }
    this.connection?.off('connected', this.onConnectionRestored);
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

  async refreshOfficialSources(): Promise<void> {
    if (!this.active || !this.officialSourceRepo) return;
    if (
      this.connection &&
      this.connection.readyState !== ConnectionStates.connected
    ) {
      return;
    }
    if (this.refreshing) return this.refreshing;

    const task = this.loadOfficialSources().finally(() => {
      this.refreshing = null;
    });
    this.refreshing = task;
    return task;
  }

  private async loadOfficialSources(): Promise<void> {
    if (!this.officialSourceRepo) return;
    try {
      const docs = await this.officialSourceRepo.findAll();
      const nextMap: Record<string, ManagedOfficialSourceRecord> =
        Object.create(null) as Record<string, ManagedOfficialSourceRecord>;

      for (const doc of docs) {
        const policyCheck = validateOfficialSourcePolicyName(doc._id);
        if (!policyCheck.ok) {
          this.logger.warn(
            `跳过不合法的官网白名单策略名称 "${String(doc._id)}": ${policyCheck.message}`,
          );
          continue;
        }
        const prefixCheck = validateOfficialSourcePrefixes(doc.prefixes);
        if (!prefixCheck.ok) {
          this.logger.warn(
            `跳过不合法的官网白名单策略 "${policyCheck.policy}": ${prefixCheck.message}`,
          );
          continue;
        }
        nextMap[policyCheck.policy] = {
          prefixes: prefixCheck.prefixes,
          description:
            typeof doc.description === 'string' ? doc.description : '',
          updatedAt:
            doc.updatedAt instanceof Date
              ? doc.updatedAt
              : new Date(doc.updatedAt ?? Date.now()),
          updatedBy:
            typeof doc.updatedBy === 'string' && doc.updatedBy
              ? doc.updatedBy
              : 'admin',
        };
      }

      this.managedOfficialSourcesMap = nextMap;
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error);
      this.logger.warn(`刷新官网白名单策略失败，保留当前内存缓存：${reason}`);
    }
  }

  get officialSources(): Record<string, string[]> {
    const copy: Record<string, string[]> = {};
    for (const [policy, prefixes] of Object.entries(
      this.envOfficialSourcesMap,
    )) {
      copy[policy] = [...prefixes];
    }
    for (const [policy, entry] of Object.entries(
      this.managedOfficialSourcesMap,
    )) {
      copy[policy] = [...entry.prefixes];
    }
    return copy;
  }

  getOfficialPrefixes(policy: string): string[] {
    if (
      Object.prototype.hasOwnProperty.call(
        this.managedOfficialSourcesMap,
        policy,
      )
    ) {
      return [...this.managedOfficialSourcesMap[policy].prefixes];
    }
    if (
      Object.prototype.hasOwnProperty.call(this.envOfficialSourcesMap, policy)
    ) {
      return [...this.envOfficialSourcesMap[policy]];
    }
    return [];
  }

  getEnvOfficialSources(): Record<string, string[]> {
    const copy: Record<string, string[]> = {};
    for (const [policy, prefixes] of Object.entries(
      this.envOfficialSourcesMap,
    )) {
      copy[policy] = [...prefixes];
    }
    return copy;
  }

  getManagedOfficialSources(): Record<string, ManagedOfficialSourceRecord> {
    const copy: Record<string, ManagedOfficialSourceRecord> = {};
    for (const [policy, entry] of Object.entries(
      this.managedOfficialSourcesMap,
    )) {
      copy[policy] = {
        ...entry,
        prefixes: [...entry.prefixes],
      };
    }
    return copy;
  }

  get openaiConfigured(): boolean {
    if (this.runtimeSettings.isReady()) {
      const overrides = this.runtimeSettings.getCurrentOverrides();
      if (Object.prototype.hasOwnProperty.call(overrides, 'OPENAI_API_KEY')) {
        return Boolean(overrides.OPENAI_API_KEY?.trim());
      }
    }
    return Boolean(
      this.configService.getOrThrow<string>('OPENAI_API_KEY').trim(),
    );
  }

  /**
   * 入口处一次性捕获本次运行的模型配置快照，并用 RuntimeSettingsService 校验
   * OPENAI_API_BASE_URL 与启动配置同源。
   */
  captureModelSnapshot(): WorkflowRuntimeModelSnapshot {
    const apiKey = this.runtimeSettings.get('OPENAI_API_KEY');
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
