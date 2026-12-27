import { ConfigService } from '@nestjs/config';
import {
  isValidEmailAddress,
  parseEmailRecipients,
  parseSmtpHost,
} from '../notifications/channels/email-smtp.config';
import { NEWS_CATEGORY_PROFILES } from '../news-brief/categories/news-category.registry';
import type {
  AdminSettingField,
  AdminSettingGroup,
  AdminSettingGroupInfo,
  AdminSettingGroupView,
  AdminSettingOption,
  AdminSettingType,
  AdminSettingValue,
} from '../admin/contracts';

/**
 * 可在线修改的业务配置注册表。
 *
 * 这是后台写入白名单的唯一事实来源：DTO 只校验「形状」，具体某个键能不能写、
 * 写进去的取值是否合法，全部由这里判定。注册表同时提供：
 *
 * - `label` / `appliesOn` / 范围等界面元数据；
 * - 启动值（baseline）到类型化 JSON 的边界转换（逗号列表 => 数组）；
 * - 覆盖值的校验与规范化（trim、去重、选项集合）；
 * - `GET /api/admin/settings` 的行视图组装。
 *
 * 新增可编辑字段 = 在 `EditableSettings` 加键 + 在 `SETTING_DEFINITIONS` 加一项，
 * 不需要改控制器、DTO 或前端组件。
 */

/** 可在线修改的配置键及其类型化取值。 */
export interface EditableSettings {
  CACHE_TTL: number;
  REQUEST_TIMEOUT: number;
  RSS_MODE: boolean;
  NOT_ALLOWED_REFRESH_SOURCE: string[];
  BRIEF_SOURCES: string[];
  BRIEF_TOP_ITEMS_PER_SOURCE: number;
  BRIEF_MAX_TOPICS: number;
  NEWS_BRIEF_CATEGORIES: string[];
  NEWS_BRIEF_TOP_ITEMS_PER_SOURCE: number;
  NEWS_BRIEF_MAX_ITEMS_PER_CATEGORY: number;
  AI_MODEL: string;
  OPENAI_API_BASE_URL: string;
  OPENAI_API_KEY: string;
  AI_MAX_RETRIES: number;
  X_POSTS_ENABLED: boolean;
  SOCIALDATA_API_KEY: string;
  SOCIALDATA_TIMEOUT_MS: number;
  X_POSTS_DAILY_REQUEST_LIMIT: number;
  MONITORS_ENABLED: boolean;
  EMAIL_SMTP_HOST: string;
  EMAIL_USER: string;
  EMAIL_PASS: string;
  EMAIL_TO: string;
  FEISHU_WEBHOOK_URL: string;
  FEISHU_WEBHOOK_SECRET: string;
  DINGTALK_WEBHOOK_URL: string;
  DINGTALK_WEBHOOK_SECRET: string;
  TELEGRAM_BOT_TOKEN: string;
  TELEGRAM_CHAT_ID: string;
  WEBHOOK_URL: string;
  WEBHOOK_SECRET: string;
}

export type EditableSettingKey = keyof EditableSettings;

/** 覆盖集：只含被显式覆盖的键。 */
export type EditableOverride = Partial<EditableSettings>;

/** 列表型字段的可选值来源。 */
export type SettingOptionDomain = 'sources' | 'categories';

export interface SettingDefinition {
  key: EditableSettingKey;
  group: AdminSettingGroup;
  label: string;
  type: AdminSettingType;
  unit?: string;
  min?: number;
  max?: number;
  maxLength?: number;
  /** 顺序有意义（界面需要上下移动）。 */
  ordered: boolean;
  /** 是否允许空列表；字符串字段为空时表示「使用默认值」。 */
  allowEmpty: boolean;
  /** 字符串格式约束：url / email / email-list / smtp-host。 */
  format?: 'url' | 'email' | 'email-list' | 'smtp-host';
  /** 列表型字段的可选值来源。 */
  optionDomain?: SettingOptionDomain;
  /** 生效时机。 */
  appliesOn: string;
  description?: string;
  /**
   * 密钥类字段：值只写不读。后台响应只返回是否已配置，真实值不下发；
   * 数据库里的覆盖项仍是原文，供业务读取。
   */
  secret?: boolean;
}

