import type { AdminSettingField } from '@contracts';
import { parseDraftRaw } from '../src/hooks/useSettingsDraft';
import {
  groupNotificationFieldsByPlatform,
  isNotificationPlatformConfigured,
} from '../src/pages/settings/notificationPlatforms';

const makeField = (
  overrides: Partial<AdminSettingField>,
): AdminSettingField => ({
  key: 'EMAIL_SMTP_HOST',
  group: 'notifications',
  groupLabel: '消息通知',
  label: 'SMTP 服务器地址',
  type: 'string',
  ordered: false,
  allowEmpty: true,
  baselineValue: '',
  effectiveValue: '',
  source: 'baseline',
  appliesOn: '下一次定时任务失败告警或测试邮件',
  ...overrides,
});

describe('notifications settings draft validation', () => {
  it('validates EMAIL_SMTP_HOST with allowEmpty and smtp-host format', () => {
    const field = makeField({
      key: 'EMAIL_SMTP_HOST',
      format: 'smtp-host',
      maxLength: 255,
      allowEmpty: true,
    });

    expect(parseDraftRaw(field, '')).toEqual({ ok: true, value: '' });
    expect(parseDraftRaw(field, '  smtp.qq.com  ')).toEqual({
      ok: true,
      value: 'smtp.qq.com',
    });
    expect(parseDraftRaw(field, 'smtp.gmail.com:587')).toEqual({
      ok: true,
      value: 'smtp.gmail.com:587',
    });
    expect(parseDraftRaw(field, '127.0.0.1:1025')).toEqual({
      ok: true,
      value: '127.0.0.1:1025',
    });
    expect(parseDraftRaw(field, '[::1]:2525')).toEqual({
      ok: true,
      value: '[::1]:2525',
    });

    expect(parseDraftRaw(field, 'https://smtp.qq.com').ok).toBe(false);
    expect(parseDraftRaw(field, 'smtp.qq.com:70000').ok).toBe(false);
    expect(parseDraftRaw(field, '999.0.0.1').ok).toBe(false);
  });

  it('validates EMAIL_USER with allowEmpty and email format', () => {
    const field = makeField({
      key: 'EMAIL_USER',
      label: '发件邮箱账号',
      format: 'email',
      maxLength: 254,
      allowEmpty: true,
    });

    expect(parseDraftRaw(field, '')).toEqual({ ok: true, value: '' });
    expect(parseDraftRaw(field, '  sender@example.com  ')).toEqual({
      ok: true,
      value: 'sender@example.com',
    });
    expect(parseDraftRaw(field, 'not-an-email')).toEqual({
      ok: false,
      message: '必须是合法的邮箱地址',
    });
  });

  it('validates EMAIL_TO with allowEmpty and email-list format', () => {
    const field = makeField({
      key: 'EMAIL_TO',
      label: '管理员收件邮箱',
      format: 'email-list',
      maxLength: 512,
      allowEmpty: true,
    });

    expect(parseDraftRaw(field, '')).toEqual({ ok: true, value: '' });
    expect(
      parseDraftRaw(field, '  admin1@example.com, admin2@example.com  '),
    ).toEqual({
      ok: true,
      value: 'admin1@example.com, admin2@example.com',
    });
    expect(parseDraftRaw(field, 'a@example.com,')).toMatchObject({
      ok: false,
    });
    expect(parseDraftRaw(field, 'a@example.com, A@example.com')).toMatchObject({
      ok: false,
    });
    expect(parseDraftRaw(field, 'a@example.com, bad')).toMatchObject({
      ok: false,
    });
  });

  it('requires non-empty value for secret EMAIL_PASS and mentions field label', () => {
    const field = makeField({
      key: 'EMAIL_PASS',
      label: '邮箱密码 / 授权码',
      allowEmpty: false,
      secret: true,
      maxLength: 512,
    });

    expect(parseDraftRaw(field, '   ')).toEqual({
      ok: false,
      message: '请输入新的邮箱密码 / 授权码',
    });
    expect(parseDraftRaw(field, '  auth-code-123  ')).toEqual({
      ok: true,
      value: 'auth-code-123',
    });
  });

  it('validates secret webhook URLs and non-empty secrets for multi-channel notifications', () => {
    const feishuUrl = makeField({
      key: 'FEISHU_WEBHOOK_URL',
      label: '飞书机器人 Webhook 地址',
      format: 'url',
      secret: true,
      allowEmpty: false,
      maxLength: 512,
    });
    expect(
      parseDraftRaw(
        feishuUrl,
        'https://open.feishu.cn/open-apis/bot/v2/hook/abc',
      ),
    ).toEqual({
      ok: true,
      value: 'https://open.feishu.cn/open-apis/bot/v2/hook/abc',
    });
    expect(parseDraftRaw(feishuUrl, 'not-a-url').ok).toBe(false);

    const chatId = makeField({
      key: 'TELEGRAM_CHAT_ID',
      label: 'Telegram Chat ID',
      allowEmpty: true,
      maxLength: 128,
    });
    expect(parseDraftRaw(chatId, '')).toEqual({ ok: true, value: '' });
    expect(parseDraftRaw(chatId, ' -100123456 ')).toEqual({
      ok: true,
      value: '-100123456',
    });
  });
});

