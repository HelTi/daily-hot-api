import { Logger } from '@nestjs/common';
import {
  DEPLOYMENT_SETTING_KEYS,
  DEPLOYMENT_SETTINGS_FILE_ENV,
  DeploymentSettingKey,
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
  if (!state.exists) {
    return { path, applied: [] };
  }

  const applied: DeploymentSettingKey[] = [];
  for (const key of DEPLOYMENT_SETTING_KEYS) {
    if (!Object.prototype.hasOwnProperty.call(state.overrides, key)) continue;
    process.env[key] = String(state.overrides[key]);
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
