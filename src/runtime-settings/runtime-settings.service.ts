import {
  Injectable,
  Logger,
  OnModuleDestroy,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectConnection } from '@nestjs/mongoose';
import { Connection, ConnectionStates } from 'mongoose';
import { AdminModeValue } from '../config/validation.schema';
import {
  RUNTIME_SETTINGS_SCHEMA_VERSION,
  RuntimeSettingsRepository,
  RuntimeSettingsChangeRecord,
  type RuntimeSettingsRecord,
} from '../database/repositories/runtime-settings.repository';
import { AdminSettingField, AdminSettingsResponse } from '../admin/contracts';
import {
  EditableOverride,
  EditableSettingKey,
  EditableSettings,
  SettingOptionsContext,
  buildSettingFields,
  buildSettingGroupView,
  categorySettingOptions,
  mergeSettings,
  normalizeOverrides,
  overridesEqual,
  readBaselineSettings,
  validateOverrides,
} from './settings.registry';

/** 轮询主库版本变化的间隔。 */
const REFRESH_INTERVAL_MS = 15_000;

/** 单次配置读取的时限（含等待连接）。 */
const LOAD_TIMEOUT_MS = 5_000;

const DEFAULT_OPENAI_BASE_URL = 'https://api.openai.com/v1';

export type RuntimeSettingsState =
  'pending' | 'ready' | 'unavailable' | 'incompatible';

export interface RuntimeSettingsSnapshot {
  revision: number;
  overrides: EditableOverride;
  values: EditableSettings;
  /** `baseline` 表示版本 0：数据库没有文档，完全继承启动配置。 */
  origin: 'baseline' | 'database';
  loadedAt: string;
}

interface StoredRuntimeSettings {
  exists: boolean;
  revision: number;
  overrides: EditableOverride;
  restoreGeneration: number;
}

export interface RuntimeSettingsStatus {
  mode: AdminModeValue;
  state: RuntimeSettingsState;
  revision: number;
  lastSuccessAt: string | null;
  lastError: string | null;
}

/** 来源发现的结果，用于列表型字段的可选值。 */
export interface RuntimeSettingsSource {
  name: string;
  title: string;
}

/**
 * 运行时配置快照。
 *
 * 每个进程持有一份**只读**快照：业务代码只读它，永远不直接查库。这样热榜、
 * 缓存、HTTP 与两类简报在请求路径上没有数据库往返，也不会读到半提交状态。
 *
 * 三种部署模式的差别只体现在初始化与轮询：
 *
 * - `off`：不读库、不轮询，快照就是启动值（版本 0）；
 * - `read` / `manage`：启动后读一次 `runtime_settings`，之后每 15 秒比对版本，
 *   变更时整份重新校验后发布。首次成功前业务入口返回 503，Cron 跳过本次。
 *
 * 读取失败**不清空**已有快照：暂时断连时已初始化的业务继续用最后一份验证
 * 通过的配置，恢复连接后主动刷新。
 */
@Injectable()
export class RuntimeSettingsService implements OnModuleDestroy {
  private readonly logger = new Logger(RuntimeSettingsService.name);
  private readonly mode: AdminModeValue;
  private readonly baseline: EditableSettings;
  private readonly sdkOpenAiBaseUrl =
    process.env.OPENAI_BASE_URL?.trim() || DEFAULT_OPENAI_BASE_URL;
  private readonly trustedOpenAiOrigin: string | undefined;

  private optionsContext: SettingOptionsContext | null = null;
  private snapshot: RuntimeSettingsSnapshot | null = null;
  private restoreGeneration = 0;
  private state: RuntimeSettingsState = 'pending';
  private lastSuccessAt: string | null = null;
  private lastError: string | null = null;
  private refreshTimer: NodeJS.Timeout | null = null;
  private refreshing: Promise<void> | null = null;
  private initialized = false;
  private readonly onConnectionRestored = (): void => {
    void this.refresh();
  };

  constructor(
    private readonly configService: ConfigService,
    private readonly repository: RuntimeSettingsRepository,
    @InjectConnection() private readonly connection: Connection,
  ) {
    this.mode = this.configService.getOrThrow<AdminModeValue>('ADMIN_MODE');
    this.baseline = readBaselineSettings(this.configService);
    this.trustedOpenAiOrigin = parseOpenAiBaseUrl(
      this.baseline.OPENAI_API_BASE_URL || this.sdkOpenAiBaseUrl,
    )?.origin;
  }

