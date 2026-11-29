import { createHmac, randomBytes, scrypt, timingSafeEqual } from 'crypto';
import { readFile } from 'fs/promises';
import { join } from 'path';
import { parse as parseDotenv } from 'dotenv';
import type { ZodError } from 'zod';
import {
  adminCredentialsSchema,
  adminDeploymentSchema,
} from '../../config/validation.schema';

/**
 * 管理员凭据与访问控制的启动准备。
 *
 * 凭据**只**取自部署者指定的服务端 `.env` 文件：CLI 的 `applyEnvFile()` 会
 * 保留同名进程变量，单看 `ConfigService` 无法证明账号密码来自哪个文件，所以
 * 这里直接用 `dotenv.parse` 读文件原文，再用同一份 Schema 校验。
 *
 * 启动失败时错误只列字段名，绝不回显值。
 */

/**
 * 启动校验失败的字段说明。
 *
 * 只描述**规则**，不回显任何值：报错会进终端和日志，凭据不能出现在那里。
 * 之前只列字段名，遇到「密码短了」这种情况维护者只能猜。
 */
const ADMIN_FIELD_HINTS: Record<string, string> = {
  ADMIN_USERNAME: '需要 1–64 个字符，区分大小写',
  ADMIN_PASSWORD: '需要 16–128 个字符，按原文校验',
  ADMIN_ORIGIN:
    '需要浏览器访问后台的完整 Origin，如 https://ops.example.com；非回环地址必须用 https',
  ADMIN_SESSION_SECRET:
    '需要至少 32 个随机字节的 Base64URL 编码（43 个字符起，不能带 = 填充）',
};

function describeInvalidAdminFields(error: ZodError): string {
  const seen = new Set<string>();
  const parts: string[] = [];
  for (const issue of error.issues) {
    const field = String(issue.path[0] ?? '');
    if (!field || seen.has(field)) continue;
    seen.add(field);
    const hint = ADMIN_FIELD_HINTS[field];
    parts.push(hint ? `${field}（${hint}）` : field);
  }
  return parts.join('；');
}

export class AdminConfigurationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'AdminConfigurationError';
  }
}

export interface PreparedAdminRuntime {
  username: string;
  /** scrypt 结果，仅用于登录比对；明文密码不保留。 */
  passwordHash: Buffer;
  passwordSalt: Buffer;
  /** 会话绑定的凭据版本标签（HMAC），换账号/密码/会话密钥后旧会话立即失效。 */
  credentialLabel: string;
  /** 规范化的 Base64URL 会话密钥。 */
  sessionSecret: string;
  /** 规范化的 Origin（协议 + 主机 + 端口）。 */
  origin: string;
}

/** scrypt 参数：N=16384 的内存用量约 16 MiB，在 Node 默认 maxmem 内。 */
const SCRYPT_KEY_LENGTH = 64;
const SCRYPT_SALT_BYTES = 16;

/** 会话 Cookie 名。前端不做读写，只由浏览器与 Guard 使用。 */
export const ADMIN_SESSION_COOKIE = 'dha_admin_session';

/** 写请求的 CSRF 头。 */
export const ADMIN_CSRF_HEADER = 'x-csrf-token';

let prepared: PreparedAdminRuntime | null = null;

function scryptAsync(password: string, salt: Buffer): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    scrypt(password, salt, SCRYPT_KEY_LENGTH, (error, derivedKey) => {
      if (error) {
        reject(error);
        return;
      }
      resolve(derivedKey);
    });
  });
}

/** 用启动时保存的盐重新推导，和保存值做等长常量时间比较。 */
async function verifyPassword(
  runtime: PreparedAdminRuntime,
  candidate: string,
): Promise<boolean> {
  const derived = await scryptAsync(candidate, runtime.passwordSalt);
  if (derived.length !== runtime.passwordHash.length) return false;
  return timingSafeEqual(derived, runtime.passwordHash);
}

/**
 * 凭据标签的 HMAC 输入。
 *
 * 用 JSON 数组编码而不是字符串拼接：账号或密码里出现分隔符时不会产生歧义
 * （`["a","b:c"]` 与 `["a:b","c"]` 的编码不同）。
 */
function credentialLabelInput(username: string, password: string): string {
  return JSON.stringify(['dha:admin-credential:v1', username, password]);
}

