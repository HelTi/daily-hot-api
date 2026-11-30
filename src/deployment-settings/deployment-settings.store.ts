import { randomUUID } from 'crypto';
import { mkdir, open, readFile, rename, unlink } from 'fs/promises';
import { dirname, join, resolve } from 'path';
import {
  DEPLOYMENT_SETTING_KEYS,
  DEPLOYMENT_SETTINGS_FILE_ENV,
  DEPLOYMENT_SETTINGS_FILE_NAME,
  DEPLOYMENT_SETTINGS_SCHEMA_VERSION,
  DeploymentOverride,
  normalizeDeploymentOverrides,
  validateDeploymentOverrides,
} from './deployment-settings.registry';

/**
 * 部署配置文件读写。
 *
 * 文件位于启动配置文件（`.env`）同目录，默认名为 `deployment-settings.json`。
 * 只有 `bootstrap()` 在创建 Nest 应用前读取它；管理后台保存后需要重启进程才
 * 生效。文件权限设为 0600，并在覆盖写之前把旧文件备份为 `.bak`。
 */

export interface DeploymentSettingsFileState {
  /** 文件不存在时为 0。 */
  revision: number;
  overrides: DeploymentOverride;
  updatedAt: string | null;
  updatedBy: string | null;
  exists: boolean;
}

const EMPTY_STATE: DeploymentSettingsFileState = {
  revision: 0,
  overrides: {},
  updatedAt: null,
  updatedBy: null,
  exists: false,
};

export class DeploymentSettingsFileError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'DeploymentSettingsFileError';
  }
}

/** 部署配置文件路径：与 CLI 选定的 `.env` 同目录；直接启动时用 cwd。 */
export function resolveDeploymentSettingsPath(envFile?: string | null): string {
  const configured = envFile?.trim();
  if (configured) {
    return join(dirname(resolve(configured)), DEPLOYMENT_SETTINGS_FILE_NAME);
  }
  return resolve(process.cwd(), DEPLOYMENT_SETTINGS_FILE_NAME);
}

/**
 * 当前进程使用的部署配置文件路径。
 * `bootstrap()` 会在启动时写入内部环境变量，保证管理 API 与启动加载一致。
 */
export function currentDeploymentSettingsPath(): string {
  const fromEnv = process.env[DEPLOYMENT_SETTINGS_FILE_ENV]?.trim();
  return fromEnv ? resolve(fromEnv) : resolveDeploymentSettingsPath(null);
}

const writesByPath = new Map<string, Promise<void>>();

/** 同进程内串行执行同一文件的读版本、备份和替换。 */
export async function withDeploymentSettingsFileLock<T>(
  path: string,
  operation: () => Promise<T>,
): Promise<T> {
  const previous = writesByPath.get(path) ?? Promise.resolve();
  const result = previous.then(operation);
  const tail = result.then(
    () => undefined,
    () => undefined,
  );
  writesByPath.set(path, tail);
  try {
    return await result;
  } finally {
    if (writesByPath.get(path) === tail) writesByPath.delete(path);
  }
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * 读取并校验部署配置文件；文件不存在返回空状态。
 * 任何结构/取值错误都抛出 `DeploymentSettingsFileError`，由启动流程 fail fast。
 */
export async function readDeploymentSettingsFile(
  path: string,
): Promise<DeploymentSettingsFileState> {
  let text: string;
  try {
    text = await readFile(path, 'utf8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
      return EMPTY_STATE;
    }
    throw new DeploymentSettingsFileError(
      `无法读取部署配置文件（${(error as Error).message}）`,
    );
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new DeploymentSettingsFileError('部署配置文件不是合法 JSON');
  }
  if (!isPlainObject(parsed)) {
    throw new DeploymentSettingsFileError('部署配置文件必须是 JSON 对象');
  }
  if (parsed.schemaVersion !== DEPLOYMENT_SETTINGS_SCHEMA_VERSION) {
    throw new DeploymentSettingsFileError(
      `部署配置文件 schemaVersion=${String(parsed.schemaVersion)}，` +
        `本程序支持 ${DEPLOYMENT_SETTINGS_SCHEMA_VERSION}`,
    );
  }
  const revision = parsed.revision;
  if (
    typeof revision !== 'number' ||
    !Number.isInteger(revision) ||
    revision < 0
  ) {
    throw new DeploymentSettingsFileError(
      '部署配置文件 revision 必须是非负整数',
    );
  }
  const overrides = parsed.overrides ?? {};
  if (!isPlainObject(overrides)) {
    throw new DeploymentSettingsFileError('部署配置文件 overrides 必须是对象');
  }
  const unknownKeys = Object.keys(overrides).filter(
    (key) => !(DEPLOYMENT_SETTING_KEYS as readonly string[]).includes(key),
  );
  if (unknownKeys.length > 0) {
    throw new DeploymentSettingsFileError(
      `部署配置文件包含未知键：${unknownKeys.join('、')}`,
    );
  }
  const errors = validateDeploymentOverrides(overrides);
  if (errors.length > 0) {
    const message = errors.map((error) => error.field).join('、');
    throw new DeploymentSettingsFileError(
      `部署配置文件中的覆盖值不合法：${message}`,
    );
  }

  return {
    revision,
    overrides: normalizeDeploymentOverrides(overrides),
    updatedAt: typeof parsed.updatedAt === 'string' ? parsed.updatedAt : null,
    updatedBy: typeof parsed.updatedBy === 'string' ? parsed.updatedBy : null,
    exists: true,
  };
}

/**
 * 原子写入部署配置文件：临时文件 + rename，旧文件备份为 `.bak`。
 * 调用方在同一把锁内读取版本并调用此函数。
 */
export async function writeDeploymentSettingsFile(
  path: string,
  input: {
    revision: number;
    overrides: DeploymentOverride;
    updatedBy: string;
  },
): Promise<void> {
  const payload =
    JSON.stringify(
      {
        schemaVersion: DEPLOYMENT_SETTINGS_SCHEMA_VERSION,
        revision: input.revision,
        updatedAt: new Date().toISOString(),
        updatedBy: input.updatedBy,
        overrides: input.overrides,
      },
      null,
      2,
    ) + '\n';
  try {
    await mkdir(dirname(path), { recursive: true });
    // 保持备份尽力写入的约定。备份与主文件采用相同的权限和替换方式。
    try {
      await writePrivateFile(`${path}.bak`, await readFile(path, 'utf8'));
    } catch {
      // 旧文件不存在或不可备份时，仍尝试保存主文件。
    }
    await writePrivateFile(path, payload);
  } catch (error) {
    throw new DeploymentSettingsFileError(
      `无法写入部署配置文件（${(error as Error).message}）`,
    );
  }
}

async function writePrivateFile(path: string, content: string): Promise<void> {
  const temp = `${path.replace(/\.bak$/, '')}.tmp-${randomUUID()}`;
  const file = await open(temp, 'wx', 0o600);
  try {
    try {
      await file.chmod(0o600);
      await file.writeFile(content, 'utf8');
    } finally {
      await file.close();
    }
    await rename(temp, path);
  } catch (error) {
    await unlink(temp).catch(() => undefined);
    throw error;
  }
}
