import { isIP } from 'node:net';
import { z } from 'zod';
// 板块 code 的唯一事实来源在 registry；registry 只依赖类型定义、不反向
// 依赖 config，因此这里直接引用不会造成循环依赖。
import { NEWS_CATEGORY_PROFILES } from '../news-brief/categories/news-category.registry';

export const WORKFLOW_OFFICIAL_POLICY_PATTERN =
  /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,63}$/;
export const WORKFLOW_OFFICIAL_MAX_PREFIXES_PER_POLICY = 50;
export const WORKFLOW_OFFICIAL_MAX_MANAGED_POLICIES = 100;
export const WORKFLOW_OFFICIAL_PREFIX_MAX_LENGTH = 512;
export const WORKFLOW_OFFICIAL_DESCRIPTION_MAX_LENGTH = 200;

export const FORBIDDEN_OFFICIAL_POLICY_NAMES = new Set([
  '__proto__',
  'constructor',
  'prototype',
]);

export type OfficialSourcePrefixErrorReason =
  | 'empty'
  | 'too_long'
  | 'invalid_url'
  | 'https'
  | 'port'
  | 'credentials'
  | 'query_or_hash'
  | 'ip_or_localhost';

export function validateOfficialSourcePolicyName(
  raw: unknown,
): { ok: true; policy: string } | { ok: false; message: string } {
  if (typeof raw !== 'string') {
    return { ok: false, message: '策略名称必须是字符串' };
  }
  const policy = raw.trim();
  if (!policy) {
    return { ok: false, message: '策略名称不能为空' };
  }
  if (
    FORBIDDEN_OFFICIAL_POLICY_NAMES.has(policy) ||
    !WORKFLOW_OFFICIAL_POLICY_PATTERN.test(policy)
  ) {
    return {
      ok: false,
      message:
        '策略名称须以字母或数字开头，仅允许字母、数字、_ 或 -（1–64 字符）',
    };
  }
  return { ok: true, policy };
}

export function validateOfficialSourcePrefix(
  raw: unknown,
):
  | { ok: true; normalized: string }
  | { ok: false; reason: OfficialSourcePrefixErrorReason; message: string } {
  if (typeof raw !== 'string' || !raw.trim()) {
    return { ok: false, reason: 'empty', message: 'URL 前缀不能为空' };
  }
  const trimmed = raw.trim();
  if (trimmed.length > WORKFLOW_OFFICIAL_PREFIX_MAX_LENGTH) {
    return {
      ok: false,
      reason: 'too_long',
      message: `URL 前缀长度不能超过 ${WORKFLOW_OFFICIAL_PREFIX_MAX_LENGTH} 字符`,
    };
  }
  let parsedUrl: URL;
  try {
    parsedUrl = new URL(trimmed);
  } catch {
    return {
      ok: false,
      reason: 'invalid_url',
      message: `不是合法的 URL：${trimmed}`,
    };
  }
  const host = parsedUrl.hostname.replace(/^\[|\]$/g, '');
  if (parsedUrl.protocol !== 'https:') {
    return {
      ok: false,
      reason: 'https',
      message: `仅允许 https:// 协议：${trimmed}`,
    };
  }
  if (parsedUrl.port !== '' && parsedUrl.port !== '443') {
    return {
      ok: false,
      reason: 'port',
      message: `仅允许默认 443 端口：${trimmed}`,
    };
  }
  if (parsedUrl.username || parsedUrl.password) {
    return {
      ok: false,
      reason: 'credentials',
      message: `不允许在 URL 中包含用户名或密码：${trimmed}`,
    };
  }
  if (parsedUrl.search || parsedUrl.hash) {
    return {
      ok: false,
      reason: 'query_or_hash',
      message: `URL 前缀不允许包含查询参数（?）或锚点（#）：${trimmed}`,
    };
  }
  const lowerHost = host.toLowerCase();
  if (
    isIP(host) !== 0 ||
    lowerHost === 'localhost' ||
    lowerHost.endsWith('.localhost')
  ) {
    return {
      ok: false,
      reason: 'ip_or_localhost',
      message: `不允许使用 IP 字面量或 localhost：${trimmed}`,
    };
  }
  return { ok: true, normalized: `${parsedUrl.origin}${parsedUrl.pathname}` };
}

