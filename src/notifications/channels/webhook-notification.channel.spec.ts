import {
  WebhookNotificationChannel,
  computeWebhookSignature,
} from './webhook-notification.channel';

describe('WebhookNotificationChannel', () => {
  const buildRuntimeSettings = (values: Record<string, string>) => ({
    adminMode: 'manage',
    isReady: () => true,
    get: (key: string) => values[key] ?? '',
    getBaseline: () => values,
  });

  it('sends signed JSON payloads and throws redacted errors on non-2xx responses', async () => {
    const channel = new WebhookNotificationChannel(
      buildRuntimeSettings({
        WEBHOOK_URL: 'https://hooks.example.com/events/custom-secret',
        WEBHOOK_SECRET: 'whsec-9876',
      }) as never,
    );

    expect(channel.isConfigured()).toBe(true);
    const postFn = jest.fn().mockResolvedValue({
      statusCode: 202,
      bodyText: '{"accepted":true}',
    });

    await channel.send(
      {
        event: 'custom_task_report',
        subject: '报告标题',
        text: 'Markdown 正文',
        metadata: { taskId: 't-1' },
      },
      postFn,
    );

    const [req] = postFn.mock.calls[0] as [
      { body: string; headers: Record<string, string> },
    ];
    const ts = req.headers['X-Webhook-Timestamp'];
    expect(req.headers['X-Webhook-Event']).toBe('custom_task_report');
    expect(req.headers['X-Webhook-Signature']).toBe(
      `sha256=${computeWebhookSignature(ts, req.body, 'whsec-9876')}`,
    );

    const failPost = jest.fn().mockResolvedValue({
      statusCode: 502,
      bodyText: 'bad gateway',
    });
    await expect(
      channel.send({ event: 'test', subject: '测试', text: 'ok' }, failPost),
    ).rejects.toThrow('Webhook 返回 HTTP 502');
  });
});
