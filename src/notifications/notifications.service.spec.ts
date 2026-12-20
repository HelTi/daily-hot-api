import { BadRequestException } from '@nestjs/common';
import { NotificationsService } from './notifications.service';
import { EmailNotificationChannel } from './channels/email-notification.channel';
import { TaskFailureNotification } from './notifications.types';

describe('NotificationsService', () => {
  const buildFailure = (
    overrides: Partial<TaskFailureNotification> = {},
  ): TaskFailureNotification => ({
    taskKey: 'daily-brief',
    taskLabel: '每日简报',
    runId: 'run-123',
    trigger: 'cron',
    startedAt: new Date('2026-12-15T04:00:00.000Z'),
    finishedAt: new Date('2026-12-15T04:01:30.000Z'),
    durationMs: 90_000,
    error: 'Upstream <script>alert(1)</script> failed',
    summary: { succeeded: 0, failed: 3 },
    ...overrides,
  });

  const buildChannel = (options?: {
    configured?: boolean;
    inspect?: ReturnType<EmailNotificationChannel['inspectConfig']>;
    send?: jest.Mock;
  }) => {
    const inspectResult: ReturnType<EmailNotificationChannel['inspectConfig']> =
      options?.inspect ??
      (options?.configured === false
        ? { ok: false, reason: 'unconfigured', message: '未配置邮箱通知参数' }
        : {
            ok: true,
            config: {
              host: 'smtp.qq.com',
              port: 465,
              secure: true,
              user: 'sender@qq.com',
              pass: 'secret-pass',
              recipients: ['admin@example.com'],
              recipient: 'admin@example.com',
            },
          });

    return {
      id: 'email',
      name: '邮箱推送',
      inspectConfig: jest.fn(() => inspectResult),
      isConfigured: jest.fn(() => inspectResult.ok),
      send: options?.send ?? jest.fn().mockResolvedValue(undefined),
    };
  };

  it('skips silently when no notification channel is configured', async () => {
    const channel = buildChannel({ configured: false });
    const service = new NotificationsService(channel as never);
    const warn = jest
      .spyOn((service as any).logger, 'warn')
      .mockImplementation(() => undefined);

    await expect(
      service.notifyTaskFailure(buildFailure()),
    ).resolves.toBeUndefined();

    expect(channel.send).not.toHaveBeenCalled();
    expect(warn).not.toHaveBeenCalled();
    warn.mockRestore();
  });

  it('logs a warning without throwing when email config is incomplete', async () => {
    const channel = buildChannel({
      inspect: {
        ok: false,
        reason: 'incomplete',
        missing: ['邮箱密码 / 授权码 (EMAIL_PASS)'],
        message: '邮箱通知配置不完整，缺少：邮箱密码 / 授权码 (EMAIL_PASS)',
      },
    });
    const service = new NotificationsService(channel as never);
    const warn = jest
      .spyOn((service as any).logger, 'warn')
      .mockImplementation(() => undefined);

    await service.notifyTaskFailure(buildFailure());

    expect(channel.send).not.toHaveBeenCalled();
    expect(warn).toHaveBeenCalledWith(
      expect.stringContaining('邮箱通知配置不完整'),
    );
    warn.mockRestore();
  });

  it('formats failure text + escaped HTML and sends via configured channel', async () => {
    const send = jest.fn().mockResolvedValue(undefined);
    const channel = buildChannel({ send });
    const service = new NotificationsService(channel as never);

    await service.notifyTaskFailure(buildFailure());

    expect(send).toHaveBeenCalledTimes(1);
    const [message] = send.mock.calls[0];
    expect(message.event).toBe('task_failed');
    expect(message.subject).toBe('[Daily Hot API] 定时任务失败：每日简报');
    expect(message.text).toContain('任务名称：每日简报');
    expect(message.text).toContain('任务标识：daily-brief');
    expect(message.text).toContain('执行 ID：run-123');
    expect(message.text).toContain('定时调度 (cron)');
    expect(message.text).toContain('1 分 30 秒');
    expect(message.html).toContain('&lt;script&gt;alert(1)&lt;/script&gt;');
    expect(message.html).not.toContain('<script>');
  });

  it('deduplicates identical taskKey + error within cooldown and does not cache failed sends', async () => {
    const send = jest
      .fn()
      .mockRejectedValueOnce(new Error('smtp temporary error'))
      .mockResolvedValue(undefined);
    const channel = buildChannel({ send });
    const service = new NotificationsService(channel as never, 60_000);
    const errorLog = jest
      .spyOn((service as any).logger, 'error')
      .mockImplementation(() => undefined);

    // 第一次发送失败：不应记录冷却时间，也不应抛错
    await expect(
      service.notifyTaskFailure(buildFailure()),
    ).resolves.toBeUndefined();
    expect(send).toHaveBeenCalledTimes(1);

    // 第二次立即重试发送成功：记录冷却时间
    await service.notifyTaskFailure(buildFailure());
    expect(send).toHaveBeenCalledTimes(2);

    // 第三次相同任务与错误仍在冷却期内：跳过
    await service.notifyTaskFailure(buildFailure());
    expect(send).toHaveBeenCalledTimes(2);

    // 不同错误不命中同一冷却键：照常发送
    await service.notifyTaskFailure(buildFailure({ error: 'different error' }));
    expect(send).toHaveBeenCalledTimes(3);

    errorLog.mockRestore();
  });

  describe('sendTestEmail', () => {
    it('throws 400 when email configuration is missing or invalid', async () => {
      const channel = buildChannel({
        inspect: {
          ok: false,
          reason: 'incomplete',
          missing: ['邮箱账号 (EMAIL_USER)'],
          message: '邮箱通知配置不完整，缺少：邮箱账号 (EMAIL_USER)',
        },
      });
      const service = new NotificationsService(channel as never);

      await expect(service.sendTestEmail()).rejects.toBeInstanceOf(
        BadRequestException,
      );
    });

    it('returns ok=true on success and redacted ok=false on SMTP failure', async () => {
      const send = jest
        .fn()
        .mockResolvedValueOnce(undefined)
        .mockRejectedValueOnce(new Error('Auth rejected secret-pass'));
      const channel = buildChannel({ send });
      const service = new NotificationsService(channel as never);

      await expect(service.sendTestEmail()).resolves.toEqual({
        ok: true,
        recipient: 'admin@example.com',
        message: '测试邮件已发送至 admin@example.com',
      });

      const failed = await service.sendTestEmail();
      expect(failed).toEqual({
        ok: false,
        recipient: 'admin@example.com',
        message: '发送失败：Auth rejected ***',
      });
      expect(failed.message).not.toContain('secret-pass');
    });
  });

  describe('sendCustomReportEmail', () => {
    it('sends custom report using optional emailTo override and redacts errors', async () => {
      const send = jest
        .fn()
        .mockResolvedValueOnce(undefined)
        .mockRejectedValueOnce(new Error('SMTP rejected secret-pass'));
      const channel = buildChannel({ send });
      const service = new NotificationsService(channel as never);

      await expect(
        service.sendCustomReportEmail({
          subject: '【科技精读】2026-12-16',
          text: '# Report',
          html: '<h1>Report</h1>',
          emailTo: 'custom@example.com',
        }),
      ).resolves.toEqual({
        channelId: 'email',
        ok: true,
        recipient: 'admin@example.com',
      });
      expect(channel.inspectConfig).toHaveBeenCalledWith('custom@example.com');

      const failed = await service.sendCustomReportEmail({
        subject: '【科技精读】',
        text: 'body',
        html: '<p>body</p>',
      });
      expect(failed).toEqual({
        channelId: 'email',
        ok: false,
        recipient: 'admin@example.com',
        error: 'SMTP rejected ***',
      });
    });
  });

  describe('multi-channel dispatch & sendTestChannel', () => {
    it('dispatches custom reports in parallel across email, feishu, and webhook and handles partial failure', async () => {
      const email = buildChannel();
      const feishu = {
        id: 'feishu',
        name: '飞书机器人',
        isConfigured: () => true,
        inspectConfig: () => ({
          ok: true as const,
          target: 'https://open.feishu.cn/open-apis/…',
          config: {},
        }),
        send: jest.fn().mockResolvedValue(undefined),
      };
      const webhook = {
        id: 'webhook',
        name: '自定义 Webhook',
        isConfigured: () => true,
        inspectConfig: () => ({
          ok: true as const,
          target: 'https://hooks.example.com/notify',
          config: {},
        }),
        send: jest.fn().mockRejectedValue(new Error('HTTP 502')),
      };

      const service = new NotificationsService(
        email as never,
        10_000,
        feishu as never,
        undefined,
        undefined,
        webhook as never,
      );

      expect(service.getChannelStatuses()).toEqual({
        email: true,
        feishu: true,
        dingtalk: false,
        telegram: false,
        webhook: true,
      });

      const results = await service.sendCustomReportToChannels({
        channels: ['email', 'feishu', 'webhook'],
        subject: '盘后复盘',
        text: '# 报告',
        html: '<h1>报告</h1>',
      });
      expect(results).toEqual([
        { channelId: 'email', ok: true, recipient: 'admin@example.com' },
        {
          channelId: 'feishu',
          ok: true,
          recipient: 'https://open.feishu.cn/open-apis/…',
        },
        {
          channelId: 'webhook',
          ok: false,
          recipient: 'https://hooks.example.com/notify',
          error: 'HTTP 502',
        },
      ]);

      await expect(service.sendTestChannel('feishu')).resolves.toMatchObject({
        channelId: 'feishu',
        ok: true,
        target: 'https://open.feishu.cn/open-apis/…',
      });
    });

    it('sends task success notifications with green HTML, no cooldown, and respects target channels', async () => {
      const emailSend = jest.fn().mockResolvedValue(undefined);
      const email = buildChannel({ send: emailSend });
      const feishuSend = jest.fn().mockResolvedValue(undefined);
      const feishu = {
        id: 'feishu',
        name: '飞书机器人',
        isConfigured: () => true,
        inspectConfig: () => ({
          ok: true as const,
          target: 'https://open.feishu.cn/open-apis/…',
          config: {},
        }),
        send: feishuSend,
      };
      const service = new NotificationsService(
        email as never,
        60_000,
        feishu as never,
      );

      const successPayload = {
        taskKey: 'hot-data-fetch',
        taskLabel: '热榜抓取',
        runId: 'run-ok-1',
        trigger: 'cron' as const,
        startedAt: new Date('2026-12-20T04:00:00.000Z'),
        finishedAt: new Date('2026-12-20T04:00:12.000Z'),
        durationMs: 12_000,
        summary: { note: '<img src=x onerror=1>' },
        channels: ['email' as const],
      };

      await service.notifyTaskSuccess(successPayload);
      await service.notifyTaskSuccess({ ...successPayload, runId: 'run-ok-2' });

      // 仅发送给指定渠道 email，不走失败冷却期
      expect(emailSend).toHaveBeenCalledTimes(2);
      expect(feishuSend).not.toHaveBeenCalled();

      const [msg] = emailSend.mock.calls[0];
      expect(msg.event).toBe('task_succeeded');
      expect(msg.subject).toBe('[Daily Hot API] 定时任务成功：热榜抓取');
      expect(msg.text).toContain('定时任务执行成功：热榜抓取');
      expect(msg.html).toContain('#389e0d');
      expect(msg.html).toContain('&lt;img src=x onerror=1&gt;');
      expect(msg.html).not.toContain('<img');

      // 失败通知也遵循指定 channels
      await service.notifyTaskFailure(buildFailure({ channels: ['feishu'] }));
      expect(feishuSend).toHaveBeenCalledTimes(1);
      expect(emailSend).toHaveBeenCalledTimes(2);
    });

    it('never throws when notifyTaskSuccess encounters a channel error', async () => {
      const email = buildChannel({
        send: jest.fn().mockRejectedValue(new Error('smtp down')),
      });
      const service = new NotificationsService(email as never);
      const errorLog = jest
        .spyOn((service as any).logger, 'error')
        .mockImplementation(() => undefined);

      await expect(
        service.notifyTaskSuccess({
          taskKey: 'daily-brief',
          taskLabel: '每日简报',
          runId: 'run-ok-err',
          trigger: 'manual',
          startedAt: new Date('2026-12-20T04:00:00.000Z'),
          finishedAt: new Date('2026-12-20T04:00:10.000Z'),
          durationMs: 10_000,
        }),
      ).resolves.toBeUndefined();

      expect(errorLog).toHaveBeenCalled();
      errorLog.mockRestore();
    });
  });
});