export function validateOfficialSourcePrefixes(
  rawList: unknown,
):
  | { ok: true; prefixes: string[] }
  | { ok: false; index?: number; message: string } {
  if (!Array.isArray(rawList) || rawList.length === 0) {
    return {
      ok: false,
      message: '请至少填写 1 条允许的 HTTPS 官网前缀',
    };
  }
  if (rawList.length > WORKFLOW_OFFICIAL_MAX_PREFIXES_PER_POLICY) {
    return {
      ok: false,
      message: `单条策略最多配置 ${WORKFLOW_OFFICIAL_MAX_PREFIXES_PER_POLICY} 个 URL 前缀`,
    };
  }
  const normalized: string[] = [];
  const seen = new Set<string>();
  for (let index = 0; index < rawList.length; index += 1) {
    const res = validateOfficialSourcePrefix(rawList[index]);
    if (!res.ok) {
      return { ok: false, index, message: res.message };
    }
    if (!seen.has(res.normalized)) {
      seen.add(res.normalized);
      normalized.push(res.normalized);
    }
  }
  return { ok: true, prefixes: normalized };
}

/**
 * 校验 `WORKFLOWS_OFFICIAL_SOURCES`：JSON 对象，键为策略名，值为允许的 HTTPS 站点及路径前缀数组。
 * 拒绝非 HTTPS、非默认 443 端口、含凭据、含查询/片段及所有 IP 字面量。
 */
export function parseWorkflowsOfficialSources(
  raw: string,
): Record<string, string[]> {
  const trimmed = raw.trim();
  if (!trimmed) return {};
  const parsed: unknown = JSON.parse(trimmed);
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error('WORKFLOWS_OFFICIAL_SOURCES must be a JSON object');
  }
  const result: Record<string, string[]> = {};
  for (const [policy, urls] of Object.entries(
    parsed as Record<string, unknown>,
  )) {
    if (
      FORBIDDEN_OFFICIAL_POLICY_NAMES.has(policy) ||
      !WORKFLOW_OFFICIAL_POLICY_PATTERN.test(policy)
    ) {
      throw new Error(`Invalid official source policy name: ${policy}`);
    }
    if (!Array.isArray(urls) || urls.length === 0) {
      throw new Error(
        `Policy "${policy}" must map to a non-empty array of HTTPS prefixes`,
      );
    }
    const normalized: string[] = [];
    for (const entry of urls) {
      if (typeof entry !== 'string' || !entry.trim()) {
        throw new Error(`Policy "${policy}" contains an empty URL entry`);
      }
      const parsedUrl = new URL(entry.trim());
      const host = parsedUrl.hostname.replace(/^\[|\]$/g, '');
      if (parsedUrl.protocol !== 'https:') {
        throw new Error(`Policy "${policy}" URL must use https: ${entry}`);
      }
      if (parsedUrl.port !== '' && parsedUrl.port !== '443') {
        throw new Error(
          `Policy "${policy}" URL must use default port 443: ${entry}`,
        );
      }
      if (parsedUrl.username || parsedUrl.password) {
        throw new Error(
          `Policy "${policy}" URL must not contain credentials: ${entry}`,
        );
      }
      if (parsedUrl.search || parsedUrl.hash) {
        throw new Error(
          `Policy "${policy}" URL prefix must not contain query or hash: ${entry}`,
        );
      }
      const lowerHost = host.toLowerCase();
      if (
        isIP(host) !== 0 ||
        lowerHost === 'localhost' ||
        lowerHost.endsWith('.localhost')
      ) {
        throw new Error(
          `Policy "${policy}" URL must not target IP literals or localhost: ${entry}`,
        );
      }
      normalized.push(`${parsedUrl.origin}${parsedUrl.pathname}`);
    }
    result[policy] = [...new Set(normalized)];
  }
  return result;
}

const envBoolean = (fallback: boolean) =>
  z.preprocess((value) => {
    if (value === undefined) return fallback;
    if (value === 'true' || value === true) return true;
    if (value === 'false' || value === false) return false;
    return value;
  }, z.boolean());

/** 管理模式：off 完全使用启动配置；read 读取覆盖；manage 额外开放后台。 */
export const adminModeSchema = z.enum(['off', 'read', 'manage']);
export type AdminModeValue = z.infer<typeof adminModeSchema>;

