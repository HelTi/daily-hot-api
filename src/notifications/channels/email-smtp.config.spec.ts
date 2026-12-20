import {
  isValidEmailAddress,
  parseEmailRecipients,
  parseSmtpHost,
  redactSecret,
  resolveEmailSmtpConfig,
} from './email-smtp.config';

describe('email-smtp.config', () => {
  describe('parseSmtpHost', () => {
    it('parses hostnames with default port 465 and SSL enabled', () => {
      expect(parseSmtpHost('smtp.qq.com')).toEqual({
        host: 'smtp.qq.com',
        port: 465,
        secure: true,
      });
      expect(parseSmtpHost('  smtp.exmail.qq.com  ')).toEqual({
        host: 'smtp.exmail.qq.com',
        port: 465,
        secure: true,
      });
    });

    it('parses host:port and disables direct SSL when port is not 465', () => {
      expect(parseSmtpHost('smtp.gmail.com:587')).toEqual({
        host: 'smtp.gmail.com',
        port: 587,
        secure: false,
      });
      expect(parseSmtpHost('smtp.example.com:25')).toEqual({
        host: 'smtp.example.com',
        port: 25,
        secure: false,
      });
      expect(parseSmtpHost('smtp.example.com:465')).toEqual({
        host: 'smtp.example.com',
        port: 465,
        secure: true,
      });
    });

    it('supports IPv4 and bracketed IPv6 hosts', () => {
      expect(parseSmtpHost('127.0.0.1:1025')).toEqual({
        host: '127.0.0.1',
        port: 1025,
        secure: false,
      });
      expect(parseSmtpHost('[::1]')).toEqual({
        host: '::1',
        port: 465,
        secure: true,
      });
      expect(parseSmtpHost('[::1]:2525')).toEqual({
        host: '::1',
        port: 2525,
        secure: false,
      });
    });

    it('rejects empty, scheme, credentials, paths, whitespace, or invalid ports', () => {
      for (const invalid of [
        '',
        '   ',
        'smtps://smtp.qq.com',
        'smtp.qq.com/send',
        'user@smtp.qq.com',
        'smtp.qq.com?foo=1',
        'smtp.qq.com#bar',
        'smtp.qq.com\r\nBcc:evil@test.com',
        'smtp.qq.com:0',
        'smtp.qq.com:65536',
        'smtp.qq.com:abc',
        'smtp.qq.com:',
        '::1',
        '[-bad.com]',
        '-bad.example.com',
      ]) {
        expect(parseSmtpHost(invalid)).toBeNull();
      }
    });
  });

  describe('isValidEmailAddress', () => {
    it('accepts standard email addresses and rejects malformed ones', () => {
      expect(isValidEmailAddress('admin@example.com')).toBe(true);
      expect(isValidEmailAddress('ops+alert@sub.example.co.uk')).toBe(true);
      expect(isValidEmailAddress('  ops+alert@sub.example.co.uk  ')).toBe(true);

      for (const invalid of [
        '',
        'not-an-email',
        'admin@localhost',
        'admin@.example.com',
        'admin@example..com',
        'admin@example.com\r\n',
        'admin@example.com\r\nBcc:evil@test.com',
        'bad user@example.com',
      ]) {
        expect(isValidEmailAddress(invalid)).toBe(false);
      }
    });
  });

  describe('parseEmailRecipients', () => {
    it('parses single or comma-separated emails and rejects empties, duplicates, or invalid addresses', () => {
      expect(parseEmailRecipients('')).toEqual({ ok: true, recipients: [] });
      expect(
        parseEmailRecipients('  admin1@example.com , admin2@example.com  '),
      ).toEqual({
        ok: true,
        recipients: ['admin1@example.com', 'admin2@example.com'],
      });

      expect(parseEmailRecipients('a@example.com,')).toMatchObject({
        ok: false,
      });
      expect(
        parseEmailRecipients('a@example.com, A@example.com'),
      ).toMatchObject({ ok: false });
      expect(parseEmailRecipients('a@example.com, not-email')).toMatchObject({
        ok: false,
      });
      expect(parseEmailRecipients('a@example.com\r\n')).toMatchObject({
        ok: false,
      });
    });
  });

  describe('resolveEmailSmtpConfig', () => {
    it('distinguishes unconfigured vs incomplete vs invalid vs valid and keeps sender separate from recipient', () => {
      expect(
        resolveEmailSmtpConfig({ host: '', user: '', pass: '', to: '' }),
      ).toMatchObject({ ok: false, reason: 'unconfigured' });

      expect(
        resolveEmailSmtpConfig({
          host: 'smtp.qq.com',
          user: 'sender@qq.com',
          pass: 'secret',
          to: '',
        }),
      ).toMatchObject({
        ok: false,
        reason: 'incomplete',
        missing: ['管理员收件邮箱 (EMAIL_TO)'],
      });

      expect(
        resolveEmailSmtpConfig({
          host: 'http://smtp.qq.com',
          user: 'a@b.com',
          pass: 'secret',
          to: 'admin@b.com',
        }),
      ).toMatchObject({ ok: false, reason: 'invalid_host' });

      expect(
        resolveEmailSmtpConfig({
          host: 'smtp.qq.com',
          user: 'bad-user',
          pass: 'secret',
          to: 'admin@b.com',
        }),
      ).toMatchObject({ ok: false, reason: 'invalid_user' });

      expect(
        resolveEmailSmtpConfig({
          host: 'smtp.qq.com',
          user: 'sender@b.com',
          pass: 'secret',
          to: 'bad-recipient',
        }),
      ).toMatchObject({ ok: false, reason: 'invalid_to' });

      expect(
        resolveEmailSmtpConfig({
          host: '  smtp.gmail.com:587  ',
          user: '  sender@example.com  ',
          pass: '  auth-code  ',
          to: '  admin1@example.com, admin2@example.com  ',
        }),
      ).toEqual({
        ok: true,
        config: {
          host: 'smtp.gmail.com',
          port: 587,
          secure: false,
          user: 'sender@example.com',
          pass: 'auth-code',
          recipients: ['admin1@example.com', 'admin2@example.com'],
          recipient: 'admin1@example.com, admin2@example.com',
        },
      });
    });
  });

  describe('redactSecret', () => {
    it('masks secrets and strips newlines', () => {
      const error = new Error(
        '535 Authentication failed for pass=my-secret-pass\r\nretry later',
      );
      expect(redactSecret(error, ['my-secret-pass'])).toBe(
        '535 Authentication failed for pass=*** retry later',
      );
    });
  });
});
