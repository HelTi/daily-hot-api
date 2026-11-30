import { ConfigService } from '@nestjs/config';
import {
  DEFAULT_MONGODB_URI,
  DEPLOYMENT_SETTING_KEYS,
  isDeploymentSettingKey,
  maskMongoUri,
  mergeDeploymentSettings,
  normalizeDeploymentOverrides,
  readRunningDeploymentSettings,
  validateDeploymentOverrides,
  validateDeploymentSettingValue,
} from './deployment-settings.registry';

/** 部署配置注册表是纯函数模块，不依赖 Nest 容器。 */
describe('deployment-settings.registry', () => {
  const running = {
    MONGODB_URI: 'mongodb://db-host:27017/daily-hot-api',
    REDIS_HOST: '127.0.0.1',
    REDIS_PORT: 6379,
    REDIS_PASSWORD: '',
  };

  it('MONGODB_URI 只接受 mongodb:// / mongodb+srv:// 且拒绝空白与空串', () => {
    expect(
      validateDeploymentSettingValue(
        'MONGODB_URI',
        '  mongodb://user:pass@db:27017/app  ',
      ),
    ).toEqual({ ok: true, value: 'mongodb://user:pass@db:27017/app' });
    expect(
      validateDeploymentSettingValue(
        'MONGODB_URI',
        'mongodb+srv://cluster.example.com/app',
      ),
    ).toEqual({ ok: true, value: 'mongodb+srv://cluster.example.com/app' });
    expect(validateDeploymentSettingValue('MONGODB_URI', '')).toMatchObject({
      ok: false,
    });
    expect(
      validateDeploymentSettingValue('MONGODB_URI', 'http://db:27017/app'),
    ).toMatchObject({
      ok: false,
      message: '必须以 mongodb:// 或 mongodb+srv:// 开头',
    });
    expect(
      validateDeploymentSettingValue('MONGODB_URI', 'mongodb://a b'),
    ).toMatchObject({ ok: false, message: '连接串不能包含空白字符' });
    expect(validateDeploymentSettingValue('MONGODB_URI', 42)).toMatchObject({
      ok: false,
    });
    expect(
      validateDeploymentSettingValue(
        'MONGODB_URI',
        'mongodb://' + 'x'.repeat(2048),
      ),
    ).toMatchObject({ ok: false });
  });

  it('REDIS_HOST 拒绝协议/端口/路径与空白', () => {
    expect(validateDeploymentSettingValue('REDIS_HOST', ' redis ')).toEqual({
      ok: true,
      value: 'redis',
    });
    expect(validateDeploymentSettingValue('REDIS_HOST', '127.0.0.1')).toEqual({
      ok: true,
      value: '127.0.0.1',
    });
    expect(validateDeploymentSettingValue('REDIS_HOST', '::1')).toEqual({
      ok: true,
      value: '::1',
    });
    expect(
      validateDeploymentSettingValue('REDIS_HOST', 'redis://redis:6379'),
    ).toMatchObject({ ok: false });
    expect(
      validateDeploymentSettingValue('REDIS_HOST', 're dis'),
    ).toMatchObject({ ok: false });
    expect(validateDeploymentSettingValue('REDIS_HOST', '')).toMatchObject({
      ok: false,
    });
  });

  it.each([
    'mongodb://',
    'mongodb://db:abc/app',
    'mongodb://db:65536/app',
    'mongodb://db:0/app',
    'mongodb+srv://cluster.example.com:27017/app',
    'mongodb://db,,other/app',
  ])('拒绝结构无效的 MongoDB 连接串 %s', (uri) => {
    expect(validateDeploymentSettingValue('MONGODB_URI', uri)).toMatchObject({
      ok: false,
    });
    expect(maskMongoUri(uri)).toBe('');
  });

  it('REDIS_PORT 只接受 1–65535 的整数', () => {
    expect(validateDeploymentSettingValue('REDIS_PORT', 6379)).toEqual({
      ok: true,
      value: 6379,
    });
    expect(validateDeploymentSettingValue('REDIS_PORT', 0)).toMatchObject({
      ok: false,
    });
    expect(validateDeploymentSettingValue('REDIS_PORT', 65536)).toMatchObject({
      ok: false,
    });
    expect(validateDeploymentSettingValue('REDIS_PORT', 63.5)).toMatchObject({
      ok: false,
    });
    expect(validateDeploymentSettingValue('REDIS_PORT', '6379')).toMatchObject({
      ok: false,
    });
  });

  it('REDIS_PASSWORD 允许空串，拒绝换行与超长值', () => {
    expect(validateDeploymentSettingValue('REDIS_PASSWORD', '')).toEqual({
      ok: true,
      value: '',
    });
    expect(
      validateDeploymentSettingValue('REDIS_PASSWORD', ' p@ss word '),
    ).toEqual({ ok: true, value: ' p@ss word ' });
    expect(
      validateDeploymentSettingValue('REDIS_PASSWORD', 'line1\nline2'),
    ).toMatchObject({ ok: false, message: '不能包含换行' });
    expect(
      validateDeploymentSettingValue('REDIS_PASSWORD', 'x'.repeat(513)),
    ).toMatchObject({ ok: false });
  });

  it('未知键被白名单拒绝', () => {
    expect(isDeploymentSettingKey('PORT')).toBe(false);
    expect(isDeploymentSettingKey('MONGODB_URI')).toBe(true);
    expect(
      validateDeploymentOverrides({ PORT: 6689, REDIS_HOST: 'redis' }),
    ).toEqual([
      expect.objectContaining({
        field: 'PORT',
        message: '不在部署配置白名单内',
      }),
    ]);
  });

  it('normalizeDeploymentOverrides 只保留合法键并按注册表顺序', () => {
    expect(
      normalizeDeploymentOverrides({
        REDIS_PASSWORD: 'secret',
        REDIS_HOST: ' redis ',
        NOT_A_KEY: 'x',
      }),
    ).toEqual({ REDIS_HOST: 'redis', REDIS_PASSWORD: 'secret' });
  });

  it('mergeDeploymentSettings 用覆盖项合并启动值', () => {
    expect(
      mergeDeploymentSettings(running, {
        REDIS_HOST: 'cache',
        REDIS_PORT: 6380,
      }),
    ).toEqual({ ...running, REDIS_HOST: 'cache', REDIS_PORT: 6380 });
  });

  it('readRunningDeploymentSettings 把空 Mongo 串回退到默认地址', () => {
    const values: Record<string, unknown> = {
      MONGODB_URI: '',
      REDIS_HOST: '127.0.0.1',
      REDIS_PORT: 6379,
      REDIS_PASSWORD: '',
    };
    const config = {
      getOrThrow: (key: string) => values[key],
    } as unknown as ConfigService;

    expect(readRunningDeploymentSettings(config).MONGODB_URI).toBe(
      DEFAULT_MONGODB_URI,
    );
    values.MONGODB_URI = 'mongodb://db:27017/app';
    expect(readRunningDeploymentSettings(config).MONGODB_URI).toBe(
      'mongodb://db:27017/app',
    );
  });

  it('maskMongoUri 只显示协议、主机列表和库名', () => {
    expect(
      maskMongoUri(
        'mongodb://user:pass@db1:27017,[::1]:27018/app?proxyPassword=fixture&retryWrites=true',
      ),
    ).toBe('mongodb://db1:27017,[::1]:27018/app');
    expect(maskMongoUri('mongodb://db:27017/app')).toBe(
      'mongodb://db:27017/app',
    );
    expect(
      maskMongoUri(
        'mongodb+srv://user:pass@cluster.example.com/app?authMechanismProperties=fixture',
      ),
    ).toBe('mongodb+srv://cluster.example.com/app');
    expect(maskMongoUri('mongodb://%2Ftmp%2Fmongo.sock/app')).toBe(
      'mongodb://%2Ftmp%2Fmongo.sock/app',
    );
  });

  it('键顺序固定，供响应与表单渲染复用', () => {
    expect(DEPLOYMENT_SETTING_KEYS).toEqual([
      'MONGODB_URI',
      'REDIS_HOST',
      'REDIS_PORT',
      'REDIS_PASSWORD',
    ]);
  });
});