  get adminMode(): AdminModeValue {
    return this.mode;
  }

  /** 是否已经有可用的配置快照。断连时保留最后一份，所以仍为 true。 */
  isReady(): boolean {
    return this.snapshot !== null && this.state !== 'incompatible';
  }

  getStatus(): RuntimeSettingsStatus {
    return {
      mode: this.mode,
      state: this.state,
      revision: this.snapshot?.revision ?? 0,
      lastSuccessAt: this.lastSuccessAt,
      lastError: this.lastError,
    };
  }

  /** 启动值；用于后台展示「继承启动配置」那一列。 */
  getBaseline(): EditableSettings {
    return this.baseline;
  }

  getOptionsContext(): SettingOptionsContext {
    if (!this.optionsContext) {
      throw new Error('运行时配置尚未初始化，无法获取来源选项');
    }
    return this.optionsContext;
  }

  /**
   * 应用启动、来源发现完成后调用一次。
   *
   * `off` 模式在这里直接发布版本 0 的启动值快照并返回，不建立任何定时器，
   * 因此无 Mongo 的 CLI / Agent Skill 场景不受影响。
   */
  async initialize(sources: RuntimeSettingsSource[]): Promise<void> {
    if (this.initialized) return;
    this.initialized = true;
    this.optionsContext = {
      sources: sources.map((source) => ({
        value: source.name,
        label: source.title,
      })),
      categories: categorySettingOptions(),
    };

    if (this.mode === 'off') {
      this.publish(0, {}, 'baseline');
      // 置为 ready 而不是停在 pending：状态字段要如实反映「启动值已可用」，
      // 否则 /ready 的诊断信息会显示 pending，误导排障。
      this.markHealthy('运行时配置：ADMIN_MODE=off，使用启动配置');
      return;
    }

    this.connection.on('connected', this.onConnectionRestored);
    await this.refresh();

    this.refreshTimer = setInterval(() => {
      void this.refresh();
    }, REFRESH_INTERVAL_MS);
    // 不让轮询定时器拖住进程退出。
    this.refreshTimer.unref();
  }

  onModuleDestroy(): void {
    if (this.refreshTimer) {
      clearInterval(this.refreshTimer);
      this.refreshTimer = null;
    }
    this.connection.off('connected', this.onConnectionRestored);
  }

  /**
   * 读取一次主库并发布快照。
   *
   * 单飞：轮询、连接恢复事件与后台保存都可能触发，同一时刻只允许一个刷新，
   * 避免两次读取交叉发布导致旧版本覆盖新版本。
   */
  refresh(): Promise<void> {
    if (this.mode === 'off') return Promise.resolve();
    if (this.refreshing) return this.refreshing;
    const task = this.loadAndPublish().finally(() => {
      this.refreshing = null;
    });
    this.refreshing = task;
    return task;
  }

  private async loadAndPublish(): Promise<void> {
    const before = this.snapshot;
    try {
      await this.waitForConnection();
      await this.readStoredSettings();
    } catch (error) {
      if (this.snapshot !== before || this.state === 'incompatible') return;
      const reason = error instanceof Error ? error.message : 'unknown error';
      this.state = 'unavailable';
      this.lastError = reason;
      this.logger.error(
        `运行时配置读取失败（模式 ${this.mode}）：${reason}；` +
          (this.snapshot
            ? `继续使用版本 ${this.snapshot.revision} 的最后快照`
            : '首次读取成功前业务请求将返回 503') +
          '。管理后台依赖 MongoDB：仅需热榜 API 时请设置 ADMIN_MODE=off。',
      );
    }
  }

