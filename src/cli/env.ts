import { existsSync, readFileSync } from 'fs';
import * as dotenv from 'dotenv';
import { CliError } from './errors';
import { DEFAULT_HOST, DEFAULT_PORT } from './paths';

function parseEnvFile(envFile: string): dotenv.DotenvParseOutput {
  if (!existsSync(envFile)) {
    throw new CliError(`配置文件不存在: ${envFile}`);
  }

  try {
    return dotenv.parse(readFileSync(envFile));
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    throw new CliError(`读取配置文件失败: ${envFile} (${reason})`);
  }
}

/**
 * 把 .env 文件合并进给定的 env 对象。
 *
 * 规则与 dotenv 默认行为一致：已经存在的环境变量不会被文件覆盖，
 * 因此命令行 --port、shell 导出的变量优先于 .env。唯一的例外是 ADMIN_MODE，
 * 由 `resolveAdminModeFromEnvFile()` 单独处理。
 *
 * @returns 实际从文件中写入的变量名（不返回值，避免泄露密钥）
 */
export function applyEnvFile(
  envFile: string,
  env: NodeJS.ProcessEnv = process.env,
): string[] {
  const parsed = parseEnvFile(envFile);

  const applied: string[] = [];
  for (const [key, value] of Object.entries(parsed)) {
    if (env[key] === undefined) {
      env[key] = value;
      applied.push(key);
    }
  }
  return applied;
}

/**
 * 端口优先级：--port > 环境变量 PORT（含 .env）> 默认 6689。
 */
export function resolvePort(
  flagPort: number | undefined,
  env: NodeJS.ProcessEnv = process.env,
): number {
  if (flagPort !== undefined) {
    return flagPort;
  }

  const raw = (env.PORT ?? '').trim();
  if (!raw) {
    return DEFAULT_PORT;
  }

  if (!/^\d+$/.test(raw)) {
    throw new CliError(`环境变量 PORT 配置无效: "${raw}"，应为 1-65535 的整数`);
  }

  const port = Number(raw);
  if (port < 1 || port > 65535) {
    throw new CliError(`环境变量 PORT 配置无效: "${raw}"，应为 1-65535 的整数`);
  }
  return port;
}

/**
 * 监听地址优先级：--host > 环境变量 HOST（含 .env）> 默认 0.0.0.0。
 */
export function resolveHost(
  flagHost: string | undefined,
  env: NodeJS.ProcessEnv = process.env,
): string {
  const flag = flagHost?.trim();
  if (flag) {
    return flag;
  }

  const raw = (env.HOST ?? '').trim();
  if (!raw) {
    return DEFAULT_HOST;
  }
  return raw;
}

/**
 * 管理模式只认 CLI 选定的配置文件。
 *
 * 设计约定（admin-console-design §4.1 / §7.4.3）：CLI 选定配置文件后，前台与
 * 派生的后台进程都从该文件取 `ADMIN_MODE`，缺省或留空即 `off`。这样父进程里
 * 残留的 `ADMIN_MODE=manage`（例如运维 shell 为另一套部署导出）不会带进 Agent
 * Skill 的最小实例——否则 bootstrap 会去加载该文件里并不存在的管理员凭据而
 * 启动失败。其他变量仍保持「进程环境变量优先于文件」的既有优先级，凭据本来
 * 就只从文件读取。
 */
export function resolveAdminModeFromEnvFile(
  envFile: string,
  _env: NodeJS.ProcessEnv = process.env,
): string {
  void _env; // 保留签名与调用方一致；这里刻意不读 env，避免父进程变量泄漏。
  const parsed = parseEnvFile(envFile);
  return (parsed.ADMIN_MODE ?? '').trim() || 'off';
}
