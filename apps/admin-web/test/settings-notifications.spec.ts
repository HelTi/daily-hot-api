import type { AdminSettingField } from '@contracts';
import { parseDraftRaw } from '../src/hooks/useSettingsDraft';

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
    expect(parseDraftRaw(field, 'a@example.com, A@example.com')).toMatchObject(
      { ok: false },
    );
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
});