  /** 轮询与管理写入都以主库本次读取到的完整文档为准。 */
  async readStoredSettings(): Promise<StoredRuntimeSettings> {
    const before = this.snapshot;
    const stateBeforeRead = this.state;
    const restoreGeneration = this.restoreGeneration;
    const record = await withTimeout(
      this.repository.findByKey(),
      LOAD_TIMEOUT_MS,
      '读取运行时配置超时',
    );
    const context = this.getOptionsContext();
    const superseded =
      this.snapshot !== before || this.state !== stateBeforeRead;
    if (record) {
      const reason = storedSettingsError(record, context);
      if (reason) {
        if (!superseded) this.markIncompatible(reason);
        throw new ServiceUnavailableException({
          code: 'unavailable',
          message: '运行时配置文档结构或覆盖值不兼容，已禁止写入',
        });
      }
    }

    const revision = record?.revision ?? 0;
    const overrides = record
      ? normalizeOverrides(record.overrides, context)
      : {};
    if (superseded) {
      return {
        exists: record !== null,
        revision,
        overrides,
        restoreGeneration,
      };
    }

    const origin = record ? 'database' : 'baseline';
    const sameRevision = before?.revision === revision;
    const sameOverrides = before && overridesEqual(overrides, before.overrides);
    if (
      before &&
      (revision < before.revision || (sameRevision && !sameOverrides))
    ) {
      ++this.restoreGeneration;
      this.logger.warn(
        `运行时配置已从主库重新加载，版本 ${before.revision} → ${revision}`,
      );
    }
    if (!sameRevision || !sameOverrides || before?.origin !== origin) {
      this.publish(revision, overrides, origin);
    }
    this.markHealthy(`运行时配置就绪：版本 ${revision}`);
    return {
      exists: record !== null,
      revision,
      overrides,
      restoreGeneration: this.restoreGeneration,
    };
  }

  /**
   * 冷启动时 Mongoose 可能还在连接（DatabaseModule 用 lazyConnection）。
   * 先等连接（最多 LOAD_TIMEOUT_MS），连接可用后查询才有意义；
   * 配置查询在 schema 上关闭了离线命令缓冲，断连时会立即失败而不是挂 10 秒。
   */
  private async waitForConnection(): Promise<void> {
    if (this.connection.readyState === ConnectionStates.connected) return;
    await withTimeout(
      this.connection.asPromise(),
      LOAD_TIMEOUT_MS,
      '等待 MongoDB 连接超时',
    );
  }

  private markHealthy(message: string): void {
    const wasReady = this.state === 'ready';
    this.state = 'ready';
    this.lastSuccessAt = new Date().toISOString();
    this.lastError = null;
    if (!wasReady) this.logger.log(message);
  }

  private markIncompatible(reason: string): void {
    const changed = this.state !== 'incompatible' || this.lastError !== reason;
    this.state = 'incompatible';
    this.lastError = reason;
    if (changed) {
      // 不覆盖原始文档：部署者可能只是回退了程序版本，回退期间应保留数据。
      this.logger.error(`运行时配置不可用：${reason}`);
    }
  }

  private publish(
    revision: number,
    overrides: EditableOverride,
    origin: 'baseline' | 'database',
  ): void {
    this.snapshot = {
      revision,
      overrides,
      values: mergeSettings(this.baseline, overrides),
      origin,
      loadedAt: new Date().toISOString(),
    };
  }

  /**
   * 后台保存成功后由本实例安装新快照。
   *
   * 数据库恢复期间可能还有迟到的写入确认，需要重新读取主库。
   */
  async installCommitted(
    input: {
      revision: number;
      overrides: EditableOverride;
    },
    restoreGeneration: number,
  ): Promise<void> {
    if (
      restoreGeneration !== this.restoreGeneration ||
      this.state === 'incompatible'
    ) {
      await this.refreshing;
      await this.refresh();
      return;
    }
    if (this.snapshot && input.revision <= this.snapshot.revision) return;
    this.publish(input.revision, input.overrides, 'database');
    this.markHealthy(`运行时配置就绪：版本 ${input.revision}`);
  }

  /** 依赖快照的业务入口调用；未就绪（或结构不兼容）时统一返回 503。 */
  requireSnapshot(): RuntimeSettingsSnapshot {
    if (!this.snapshot || this.state === 'incompatible') {
      throw new ServiceUnavailableException({
        code: 'unavailable',
        message: '运行时配置尚未就绪，请稍后重试',
      });
    }
    return this.snapshot;
  }