/** 分组顺序即设置页标签页的顺序。 */
export const SETTING_GROUPS: readonly AdminSettingGroupInfo[] = [
  {
    group: 'hot',
    label: '热榜与缓存',
    description:
      '热榜抓取、HTTP 超时与默认缓存时长。保存后对之后的热榜请求生效，已写入的缓存按各自到期时间过期。',
  },
  {
    group: 'daily-brief',
    label: '每日简报',
    description:
      '每日简报的生成来源、候选规模与主题上限。保存后对下一次生成任务生效，正在生成的这一轮不受影响。',
  },
  {
    group: 'news-brief',
    label: '新闻简报',
    description:
      '新闻简报启用的板块与候选规模。保存后对下一次生成任务生效，历史数据仍可按任意已注册板块查询。',
  },
  {
    group: 'model',
    label: '共用模型',
    description:
      '每日简报、新闻简报、实时热点 AI 解读与简报工作流共用的模型标识、接口地址、API Key 与 SDK 重试次数。在线修改模型地址时，协议、主机和端口须与启动配置一致。',
  },
  {
    group: 'x-posts',
    label: 'X 帖子',
    description:
      'X 监控账号的采集开关、SocialData 凭据与请求额度。保存后对之后的访客请求和同步扫描生效；账号名单与同步间隔仍在「X 帖子 → 监控配置」中管理。',
  },
  {
    group: 'monitors',
    label: '智能监控',
    description:
      'X 帖子与热榜/快讯的 AI 监控总开关，支持在管理后台在线启停，无需修改 .env 或重启服务；规则、静音时段与每日配额在左侧「智能监控」页面管理。',
  },
  {
    group: 'notifications',
    label: '消息通知',
    description:
      '定时任务失败告警与自定义报告的多渠道推送配置：支持邮箱（SMTP）、飞书、钉钉、Telegram 与自定义 Webhook。',
  },
];

