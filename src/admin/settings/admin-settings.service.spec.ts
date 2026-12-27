import { ConfigService } from '@nestjs/config';
import { Connection } from 'mongoose';
import {
  RuntimeSettingsRecord,
  RuntimeSettingsRepository,
} from '../../database/repositories/runtime-settings.repository';
import { RuntimeSettingsService } from '../../runtime-settings/runtime-settings.service';
import { AdminSettingsService } from './admin-settings.service';

/**
 * 后台写配置：用真实 RuntimeSettingsService（manage 模式、内存假连接）验证
 * 校验 -> 版本比对 -> 原子写入 -> 安装快照的完整路径，Repository 用 jest.fn。
 */
describe('AdminSettingsService', () => {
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
    EMAIL_SMTP_HOST: 'smtp.example.com',
    EMAIL_USER: 'sender@example.com',
    EMAIL_PASS: 'baseline-email-pass',
    EMAIL_TO: 'baseline-admin@example.com',
    FEISHU_WEBHOOK_URL: '',
    FEISHU_WEBHOOK_SECRET: '',
    DINGTALK_WEBHOOK_URL: '',
    DINGTALK_WEBHOOK_SECRET: '',
    TELEGRAM_BOT_TOKEN: '',
    TELEGRAM_CHAT_ID: '',
    WEBHOOK_URL: '',
    WEBHOOK_SECRET: '',
  };

  const configService = {
    getOrThrow: (key: string) => {
      if (key === 'ADMIN_MODE') return 'manage';
      if (!(key in baselineValues)) {
        throw new TypeError(`Configuration key "${key}" does not exist`);
      }
      return baselineValues[key];
    },
  } as unknown as ConfigService;

  interface FakeRepository {
    findByKey: jest.Mock;
    insertInitial: jest.Mock;
    replaceWithRevision: jest.Mock;
    findHistory: jest.Mock;
  }

  const buildRepository = (): FakeRepository => ({
    findByKey: jest.fn(),
    insertInitial: jest.fn(),
    replaceWithRevision: jest.fn(),
    findHistory: jest.fn(),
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

  const connection = {
    readyState: 1,
    asPromise: jest.fn(() => Promise.resolve(undefined)),
    on: jest.fn(),
    off: jest.fn(),
  };

  let repository: FakeRepository;
  let runtimeSettings: RuntimeSettingsService;
  let service: AdminSettingsService;

  beforeEach(async () => {
    repository = buildRepository();
    repository.findByKey.mockResolvedValue(null);
    runtimeSettings = new RuntimeSettingsService(
      configService,
      repository as unknown as RuntimeSettingsRepository,
      connection as unknown as Connection,
    );
    await runtimeSettings.initialize([{ name: 'cls', title: '财联社' }]);
    service = new AdminSettingsService(
      repository as unknown as RuntimeSettingsRepository,
      runtimeSettings,
    );
  });

  afterEach(() => {
    runtimeSettings.onModuleDestroy();
  });

  it.each([
    'https://other-provider.example/v1',
    'http://api.deepseek.com/v1',
    'https://api.deepseek.com:8443/v1',
  ])('在线修改模型地址时拒绝改变协议、主机或端口（%s）', async (value) => {
    await expect(
      service.commit({ baseRevision: 0, set: { OPENAI_API_BASE_URL: value } }),
    ).rejects.toMatchObject({
      response: {
        code: 'invalid_request',
        fieldErrors: [
          expect.objectContaining({ field: 'OPENAI_API_BASE_URL' }),
        ],
      },
    });
    expect(repository.insertInitial).not.toHaveBeenCalled();
  });

  it('允许在模型启动地址下修改接口路径', async () => {
    const value = 'https://api.deepseek.com/compatible/v1';
    await expect(
      service.commit({ baseRevision: 0, set: { OPENAI_API_BASE_URL: value } }),
    ).resolves.toMatchObject({ revision: 1 });
    expect(
      runtimeSettings.resolveOpenAiBaseUrl(
        runtimeSettings.get('OPENAI_API_BASE_URL'),
      ),
    ).toBe(value);
  });

  it('creates the initial revision with the submitted overrides', async () => {
    repository.insertInitial.mockImplementation(
      (input: {
        overrides: Record<string, unknown>;
        change: Record<string, unknown>;
      }) =>
        Promise.resolve({
          schemaVersion: 1,
          revision: 1,
          overrides: input.overrides,
          changes: [input.change],
          updatedAt: new Date(),
        }),
    );

    const response = await service.commit({
      baseRevision: 0,
      set: { CACHE_TTL: 900 },
    });

    expect(repository.insertInitial).toHaveBeenCalledTimes(1);
    const [input] = repository.insertInitial.mock.calls[0] as [
      { overrides: Record<string, unknown>; change: Record<string, unknown> },
    ];
    expect(input.overrides).toEqual({ CACHE_TTL: 900 });
    expect(input.change).toMatchObject({
      revision: 1,
      actor: 'admin',
      setKeys: ['CACHE_TTL'],
      resetKeys: [],
    });
    expect(response.revision).toBe(1);
    expect(
      response.fields.find((field) => field.key === 'CACHE_TTL'),
    ).toMatchObject({
      baselineValue: 3600,
      effectiveValue: 900,
      source: 'override',
    });
    // 保存成功后就地安装新快照，本实例后续读取立即生效
    expect(runtimeSettings.get('CACHE_TTL')).toBe(900);
    expect(runtimeSettings.getCurrentRevision()).toBe(1);
  });

  it('rejects a baseRevision that no longer matches and returns the current revision', async () => {
    repository.findByKey.mockResolvedValue(
      settingsRecord(3, { CACHE_TTL: 900 }),
    );

    await expect(
      service.commit({ baseRevision: 2, set: { CACHE_TTL: 1200 } }),
    ).rejects.toMatchObject({
      response: { code: 'revision_conflict', currentRevision: 3 },
    });
    expect(repository.insertInitial).not.toHaveBeenCalled();
    expect(repository.replaceWithRevision).not.toHaveBeenCalled();
  });

  it('rejects unknown keys, overlapping set/reset and duplicate reset items', async () => {
    const expectFieldError = async (
      dto: Parameters<AdminSettingsService['commit']>[0],
      field: string,
    ) => {
      await expect(service.commit(dto)).rejects.toMatchObject({
        response: {
          code: 'invalid_request',
          fieldErrors: expect.arrayContaining([
            expect.objectContaining({ field }),
          ]),
        },
      });
    };

    await expectFieldError(
      { baseRevision: 0, set: { NOT_A_SETTING: 1 } },
      'NOT_A_SETTING',
    );
    await expectFieldError(
      { baseRevision: 0, set: { CACHE_TTL: 900 }, reset: ['CACHE_TTL'] },
      'CACHE_TTL',
    );
    await expectFieldError(
      { baseRevision: 0, reset: ['CACHE_TTL', 'CACHE_TTL'] },
      'reset',
    );
    // 值非法同样是整批拒绝：范围错误指向具体键
    await expectFieldError(
      { baseRevision: 0, set: { CACHE_TTL: 0 } },
      'CACHE_TTL',
    );

    expect(repository.insertInitial).not.toHaveBeenCalled();
    expect(repository.replaceWithRevision).not.toHaveBeenCalled();
  });

  it('writes nothing and keeps the revision when the override set is unchanged', async () => {
    repository.findByKey.mockResolvedValue(
      settingsRecord(2, { CACHE_TTL: 900 }),
    );

    const sameValue = await service.commit({
      baseRevision: 2,
      set: { CACHE_TTL: 900 },
    });
    expect(repository.replaceWithRevision).not.toHaveBeenCalled();
    expect(sameValue.revision).toBe(2);

    // reset 一个本来就没有覆盖的键也是空操作
    const resetMissing = await service.commit({
      baseRevision: 2,
      reset: ['AI_MODEL'],
    });
    expect(repository.replaceWithRevision).not.toHaveBeenCalled();
    expect(resetMissing.revision).toBe(2);
  });

  it('increments the revision when resetting the last override instead of deleting the document', async () => {
    repository.findByKey.mockResolvedValue(
      settingsRecord(2, { CACHE_TTL: 900 }),
    );
    repository.replaceWithRevision.mockResolvedValue(settingsRecord(3, {}));

    const response = await service.commit({
      baseRevision: 2,
      reset: ['CACHE_TTL'],
    });

    expect(repository.insertInitial).not.toHaveBeenCalled();
    expect(repository.replaceWithRevision).toHaveBeenCalledTimes(1);
    const [input] = repository.replaceWithRevision.mock.calls[0] as [
      {
        baseRevision: number;
        overrides: Record<string, unknown>;
        change: Record<string, unknown>;
      },
    ];
    expect(input.baseRevision).toBe(2);
    expect(input.overrides).toEqual({});
    expect(input.change).toMatchObject({
      revision: 3,
      setKeys: [],
      resetKeys: ['CACHE_TTL'],
    });
    expect(response.revision).toBe(3);
    expect(
      response.fields.find((field) => field.key === 'CACHE_TTL'),
    ).toMatchObject({ source: 'baseline', effectiveValue: 3600 });
    // 文档保留下来，只是覆盖集清空：读回启动值
    expect(runtimeSettings.get('CACHE_TTL')).toBe(3600);
    expect(runtimeSettings.getCurrentRevision()).toBe(3);
  });

  it('rejects writes when the stored schemaVersion is not supported', async () => {
    repository.findByKey.mockResolvedValue(settingsRecord(4, {}, 2));

    await expect(
      service.commit({ baseRevision: 4, set: { CACHE_TTL: 900 } }),
    ).rejects.toMatchObject({ response: { code: 'unavailable' } });
    expect(repository.insertInitial).not.toHaveBeenCalled();
    expect(repository.replaceWithRevision).not.toHaveBeenCalled();
  });

  it.each([{ ADDED_BY_NEW_RELEASE: true }, { CACHE_TTL: 0 }])(
    'preserves the stored document when a fresh read finds incompatible overrides',
    async (overrides) => {
      repository.findByKey.mockResolvedValue(settingsRecord(4, overrides));
      await expect(
        service.commit({ baseRevision: 4, set: { RSS_MODE: true } }),
      ).rejects.toMatchObject({ status: 503 });
      expect(repository.replaceWithRevision).not.toHaveBeenCalled();
      expect(repository.insertInitial).not.toHaveBeenCalled();
    },
  );

  it('reports a schema upgrade that occurred between the read and the conditional update', async () => {
    repository.findByKey
      .mockResolvedValueOnce(settingsRecord(4))
      .mockResolvedValueOnce(settingsRecord(4, {}, 2));
    repository.replaceWithRevision.mockResolvedValue(null);
    await expect(
      service.commit({ baseRevision: 4, set: { RSS_MODE: true } }),
    ).rejects.toMatchObject({ status: 503 });
    expect(runtimeSettings.getStatus().state).toBe('incompatible');
  });

  it('reloads a restored revision and immediately applies a new change against it', async () => {
    repository.findByKey.mockResolvedValue(
      settingsRecord(4, { CACHE_TTL: 900 }),
    );
    await expect(service.getSettings()).resolves.toMatchObject({ revision: 4 });
    repository.findByKey.mockResolvedValue(
      settingsRecord(2, { CACHE_TTL: 300 }),
    );
    repository.replaceWithRevision.mockResolvedValue(
      settingsRecord(3, { CACHE_TTL: 300, RSS_MODE: true }),
    );
    await expect(service.getSettings()).resolves.toMatchObject({ revision: 2 });
    expect(runtimeSettings.get('CACHE_TTL')).toBe(300);
    await expect(
      service.commit({ baseRevision: 2, set: { RSS_MODE: true } }),
    ).resolves.toMatchObject({ revision: 3 });
    expect(runtimeSettings.get('RSS_MODE')).toBe(true);
  });

  it('保存密钥后只返回「已配置」状态，响应与审计都不包含密钥原文', async () => {
    repository.insertInitial.mockImplementation(
      (input: {
        overrides: Record<string, unknown>;
        change: Record<string, unknown>;
      }) =>
        Promise.resolve({
          schemaVersion: 1,
          revision: 1,
          overrides: input.overrides,
          changes: [input.change],
          updatedAt: new Date(),
        }),
    );

    const response = await service.commit({
      baseRevision: 0,
      set: { SOCIALDATA_API_KEY: '  runtime-socialdata-key  ' },
    });

    const [input] = repository.insertInitial.mock.calls[0] as [
      { overrides: Record<string, unknown>; change: Record<string, unknown> },
    ];
    // 数据库保存 trim 后的原文，供业务读取。
    expect(input.overrides).toEqual({
      SOCIALDATA_API_KEY: 'runtime-socialdata-key',
    });
    expect(input.change).toMatchObject({
      setKeys: ['SOCIALDATA_API_KEY'],
    });
    // 响应与审计不出现密钥原文。
    expect(JSON.stringify(response)).not.toContain('runtime-socialdata-key');
    expect(input.change).not.toHaveProperty('values');
    expect(
      response.fields.find((field) => field.key === 'SOCIALDATA_API_KEY'),
    ).toMatchObject({
      secret: true,
      configured: true,
      baselineConfigured: true,
      baselineValue: '',
      effectiveValue: '',
      source: 'override',
    });
    expect(runtimeSettings.get('SOCIALDATA_API_KEY')).toBe(
      'runtime-socialdata-key',
    );
  });

  it('OPENAI_API_KEY 按只写不读处理：数据库存 trim 后原文，响应与审计只展示是否已配置', async () => {
    repository.insertInitial.mockImplementation(
      (input: {
        overrides: Record<string, unknown>;
        change: Record<string, unknown>;
      }) =>
        Promise.resolve({
          schemaVersion: 1,
          revision: 1,
          overrides: input.overrides,
          changes: [input.change],
          updatedAt: new Date(),
        }),
    );

    const response = await service.commit({
      baseRevision: 0,
      set: { OPENAI_API_KEY: '  runtime-openai-key  ' },
    });

    const [input] = repository.insertInitial.mock.calls[0] as [
      { overrides: Record<string, unknown>; change: Record<string, unknown> },
    ];
    expect(input.overrides).toEqual({
      OPENAI_API_KEY: 'runtime-openai-key',
    });
    expect(input.change).toMatchObject({
      setKeys: ['OPENAI_API_KEY'],
    });
    expect(JSON.stringify(response)).not.toContain('runtime-openai-key');
    expect(input.change).not.toHaveProperty('values');
    expect(
      response.fields.find((field) => field.key === 'OPENAI_API_KEY'),
    ).toMatchObject({
      secret: true,
      configured: true,
      baselineConfigured: true,
      baselineValue: '',
      effectiveValue: '',
      source: 'override',
    });
    expect(runtimeSettings.get('OPENAI_API_KEY')).toBe('runtime-openai-key');
  });

  it('EMAIL_* 支持在线修改与恢复继承，且 EMAIL_PASS 只写不读', async () => {
    repository.insertInitial.mockImplementation(
      (input: {
        overrides: Record<string, unknown>;
        change: Record<string, unknown>;
      }) =>
        Promise.resolve({
          schemaVersion: 1,
          revision: 1,
          overrides: input.overrides,
          changes: [input.change],
          updatedAt: new Date(),
        }),
    );

    const response = await service.commit({
      baseRevision: 0,
      set: {
        EMAIL_SMTP_HOST: '  smtp.qq.com:465  ',
        EMAIL_USER: '  sender@qq.com  ',
        EMAIL_PASS: '  smtp-auth-code  ',
        EMAIL_TO: '  admin1@example.com, admin2@example.com  ',
      },
    });

    const [input] = repository.insertInitial.mock.calls[0] as [
      { overrides: Record<string, unknown>; change: Record<string, unknown> },
    ];
    expect(input.overrides).toEqual({
      EMAIL_SMTP_HOST: 'smtp.qq.com:465',
      EMAIL_USER: 'sender@qq.com',
      EMAIL_PASS: 'smtp-auth-code',
      EMAIL_TO: 'admin1@example.com, admin2@example.com',
    });
    expect(JSON.stringify(response)).not.toContain('smtp-auth-code');
    expect(
      response.fields.find((field) => field.key === 'EMAIL_PASS'),
    ).toMatchObject({
      secret: true,
      configured: true,
      baselineConfigured: true,
      baselineValue: '',
      effectiveValue: '',
      source: 'override',
    });
    expect(runtimeSettings.get('EMAIL_SMTP_HOST')).toBe('smtp.qq.com:465');
    expect(runtimeSettings.get('EMAIL_USER')).toBe('sender@qq.com');
    expect(runtimeSettings.get('EMAIL_PASS')).toBe('smtp-auth-code');
    expect(runtimeSettings.get('EMAIL_TO')).toBe(
      'admin1@example.com, admin2@example.com',
    );
  });
});
