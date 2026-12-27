import { ConfigService } from '@nestjs/config';
import {
  EditableSettings,
  SETTING_GROUPS,
  SettingOptionsContext,
  buildSettingFields,
  buildSettingGroupView,
  categorySettingOptions,
  mergeSettings,
  overridesEqual,
  readBaselineSettings,
  splitSettingList,
  validateOverrides,
  validateSettingValue,
} from './settings.registry';

/**
 * 注册表是纯函数模块：不需要 Nest 容器，ConfigService 用 getOrThrow 假对象即可。
 */
describe('settings.registry', () => {
  const baselineValues: Record<string, unknown> = {
    CACHE_TTL: 3600,
    REQUEST_TIMEOUT: 6000,
    // 启动值故意与后面的覆盖值相反，验证「false 也是一次覆盖」。
    RSS_MODE: true,
    NOT_ALLOWED_REFRESH_SOURCE: 'weibo, zhihu',
    BRIEF_SOURCES: 'cls, eastmoney',
    BRIEF_TOP_ITEMS_PER_SOURCE: 10,
    BRIEF_MAX_TOPICS: 12,
    NEWS_BRIEF_CATEGORIES: 'finance,tech',
    NEWS_BRIEF_TOP_ITEMS_PER_SOURCE: 8,
    NEWS_BRIEF_MAX_ITEMS_PER_CATEGORY: 8,
    OPENAI_API_BASE_URL: 'https://api.deepseek.com/v1',
    OPENAI_API_KEY: 'baseline-openai-key',
    AI_MODEL: 'deepseek-v4-flash',
    AI_MAX_RETRIES: 2,
    X_POSTS_ENABLED: true,
    SOCIALDATA_API_KEY: 'baseline-socialdata-key',
    SOCIALDATA_TIMEOUT_MS: 15000,
    X_POSTS_DAILY_REQUEST_LIMIT: 600,
    MONITORS_ENABLED: false,
    EMAIL_SMTP_HOST: 'smtp.example.com:587',
    EMAIL_USER: 'sender@example.com',
    EMAIL_PASS: 'baseline-email-pass',
    EMAIL_TO: 'admin@example.com',
    FEISHU_WEBHOOK_URL: '',
    FEISHU_WEBHOOK_SECRET: '',
    DINGTALK_WEBHOOK_URL: '',
    DINGTALK_WEBHOOK_SECRET: '',
    TELEGRAM_BOT_TOKEN: '',
    TELEGRAM_CHAT_ID: '',
    WEBHOOK_URL: '',
    WEBHOOK_SECRET: '',
  };

  const getOrThrow = jest.fn((key: string) => {
    if (!(key in baselineValues)) {
      throw new TypeError(`Configuration key "${key}" does not exist`);
    }
    return baselineValues[key];
  });
  const configService = { getOrThrow } as unknown as ConfigService;

  const context: SettingOptionsContext = {
    sources: [
      { value: 'cls', label: '财联社' },
      { value: 'eastmoney', label: '东方财富' },
      { value: 'gelonghui', label: '格隆汇' },
      { value: 'weibo', label: '微博' },
      { value: 'zhihu', label: '知乎' },
    ],
    categories: categorySettingOptions(),
  };

  const baseline: EditableSettings = readBaselineSettings(configService);

  const fieldOf = (
    overrides: Parameters<typeof buildSettingFields>[0]['overrides'],
    key: string,
  ) => {
    const fields = buildSettingFields({ baseline, overrides, context });
    const field = fields.find((item) => item.key === key);
    if (!field) throw new Error(`missing field ${key}`);
    return field;
  };

  beforeEach(() => {
    getOrThrow.mockClear();
  });

  it('只按「键存在」判断覆盖：false / 0 / [] 都是一次显式覆盖', () => {
    const overrides = {
      RSS_MODE: false,
      AI_MAX_RETRIES: 0,
      NOT_ALLOWED_REFRESH_SOURCE: [] as string[],
    };

    const merged = mergeSettings(baseline, overrides);
    expect(merged.RSS_MODE).toBe(false);
    expect(merged.AI_MAX_RETRIES).toBe(0);
    expect(merged.NOT_ALLOWED_REFRESH_SOURCE).toEqual([]);

    const fields = buildSettingFields({ baseline, overrides, context });
    expect(fields.find((field) => field.key === 'RSS_MODE')).toMatchObject({
      source: 'override',
      baselineValue: true,
      effectiveValue: false,
    });
    expect(
      fields.find((field) => field.key === 'AI_MAX_RETRIES'),
    ).toMatchObject({
      source: 'override',
      baselineValue: 2,
      effectiveValue: 0,
    });
    expect(
      fields.find((field) => field.key === 'NOT_ALLOWED_REFRESH_SOURCE'),
    ).toMatchObject({
      source: 'override',
      baselineValue: ['weibo', 'zhihu'],
      effectiveValue: [],
    });
  });

  it('显式设置成与启动值相同的值也算覆盖，source 仍为 override', () => {
    // 版本语义是「覆盖集变了」，与值是否等于启动值无关。
    const overrides = {
      CACHE_TTL: 3600,
      BRIEF_SOURCES: ['cls', 'eastmoney'],
    };

    const merged = mergeSettings(baseline, overrides);
    expect(merged.CACHE_TTL).toBe(baseline.CACHE_TTL);
    expect(merged.BRIEF_SOURCES).toEqual(baseline.BRIEF_SOURCES);

    const fields = buildSettingFields({ baseline, overrides, context });
    const cacheTtl = fields.find((field) => field.key === 'CACHE_TTL');
    expect(cacheTtl?.source).toBe('override');
    expect(cacheTtl?.effectiveValue).toBe(cacheTtl?.baselineValue);
    const briefSources = fields.find((field) => field.key === 'BRIEF_SOURCES');
    expect(briefSources?.source).toBe('override');
    expect(briefSources?.effectiveValue).toEqual(briefSources?.baselineValue);
  });

  describe('validateSettingValue', () => {
    it('拒绝越界、非整数与字符串数字形式的 CACHE_TTL', () => {
      expect(validateSettingValue('CACHE_TTL', 0, context)).toEqual({
        ok: false,
        message: '不能小于 1',
      });
      expect(validateSettingValue('CACHE_TTL', 604801, context)).toEqual({
        ok: false,
        message: '不能大于 604800',
      });
      expect(validateSettingValue('CACHE_TTL', 1.5, context)).toEqual({
        ok: false,
        message: '必须是整数',
      });
      expect(validateSettingValue('CACHE_TTL', '3600', context)).toEqual({
        ok: false,
        message: '必须是整数',
      });
      expect(validateSettingValue('CACHE_TTL', null, context)).toEqual({
        ok: false,
        message: '必须是整数',
      });

      expect(validateSettingValue('CACHE_TTL', 1, context)).toEqual({
        ok: true,
        value: 1,
      });
      expect(validateSettingValue('CACHE_TTL', 604800, context)).toEqual({
        ok: true,
        value: 604800,
      });
    });

    it('RSS_MODE 只接受布尔值', () => {
      expect(validateSettingValue('RSS_MODE', true, context)).toEqual({
        ok: true,
        value: true,
      });
      expect(validateSettingValue('RSS_MODE', false, context)).toEqual({
        ok: true,
        value: false,
      });
      expect(validateSettingValue('RSS_MODE', 'true', context)).toEqual({
        ok: false,
        message: '必须是布尔值 true 或 false',
      });
      expect(validateSettingValue('RSS_MODE', 1, context)).toEqual({
        ok: false,
        message: '必须是布尔值 true 或 false',
      });
    });

    it('AI_MODEL trim 后长度为 1–128', () => {
      expect(
        validateSettingValue('AI_MODEL', '  deepseek-v4-flash  ', context),
      ).toEqual({ ok: true, value: 'deepseek-v4-flash' });
      expect(validateSettingValue('AI_MODEL', '', context)).toEqual({
        ok: false,
        message: '不能为空',
      });
      expect(validateSettingValue('AI_MODEL', '   ', context)).toEqual({
        ok: false,
        message: '不能为空',
      });
      expect(
        validateSettingValue('AI_MODEL', 'm'.repeat(129), context),
      ).toEqual({ ok: false, message: '长度不能超过 128 个字符' });
      expect(
        validateSettingValue('AI_MODEL', 'm'.repeat(128), context),
      ).toEqual({ ok: true, value: 'm'.repeat(128) });
    });

    it('AI_MAX_RETRIES 允许 0，拒绝超过 5 与负数', () => {
      expect(validateSettingValue('AI_MAX_RETRIES', 0, context)).toEqual({
        ok: true,
        value: 0,
      });
      expect(validateSettingValue('AI_MAX_RETRIES', 5, context)).toEqual({
        ok: true,
        value: 5,
      });
      expect(validateSettingValue('AI_MAX_RETRIES', 6, context)).toEqual({
        ok: false,
        message: '不能大于 5',
      });
      expect(validateSettingValue('AI_MAX_RETRIES', -1, context)).toEqual({
        ok: false,
        message: '不能小于 0',
      });
    });

    it('BRIEF_SOURCES 拒绝重复项、未知来源与空数组，并按顺序去空白', () => {
      expect(
        validateSettingValue('BRIEF_SOURCES', ['cls', 'cls'], context),
      ).toEqual({ ok: false, message: '存在重复项: cls' });
      expect(
        validateSettingValue('BRIEF_SOURCES', ['not-a-source'], context),
      ).toEqual({ ok: false, message: '未知选项: not-a-source' });
      expect(validateSettingValue('BRIEF_SOURCES', [], context)).toEqual({
        ok: false,
        message: '至少需要选择一项',
      });
      expect(
        validateSettingValue('BRIEF_SOURCES', [' cls ', 'eastmoney'], context),
      ).toEqual({ ok: true, value: ['cls', 'eastmoney'] });
      // 顺序由管理员决定，校验层不去重也不排序之外的改动
      expect(
        validateSettingValue('BRIEF_SOURCES', ['gelonghui', 'cls'], context),
      ).toEqual({ ok: true, value: ['gelonghui', 'cls'] });
    });

    it('NOT_ALLOWED_REFRESH_SOURCE 允许空数组，仍拒绝未知来源', () => {
      expect(
        validateSettingValue('NOT_ALLOWED_REFRESH_SOURCE', [], context),
      ).toEqual({ ok: true, value: [] });
      expect(
        validateSettingValue(
          'NOT_ALLOWED_REFRESH_SOURCE',
          ['weibo', 'weibo'],
          context,
        ),
      ).toEqual({ ok: false, message: '存在重复项: weibo' });
      expect(
        validateSettingValue(
          'NOT_ALLOWED_REFRESH_SOURCE',
          ['not-a-source'],
          context,
        ),
      ).toEqual({ ok: false, message: '未知选项: not-a-source' });
    });

    it('NEWS_BRIEF_CATEGORIES 只接受已注册板块 code', () => {
      expect(
        validateSettingValue(
          'NEWS_BRIEF_CATEGORIES',
          ['finance', 'tech'],
          context,
        ),
      ).toEqual({ ok: true, value: ['finance', 'tech'] });
      expect(
        validateSettingValue('NEWS_BRIEF_CATEGORIES', ['auto'], context),
      ).toEqual({ ok: false, message: '未知选项: auto' });
      expect(
        validateSettingValue(
          'NEWS_BRIEF_CATEGORIES',
          ['finance', 'finance'],
          context,
        ),
      ).toEqual({ ok: false, message: '存在重复项: finance' });
      expect(
        validateSettingValue('NEWS_BRIEF_CATEGORIES', [], context),
      ).toEqual({
        ok: false,
        message: '至少需要选择一项',
      });
    });
  });

  it('readBaselineSettings 把逗号串转成数组并 trim 掉空白项', () => {
    expect(splitSettingList(' a, ,b ')).toEqual(['a', 'b']);

    expect(baseline).toEqual({
      CACHE_TTL: 3600,
      REQUEST_TIMEOUT: 6000,
      RSS_MODE: true,
      NOT_ALLOWED_REFRESH_SOURCE: ['weibo', 'zhihu'],
      BRIEF_SOURCES: ['cls', 'eastmoney'],
      BRIEF_TOP_ITEMS_PER_SOURCE: 10,
      BRIEF_MAX_TOPICS: 12,
      NEWS_BRIEF_CATEGORIES: ['finance', 'tech'],
      NEWS_BRIEF_TOP_ITEMS_PER_SOURCE: 8,
      NEWS_BRIEF_MAX_ITEMS_PER_CATEGORY: 8,
      AI_MODEL: 'deepseek-v4-flash',
      OPENAI_API_BASE_URL: 'https://api.deepseek.com/v1',
      OPENAI_API_KEY: 'baseline-openai-key',
      AI_MAX_RETRIES: 2,
      X_POSTS_ENABLED: true,
      SOCIALDATA_API_KEY: 'baseline-socialdata-key',
      SOCIALDATA_TIMEOUT_MS: 15000,
      X_POSTS_DAILY_REQUEST_LIMIT: 600,
      MONITORS_ENABLED: false,
      EMAIL_SMTP_HOST: 'smtp.example.com:587',
      EMAIL_USER: 'sender@example.com',
      EMAIL_PASS: 'baseline-email-pass',
      EMAIL_TO: 'admin@example.com',
      FEISHU_WEBHOOK_URL: '',
      FEISHU_WEBHOOK_SECRET: '',
      DINGTALK_WEBHOOK_URL: '',
      DINGTALK_WEBHOOK_SECRET: '',
      TELEGRAM_BOT_TOKEN: '',
      TELEGRAM_CHAT_ID: '',
      WEBHOOK_URL: '',
      WEBHOOK_SECRET: '',
    });
  });

  it('overridesEqual 对列表顺序敏感', () => {
    expect(
      overridesEqual(
        { BRIEF_SOURCES: ['cls', 'eastmoney'] },
        { BRIEF_SOURCES: ['cls', 'eastmoney'] },
      ),
    ).toBe(true);
    // 顺序不同视为变化：顺序在 BRIEF_SOURCES / NEWS_BRIEF_CATEGORIES 里有语义
    expect(
      overridesEqual(
        { BRIEF_SOURCES: ['cls', 'eastmoney'] },
        { BRIEF_SOURCES: ['eastmoney', 'cls'] },
      ),
    ).toBe(false);
    expect(overridesEqual({}, {})).toBe(true);
    expect(overridesEqual({ CACHE_TTL: 900 }, {})).toBe(false);
    expect(overridesEqual({ CACHE_TTL: 900 }, { CACHE_TTL: 1200 })).toBe(false);
    expect(overridesEqual({ CACHE_TTL: 900 }, { CACHE_TTL: 900 })).toBe(true);
    expect(
      overridesEqual({ RSS_MODE: false }, { RSS_MODE: false, CACHE_TTL: 900 }),
    ).toBe(false);
  });

  it('validateOverrides 报告不在白名单内的键与非法值', () => {
    expect(
      validateOverrides({ NOT_A_SETTING: 1, CACHE_TTL: 0 }, context),
    ).toEqual([
      { field: 'NOT_A_SETTING', message: '不在可编辑白名单内' },
      { field: 'CACHE_TTL', message: '不能小于 1' },
    ]);
    expect(validateOverrides({ RSS_MODE: false }, context)).toEqual([]);
  });

  it('buildSettingFields 标记 baseline 来源并把列表选项挂到字段上', () => {
    const fields = buildSettingFields({ baseline, overrides: {}, context });

    expect(fields.every((field) => field.source === 'baseline')).toBe(true);
    expect(
      fields.find((field) => field.key === 'BRIEF_SOURCES')?.options,
    ).toEqual(context.sources);
    expect(
      fields.find((field) => field.key === 'NEWS_BRIEF_CATEGORIES')?.options,
    ).toEqual(context.categories);
    expect(
      fields.find((field) => field.key === 'CACHE_TTL'),
    ).not.toHaveProperty('options');
    // fieldOf 辅助函数与逐条断言保持同一份数据
    expect(fieldOf({}, 'CACHE_TTL')).toMatchObject({
      source: 'baseline',
      baselineValue: 3600,
      effectiveValue: 3600,
    });
  });

  it('buildSettingGroupView 按注册表顺序分组并带上分组说明', () => {
    const fields = buildSettingFields({ baseline, overrides: {}, context });
    const groups = buildSettingGroupView(fields);

    expect(groups.map((group) => group.group)).toEqual(
      SETTING_GROUPS.map((group) => group.group),
    );
    expect(groups.map((group) => group.label)).toEqual(
      SETTING_GROUPS.map((group) => group.label),
    );
    expect(groups.every((group) => (group.description ?? '').length > 0)).toBe(
      true,
    );
    expect(groups.flatMap((group) => group.fields)).toHaveLength(fields.length);
    expect(
      groups
        .find((group) => group.group === 'model')
        ?.fields.map((field) => field.key),
    ).toEqual([
      'AI_MODEL',
      'OPENAI_API_BASE_URL',
      'OPENAI_API_KEY',
      'AI_MAX_RETRIES',
    ]);
    expect(
      groups
        .find((group) => group.group === 'x-posts')
        ?.fields.map((field) => field.key),
    ).toEqual([
      'X_POSTS_ENABLED',
      'SOCIALDATA_API_KEY',
      'SOCIALDATA_TIMEOUT_MS',
      'X_POSTS_DAILY_REQUEST_LIMIT',
    ]);
    expect(
      groups
        .find((group) => group.group === 'monitors')
        ?.fields.map((field) => field.key),
    ).toEqual(['MONITORS_ENABLED']);
    expect(
      groups
        .find((group) => group.group === 'notifications')
        ?.fields.map((field) => field.key),
    ).toEqual([
      'EMAIL_SMTP_HOST',
      'EMAIL_USER',
      'EMAIL_PASS',
      'EMAIL_TO',
      'FEISHU_WEBHOOK_URL',
      'FEISHU_WEBHOOK_SECRET',
      'DINGTALK_WEBHOOK_URL',
      'DINGTALK_WEBHOOK_SECRET',
      'TELEGRAM_BOT_TOKEN',
      'TELEGRAM_CHAT_ID',
      'WEBHOOK_URL',
      'WEBHOOK_SECRET',
    ]);
  });

  it('密钥字段只下发「是否已配置」，真实值不出现在响应里', () => {
    const baselineField = fieldOf({}, 'SOCIALDATA_API_KEY');
    expect(baselineField).toMatchObject({
      secret: true,
      configured: true,
      baselineConfigured: true,
      baselineValue: '',
      effectiveValue: '',
      source: 'baseline',
    });
    expect(JSON.stringify(baselineField)).not.toContain(
      'baseline-socialdata-key',
    );

    const overridden = fieldOf(
      { SOCIALDATA_API_KEY: 'override-socialdata-key' },
      'SOCIALDATA_API_KEY',
    );
    expect(overridden).toMatchObject({
      secret: true,
      configured: true,
      baselineConfigured: true,
      source: 'override',
      baselineValue: '',
      effectiveValue: '',
    });
    expect(JSON.stringify(overridden)).not.toContain('override-socialdata-key');

    const empty = buildSettingFields({
      baseline: { ...baseline, SOCIALDATA_API_KEY: '' },
      overrides: {},
      context,
    }).find((field) => field.key === 'SOCIALDATA_API_KEY');
    expect(empty).toMatchObject({
      secret: true,
      configured: false,
      baselineConfigured: false,
    });

    const openaiBaselineField = fieldOf({}, 'OPENAI_API_KEY');
    expect(openaiBaselineField).toMatchObject({
      secret: true,
      configured: true,
      baselineConfigured: true,
      baselineValue: '',
      effectiveValue: '',
      source: 'baseline',
    });
    expect(JSON.stringify(openaiBaselineField)).not.toContain(
      'baseline-openai-key',
    );

    const openaiOverridden = fieldOf(
      { OPENAI_API_KEY: 'override-openai-key' },
      'OPENAI_API_KEY',
    );
    expect(openaiOverridden).toMatchObject({
      secret: true,
      configured: true,
      baselineConfigured: true,
      source: 'override',
      baselineValue: '',
      effectiveValue: '',
    });
    expect(JSON.stringify(openaiOverridden)).not.toContain(
      'override-openai-key',
    );
  });

  it('模型接口地址允许留空，只接受无凭据的 http/https URL', () => {
    expect(validateSettingValue('OPENAI_API_BASE_URL', '', context)).toEqual({
      ok: true,
      value: '',
    });
    expect(
      validateSettingValue(
        'OPENAI_API_BASE_URL',
        '  https://api.deepseek.com/v1  ',
        context,
      ),
    ).toEqual({ ok: true, value: 'https://api.deepseek.com/v1' });
    expect(
      validateSettingValue(
        'OPENAI_API_BASE_URL',
        'http://127.0.0.1:11434/v1',
        context,
      ),
    ).toEqual({ ok: true, value: 'http://127.0.0.1:11434/v1' });
    expect(
      validateSettingValue(
        'OPENAI_API_BASE_URL',
        'ftp://example.test/v1',
        context,
      ),
    ).toMatchObject({ ok: false, message: '只支持 http/https 地址' });
    expect(
      validateSettingValue('OPENAI_API_BASE_URL', 'not a url', context),
    ).toMatchObject({ ok: false });
    expect(
      validateSettingValue(
        'OPENAI_API_BASE_URL',
        'https://user:pass@example.test/v1',
        context,
      ),
    ).toMatchObject({ ok: false, message: '地址不能包含用户名或密码' });
    expect(
      validateSettingValue(
        'OPENAI_API_BASE_URL',
        'https://example.test/' + 'x'.repeat(2048),
        context,
      ),
    ).toMatchObject({ ok: false });
    expect(
      validateSettingValue('OPENAI_API_BASE_URL', null, context),
    ).toMatchObject({ ok: false });
  });

  it('buildSettingFields 为接口地址暴露 url 格式与允许留空', () => {
    const field = fieldOf({}, 'OPENAI_API_BASE_URL');

    expect(field).toMatchObject({
      type: 'string',
      format: 'url',
      allowEmpty: true,
      baselineValue: 'https://api.deepseek.com/v1',
      effectiveValue: 'https://api.deepseek.com/v1',
      source: 'baseline',
    });
    expect(
      fieldOf(
        { OPENAI_API_BASE_URL: 'https://api.openai.com/v1' },
        'OPENAI_API_BASE_URL',
      ),
    ).toMatchObject({
      effectiveValue: 'https://api.openai.com/v1',
      source: 'override',
    });
  });

  it('validateSettingValue 对密钥 trim 后保存，拒绝空值、纯空白与超长值', () => {
    for (const key of [
      'SOCIALDATA_API_KEY',
      'OPENAI_API_KEY',
      'EMAIL_PASS',
    ] as const) {
      expect(validateSettingValue(key, '  key-value  ', context)).toEqual({
        ok: true,
        value: 'key-value',
      });
      expect(validateSettingValue(key, '   ', context)).toMatchObject({
        ok: false,
      });
      expect(validateSettingValue(key, '', context)).toMatchObject({
        ok: false,
      });
      expect(validateSettingValue(key, 'x'.repeat(513), context)).toMatchObject(
        { ok: false },
      );
      expect(validateSettingValue(key, 42, context)).toMatchObject({
        ok: false,
      });
    }
  });

  it('EMAIL_PASS 密钥字段只下发是否已配置', () => {
    const baselineField = fieldOf({}, 'EMAIL_PASS');
    expect(baselineField).toMatchObject({
      secret: true,
      configured: true,
      baselineConfigured: true,
      baselineValue: '',
      effectiveValue: '',
      source: 'baseline',
    });
    expect(JSON.stringify(baselineField)).not.toContain('baseline-email-pass');

    const emptyField = buildSettingFields({
      baseline: { ...baseline, EMAIL_PASS: '' },
      overrides: {},
      context,
    }).find((field) => field.key === 'EMAIL_PASS');
    expect(emptyField).toMatchObject({
      secret: true,
      configured: false,
      baselineConfigured: false,
    });
  });

  it('EMAIL_SMTP_HOST 与 EMAIL_USER 允许留空，非空时校验格式', () => {
    expect(validateSettingValue('EMAIL_SMTP_HOST', '', context)).toEqual({
      ok: true,
      value: '',
    });
    expect(
      validateSettingValue('EMAIL_SMTP_HOST', '  smtp.qq.com  ', context),
    ).toEqual({
      ok: true,
      value: 'smtp.qq.com',
    });
    expect(
      validateSettingValue('EMAIL_SMTP_HOST', 'smtp.gmail.com:587', context),
    ).toEqual({
      ok: true,
      value: 'smtp.gmail.com:587',
    });
    expect(
      validateSettingValue('EMAIL_SMTP_HOST', 'http://smtp.qq.com', context),
    ).toMatchObject({ ok: false });
    expect(
      validateSettingValue('EMAIL_SMTP_HOST', 'smtp.qq.com:99999', context),
    ).toMatchObject({ ok: false });

    expect(validateSettingValue('EMAIL_USER', '', context)).toEqual({
      ok: true,
      value: '',
    });
    expect(
      validateSettingValue('EMAIL_USER', '  ops@example.com  ', context),
    ).toEqual({
      ok: true,
      value: 'ops@example.com',
    });
    expect(
      validateSettingValue('EMAIL_USER', 'invalid-email', context),
    ).toMatchObject({ ok: false });

    expect(validateSettingValue('EMAIL_TO', '', context)).toEqual({
      ok: true,
      value: '',
    });
    expect(
      validateSettingValue(
        'EMAIL_TO',
        '  admin1@example.com, admin2@example.com  ',
        context,
      ),
    ).toEqual({
      ok: true,
      value: 'admin1@example.com, admin2@example.com',
    });
    expect(
      validateSettingValue('EMAIL_TO', 'a@example.com, A@example.com', context),
    ).toMatchObject({ ok: false });
    expect(
      validateSettingValue('EMAIL_TO', 'a@example.com, ', context),
    ).toMatchObject({ ok: false });
    expect(
      validateSettingValue('EMAIL_TO', 'bad-email', context),
    ).toMatchObject({ ok: false });
  });
});
