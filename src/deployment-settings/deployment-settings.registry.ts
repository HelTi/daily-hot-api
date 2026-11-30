import { ConfigService } from '@nestjs/config';
import { ConnectionString } from 'mongodb-connection-string-url';

/**
 * 启动层「部署配置」注册表。
 *
 * Mongo / Redis 连接参数在建立连接前就必须确定，而运行时配置本身存在
 * MongoDB 里，无法自举覆盖连接串。因此这几项单独存放在启动层 JSON 文件，
 * 由 `bootstrap()` 在创建 Nest 应用前写入 `process.env`，保存后重启生效。
 *
 * 这里只放连接级参数，不放业务运行时配置；业务配置仍走
 * `src/runtime-settings/settings.registry.ts`。
 */

export interface DeploymentSettings {
  MONGODB_URI: string;
  REDIS_HOST: string;
  REDIS_PORT: number;
  REDIS_PASSWORD: string;
}

export type RedisDeploymentSettings = Omit<DeploymentSettings, 'MONGODB_URI'>;

export type DeploymentSettingKey = keyof DeploymentSettings;

/** 部署配置文件里的覆盖集：只含被显式覆盖的键。 */
export type DeploymentOverride = Partial<DeploymentSettings>;

export type DeploymentSettingType = 'string' | 'integer';

export interface DeploymentSettingDefinition {
  key: DeploymentSettingKey;
  group: 'mongodb' | 'redis';
  groupLabel: string;
  label: string;
  type: DeploymentSettingType;
  /** 含凭据或密码：HTTP 响应只返回是否已配置与脱敏预览。 */
  secret: boolean;
  min?: number;
  max?: number;
  maxLength?: number;
  appliesOn: string;
  description?: string;
}

/** 部署配置文件名，固定放在启动配置文件（`.env`）所在目录。 */
export const DEPLOYMENT_SETTINGS_FILE_NAME = 'deployment-settings.json';

/** 启动层记录的结构版本；不认识时拒绝启动，避免旧程序覆盖新字段。 */
export const DEPLOYMENT_SETTINGS_SCHEMA_VERSION = 1;

/** 与 `DatabaseModule` 共用的 Mongo 默认地址，避免两处默认值漂移。 */
export const DEFAULT_MONGODB_URI = 'mongodb://localhost:27017/daily-hot-api';

/** `bootstrap()` 解析后写入的内部变量，供管理 API 定位同一个文件。 */
export const DEPLOYMENT_SETTINGS_FILE_ENV = 'DAILY_HOT_API_DEPLOYMENT_FILE';

export const DEPLOYMENT_SETTING_DEFINITIONS: readonly DeploymentSettingDefinition[] =
  [
    {
      key: 'MONGODB_URI',
      group: 'mongodb',
      groupLabel: 'MongoDB',
      label: 'MongoDB 连接串',
      type: 'string',
      secret: true,
      maxLength: 2048,
      appliesOn:
        '重启进程后生效（管理后台的登录、配置覆盖与任务记录都存储在这个库）',
      description:
        '支持 mongodb:// 或 mongodb+srv://，可以包含账号密码。修改前请先测试连接。恢复继承后会在重启时使用启动配置中的地址。',
    },
    {
      key: 'REDIS_HOST',
      group: 'redis',
      groupLabel: 'Redis',
      label: 'Redis 地址',
      type: 'string',
      secret: false,
      maxLength: 255,
      appliesOn: '重启进程后生效',
      description: '主机名或 IP；Redis 不可用时缓存会降级到内存。',
    },
    {
      key: 'REDIS_PORT',
      group: 'redis',
      groupLabel: 'Redis',
      label: 'Redis 端口',
      type: 'integer',
      secret: false,
      min: 1,
      max: 65535,
      appliesOn: '重启进程后生效',
    },
    {
      key: 'REDIS_PASSWORD',
      group: 'redis',
      groupLabel: 'Redis',
      label: 'Redis 密码',
      type: 'string',
      secret: true,
      maxLength: 512,
      appliesOn: '重启进程后生效',
      description:
        '只写不读。已有密码时，更换 Redis 地址或端口须为新目标填写密码或选择无密码；启动密码仅用于启动配置的地址和端口。',
    },
  ];