/** 注册表：顺序即表单行顺序。 */
export const SETTING_DEFINITIONS: readonly SettingDefinition[] = [
  {
    key: 'CACHE_TTL',
    group: 'hot',
    label: '默认缓存时长',
    type: 'integer',
    unit: '秒',
    min: 1,
    max: 604800,
    ordered: false,
    allowEmpty: false,
    appliesOn: '下一次使用默认时长的缓存写入；来源或调用方显式传入的 TTL 优先',
  },
  {
    key: 'REQUEST_TIMEOUT',
    group: 'hot',
    label: '默认请求超时',
    type: 'integer',
    unit: '毫秒',
    min: 1000,
    max: 120000,
    ordered: false,
    allowEmpty: false,
    appliesOn: '下一次使用默认超时的上游 HTTP 请求，GET 与 POST 都适用',
  },
  {
    key: 'RSS_MODE',
    group: 'hot',
    label: '热榜默认输出 RSS',
    type: 'boolean',
    ordered: false,
    allowEmpty: false,
    appliesOn: '下一次热榜请求；请求显式指定 rss 的行为不变',
  },
  {
    key: 'NOT_ALLOWED_REFRESH_SOURCE',
    group: 'hot',
    label: '禁止手动刷新的来源',
    type: 'list',
    ordered: false,
    allowEmpty: true,
    optionDomain: 'sources',
    appliesOn: '下一次热榜请求判定是否允许 noCache；可为空列表',
  },
  {
    key: 'BRIEF_SOURCES',
    group: 'daily-brief',
    label: '每日简报来源',
    type: 'list',
    ordered: true,
    allowEmpty: false,
    optionDomain: 'sources',
    appliesOn:
      '下一次每日简报；单次生成显式指定的来源优先，抓取时仍检查逐来源开关',
  },
  {
    key: 'BRIEF_TOP_ITEMS_PER_SOURCE',
    group: 'daily-brief',
    label: '每源候选条数',
    type: 'integer',
    unit: '条',
    min: 1,
    max: 20,
    ordered: false,
    allowEmpty: false,
    appliesOn: '下一次每日简报的候选抽取与历史查询',
  },
  {
    key: 'BRIEF_MAX_TOPICS',
    group: 'daily-brief',
    label: '最大主题数',
    type: 'integer',
    unit: '个',
    min: 1,
    max: 12,
    ordered: false,
    allowEmpty: false,
    appliesOn: '下一次每日简报的搜索增强与提示词主题上限',
  },
  {
    key: 'NEWS_BRIEF_CATEGORIES',
    group: 'news-brief',
    label: '启用的新闻板块',
    type: 'list',
    ordered: true,
    allowEmpty: false,
    optionDomain: 'categories',
    appliesOn:
      '下一次板块列表、digest 与生成任务；按日期或 latest 查询历史简报时仍可指定任何已注册板块',
  },
  {
    key: 'NEWS_BRIEF_TOP_ITEMS_PER_SOURCE',
    group: 'news-brief',
    label: '每源候选条数',
    type: 'integer',
    unit: '条',
    min: 1,
    max: 20,
    ordered: false,
    allowEmpty: false,
    appliesOn: '下一次新闻简报的候选抽取与历史查询',
  },
  {
    key: 'NEWS_BRIEF_MAX_ITEMS_PER_CATEGORY',
    group: 'news-brief',
    label: '每板块条数上限',
    type: 'integer',
    unit: '条',
    min: 3,
    max: 10,
    ordered: false,
    allowEmpty: false,
    appliesOn: '下一次新闻简报，与板块自身的条数上限共同生效（取较小值）',
  },
  {
    key: 'AI_MODEL',
    group: 'model',
    label: '模型标识',
    type: 'string',
    maxLength: 128,
    ordered: false,
    allowEmpty: false,
    appliesOn: '两类简报的下一次生成；请求发往当前的模型接口地址',
  },
  {
    key: 'OPENAI_API_BASE_URL',
    group: 'model',
    label: '模型接口地址',
    type: 'string',
    format: 'url',
    maxLength: 2048,
    ordered: false,
    allowEmpty: true,
    appliesOn:
      '用于两类简报的模型请求，鉴权密钥绑定到启动配置指定的协议、主机和端口',
    description:
      '可以修改接口路径。留空使用 SDK 默认地址，且该地址须与启动配置同源；选择「继承启动配置」可恢复启动地址。',
  },
  {
    key: 'OPENAI_API_KEY',
    group: 'model',
    label: '模型 API Key',
    type: 'string',
    maxLength: 512,
    ordered: false,
    allowEmpty: false,
    secret: true,
    appliesOn:
      '下一次模型请求（每日简报、新闻简报、实时热点 AI 解读与简报工作流）',
    description:
      '只写不读：保存后页面只显示是否已配置，不展示原文。留空不能保存；恢复继承会回到启动配置（.env）中的值。',
  },
  {
    key: 'AI_MAX_RETRIES',
    group: 'model',
    label: 'SDK HTTP 重试次数',
    type: 'integer',
    unit: '次',
    min: 0,
    max: 5,
    ordered: false,
    allowEmpty: false,
    appliesOn:
      '两类简报的下一次生成；0 表示关闭 SDK 的 HTTP 重试，内容解析重试另有规则',
  },
  {
    key: 'X_POSTS_ENABLED',
    group: 'x-posts',
    label: '启用 X 帖子模块',
    type: 'boolean',
    ordered: false,
    allowEmpty: false,
    appliesOn:
      '下一次访客请求与同步扫描；关闭后访客页和接口返回 404，调度器停止采集',
    description:
      '等同于 .env 的 X_POSTS_ENABLED，后台覆盖优先。关闭不会删除已存档帖子。',
  },
  {
    key: 'SOCIALDATA_API_KEY',
    group: 'x-posts',
    label: 'SocialData API Key',
    type: 'string',
    maxLength: 512,
    ordered: false,
    allowEmpty: false,
    secret: true,
    appliesOn: '下一次 SocialData 请求（资料校验、试查、搜索同步与手动同步）',
    description:
      '只写不读：保存后页面只显示是否已配置，不展示原文。留空不能保存；恢复继承会回到启动配置（.env）中的值。',
  },
  {
    key: 'SOCIALDATA_TIMEOUT_MS',
    group: 'x-posts',
    label: 'SocialData 请求超时',
    type: 'integer',
    unit: '毫秒',
    min: 1000,
    max: 30000,
    ordered: false,
    allowEmpty: false,
    appliesOn: '下一次 SocialData 请求；与本批同步剩余时间取较小值',
  },
  {
    key: 'X_POSTS_DAILY_REQUEST_LIMIT',
    group: 'x-posts',
    label: '每日请求上限',
    type: 'integer',
    unit: '次',
    min: 1,
    max: 100000,
    ordered: false,
    allowEmpty: false,
    appliesOn: '下一次付费请求的额度判断；按上海时区自然日零点重置',
  },
  {
    key: 'MONITORS_ENABLED',
    group: 'monitors',
    label: '启用智能监控',
    type: 'boolean',
    ordered: false,
    allowEmpty: false,
    appliesOn:
      '保存后本实例立即生效（其他实例 15 秒内同步）；关闭后停止后台监听与推送，不会删除已有规则和历史记录',
    description:
      '等同于 .env 的 MONITORS_ENABLED（默认 false），后台覆盖优先。无需重启即可在管理后台一键启停。',
  },
  {
    key: 'EMAIL_SMTP_HOST',
    group: 'notifications',
    label: 'SMTP 服务器地址',
    type: 'string',
    format: 'smtp-host',
    maxLength: 255,
    ordered: false,
    allowEmpty: true,
    appliesOn: '下一次定时任务失败告警或测试邮件',
    description:
      '填写主机名（默认 465 端口 SSL/TLS）或 主机:端口（如 smtp.gmail.com:587，非 465 端口使用 STARTTLS）；留空则关闭邮件推送。',
  },
  {
    key: 'EMAIL_USER',
    group: 'notifications',
    label: '发件邮箱账号',
    type: 'string',
    format: 'email',
    maxLength: 254,
    ordered: false,
    allowEmpty: true,
    appliesOn: '下一次定时任务失败告警或测试邮件',
    description: '仅用于 SMTP 登录认证与发件人地址；留空则关闭邮件推送。',
  },
  {
    key: 'EMAIL_PASS',
    group: 'notifications',
    label: '邮箱密码 / 授权码',
    type: 'string',
    maxLength: 512,
    ordered: false,
    allowEmpty: false,
    secret: true,
    appliesOn: '下一次定时任务失败告警或测试邮件',
    description:
      'QQ / 163 等邮箱请填写 SMTP 授权码。只写不读：保存后页面只显示是否已配置，不展示原文；恢复继承会回到启动配置（.env）中的值。',
  },
  {
    key: 'EMAIL_TO',
    group: 'notifications',
    label: '管理员收件邮箱',
    type: 'string',
    format: 'email-list',
    maxLength: 512,
    ordered: false,
    allowEmpty: true,
    appliesOn: '下一次定时任务失败告警或测试邮件',
    description:
      '指定接收告警与测试邮件的管理员邮箱；支持单个邮箱或英文逗号分隔的多个邮箱（最多 20 个）；留空则关闭邮件推送。',
  },
  {
    key: 'FEISHU_WEBHOOK_URL',
    group: 'notifications',
    label: '飞书机器人 Webhook 地址',
    type: 'string',
    format: 'url',
    maxLength: 512,
    ordered: false,
    allowEmpty: false,
    secret: true,
    appliesOn: '下一次定时任务失败告警或自定义任务推送',
    description:
      '飞书自定义机器人 Webhook 地址（仅允许 https://，只写不读；恢复继承可清回启动配置）。',
  },
  {
    key: 'FEISHU_WEBHOOK_SECRET',
    group: 'notifications',
    label: '飞书签名密钥（可选）',
    type: 'string',
    maxLength: 256,
    ordered: false,
    allowEmpty: false,
    secret: true,
    appliesOn: '下一次飞书机器人推送',
    description:
      '如飞书机器人开启了「签名校验」，填写对应密钥；未开启则保持未配置。',
  },
  {
    key: 'DINGTALK_WEBHOOK_URL',
    group: 'notifications',
    label: '钉钉机器人 Webhook 地址',
    type: 'string',
    format: 'url',
    maxLength: 512,
    ordered: false,
    allowEmpty: false,
    secret: true,
    appliesOn: '下一次定时任务失败告警或自定义任务推送',
    description:
      '钉钉自定义机器人 Webhook 地址（仅允许 https://，只写不读；恢复继承可清回启动配置）。',
  },
  {
    key: 'DINGTALK_WEBHOOK_SECRET',
    group: 'notifications',
    label: '钉钉加签密钥（可选）',
    type: 'string',
    maxLength: 256,
    ordered: false,
    allowEmpty: false,
    secret: true,
    appliesOn: '下一次钉钉机器人推送',
    description:
      '如钉钉机器人开启了「加签（SEC...）」，填写对应密钥；未开启则保持未配置。',
  },
  {
    key: 'TELEGRAM_BOT_TOKEN',
    group: 'notifications',
    label: 'Telegram Bot Token',
    type: 'string',
    maxLength: 256,
    ordered: false,
    allowEmpty: false,
    secret: true,
    appliesOn: '下一次定时任务失败告警或自定义任务推送',
    description:
      'Telegram BotFather 生成的 Bot Token（格式 <数字>:<密钥>，只写不读）。',
  },
  {
    key: 'TELEGRAM_CHAT_ID',
    group: 'notifications',
    label: 'Telegram Chat ID',
    type: 'string',
    maxLength: 128,
    ordered: false,
    allowEmpty: true,
    appliesOn: '下一次定时任务失败告警或自定义任务推送',
    description:
      '接收消息的个人/群组数字 ID 或公开频道名（如 -1001234567890 或 @channel）；留空关闭 Telegram 推送。',
  },
  {
    key: 'WEBHOOK_URL',
    group: 'notifications',
    label: '自定义 Webhook 地址',
    type: 'string',
    format: 'url',
    maxLength: 512,
    ordered: false,
    allowEmpty: false,
    secret: true,
    appliesOn: '下一次定时任务失败告警或自定义任务推送',
    description:
      '接收统一 JSON 推送的 HTTPS 接口地址（禁止内网/回环 IP，只写不读）。',
  },
  {
    key: 'WEBHOOK_SECRET',
    group: 'notifications',
    label: '自定义 Webhook 签名密钥（可选）',
    type: 'string',
    maxLength: 256,
    ordered: false,
    allowEmpty: false,
    secret: true,
    appliesOn: '下一次自定义 Webhook 推送',
    description:
      '配置后请求头将附带 X-Webhook-Timestamp 与 X-Webhook-Signature（HMAC-SHA256）。',
  },
];

