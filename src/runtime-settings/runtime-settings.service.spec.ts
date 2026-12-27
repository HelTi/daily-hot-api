import { ConfigService } from '@nestjs/config';
import { ServiceUnavailableException } from '@nestjs/common';
import { Connection } from 'mongoose';
import {
  RuntimeSettingsRecord,
  RuntimeSettingsRepository,
} from '../database/repositories/runtime-settings.repository';
import { RuntimeSettingsService } from './runtime-settings.service';

/**
 * 运行时配置内核：不接 Nest、不接 Mongo，只验证模式开关、发布与失效语义。
 * 轮询定时器在 `onModuleDestroy()` 里清理，spec 不依赖假定时器。
 */
describe('RuntimeSettingsService', () => {
  const baselineValues: Record<string, unknown> = {
    CACHE_TTL: 3600,
    REQUEST_TIMEOUT: 6000,
    RSS_MODE: false,
    NOT_ALLOWED_REFRESH_SOURCE: '',
    BRIEF_SOURCES: 'cls,eastmoney',
    BRIEF_TOP_ITEMS_PER_SOURCE: 10,
    BRIEF_MAX_TOPICS: 12,
    NEWS_BRIEF_CATEGORIES: 'finance,tech',
    NEWS_BRIEF_TOP_ITEMS_PER_SOURCE: 8,
    NEWS_BRIEF_MAX_ITEMS_PER_CATEGORY: 8,
    OPENAI_API_BASE_URL: 'https://api.deepseek.com/v1',
    OPENAI_API_KEY: 'baseline-openai-key',
    AI_MODEL: 'baseline-model',
    AI_MAX_RETRIES: 2,
    X_POSTS_ENABLED: true,
    SOCIALDATA_API_KEY: 'baseline-socialdata-key',
    SOCIALDATA_TIMEOUT_MS: 15000,
    X_POSTS_DAILY_REQUEST_LIMIT: 600,
    MONITORS_ENABLED: false,
    EMAIL_SMTP_HOST: '',
    EMAIL_USER: '',
    EMAIL_PASS: '',
    EMAIL_TO: '',
    FEISHU_WEBHOOK_URL: '',
    FEISHU_WEBHOOK_SECRET: '',
    DINGTALK_WEBHOOK_URL: '',
    DINGTALK_WEBHOOK_SECRET: '',
    TELEGRAM_BOT_TOKEN: '',
    TELEGRAM_CHAT_ID: '',
    WEBHOOK_URL: '',
    WEBHOOK_SECRET: '',
  };

  type AdminMode = 'off' | 'read' | 'manage';

  const buildConfig = (mode: AdminMode): ConfigService =>
    ({
      getOrThrow: (key: string) => {
        if (key === 'ADMIN_MODE') return mode;
        if (!(key in baselineValues)) {
          throw new TypeError(`Configuration key "${key}" does not exist`);
        }
        return baselineValues[key];
      },
    }) as unknown as ConfigService;

  interface FakeRepository {
    findByKey: jest.Mock;
  }

  interface FakeConnection {
    readyState: number;
    asPromise: jest.Mock;
    on: jest.Mock;
    off: jest.Mock;
  }

  const buildRepository = (): FakeRepository => ({ findByKey: jest.fn() });

  const buildConnection = (
    overrides: Partial<FakeConnection> = {},
  ): FakeConnection => ({
    readyState: 1,
    asPromise: jest.fn(() => Promise.resolve(undefined)),
    on: jest.fn(),
    off: jest.fn(),
    ...overrides,
  });

  const settingsRecord = (
    revision: number,
    overrides: Record<string, unknown> = {},
    schemaVersion = 1,
  ): RuntimeSettingsRecord => ({
    schemaVersion,
    revision,
    overrides,
    changes: [],
    updatedAt: new Date('2026-11-29T00:00:00.000Z'),
  });

  const sources = [
    { name: 'cls', title: '财联社' },
    { name: 'eastmoney', title: '东方财富' },
  ];

  let service: RuntimeSettingsService | undefined;

  const createService = (args: {
    mode: AdminMode;
    repository: FakeRepository;
    connection: FakeConnection;
  }): RuntimeSettingsService => {
    service = new RuntimeSettingsService(
      buildConfig(args.mode),
      args.repository as unknown as RuntimeSettingsRepository,
      args.connection as unknown as Connection,
    );
    return service;
  };

  const expectUnavailable = (operation: () => unknown): void => {
    let caught: unknown;
    try {
      operation();
    } catch (error) {
      caught = error;
    }
    expect(caught).toBeInstanceOf(ServiceUnavailableException);
    const exception = caught as ServiceUnavailableException;
    expect(exception.getStatus()).toBe(503);
    expect(exception.getResponse()).toMatchObject({ code: 'unavailable' });
  };

  afterEach(() => {
    service?.onModuleDestroy();
    service = undefined;
  });

  describe('ADMIN_MODE=off', () => {
    it('publishes the baseline snapshot without touching the repository', async () => {
      const repository = buildRepository();
      const connection = buildConnection();
      const runtimeSettings = createService({
        mode: 'off',
        repository,
        connection,
      });

      await runtimeSettings.initialize(sources);

      expect(runtimeSettings.isReady()).toBe(true);
      // off 模式不经过 markHealthy，状态字段仍是 pending；isReady 与 revision
      // 表达的是「已有可用快照」，这才是 /ready 与业务入口依赖的语义。
      expect(runtimeSettings.getStatus()).toMatchObject({
        mode: 'off',
        revision: 0,
        lastError: null,
      });
      // off 模式不读库、不注册连接监听、不建立轮询定时器
      expect(repository.findByKey).not.toHaveBeenCalled();
      expect(connection.on).not.toHaveBeenCalled();
      expect(runtimeSettings.get('CACHE_TTL')).toBe(3600);
      expect(runtimeSettings.getBaseline().AI_MODEL).toBe('baseline-model');
      expect(runtimeSettings.getOptionsContext().sources).toEqual([
        { value: 'cls', label: '财联社' },
        { value: 'eastmoney', label: '东方财富' },
      ]);
    });

    it('falls back to the baseline for get() before initialize()', () => {
      const runtimeSettings = createService({
        mode: 'off',
        repository: buildRepository(),
        connection: buildConnection(),
      });

      expect(runtimeSettings.isReady()).toBe(false);
      expect(runtimeSettings.get('CACHE_TTL')).toBe(3600);
      expect(runtimeSettings.get('RSS_MODE')).toBe(false);
    });
  });

  describe('读取主库', () => {
    it('publishes the merged values at the stored revision', async () => {
      const repository = buildRepository();
      repository.findByKey.mockResolvedValue(
        settingsRecord(5, { CACHE_TTL: 900, AI_MODEL: 'hot-model' }),
      );
      const connection = buildConnection();
      const runtimeSettings = createService({
        mode: 'manage',
        repository,
        connection,
      });

      await runtimeSettings.initialize(sources);

      expect(runtimeSettings.isReady()).toBe(true);
      expect(runtimeSettings.getStatus()).toMatchObject({
        mode: 'manage',
        state: 'ready',
        revision: 5,
        lastSuccessAt: expect.any(String),
        lastError: null,
      });
      expect(runtimeSettings.get('CACHE_TTL')).toBe(900);
      expect(runtimeSettings.get('AI_MODEL')).toBe('hot-model');
      // 未被覆盖的键继续继承启动值
      expect(runtimeSettings.get('REQUEST_TIMEOUT')).toBe(6000);

      const snapshot = runtimeSettings.requireSnapshot();
      expect(snapshot).toMatchObject({
        revision: 5,
        origin: 'database',
        overrides: { CACHE_TTL: 900, AI_MODEL: 'hot-model' },
      });
      expect(runtimeSettings.getCurrentRevision()).toBe(5);
      expect(runtimeSettings.getCurrentOverrides()).toEqual({
        CACHE_TTL: 900,
        AI_MODEL: 'hot-model',
      });
      expect(connection.on).toHaveBeenCalledWith(
        'connected',
        expect.any(Function),
      );
    });

    it('publishes revision 0 (baseline) when the document is missing', async () => {
      const repository = buildRepository();
      repository.findByKey.mockResolvedValue(null);
      const runtimeSettings = createService({
        mode: 'read',
        repository,
        connection: buildConnection(),
      });

      await runtimeSettings.initialize(sources);

      expect(runtimeSettings.isReady()).toBe(true);
      expect(runtimeSettings.getStatus()).toMatchObject({
        mode: 'read',
        state: 'ready',
        revision: 0,
      });
      expect(runtimeSettings.requireSnapshot()).toMatchObject({
        revision: 0,
        origin: 'baseline',
        overrides: {},
      });
      expect(runtimeSettings.get('CACHE_TTL')).toBe(3600);
      expect(runtimeSettings.buildSettingsResponse().revision).toBe(0);
    });

    it('waits for the connection before the first read', async () => {
      const repository = buildRepository();
      repository.findByKey.mockResolvedValue(settingsRecord(2));
      const connection = buildConnection({ readyState: 0 });
      const runtimeSettings = createService({
        mode: 'manage',
        repository,
        connection,
      });

      await runtimeSettings.initialize(sources);

      expect(connection.asPromise).toHaveBeenCalledTimes(1);
      expect(runtimeSettings.isReady()).toBe(true);
      expect(repository.findByKey).toHaveBeenCalledTimes(1);
    });
  });

  describe('失效状态', () => {
    it('已保存的异源模型地址在发起鉴权请求前被拦截，配置仍可读取和修复', async () => {
      const repository = buildRepository();
      repository.findByKey.mockResolvedValue(
        settingsRecord(3, {
          OPENAI_API_BASE_URL: 'https://other-provider.example/v1',
        }),
      );
      const runtimeSettings = createService({
        mode: 'manage',
        repository,
        connection: buildConnection(),
      });
      await runtimeSettings.initialize(sources);

      expect(runtimeSettings.isReady()).toBe(true);
      expect(() => runtimeSettings.assertWritable()).not.toThrow();
      const resolveModel = () =>
        runtimeSettings.resolveOpenAiBaseUrl(
          runtimeSettings.get('OPENAI_API_BASE_URL'),
        );
      expectUnavailable(resolveModel);
      await runtimeSettings.installCommitted({ revision: 4, overrides: {} }, 0);
      expect(resolveModel()).toBe('https://api.deepseek.com/v1');
    });

    it('marks an incompatible schemaVersion as incompatible and blocks readers', async () => {
      const repository = buildRepository();
      repository.findByKey.mockResolvedValue(
        settingsRecord(3, { CACHE_TTL: 900 }, 2),
      );
      const runtimeSettings = createService({
        mode: 'manage',
        repository,
        connection: buildConnection(),
      });

      await runtimeSettings.initialize(sources);

      expect(runtimeSettings.getStatus()).toMatchObject({
        mode: 'manage',
        state: 'incompatible',
        revision: 0,
        lastError: expect.stringContaining('schemaVersion=2'),
      });
      expect(runtimeSettings.isReady()).toBe(false);
      expectUnavailable(() => runtimeSettings.requireSnapshot());
      expectUnavailable(() => runtimeSettings.assertWritable());
      expectUnavailable(() => runtimeSettings.get('CACHE_TTL'));
    });

    it('treats invalid stored overrides as incompatible', async () => {
      const repository = buildRepository();
      repository.findByKey.mockResolvedValue(
        settingsRecord(4, { CACHE_TTL: 0 }),
      );
      const runtimeSettings = createService({
        mode: 'read',
        repository,
        connection: buildConnection(),
      });

      await runtimeSettings.initialize(sources);

      expect(runtimeSettings.getStatus()).toMatchObject({
        state: 'incompatible',
        lastError: expect.stringContaining('CACHE_TTL'),
      });
      expectUnavailable(() => runtimeSettings.requireSnapshot());
    });

    it('marks a failed read as unavailable and returns 503 before the first snapshot', async () => {
      const repository = buildRepository();
      repository.findByKey.mockRejectedValue(new Error('connection closed'));
      const runtimeSettings = createService({
        mode: 'manage',
        repository,
        connection: buildConnection(),
      });

      await runtimeSettings.initialize(sources);

      expect(runtimeSettings.getStatus()).toMatchObject({
        state: 'unavailable',
        revision: 0,
        lastError: 'connection closed',
      });
      expect(runtimeSettings.isReady()).toBe(false);
      expectUnavailable(() => runtimeSettings.requireSnapshot());
      expectUnavailable(() => runtimeSettings.get('CACHE_TTL'));
      // assertWritable 只拦「结构不兼容」；断连时的写入由后续读写返回 503。
      expect(() => runtimeSettings.assertWritable()).not.toThrow();
    });

    it('keeps the last valid snapshot when a later read fails', async () => {
      const repository = buildRepository();
      repository.findByKey.mockResolvedValueOnce(
        settingsRecord(2, { CACHE_TTL: 900 }),
      );
      const runtimeSettings = createService({
        mode: 'manage',
        repository,
        connection: buildConnection(),
      });
      await runtimeSettings.initialize(sources);
      expect(runtimeSettings.get('CACHE_TTL')).toBe(900);

      repository.findByKey.mockRejectedValueOnce(new Error('mongo down'));
      await runtimeSettings.refresh();

      expect(runtimeSettings.isReady()).toBe(true);
      expect(runtimeSettings.getStatus()).toMatchObject({
        state: 'unavailable',
        revision: 2,
        lastError: 'mongo down',
      });
      // 断连时继续用最后一份验证通过的配置
      expect(runtimeSettings.get('CACHE_TTL')).toBe(900);
    });
  });

  describe('installCommitted', () => {
    it('rejects older or equal revisions and accepts a newer one', async () => {
      const repository = buildRepository();
      repository.findByKey.mockResolvedValue(
        settingsRecord(2, { AI_MODEL: 'v2-model' }),
      );
      const runtimeSettings = createService({
        mode: 'manage',
        repository,
        connection: buildConnection(),
      });
      await runtimeSettings.initialize(sources);

      await runtimeSettings.installCommitted(
        {
          revision: 2,
          overrides: { AI_MODEL: 'same-revision' },
        },
        0,
      );
      expect(runtimeSettings.get('AI_MODEL')).toBe('v2-model');

      await runtimeSettings.installCommitted(
        {
          revision: 1,
          overrides: { AI_MODEL: 'older' },
        },
        0,
      );
      expect(runtimeSettings.get('AI_MODEL')).toBe('v2-model');
      expect(runtimeSettings.getCurrentRevision()).toBe(2);

      await runtimeSettings.installCommitted(
        {
          revision: 3,
          overrides: { AI_MODEL: 'v3-model' },
        },
        0,
      );
      expect(runtimeSettings.get('AI_MODEL')).toBe('v3-model');
      expect(runtimeSettings.getCurrentRevision()).toBe(3);
      expect(runtimeSettings.getStatus()).toMatchObject({
        state: 'ready',
        revision: 3,
      });
    });
  });

  it('keeps a delayed primary read from rolling back a newer local commit', async () => {
    const repository = buildRepository();
    repository.findByKey.mockResolvedValue(settingsRecord(4));
    const runtimeSettings = createService({
      mode: 'manage',
      repository,
      connection: buildConnection(),
    });
    await runtimeSettings.initialize(sources);

    let resolveRead!: (record: RuntimeSettingsRecord) => void;
    const result = new Promise<RuntimeSettingsRecord>((resolve) => {
      resolveRead = resolve;
    });
    const started = new Promise<void>((resolve) => {
      repository.findByKey.mockImplementationOnce(() => {
        resolve();
        return result;
      });
    });
    const refresh = runtimeSettings.refresh();
    await started;
    await runtimeSettings.installCommitted(
      { revision: 5, overrides: { CACHE_TTL: 500 } },
      0,
    );
    resolveRead(settingsRecord(4));
    await refresh;

    expect(runtimeSettings.getCurrentRevision()).toBe(5);
    expect(runtimeSettings.get('CACHE_TTL')).toBe(500);
  });

  it('reconciles delayed write acknowledgements after storage is restored', async () => {
    const repository = buildRepository();
    repository.findByKey.mockResolvedValue(
      settingsRecord(4, { CACHE_TTL: 900 }),
    );
    const runtimeSettings = createService({
      mode: 'manage',
      repository,
      connection: buildConnection(),
    });
    await runtimeSettings.initialize(sources);
    const beforeRestore = await runtimeSettings.readStoredSettings();

    repository.findByKey.mockResolvedValue(
      settingsRecord(2, { CACHE_TTL: 300 }),
    );
    await runtimeSettings.refresh();
    await runtimeSettings.installCommitted(
      { revision: 5, overrides: { CACHE_TTL: 500 } },
      beforeRestore.restoreGeneration,
    );
    expect(runtimeSettings.getStatus()).toMatchObject({
      revision: 2,
      state: 'ready',
    });
    expect(runtimeSettings.get('CACHE_TTL')).toBe(300);

    repository.findByKey.mockResolvedValue(null);
    await runtimeSettings.refresh();
    expect(runtimeSettings.requireSnapshot()).toMatchObject({
      revision: 0,
      origin: 'baseline',
    });
    expect(runtimeSettings.get('CACHE_TTL')).toBe(3600);
  });

  describe('get()', () => {
    it('throws 503 in read/manage mode before the snapshot is ready', () => {
      for (const mode of ['read', 'manage'] as const) {
        const runtimeSettings = createService({
          mode,
          repository: buildRepository(),
          connection: buildConnection(),
        });
        expectUnavailable(() => runtimeSettings.get('CACHE_TTL'));
        expectUnavailable(() => runtimeSettings.requireSnapshot());
        runtimeSettings.onModuleDestroy();
        service = undefined;
      }
    });
  });
});
