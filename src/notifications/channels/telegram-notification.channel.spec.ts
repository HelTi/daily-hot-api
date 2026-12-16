import { TelegramNotificationChannel } from './telegram-notification.channel';

describe('TelegramNotificationChannel', () => {
  const buildRuntimeSettings = (values: Record<string, string>) => ({
    adminMode: 'manage',
    isReady: () => true,
    get: (key: string) => values[key] ?? '',
    getBaseline: () => values,
  });

  it('validates bot token & chat id, truncates long text, and redacts token in errors', async () => {
    const invalid = new TelegramNotificationChannel(
      buildRuntimeSettings({
        TELEGRAM_BOT_TOKEN: 'bad-token',
        TELEGRAM_CHAT_ID: '123456',
      }) as never,
    );
    expect(invalid.inspectConfig()).toMatchObject({
      ok: false,
      reason: 'invalid',
    });

    const token = '123456789:ABCDEFGHIJKLMNOPQRSTUVWXYZabcd';
    const channel = new TelegramNotificationChannel(
      buildRuntimeSettings({
        TELEGRAM_BOT_TOKEN: token,
        TELEGRAM_CHAT_ID: '-100123456789',
      }) as never,
    );

    expect(channel.isConfigured()).toBe(true);
    const postFn = jest.fn().mockResolvedValue({
      statusCode: 200,
      bodyText: JSON.stringify({ ok: true }),
    });

    await channel.send(
      {
        event: 'custom_task_report',
        subject: '盘后报告',
        text: 'A'.repeat(4500),
      },
      postFn,
    );

    const [req] = postFn.mock.calls[0] as [{ url: string; body: string }];
    expect(req.url).toBe(`https://api.telegram.org/bot${token}/sendMessage`);
    const body = JSON.parse(req.body) as { chat_id: string; text: string };
    expect(body.chat_id).toBe('-100123456789');
    expect(body.text).toContain('超出 Telegram 单条消息长度');

    const failPost = jest
      .fn()
      .mockRejectedValue(new Error(`failed at bot${token}`));
    await expect(
      channel.send({ event: 'test', subject: '测试', text: 'hi' }, failPost),
    ).rejects.toThrow('failed at bot***');
  });
});