const DEFINITIONS_BY_KEY = new Map<EditableSettingKey, SettingDefinition>(
  SETTING_DEFINITIONS.map((definition) => [definition.key, definition]),
);

export const EDITABLE_SETTING_KEYS: readonly EditableSettingKey[] =
  SETTING_DEFINITIONS.map((definition) => definition.key);

export function isEditableSettingKey(key: string): key is EditableSettingKey {
  return DEFINITIONS_BY_KEY.has(key as EditableSettingKey);
}

export function getSettingDefinition(
  key: EditableSettingKey,
): SettingDefinition {
  const definition = DEFINITIONS_BY_KEY.get(key);
  if (!definition) {
    // 只有类型被绕过时才会走到这里（例如 `as` 强转），属于编程错误。
    throw new Error(`未注册的设置键: ${key}`);
  }
  return definition;
}

/** 校验时可选的选项集合。来源来自启动时的来源发现，板块来自代码内注册表。 */
export interface SettingOptionsContext {
  sources: AdminSettingOption[];
  categories: AdminSettingOption[];
}

/** 板块选项是静态的，可直接从注册表生成。 */
export function categorySettingOptions(): AdminSettingOption[] {
  return NEWS_CATEGORY_PROFILES.map((profile) => ({
    value: profile.code,
    label: profile.name,
  }));
}