/** 回环地址允许本地开发用明文 HTTP；其余地址必须 HTTPS。 */
const LOOPBACK_HOSTNAMES = new Set(['127.0.0.1', '::1', '[::1]', 'localhost']);

/**
 * 管理员凭据只允许来自部署者指定的服务端 `.env` 文件。
 *
 * 进程变量里可能残留同名的旧值（CLI 的 `applyEnvFile()` 不会覆盖已有变量），
 * 因此这两个字段不进入 `configValidationSchema`，只由凭据加载器对文件原文校验。
 */
export const adminCredentialsSchema = z.object({
  ADMIN_USERNAME: z.string().min(1).max(64),
  ADMIN_PASSWORD: z.string().min(16).max(128),
});

/**
 * `ADMIN_ORIGIN` 必须是浏览器访问后台的完整 Origin：协议 + 主机 + 端口，
 * 不带路径、查询串、片段或用户信息。校验后统一规范化为 `URL.origin` 形态。
 */
export const adminOriginSchema = z
  .string()
  .trim()
  .min(1)
  .refine((value) => {
    try {
      const url = new URL(value);
      return url.protocol === 'http:' || url.protocol === 'https:';
    } catch {
      return false;
    }
  }, 'ADMIN_ORIGIN must be an absolute http(s) URL')
  .refine((value) => {
    const url = new URL(value);
    return (
      url.pathname === '/' &&
      url.search === '' &&
      url.hash === '' &&
      url.username === '' &&
      url.password === ''
    );
  }, 'ADMIN_ORIGIN must not contain a path, query, fragment or credentials')
  .refine((value) => {
    const url = new URL(value);
    return url.protocol === 'https:' || LOOPBACK_HOSTNAMES.has(url.hostname);
  }, 'ADMIN_ORIGIN must use HTTPS unless it points at a loopback address')
  .transform((value) => new URL(value).origin);

/**
 * 会话密钥：至少 32 个随机字节的 Base64URL 编码（43 个字符起）。
 * 规范化回写校验可以挡住带 `=` 填充或标准 Base64 字符（`+`、`/`）的写法，
 * 因为 HMAC 的输入编码不同会让多实例之间对不上。
 */
export const adminSessionSecretSchema = z
  .string()
  .trim()
  .min(43)
  .refine((value) => {
    const decoded = Buffer.from(value, 'base64url');
    return decoded.length >= 32 && decoded.toString('base64url') === value;
  }, 'ADMIN_SESSION_SECRET must be canonical Base64URL of at least 32 bytes');

export const adminDeploymentSchema = z.object({
  ADMIN_ORIGIN: adminOriginSchema,
  ADMIN_SESSION_SECRET: adminSessionSecretSchema,
});