export const DEPLOYMENT_SETTING_KEYS: readonly DeploymentSettingKey[] =
  DEPLOYMENT_SETTING_DEFINITIONS.map((definition) => definition.key);

const DEFINITIONS_BY_KEY = new Map<
  DeploymentSettingKey,
  DeploymentSettingDefinition
>(
  DEPLOYMENT_SETTING_DEFINITIONS.map((definition) => [
    definition.key,
    definition,
  ]),
);

export function isDeploymentSettingKey(
  key: string,
): key is DeploymentSettingKey {
  return DEFINITIONS_BY_KEY.has(key as DeploymentSettingKey);
}

export function getDeploymentSettingDefinition(
  key: DeploymentSettingKey,
): DeploymentSettingDefinition {
  const definition = DEFINITIONS_BY_KEY.get(key);
  if (!definition) throw new Error(`未注册的部署配置键: ${key}`);
  return definition;
}

/** 启动值：Mongo 空串沿用数据库模块的默认地址。 */
export function readRunningDeploymentSettings(
  config: ConfigService,
): DeploymentSettings {
  return {
    MONGODB_URI:
      config.getOrThrow<string>('MONGODB_URI').trim() || DEFAULT_MONGODB_URI,
    REDIS_HOST: config.getOrThrow<string>('REDIS_HOST'),
    REDIS_PORT: config.getOrThrow<number>('REDIS_PORT'),
    REDIS_PASSWORD: config.getOrThrow<string>('REDIS_PASSWORD'),
  };
}

export function mergeDeploymentSettings(
  baseline: DeploymentSettings,
  overrides: DeploymentOverride,
): DeploymentSettings {
  return { ...baseline, ...overrides };
}

export function sameRedisTarget(
  left: RedisDeploymentSettings,
  right: RedisDeploymentSettings,
): boolean {
  return (
    left.REDIS_HOST === right.REDIS_HOST && left.REDIS_PORT === right.REDIS_PORT
  );
}

export function inheritsRedisPasswordAtDifferentTarget(
  baseline: RedisDeploymentSettings,
  overrides: DeploymentOverride,
): boolean {
  return (
    baseline.REDIS_PASSWORD !== '' &&
    overrides.REDIS_PASSWORD === undefined &&
    !sameRedisTarget(baseline, { ...baseline, ...overrides })
  );
}

export type DeploymentValidationResult =
  { ok: true; value: string | number } | { ok: false; message: string };