/** 某个列表字段的可选值；非列表字段返回 undefined。 */
export function listSettingOptions(
  key: EditableSettingKey,
  context: SettingOptionsContext,
): AdminSettingOption[] | undefined {
  const definition = getSettingDefinition(key);
  if (!definition.optionDomain) return undefined;
  return definition.optionDomain === 'sources'
    ? context.sources
    : context.categories;
}

/** 环境变量里的逗号列表在边界转换成数组，HTTP 与数据库统一使用类型化值。 */
export function splitSettingList(value: string): string[] {
  return value
    .split(',')
    .map((item) => item.trim())
    .filter(Boolean);
}

/**
 * 读取进程启动值。
 *
 * 走 `getOrThrow`，默认值只在 `src/config/validation.schema.ts` 维护。
 * 启动值**不**按后台表单范围重新校验：旧部署可能配置了超出新范围的值，
 * 后台仍要能展示它并允许「恢复继承」。
 */
export function readBaselineSettings(config: ConfigService): EditableSettings {
  return {
    CACHE_TTL: config.getOrThrow<number>('CACHE_TTL'),
    REQUEST_TIMEOUT: config.getOrThrow<number>('REQUEST_TIMEOUT'),
    RSS_MODE: config.getOrThrow<boolean>('RSS_MODE'),
    NOT_ALLOWED_REFRESH_SOURCE: splitSettingList(
      config.getOrThrow<string>('NOT_ALLOWED_REFRESH_SOURCE'),
    ),
    BRIEF_SOURCES: splitSettingList(config.getOrThrow<string>('BRIEF_SOURCES')),
    BRIEF_TOP_ITEMS_PER_SOURCE: config.getOrThrow<number>(
      'BRIEF_TOP_ITEMS_PER_SOURCE',
    ),
    BRIEF_MAX_TOPICS: config.getOrThrow<number>('BRIEF_MAX_TOPICS'),
    NEWS_BRIEF_CATEGORIES: splitSettingList(
      config.getOrThrow<string>('NEWS_BRIEF_CATEGORIES'),
    ),
    NEWS_BRIEF_TOP_ITEMS_PER_SOURCE: config.getOrThrow<number>(
      'NEWS_BRIEF_TOP_ITEMS_PER_SOURCE',
    ),
    NEWS_BRIEF_MAX_ITEMS_PER_CATEGORY: config.getOrThrow<number>(
      'NEWS_BRIEF_MAX_ITEMS_PER_CATEGORY',
    ),
    AI_MODEL: config.getOrThrow<string>('AI_MODEL'),
    OPENAI_API_BASE_URL: config.getOrThrow<string>('OPENAI_API_BASE_URL'),
    OPENAI_API_KEY: config.getOrThrow<string>('OPENAI_API_KEY').trim(),
    AI_MAX_RETRIES: config.getOrThrow<number>('AI_MAX_RETRIES'),
    X_POSTS_ENABLED: config.getOrThrow<boolean>('X_POSTS_ENABLED'),
    SOCIALDATA_API_KEY: config.getOrThrow<string>('SOCIALDATA_API_KEY'),
    SOCIALDATA_TIMEOUT_MS: config.getOrThrow<number>('SOCIALDATA_TIMEOUT_MS'),
    X_POSTS_DAILY_REQUEST_LIMIT: config.getOrThrow<number>(
      'X_POSTS_DAILY_REQUEST_LIMIT',
    ),
    MONITORS_ENABLED: config.getOrThrow<boolean>('MONITORS_ENABLED'),
    EMAIL_SMTP_HOST: config.getOrThrow<string>('EMAIL_SMTP_HOST').trim(),
    EMAIL_USER: config.getOrThrow<string>('EMAIL_USER').trim(),
    EMAIL_PASS: config.getOrThrow<string>('EMAIL_PASS').trim(),
    EMAIL_TO: config.getOrThrow<string>('EMAIL_TO').trim(),
    FEISHU_WEBHOOK_URL: config.getOrThrow<string>('FEISHU_WEBHOOK_URL').trim(),
    FEISHU_WEBHOOK_SECRET: config
      .getOrThrow<string>('FEISHU_WEBHOOK_SECRET')
      .trim(),
    DINGTALK_WEBHOOK_URL: config
      .getOrThrow<string>('DINGTALK_WEBHOOK_URL')
      .trim(),
    DINGTALK_WEBHOOK_SECRET: config
      .getOrThrow<string>('DINGTALK_WEBHOOK_SECRET')
      .trim(),
    TELEGRAM_BOT_TOKEN: config.getOrThrow<string>('TELEGRAM_BOT_TOKEN').trim(),
    TELEGRAM_CHAT_ID: config.getOrThrow<string>('TELEGRAM_CHAT_ID').trim(),
    WEBHOOK_URL: config.getOrThrow<string>('WEBHOOK_URL').trim(),
    WEBHOOK_SECRET: config.getOrThrow<string>('WEBHOOK_SECRET').trim(),
  };
}