  /**
   * 读取单个生效值。
   *
   * `off` 模式下即使 `initialize()` 还没跑也回退到启动值（例如模块初始化阶段
   * 就有缓存写入）；其余模式必须等快照就绪，避免在未知配置下执行任务。
   */
  get<K extends EditableSettingKey>(key: K): EditableSettings[K] {
    if (this.snapshot) return this.snapshot.values[key];
    if (this.mode === 'off') return this.baseline[key];
    throw new ServiceUnavailableException({
      code: 'unavailable',
      message: '运行时配置尚未就绪，请稍后重试',
    });
  }

  isTrustedOpenAiBaseUrl(value: string): boolean {
    return this.resolveTrustedOpenAiBaseUrl(value) !== null;
  }

  /** 发送鉴权请求前校验，包括升级前已写入数据库的地址。 */
  resolveOpenAiBaseUrl(value: string): string {
    const url = this.resolveTrustedOpenAiBaseUrl(value);
    if (!url) {
      throw new ServiceUnavailableException({
        code: 'unavailable',
        message:
          '模型地址与启动配置的协议、主机或端口不同，请恢复继承或更新启动配置',
      });
    }
    return url.href;
  }

  private resolveTrustedOpenAiBaseUrl(value: string): URL | null {
    const url = parseOpenAiBaseUrl(value || this.sdkOpenAiBaseUrl);
    return url?.origin === this.trustedOpenAiOrigin ? url : null;
  }

  /** `GET /api/admin/settings` 的响应体。 */
  buildSettingsResponse(): AdminSettingsResponse {
    const fields = this.buildFields(this.snapshot?.overrides ?? {});
    return {
      revision: this.snapshot?.revision ?? 0,
      fields,
      groups: buildSettingGroupView(fields),
    };
  }

  buildFields(overrides: EditableOverride): AdminSettingField[] {
    return buildSettingFields({
      baseline: this.baseline,
      overrides,
      context: this.getOptionsContext(),
    });
  }

  getCurrentRevision(): number {
    return this.snapshot?.revision ?? 0;
  }

  getCurrentOverrides(): EditableOverride {
    return this.snapshot?.overrides ?? {};
  }

  /**
   * 提交前的可用性检查：结构不兼容时禁止写入，防止旧版本程序把新字段冲掉。
   */
  assertWritable(): void {
    if (this.state === 'incompatible') {
      throw new ServiceUnavailableException({
        code: 'unavailable',
        message: '运行时配置文档结构不兼容，已禁止写入',
      });
    }
  }
}

/** 变更记录的只读视图（后台历史接口使用）。 */
export type RuntimeSettingsHistoryItem = RuntimeSettingsChangeRecord & {
  setKeys: string[];
  resetKeys: string[];
};

/** 覆盖集是否与当前一致；供后台保存判断是否需要写库。 */
export function isSameOverrideSet(
  left: EditableOverride,
  right: EditableOverride,
): boolean {
  return overridesEqual(left, right);
}

function storedSettingsError(
  record: RuntimeSettingsRecord,
  context: SettingOptionsContext,
): string | undefined {
  if (record.schemaVersion !== RUNTIME_SETTINGS_SCHEMA_VERSION) {
    return `配置文档 schemaVersion=${String(record.schemaVersion)}，本程序支持 ${RUNTIME_SETTINGS_SCHEMA_VERSION}`;
  }
  if (!Number.isSafeInteger(record.revision) || record.revision < 0)
    return '配置文档版本号无效';
  if (
    !record.overrides ||
    typeof record.overrides !== 'object' ||
    Array.isArray(record.overrides)
  ) {
    return '配置文档的覆盖集必须是对象';
  }
  const errors = validateOverrides(record.overrides, context);
  if (errors.length > 0) {
    const detail = errors
      .map((error) => `${error.field}: ${error.message}`)
      .join('; ');
    return `配置文档中的覆盖值不合法（${detail}）`;
  }
}

function parseOpenAiBaseUrl(value: string): URL | null {
  const url = URL.parse(value);
  if (!url || (url.protocol !== 'http:' && url.protocol !== 'https:'))
    return null;
  if (url.username || url.password) return null;
  return url;
}

function withTimeout<T>(
  promise: Promise<T>,
  timeoutMs: number,
  message: string,
): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(new Error(message));
    }, timeoutMs);
    timer.unref?.();
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (error: unknown) => {
        clearTimeout(timer);
        reject(error instanceof Error ? error : new Error(String(error)));
      },
    );
  });
}
