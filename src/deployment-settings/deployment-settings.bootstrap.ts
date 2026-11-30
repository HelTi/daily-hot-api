import { Logger } from '@nestjs/common';
import { parse } from 'dotenv';
import { readFile } from 'fs/promises';
import { resolve } from 'path';
import { configValidationSchema } from '../config/validation.schema';
import {
  DEPLOYMENT_SETTING_KEYS,
  DEPLOYMENT_SETTINGS_FILE_ENV,
  DeploymentSettingKey,
  type DeploymentSettings,
  inheritsRedisPasswordAtDifferentTarget,
} from './deployment-settings.registry';
import {
  DeploymentSettingsFileError,
  readDeploymentSettingsFile,
  resolveDeploymentSettingsPath,
} from './deployment-settings.store';

/**
 * 启动期应用部署配置覆盖。
 *
 * 必须在 `NestFactory.create()` 之前调用：写入 `process.env` 后，ConfigModule
 * 读取的 `.env` 不会覆盖已有进程变量，因此部署文件对这些键优先于 `.env`。
 * 支持热更的值只有业务运行时配置；连接级参数改动后必须重启进程。
 */
export interface AppliedDeploymentSettings {
  path: string;
  applied: DeploymentSettingKey[];
}

interface StartupDeploymentSettings {
  baseline: Readonly<DeploymentSettings>;
  requiresMongoUri: boolean;
}

let startupSettings: StartupDeploymentSettings | undefined;

export function getStartupDeploymentSettings():
  Readonly<StartupDeploymentSettings> | undefined {
  return startupSettings;
}

async function readStartupSettings(): Promise<StartupDeploymentSettings> {
  // CLI 已把选中的文件合入进程变量。Nest 还会从 cwd/.env 补齐缺失的变量。
  const file = await readFile(resolve(process.cwd(), '.env'), 'utf8').catch(
    (error: NodeJS.ErrnoException) => {
      if (error.code === 'ENOENT') return '';
      throw error;
    },
  );
  const env = { ...parse(file), ...process.env };
  const schema = configValidationSchema.shape;
  const port = schema.REDIS_PORT.safeParse(env.REDIS_PORT);
  return {
    baseline: {
      MONGODB_URI: schema.MONGODB_URI.parse(env.MONGODB_URI),
      REDIS_HOST: schema.REDIS_HOST.parse(env.REDIS_HOST),
      // 部署文件可以修复启动配置中的无效端口。无效端口不能作为密码的可信目标。
      REDIS_PORT: port.success ? port.data : Number.NaN,
      REDIS_PASSWORD: schema.REDIS_PASSWORD.parse(env.REDIS_PASSWORD),
    },
    requiresMongoUri: env.NODE_ENV === 'production',
  };
}

export async function loadDeploymentSettings(
  envFile?: string | null,
): Promise<AppliedDeploymentSettings> {
  const logger = new Logger('DeploymentSettings');
  const path = resolveDeploymentSettingsPath(envFile ?? null);
  // 供管理 API 定位同一个文件；只在本进程内使用。
  process.env[DEPLOYMENT_SETTINGS_FILE_ENV] = path;
  let state;
  try {
    state = await readDeploymentSettingsFile(path);
  } catch (error) {
    const reason =
      error instanceof DeploymentSettingsFileError ? error.message : '未知错误';
    throw new Error(`部署配置加载失败：${reason}（文件：${path}）`);
  }
  startupSettings = await readStartupSettings();
  const { baseline } = startupSettings;
  // Nest 启动与后台恢复继承使用同一份未应用文件覆盖的配置。
  for (const key of DEPLOYMENT_SETTING_KEYS) {
    process.env[key] = String(baseline[key]);
  }
  if (!state.exists) {
    return { path, applied: [] };
  }

  const overrides = { ...state.overrides };
  if (inheritsRedisPasswordAtDifferentTarget(baseline, overrides)) {
    // 兼容已有部署文件：没有为新目标设置密码时，Redis 以无密码尝试连接。
    overrides.REDIS_PASSWORD = '';
    logger.warn(
      'Redis 目标与启动配置不同，已停止继承启动密码。请为该目标配置专用密码。',
    );
  }

  const applied: DeploymentSettingKey[] = [];
  for (const key of DEPLOYMENT_SETTING_KEYS) {
    const value = overrides[key];
    if (value === undefined) continue;
    process.env[key] = String(value);
    applied.push(key);
  }
  if (applied.length > 0) {
    // 只打印键名和文件路径，不打印连接串或密码。
    logger.log(
      `已从部署配置文件应用 ${applied.length} 项覆盖：${applied.join('、')}（${path}）`,
    );
  }
  return { path, applied };
}