export type SettingValidationResult =
  { ok: true; value: AdminSettingValue } | { ok: false; message: string };

/**
 * URL 类设置只接受 http/https，且禁止内嵌用户名/密码。
 *
 * 服务器另外按启动配置校验在线变更的来源和模型请求的目标。
 */
function validateUrlValue(value: string): string | null {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return '必须是合法的 URL（例如 https://api.openai.com/v1）';
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    return '只支持 http/https 地址';
  }
  if (url.username || url.password) {
    return '地址不能包含用户名或密码';
  }
  return null;
}

function validateSmtpHostValue(value: string): string | null {
  return parseSmtpHost(value)
    ? null
    : '必须是合法的 SMTP 主机名或 主机:端口（例如 smtp.qq.com 或 smtp.gmail.com:587）';
}

function validateEmailValue(value: string): string | null {
  return isValidEmailAddress(value) ? null : '必须是合法的邮箱地址';
}

function validateEmailListValue(value: string): string | null {
  const parsed = parseEmailRecipients(value);
  return parsed.ok ? null : parsed.message;
}

/**
 * 校验并规范化单个覆盖值。
 *
 * 非法输入一律拒绝而不是「尽量修复」：后台提交是显式动作，静默改值会让人
 * 以为保存的是自己填的内容。合法输入会把字符串 trim、把列表去空白，
 * 但**不会**去重或排序——重复项是错误，顺序由管理员决定。
 */