/** 定长的常量时间比较，避免长度差异泄露信息。 */
export function constantTimeEquals(left: string, right: string): boolean {
  const leftDigest = createHmac('sha256', 'dha:compare:v1')
    .update(left)
    .digest();
  const rightDigest = createHmac('sha256', 'dha:compare:v1')
    .update(right)
    .digest();
  return timingSafeEqual(leftDigest, rightDigest);
}

export interface PrepareAdminRuntimeOptions {
  /** CLI 选定的配置文件；直接启动时使用工作目录的 `.env`。 */
  envFile: string | null;
  cwd: string;
  /** 来自配置校验的 ADMIN_ORIGIN 原始值。 */
  origin: string;
  /** 来自配置校验的 ADMIN_SESSION_SECRET 原始值。 */
  sessionSecret: string;
}

/**
 * 校验部署配置并从文件加载管理员凭据。
 *
 * 只在 `ADMIN_MODE=manage` 时调用；off / read 不要求任何凭据。
 */
export async function prepareAdminRuntime(
  options: PrepareAdminRuntimeOptions,
): Promise<PreparedAdminRuntime> {
  const deployment = adminDeploymentSchema.safeParse({
    ADMIN_ORIGIN: options.origin,
    ADMIN_SESSION_SECRET: options.sessionSecret,
  });
  if (!deployment.success) {
    throw new AdminConfigurationError(
      `管理后台部署配置无效（ADMIN_MODE=manage）：${describeInvalidAdminFields(
        deployment.error,
      )}`,
    );
  }

  const credentialsFile = options.envFile ?? join(options.cwd, '.env');
  let content: string;
  try {
    content = await readFile(credentialsFile, 'utf8');
  } catch {
    throw new AdminConfigurationError(
      `无法读取管理后台凭据文件 ${credentialsFile}，需要 ADMIN_USERNAME 与 ADMIN_PASSWORD`,
    );
  }

  const fileEnv = parseDotenv(content);
  const credentials = adminCredentialsSchema.safeParse({
    ADMIN_USERNAME: fileEnv.ADMIN_USERNAME,
    ADMIN_PASSWORD: fileEnv.ADMIN_PASSWORD,
  });
  if (!credentials.success) {
    throw new AdminConfigurationError(
      `管理后台凭据无效（${credentialsFile}）：${describeInvalidAdminFields(
        credentials.error,
      )}`,
    );
  }

  const { ADMIN_USERNAME: username, ADMIN_PASSWORD: password } =
    credentials.data;
  const passwordSalt = randomBytes(SCRYPT_SALT_BYTES);
  const passwordHash = await scryptAsync(password, passwordSalt);
  const sessionSecret = deployment.data.ADMIN_SESSION_SECRET;

  const runtime: PreparedAdminRuntime = {
    username,
    passwordHash,
    passwordSalt,
    credentialLabel: createHmac('sha256', sessionSecret)
      .update(credentialLabelInput(username, password))
      .digest('base64url'),
    sessionSecret,
    origin: deployment.data.ADMIN_ORIGIN,
  };
  prepared = runtime;
  return runtime;
}

/** 已准备的运行时配置；manage 模式下未调用 `prepareAdminRuntime` 属于启动顺序错误。 */
export function getPreparedAdminRuntime(): PreparedAdminRuntime {
  if (!prepared) {
    throw new AdminConfigurationError(
      '管理后台凭据尚未初始化（ADMIN_MODE=manage 时需要先加载凭据文件）',
    );
  }
  return prepared;
}

/**
 * 校验登录凭据。
 *
 * 账号与密码都走常量时间比较；即使账号不匹配也继续跑一次 scrypt，
 * 避免通过响应时间区分「账号不存在」和「密码错误」。
 */
export async function verifyPreparedAdminCredentials(
  username: string,
  password: string,
): Promise<boolean> {
  const runtime = getPreparedAdminRuntime();
  const usernameMatches = constantTimeEquals(runtime.username, username);
  const passwordMatches = await verifyPassword(runtime, password);
  return usernameMatches && passwordMatches;
}

/** 测试与 CLI 复用：判断是否已经准备完成。 */
export function isAdminRuntimePrepared(): boolean {
  return prepared !== null;
}

/** 仅测试使用：清空已准备的运行时配置。 */
export function resetAdminRuntimeForTests(): void {
  prepared = null;
}
