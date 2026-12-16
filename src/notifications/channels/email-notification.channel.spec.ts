import {
  EmailNotificationChannel,
  EmailTransportFactory,
} from './email-notification.channel';

describe('EmailNotificationChannel', () => {
  const buildRuntimeSettings = (options?: {
    ready?: boolean;
    adminMode?: 'off' | 'read' | 'manage';
    values?: Record<string, string>;
  }) => {
    const values: Record<string, string> = {
      EMAIL_SMTP_HOST: 'smtp.qq.com',
      EMAIL_USER: 'sender@qq.com',
      EMAIL_PASS: 'super-secret-auth',
      EMAIL_TO: 'admin@example.com',
      ...options?.values,
    };
    return {
      isReady: () => options?.ready ?? true,
      adminMode: options?.adminMode ?? 'manage',
      get: (key: string) => values[key],
      getBaseline: () => values,
    };
  };

  it('creates an SMTP transport from runtime settings, sends sanitized mail, and closes transport', async () => {
    const sendMail = jest.fn().mockResolvedValue({ messageId: '<1@test>' });
    const close = jest.fn();
    const factory: EmailTransportFactory = jest.fn(() => ({
      sendMail,
      close,
    }));
    const channel = new EmailNotificationChannel(
      buildRuntimeSettings({
        values: {
          EMAIL_SMTP_HOST: 'smtp.gmail.com:587',
          EMAIL_USER: 'sender@example.com',
          EMAIL_PASS: 'app-password',
          EMAIL_TO: 'ops1@example.com, ops2@example.com',
        },
      }) as never,
      factory,
    );

    expect(channel.isConfigured()).toBe(true);

    await channel.send({
      event: 'task_failed',
      subject: '[Daily Hot API]\r\n定时任务失败',
      text: 'body text',
      html: '<p>body html</p>',
    });

    expect(factory).toHaveBeenCalledWith({
      host: 'smtp.gmail.com',
      port: 587,
      secure: false,
      auth: {
        user: 'sender@example.com',
        pass: 'app-password',
      },
      connectionTimeout: 10_000,
      greetingTimeout: 10_000,
      socketTimeout: 15_000,
    });
    expect(sendMail).toHaveBeenCalledWith({
      from: 'Daily Hot API <sender@example.com>',
      to: 'ops1@example.com, ops2@example.com',
      subject: '[Daily Hot API] 定时任务失败',
      text: 'body text',
      html: '<p>body html</p>',
    });
    expect(close).toHaveBeenCalledTimes(1);
  });

  it('reads baseline when ADMIN_MODE=off even if runtime snapshot is not ready', () => {
    const channel = new EmailNotificationChannel(
      buildRuntimeSettings({ ready: false, adminMode: 'off' }) as never,
    );
    expect(channel.isConfigured()).toBe(true);
    expect(channel.inspectConfig()).toMatchObject({
      ok: true,
      config: { host: 'smtp.qq.com', port: 465, secure: true },
    });
  });

  it('reports unconfigured when ADMIN_MODE=manage and runtime settings are not ready', () => {
    const channel = new EmailNotificationChannel(
      buildRuntimeSettings({ ready: false, adminMode: 'manage' }) as never,
    );
    expect(channel.isConfigured()).toBe(false);
    expect(channel.inspectConfig()).toMatchObject({
      ok: false,
      reason: 'unconfigured',
    });
  });

  it('redacts EMAIL_PASS if sendMail throws and still closes the transporter', async () => {
    const close = jest.fn();
    const factory: EmailTransportFactory = jest.fn(() => ({
      sendMail: jest
        .fn()
        .mockRejectedValue(
          new Error('AUTH failed with token=super-secret-auth'),
        ),
      close,
    }));
    const channel = new EmailNotificationChannel(
      buildRuntimeSettings() as never,
      factory,
    );

    let thrown: Error | undefined;
    try {
      await channel.send({
        event: 'test',
        subject: 'test',
        text: 'test',
      });
    } catch (error) {
      thrown = error as Error;
    }

    expect(thrown).toBeInstanceOf(Error);
    expect(thrown?.message).toBe('AUTH failed with token=***');
    expect(thrown?.message).not.toContain('super-secret-auth');
    expect(close).toHaveBeenCalledTimes(1);
  });

  it('supports per-message emailTo override instead of global EMAIL_TO', async () => {
    const sendMail = jest.fn().mockResolvedValue({ messageId: '<2@test>' });
    const factory: EmailTransportFactory = jest.fn(() => ({
      sendMail,
      close: jest.fn(),
    }));
    const channel = new EmailNotificationChannel(
      buildRuntimeSettings({
        values: { EMAIL_TO: 'global@example.com' },
      }) as never,
      factory,
    );

    expect(
      channel.inspectConfig('custom1@example.com, custom2@example.com'),
    ).toMatchObject({
      ok: true,
      config: {
        user: 'sender@qq.com',
        recipient: 'custom1@example.com, custom2@example.com',
      },
    });

    await channel.send({
      event: 'custom_task_report',
      subject: 'Report',
      text: 'body',
      emailTo: 'vip@example.com',
    });

    expect(sendMail).toHaveBeenCalledWith(
      expect.objectContaining({
        from: 'Daily Hot API <sender@qq.com>',
        to: 'vip@example.com',
      }),
    );
  });
});