export function validateSettingValue(
  key: EditableSettingKey,
  raw: unknown,
  context: SettingOptionsContext,
): SettingValidationResult {
  const definition = getSettingDefinition(key);

  switch (definition.type) {
    case 'boolean': {
      if (typeof raw !== 'boolean') {
        return { ok: false, message: '必须是布尔值 true 或 false' };
      }
      return { ok: true, value: raw };
    }
    case 'integer': {
      if (typeof raw !== 'number' || !Number.isInteger(raw)) {
        return { ok: false, message: '必须是整数' };
      }
      const { min, max } = definition;
      if (min !== undefined && raw < min) {
        return { ok: false, message: `不能小于 ${min}` };
      }
      if (max !== undefined && raw > max) {
        return { ok: false, message: `不能大于 ${max}` };
      }
      return { ok: true, value: raw };
    }
    case 'string': {
      if (typeof raw !== 'string') {
        return { ok: false, message: '必须是字符串' };
      }
      const value = raw.trim();
      if (value.length === 0) {
        return definition.allowEmpty
          ? { ok: true, value: '' }
          : { ok: false, message: '不能为空' };
      }
      if (
        definition.maxLength !== undefined &&
        value.length > definition.maxLength
      ) {
        return {
          ok: false,
          message: `长度不能超过 ${definition.maxLength} 个字符`,
        };
      }
      if (definition.format === 'url') {
        const error = validateUrlValue(value);
        if (error) return { ok: false, message: error };
      } else if (definition.format === 'smtp-host') {
        const error = validateSmtpHostValue(value);
        if (error) return { ok: false, message: error };
      } else if (definition.format === 'email') {
        const error = validateEmailValue(value);
        if (error) return { ok: false, message: error };
      } else if (definition.format === 'email-list') {
        const error = validateEmailListValue(value);
        if (error) return { ok: false, message: error };
      }
      return { ok: true, value };
    }
    case 'list': {
      if (!Array.isArray(raw)) {
        return { ok: false, message: '必须是字符串数组' };
      }
      if (raw.length === 0) {
        return definition.allowEmpty
          ? { ok: true, value: [] }
          : { ok: false, message: '至少需要选择一项' };
      }
      const values: string[] = [];
      const seen = new Set<string>();
      for (const item of raw) {
        if (typeof item !== 'string') {
          return { ok: false, message: '列表项必须是字符串' };
        }
        const value = item.trim();
        if (value.length === 0) {
          return { ok: false, message: '列表项不能为空' };
        }
        if (seen.has(value)) {
          return { ok: false, message: `存在重复项: ${value}` };
        }
        seen.add(value);
        values.push(value);
      }
      const allowed = listSettingOptions(key, context);
      if (allowed) {
        const allowedValues = new Set(allowed.map((option) => option.value));
        const unknown = values.find((value) => !allowedValues.has(value));
        if (unknown !== undefined) {
          return { ok: false, message: `未知选项: ${unknown}` };
        }
      }
      return { ok: true, value: values };
    }
    default:
      return { ok: false, message: '不支持的字段类型' };
  }
}

/** 合并启动值与覆盖集。只按「键是否存在」判断是否覆盖。 */
export function mergeSettings(
  baseline: EditableSettings,
  overrides: EditableOverride,
): EditableSettings {
  return { ...baseline, ...overrides };
}

/** 逐键校验覆盖集；返回错误列表（空表示全部合法）。 */
export function validateOverrides(
  overrides: Record<string, unknown>,
  context: SettingOptionsContext,
): Array<{ field: string; message: string }> {
  const errors: Array<{ field: string; message: string }> = [];
  for (const [key, value] of Object.entries(overrides)) {
    if (!isEditableSettingKey(key)) {
      errors.push({ field: key, message: '不在可编辑白名单内' });
      continue;
    }
    const result = validateSettingValue(key, value, context);
    if (!result.ok) errors.push({ field: key, message: result.message });
  }
  return errors;
}

