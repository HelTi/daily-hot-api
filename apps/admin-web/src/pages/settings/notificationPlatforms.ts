import type { AdminNotificationChannelId, AdminSettingField } from '@contracts';

export type NotificationPlatformId = AdminNotificationChannelId | 'other';

export interface NotificationPlatformGroup {
  id: NotificationPlatformId;
  channelId: AdminNotificationChannelId | null;
  label: string;
  shortLabel: string;
  description: string;
  testButtonLabel: string;
  fields: AdminSettingField[];
  configured: boolean;
}

interface NotificationPlatformMeta {
  id: AdminNotificationChannelId;
  label: string;
  shortLabel: string;
  description: string;
  testButtonLabel: string;
  keys: readonly string[];
}

const PLATFORM_DEFINITIONS: readonly NotificationPlatformMeta[] = [
  {
    id: 'email',
    label: '邮箱（SMTP）',
    shortLabel: '邮箱',
    description:
      '支持 465 SSL/TLS 或 STARTTLS 端口；配置完成后可用于定时任务失败告警与自定义报告推送。',
    testButtonLabel: '测试邮箱推送',
    keys: ['EMAIL_SMTP_HOST', 'EMAIL_USER', 'EMAIL_PASS', 'EMAIL_TO'],
  },
  {
    id: 'feishu',
    label: '飞书',
    shortLabel: '飞书',
    description:
      '通过飞书自定义机器人 Webhook 推送消息；如机器人开启了签名校验，请一并填写签名密钥。',
    testButtonLabel: '测试飞书',
    keys: ['FEISHU_WEBHOOK_URL', 'FEISHU_WEBHOOK_SECRET'],
  },
  {
    id: 'dingtalk',
    label: '钉钉',
    shortLabel: '钉钉',
    description:
      '通过钉钉群自定义机器人 Webhook 推送消息；若安全设置启用了加签，请同时配置加签密钥。',
    testButtonLabel: '测试钉钉',
    keys: ['DINGTALK_WEBHOOK_URL', 'DINGTALK_WEBHOOK_SECRET'],
  },
  {
    id: 'telegram',
    label: 'Telegram',
    shortLabel: 'Telegram',
    description:
      '通过 Telegram Bot API 发送消息，需同时配置 Bot Token 与目标 Chat ID。',
    testButtonLabel: '测试 Telegram',
    keys: ['TELEGRAM_BOT_TOKEN', 'TELEGRAM_CHAT_ID'],
  },
  {
    id: 'webhook',
    label: '自定义 Webhook',
    shortLabel: 'Webhook',
    description:
      '向任意 HTTPS 接收端投递结构化 JSON 负载；可选配置签名密钥以便接收端校验请求来源。',
    testButtonLabel: '测试 Webhook',
    keys: ['WEBHOOK_URL', 'WEBHOOK_SECRET'],
  },
];

function hasNonEmptyString(
  byKey: ReadonlyMap<string, AdminSettingField>,
  key: string,
): boolean {
  const val = byKey.get(key)?.effectiveValue;
  return typeof val === 'string' && val.trim().length > 0;
}

function hasConfiguredSecret(
  byKey: ReadonlyMap<string, AdminSettingField>,
  key: string,
): boolean {
  return byKey.get(key)?.configured === true;
}

/**
 * 判断单个通知平台是否已具备完整可发送的生效配置。
 */
export function isNotificationPlatformConfigured(
  channelId: AdminNotificationChannelId,
  byKey: ReadonlyMap<string, AdminSettingField>,
): boolean {
  switch (channelId) {
    case 'email':
      return (
        hasNonEmptyString(byKey, 'EMAIL_SMTP_HOST') &&
        hasNonEmptyString(byKey, 'EMAIL_USER') &&
        hasConfiguredSecret(byKey, 'EMAIL_PASS') &&
        hasNonEmptyString(byKey, 'EMAIL_TO')
      );
    case 'feishu':
      return hasConfiguredSecret(byKey, 'FEISHU_WEBHOOK_URL');
    case 'dingtalk':
      return hasConfiguredSecret(byKey, 'DINGTALK_WEBHOOK_URL');
    case 'telegram':
      return (
        hasConfiguredSecret(byKey, 'TELEGRAM_BOT_TOKEN') &&
        hasNonEmptyString(byKey, 'TELEGRAM_CHAT_ID')
      );
    case 'webhook':
      return hasConfiguredSecret(byKey, 'WEBHOOK_URL');
  }
}

/**
 * 按通知平台把「消息通知」分组字段归类为固定顺序的平台桶；
 * 未来新增的未映射键会放入 `other` 兜底分组，避免静默遗漏。
 */
export function groupNotificationFieldsByPlatform(
  fields: readonly AdminSettingField[],
): NotificationPlatformGroup[] {
  const byKey = new Map<string, AdminSettingField>(
    fields.map((field) => [field.key, field]),
  );
  const mappedKeys = new Set<string>();
  const result: NotificationPlatformGroup[] = [];

  for (const meta of PLATFORM_DEFINITIONS) {
    const platformFields: AdminSettingField[] = [];
    for (const key of meta.keys) {
      const field = byKey.get(key);
      if (field) {
        platformFields.push(field);
        mappedKeys.add(key);
      }
    }
    if (platformFields.length > 0) {
      result.push({
        id: meta.id,
        channelId: meta.id,
        label: meta.label,
        shortLabel: meta.shortLabel,
        description: meta.description,
        testButtonLabel: meta.testButtonLabel,
        fields: platformFields,
        configured: isNotificationPlatformConfigured(meta.id, byKey),
      });
    }
  }

  const otherFields = fields.filter((field) => !mappedKeys.has(field.key));
  if (otherFields.length > 0) {
    result.push({
      id: 'other',
      channelId: null,
      label: '其他通知配置',
      shortLabel: '其他',
      description: '暂未归属具体推送平台的通知参数。',
      testButtonLabel: '',
      fields: otherFields,
      configured: false,
    });
  }

  return result;
}