describe('notification platform grouping', () => {
  const buildAllNotificationFields = (
    overridesByKey: Partial<Record<string, Partial<AdminSettingField>>> = {},
  ): AdminSettingField[] => {
    const baseDefs: Array<[string, Partial<AdminSettingField>]> = [
      [
        'EMAIL_SMTP_HOST',
        { label: 'SMTP 服务器地址', effectiveValue: 'smtp.qq.com' },
      ],
      [
        'EMAIL_USER',
        { label: '发件邮箱账号', effectiveValue: 'bot@example.com' },
      ],
      [
        'EMAIL_PASS',
        {
          label: '邮箱密码 / 授权码',
          secret: true,
          allowEmpty: false,
          configured: true,
        },
      ],
      [
        'EMAIL_TO',
        { label: '管理员收件邮箱', effectiveValue: 'ops@example.com' },
      ],
      [
        'FEISHU_WEBHOOK_URL',
        {
          label: '飞书 Webhook',
          secret: true,
          allowEmpty: false,
          configured: false,
        },
      ],
      [
        'FEISHU_WEBHOOK_SECRET',
        {
          label: '飞书签名密钥',
          secret: true,
          allowEmpty: false,
          configured: false,
        },
      ],
      [
        'DINGTALK_WEBHOOK_URL',
        {
          label: '钉钉 Webhook',
          secret: true,
          allowEmpty: false,
          configured: true,
        },
      ],
      [
        'DINGTALK_WEBHOOK_SECRET',
        {
          label: '钉钉加签密钥',
          secret: true,
          allowEmpty: false,
          configured: false,
        },
      ],
      [
        'TELEGRAM_BOT_TOKEN',
        {
          label: 'Telegram Bot Token',
          secret: true,
          allowEmpty: false,
          configured: true,
        },
      ],
      [
        'TELEGRAM_CHAT_ID',
        { label: 'Telegram Chat ID', effectiveValue: '-100123456' },
      ],
      [
        'WEBHOOK_URL',
        {
          label: '自定义 Webhook URL',
          secret: true,
          allowEmpty: false,
          configured: true,
        },
      ],
      [
        'WEBHOOK_SECRET',
        {
          label: '自定义 Webhook 密钥',
          secret: true,
          allowEmpty: false,
          configured: false,
        },
      ],
    ];
    return baseDefs.map(([key, def]) =>
      makeField({
        key,
        ...def,
        ...overridesByKey[key],
      }),
    );
  };

  it('groups the 12 standard notification keys into 5 ordered platforms', () => {
    const fields = buildAllNotificationFields();
    const groups = groupNotificationFieldsByPlatform(fields);

    expect(groups.map((item) => item.id)).toEqual([
      'email',
      'feishu',
      'dingtalk',
      'telegram',
      'webhook',
    ]);
    expect(groups.map((item) => item.fields.map((f) => f.key))).toEqual([
      ['EMAIL_SMTP_HOST', 'EMAIL_USER', 'EMAIL_PASS', 'EMAIL_TO'],
      ['FEISHU_WEBHOOK_URL', 'FEISHU_WEBHOOK_SECRET'],
      ['DINGTALK_WEBHOOK_URL', 'DINGTALK_WEBHOOK_SECRET'],
      ['TELEGRAM_BOT_TOKEN', 'TELEGRAM_CHAT_ID'],
      ['WEBHOOK_URL', 'WEBHOOK_SECRET'],
    ]);
    expect(groups.map((item) => [item.id, item.configured])).toEqual([
      ['email', true],
      ['feishu', false],
      ['dingtalk', true],
      ['telegram', true],
      ['webhook', true],
    ]);
  });

  it('detects incomplete configuration per platform accurately', () => {
    const fields = buildAllNotificationFields({
      EMAIL_TO: { effectiveValue: '   ' },
      FEISHU_WEBHOOK_URL: { configured: true },
      DINGTALK_WEBHOOK_URL: { configured: false },
      TELEGRAM_CHAT_ID: { effectiveValue: '' },
      WEBHOOK_URL: { configured: false },
    });
    const byKey = new Map(fields.map((field) => [field.key, field]));

    expect(isNotificationPlatformConfigured('email', byKey)).toBe(false);
    expect(isNotificationPlatformConfigured('feishu', byKey)).toBe(true);
    expect(isNotificationPlatformConfigured('dingtalk', byKey)).toBe(false);
    expect(isNotificationPlatformConfigured('telegram', byKey)).toBe(false);
    expect(isNotificationPlatformConfigured('webhook', byKey)).toBe(false);
  });

  it('collects unknown future notification keys into the fallback other bucket', () => {
    const fields = [
      ...buildAllNotificationFields(),
      makeField({
        key: 'FUTURE_PUSH_KEY',
        label: '未来扩展字段',
        effectiveValue: 'abc',
      }),
    ];
    const groups = groupNotificationFieldsByPlatform(fields);
    const otherGroup = groups.find((item) => item.id === 'other');

    expect(otherGroup).toBeDefined();
    expect(otherGroup?.channelId).toBeNull();
    expect(otherGroup?.configured).toBe(false);
    expect(otherGroup?.fields.map((f) => f.key)).toEqual(['FUTURE_PUSH_KEY']);
  });
});