/** 规范化覆盖集（校验通过后使用），保留注册表键的顺序。 */
export function normalizeOverrides(
  overrides: Record<string, unknown>,
  context: SettingOptionsContext,
): EditableOverride {
  const normalized: EditableOverride = {};
  for (const key of EDITABLE_SETTING_KEYS) {
    if (!Object.prototype.hasOwnProperty.call(overrides, key)) continue;
    const result = validateSettingValue(key, overrides[key], context);
    if (!result.ok) {
      // 调用方应先跑 validateOverrides；这里只兜底跳过非法值。
      continue;
    }
    Object.assign(normalized, { [key]: result.value });
  }
  return normalized;
}

/** 组装 `GET /api/admin/settings` 的字段行。 */
export function buildSettingFields(args: {
  baseline: EditableSettings;
  overrides: EditableOverride;
  context: SettingOptionsContext;
}): AdminSettingField[] {
  const { baseline, overrides, context } = args;
  return SETTING_DEFINITIONS.map((definition) => {
    const overridden = Object.prototype.hasOwnProperty.call(
      overrides,
      definition.key,
    );
    const baselineValue = baseline[definition.key];
    const effectiveValue = mergeSettings(baseline, overrides)[definition.key];
    const group = SETTING_GROUPS.find(
      (item) => item.group === definition.group,
    );
    const options = listSettingOptions(definition.key, context);
    // 密钥只写不读：真实值留在快照里供业务读取，HTTP 响应只给「是否已配置」。
    const secret = definition.secret === true;
    return {
      key: definition.key,
      group: definition.group,
      groupLabel: group?.label ?? definition.group,
      label: definition.label,
      type: definition.type,
      ...(definition.unit !== undefined ? { unit: definition.unit } : {}),
      ...(definition.min !== undefined ? { min: definition.min } : {}),
      ...(definition.max !== undefined ? { max: definition.max } : {}),
      ...(definition.maxLength !== undefined
        ? { maxLength: definition.maxLength }
        : {}),
      ordered: definition.ordered,
      allowEmpty: definition.allowEmpty,
      ...(definition.format !== undefined ? { format: definition.format } : {}),
      ...(options ? { options } : {}),
      ...(secret
        ? {
            secret: true,
            configured: isConfiguredSecret(effectiveValue),
            baselineConfigured: isConfiguredSecret(baselineValue),
          }
        : {}),
      baselineValue: secret ? '' : baselineValue,
      effectiveValue: secret ? '' : effectiveValue,
      source: overridden ? 'override' : 'baseline',
      appliesOn: definition.appliesOn,
      ...(definition.description !== undefined
        ? { description: definition.description }
        : {}),
    };
  });
}

/** 密钥字段的「已配置」判定：非空字符串即视为已配置。 */
function isConfiguredSecret(value: AdminSettingValue): boolean {
  return typeof value === 'string' && value.length > 0;
}

/** 分组视图，方便前端直接渲染标签页与分组说明。 */
export function buildSettingGroupView(
  fields: AdminSettingField[],
): AdminSettingGroupView[] {
  return SETTING_GROUPS.map((group) => ({
    group: group.group,
    label: group.label,
    ...(group.description !== undefined
      ? { description: group.description }
      : {}),
    fields: fields.filter((field) => field.group === group.group),
  }));
}

/** 深度比较两个覆盖集是否等价（用于「覆盖集没有变化」判定）。 */
export function overridesEqual(
  left: EditableOverride,
  right: EditableOverride,
): boolean {
  const leftKeys = EDITABLE_SETTING_KEYS.filter((key) =>
    Object.prototype.hasOwnProperty.call(left, key),
  );
  const rightKeys = EDITABLE_SETTING_KEYS.filter((key) =>
    Object.prototype.hasOwnProperty.call(right, key),
  );
  if (leftKeys.length !== rightKeys.length) return false;
  return leftKeys.every((key) => {
    if (!Object.prototype.hasOwnProperty.call(right, key)) return false;
    const a = left[key];
    const b = right[key];
    if (Array.isArray(a) && Array.isArray(b)) {
      return (
        a.length === b.length && a.every((item, index) => item === b[index])
      );
    }
    return a === b;
  });
}