/** 逐键校验并规范化部署配置覆盖值。 */
export function validateDeploymentSettingValue(
  key: DeploymentSettingKey,
  raw: unknown,
): DeploymentValidationResult {
  const definition = getDeploymentSettingDefinition(key);

  switch (key) {
    case 'MONGODB_URI': {
      if (typeof raw !== 'string') {
        return { ok: false, message: '必须是字符串' };
      }
      const value = raw.trim();
      if (value.length === 0) {
        // 覆盖值不能为空；恢复启动配置请用 reset。
        return {
          ok: false,
          message: '不能为空；恢复启动配置请使用「继承启动配置」',
        };
      }
      if (value.length > (definition.maxLength ?? 2048)) {
        return {
          ok: false,
          message: `长度不能超过 ${definition.maxLength} 个字符`,
        };
      }
      if (/\s/.test(value)) {
        return { ok: false, message: '连接串不能包含空白字符' };
      }
      if (
        !value.startsWith('mongodb://') &&
        !value.startsWith('mongodb+srv://')
      ) {
        return {
          ok: false,
          message: '必须以 mongodb:// 或 mongodb+srv:// 开头',
        };
      }
      if (!parseMongoUri(value)) {
        return {
          ok: false,
          message: 'MongoDB 连接串的主机、端口或数据库名称格式无效',
        };
      }
      return { ok: true, value };
    }
    case 'REDIS_HOST': {
      if (typeof raw !== 'string') {
        return { ok: false, message: '必须是字符串' };
      }
      const value = raw.trim();
      if (value.length === 0) {
        return { ok: false, message: '不能为空' };
      }
      if (value.length > (definition.maxLength ?? 255)) {
        return {
          ok: false,
          message: `长度不能超过 ${definition.maxLength} 个字符`,
        };
      }
      if (/[\s/]/.test(value)) {
        return {
          ok: false,
          message: '只填写主机名或 IP，不要包含协议、端口或路径',
        };
      }
      return { ok: true, value };
    }
    case 'REDIS_PORT': {
      if (typeof raw !== 'number' || !Number.isInteger(raw)) {
        return { ok: false, message: '必须是整数' };
      }
      if (raw < (definition.min ?? 1) || raw > (definition.max ?? 65535)) {
        return {
          ok: false,
          message: `取值范围 ${definition.min ?? 1}–${definition.max ?? 65535}`,
        };
      }
      return { ok: true, value: raw };
    }
    case 'REDIS_PASSWORD': {
      if (typeof raw !== 'string') {
        return { ok: false, message: '必须是字符串' };
      }
      if (/[\r\n]/.test(raw)) {
        return { ok: false, message: '不能包含换行' };
      }
      if (raw.length > (definition.maxLength ?? 512)) {
        return {
          ok: false,
          message: `长度不能超过 ${definition.maxLength} 个字符`,
        };
      }
      // 空串是一次显式覆盖：表示无密码。
      return { ok: true, value: raw };
    }
    default:
      return { ok: false, message: '不支持的部署配置键' };
  }
}

/** 校验整批覆盖集；返回错误列表（空表示全部合法）。 */
export function validateDeploymentOverrides(
  overrides: Record<string, unknown>,
): Array<{ field: string; message: string }> {
  const errors: Array<{ field: string; message: string }> = [];
  for (const [key, value] of Object.entries(overrides)) {
    if (!isDeploymentSettingKey(key)) {
      errors.push({ field: key, message: '不在部署配置白名单内' });
      continue;
    }
    const result = validateDeploymentSettingValue(key, value);
    if (!result.ok) errors.push({ field: key, message: result.message });
  }
  return errors;
}

/** 规范化覆盖集，保留注册表键顺序。 */
export function normalizeDeploymentOverrides(
  overrides: Record<string, unknown>,
): DeploymentOverride {
  const normalized: DeploymentOverride = {};
  for (const key of DEPLOYMENT_SETTING_KEYS) {
    if (!Object.prototype.hasOwnProperty.call(overrides, key)) continue;
    const result = validateDeploymentSettingValue(key, overrides[key]);
    if (!result.ok) continue;
    Object.assign(normalized, { [key]: result.value });
  }
  return normalized;
}

/** 使用 MongoDB 驱动的 URI 解析器，且解析时无需建立连接或加载 TLS 文件。 */
export function parseMongoUri(uri: string): ConnectionString | null {
  try {
    const parsed = new ConnectionString(uri);
    for (const host of parsed.hosts) {
      const address = new URL(`mongodb://${host}`);
      if (!address.hostname || address.port === '0' || /[#\\]/.test(host))
        return null;
      // 驱动会对主机（包括编码后的 Unix socket）和库名做 URI 解码。
      decodeURIComponent(address.hostname);
    }
    decodeURIComponent(parsed.pathname);
    return parsed;
  } catch {
    return null;
  }
}

/** MongoDB 预览仅从解析结果取协议、主机列表和库名。 */
export function maskMongoUri(uri: string): string {
  const parsed = parseMongoUri(uri);
  return parsed
    ? `${parsed.protocol}//${parsed.hosts.join(',')}${parsed.pathname}`
    : '';
}

/** 密钥字段的「已配置」判定。 */
export function isDeploymentSecretConfigured(
  key: DeploymentSettingKey,
  value: string | number | undefined | null,
): boolean {
  if (value === undefined || value === null) return false;
  if (key === 'REDIS_PASSWORD') return String(value).length > 0;
  return String(value).length > 0;
}