export const configValidationSchema = z.object({
  PORT: z.coerce.number().int().min(1).max(65535).default(6689),
  // 监听地址。默认 0.0.0.0 保持既有行为（容器/反代需要）；
  // 只给本机使用时设为 127.0.0.1，服务就不会暴露到局域网。
  HOST: z
    .string()
    .trim()
    .min(1)
    .default('0.0.0.0')
    .refine((value) => !/\s/u.test(value), 'HOST must not contain whitespace'),
  CACHE_TTL: z.coerce.number().default(3600),
  REQUEST_TIMEOUT: z.coerce.number().int().min(1000).default(6000),
  // 管理后台。默认 off：不读覆盖、不挂载页面/接口，无 Mongo 的 CLI 与 Skill 场景照常启动。
  ADMIN_MODE: adminModeSchema.default('off'),
  // 以下两项由管理模式的启动校验按需读取；off/read 下允许留空。
  ADMIN_ORIGIN: z.string().trim().default(''),
  ADMIN_SESSION_SECRET: z.string().trim().default(''),
  ALLOWED_DOMAIN: z.string().default('*'),
  RSS_MODE: envBoolean(false),
  REDIS_HOST: z.string().default('127.0.0.1'),
  REDIS_PORT: z.coerce.number().default(6379),
  REDIS_PASSWORD: z.string().default(''),
  NOT_ALLOWED_REFRESH_SOURCE: z.string().default(''),
  IGNORE_SAVE_SOURCES: z.string().default(''),
  MONGODB_URI: z.string().default(''),
  // 定时任务配置
  SCHEDULER_AUTO_START: envBoolean(false),
  SCHEDULER_CRON_EXPRESSION: z.string().default('0 */12 * * *'),
  // 消息通知（邮件 / 飞书 / 钉钉 / Telegram / Webhook 推送）
  EMAIL_SMTP_HOST: z.string().trim().default(''),
  EMAIL_USER: z.string().trim().default(''),
  EMAIL_PASS: z.string().trim().default(''),
  EMAIL_TO: z.string().trim().default(''),
  FEISHU_WEBHOOK_URL: z.string().trim().default(''),
  FEISHU_WEBHOOK_SECRET: z.string().trim().default(''),
  DINGTALK_WEBHOOK_URL: z.string().trim().default(''),
  DINGTALK_WEBHOOK_SECRET: z.string().trim().default(''),
  TELEGRAM_BOT_TOKEN: z.string().trim().default(''),
  TELEGRAM_CHAT_ID: z.string().trim().default(''),
  WEBHOOK_URL: z.string().trim().default(''),
  WEBHOOK_SECRET: z.string().trim().default(''),
  // X 账号采集
  X_POSTS_ENABLED: envBoolean(false),
  SOCIALDATA_API_KEY: z.string().trim().default(''),
  SOCIALDATA_TIMEOUT_MS: z.coerce
    .number()
    .int()
    .min(1000)
    .max(30000)
    .default(15000),
  X_POSTS_DAILY_REQUEST_LIMIT: z.coerce.number().int().positive().default(600),
  // 每日简报配置
  BRIEF_ENABLED: envBoolean(false),
  BRIEF_CRON_EXPRESSION: z.string().default('0 12 * * *'),
  BRIEF_TIMEZONE: z.string().default('Asia/Shanghai'),
  BRIEF_SOURCES: z
    .string()
    .default('cls,yicai,wallstreet,jin10,tonghuashun,eastmoney,gelonghui'),
  BRIEF_LOOKBACK_HOURS: z.coerce.number().default(24),
  BRIEF_TOP_ITEMS_PER_SOURCE: z.coerce.number().default(10),
  // 上限与 ai-analysis.client.ts 的 PROMPT_BUDGET.maxTopics 对齐：
  // 超出的主题进不了提示词，只会白付搜索费用，所以启动时就拒绝。
  BRIEF_MAX_TOPICS: z.coerce.number().int().min(1).max(12).default(12),
  // 下限 1：之前靠 service 里的 `ttl > 0 ? ttl : 默认值` 兜底，改为启动时直接拒绝非法值
  BRIEF_STOCK_RANKING_CACHE_TTL: z.coerce.number().min(1).default(43200),
  BRIEF_GENERATING_TIMEOUT_MINUTES: z.coerce.number().min(1).default(30),
  BRIEF_SOURCE_CONCURRENCY: z.coerce.number().min(1).default(3),
  BRIEF_SEARCH_CONCURRENCY: z.coerce.number().min(1).default(3),
  BRIEF_SEARCH_PROVIDERS: z
    .string()
    .default('tavily,deepseek')
    .refine((value) => {
      const names = value
        .split(',')
        .map((name) => name.trim())
        .filter(Boolean);
      return (
        names.every((name) => name === 'tavily' || name === 'deepseek') &&
        new Set(names).size === names.length
      );
    }, 'BRIEF_SEARCH_PROVIDERS must contain unique tavily/deepseek names'),
  OPENAI_API_KEY: z.string().default(''),
  OPENAI_API_BASE_URL: z.string().default(''),
  AI_MODEL: z.string().default('deepseek-v4-flash'),
  AI_TIMEOUT_MS: z.coerce.number().min(1000).default(120000),
  AI_MAX_RETRIES: z.coerce.number().min(0).default(2),
  TAVILY_API_KEY: z.string().default(''),
  TAVILY_MAX_RESULTS: z.coerce.number().default(5),
  TAVILY_TIMEOUT_MS: z.coerce.number().min(1000).default(10000),
  DEEPSEEK_SEARCH_API_KEY: z.string().default(''),
  DEEPSEEK_SEARCH_MAX_RESULTS: z.coerce
    .number()
    .int()
    .min(1)
    .max(50)
    .default(5),
  DEEPSEEK_SEARCH_TIMEOUT_MS: z.coerce.number().min(1000).default(10000),
  // 通用新闻简报配置
  NEWS_BRIEF_ENABLED: envBoolean(false),
  NEWS_BRIEF_CRON_EXPRESSION: z.string().default('30 8 * * *'),
  NEWS_BRIEF_TIMEZONE: z.string().default('Asia/Shanghai'),
  NEWS_BRIEF_CATEGORIES: z
    .string()
    .default('finance,general,tech,sports')
    .refine(
      (value) => {
        const codes = value
          .split(',')
          .map((code) => code.trim())
          .filter(Boolean);
        // 板块 code 必须唯一且都存在于代码内 registry；放在配置校验里
        // 是为了在建立 Mongo/Redis 连接之前就干净地退出，而不是运行期才失败。
        return (
          codes.length > 0 &&
          new Set(codes).size === codes.length &&
          codes.every((code) =>
            NEWS_CATEGORY_PROFILES.some((profile) => profile.code === code),
          )
        );
      },
      `NEWS_BRIEF_CATEGORIES must contain unique enabled category codes (${NEWS_CATEGORY_PROFILES.map((profile) => profile.code).join(', ')})`,
    ),
  NEWS_BRIEF_LOOKBACK_HOURS: z.coerce.number().min(1).default(24),
  NEWS_BRIEF_TOP_ITEMS_PER_SOURCE: z.coerce
    .number()
    .int()
    .min(1)
    .max(20)
    .default(8),
  // 上限与 news-brief-ai.client.ts 的 PROMPT_BUDGET 对齐：超出的条目进不了提示词
  NEWS_BRIEF_MAX_CANDIDATES: z.coerce
    .number()
    .int()
    .min(10)
    .max(40)
    .default(40),
  NEWS_BRIEF_MAX_ITEMS_PER_CATEGORY: z.coerce
    .number()
    .int()
    .min(3)
    .max(10)
    .default(8),
  NEWS_BRIEF_SOURCE_CONCURRENCY: z.coerce.number().min(1).default(3),
  NEWS_BRIEF_CATEGORY_CONCURRENCY: z.coerce
    .number()
    .int()
    .min(1)
    .max(4)
    .default(1),
  NEWS_BRIEF_GENERATING_TIMEOUT_MINUTES: z.coerce.number().min(1).default(30),
  // 产品要求前端不允许触发生成接口：默认关闭，仅运维临时开启
  NEWS_BRIEF_MANUAL_GENERATE_ENABLED: envBoolean(false),
  // P1 搜索增强：默认关闭（会产生额外搜索费用）
  NEWS_BRIEF_SEARCH_ENABLED: envBoolean(false),
  NEWS_BRIEF_SEARCH_MAX_QUERIES: z.coerce
    .number()
    .int()
    .min(1)
    .max(8)
    .default(6),
  NEWS_BRIEF_SEARCH_CONCURRENCY: z.coerce.number().min(1).default(3),
  // 产品要求：单条搜索词上限 2000 字
  NEWS_BRIEF_SEARCH_QUERY_MAX_CHARS: z.coerce
    .number()
    .int()
    .min(100)
    .max(2000)
    .default(2000),
  NEWS_BRIEF_SEARCH_PROVIDERS: z
    .string()
    .default('tavily,deepseek')
    .refine((value) => {
      const names = value
        .split(',')
        .map((name) => name.trim())
        .filter(Boolean);
      return (
        names.every((name) => name === 'tavily' || name === 'deepseek') &&
        new Set(names).size === names.length
      );
    }, 'NEWS_BRIEF_SEARCH_PROVIDERS must contain unique tavily/deepseek names'),
  // 自定义简报工作流配置（默认关闭，需配合 ADMIN_MODE=read|manage 与 MongoDB 使用）
  WORKFLOWS_ENABLED: envBoolean(false),
  WORKFLOWS_OFFICIAL_SOURCES: z
    .string()
    .default('{}')
    .refine((value) => {
      try {
        parseWorkflowsOfficialSources(value);
        return true;
      } catch {
        return false;
      }
    }, 'WORKFLOWS_OFFICIAL_SOURCES must be a valid JSON map of policy -> HTTPS URL prefixes without IP literals'),
  // 智能监控配置（默认关闭，需配合 ADMIN_MODE=read|manage 与 MongoDB 使用）
  MONITORS_ENABLED: envBoolean(false),
});

export type ConfigType = z.infer<typeof configValidationSchema>;
