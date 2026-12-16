import {
  DingTalkNotificationChannel,
  computeDingTalkSignature,
} from './dingtalk-notification.channel';

describe('DingTalkNotificationChannel', () => {
  const buildRuntimeSettings = (values: Record<string, string>) => ({
    adminMode: 'manage',
    isReady: () => true,
    get: (key: string) => values[key] ?? '',
    getBaseline: () => values,
  });

  it('appends timestamp & HMAC signature query params and parses errcode', async () => {
    const channel = new DingTalkNotificationChannel(
      buildRuntimeSettings({
        DINGTALK_WEBHOOK_URL:
          'https://oapi.dingtalk.com/robot/send?access_token=ding-token-999',
        DINGTALK_WEBHOOK_SECRET: 'SECdingsecret',
      }) as never,
    );

    expect(channel.isConfigured()).toBe(true);
    const postFn = jest.fn().mockResolvedValue({
      statusCode: 200,
      bodyText: JSON.stringify({ errcode: 0, errmsg: 'ok' }),
    });

    await channel.send(
      {
        event: 'custom_task_report',
        subject: '每日追踪',
        text: '- 要点 1',
      },
      postFn,
    );

    const [req] = postFn.mock.calls[0] as [{ url: string; body: string }];
    const parsedUrl = new URL(req.url);
    const ts = parsedUrl.searchParams.get('timestamp')!;
    const sign = parsedUrl.searchParams.get('sign')!;
    expect(ts).toBeTruthy();
    expect(sign).toBe(computeDingTalkSignature(ts, 'SECdingsecret'));
    expect(JSON.parse(req.body)).toMatchObject({
      msgtype: 'markdown',
      markdown: { title: '每日追踪' },
    });

    const errPost = jest.fn().mockResolvedValue({
      statusCode: 200,
      bodyText: JSON.stringify({ errcode: 310000, errmsg: 'sign not match' }),
    });
    await expect(
      channel.send({ event: 'test', subject: '测试', text: '内容' }, errPost),
    ).rejects.toThrow('钉钉返回错误码 310000：sign not match');
  });
});
