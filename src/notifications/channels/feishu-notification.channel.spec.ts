import {
  FeishuNotificationChannel,
  computeFeishuSignature,
} from './feishu-notification.channel';

describe('FeishuNotificationChannel', () => {
  const buildRuntimeSettings = (
    values: Record<string, string>,
    adminMode = 'manage',
  ) => ({
    adminMode,
    isReady: () => true,
    get: (key: string) => values[key] ?? '',
    getBaseline: () => values,
  });

  it('inspects config and sends signed interactive card payload with secret redaction', async () => {
    const channel = new FeishuNotificationChannel(
      buildRuntimeSettings({
        FEISHU_WEBHOOK_URL: 'https://open.feishu.cn/open-apis/bot/v2/hook/abc',
        FEISHU_WEBHOOK_SECRET: 'feishu-secret-123',
      }) as never,
    );

    expect(channel.isConfigured()).toBe(true);
    expect(channel.inspectConfig()).toMatchObject({
      ok: true,
      target: 'https://open.feishu.cn/open-apis/bot/v2/…',
    });

    const postFn = jest.fn().mockResolvedValue({
      statusCode: 200,
      bodyText: JSON.stringify({ code: 0, msg: 'success' }),
    });

    await channel.send(
      {
        event: 'custom_task_report',
        subject: '每日复盘',
        text: '## 核心结论\n平稳',
      },
      postFn,
    );

    expect(postFn).toHaveBeenCalledTimes(1);
    const [req] = postFn.mock.calls[0] as [{ body: string }];
    const parsed = JSON.parse(req.body) as {
      msg_type: string;
      timestamp: string;
      sign: string;
      card: { header: { title: { content: string } } };
    };
    expect(parsed.msg_type).toBe('interactive');
    expect(parsed.card.header.title.content).toBe('每日复盘');
    expect(parsed.sign).toBe(
      computeFeishuSignature(parsed.timestamp, 'feishu-secret-123'),
    );

    const failPost = jest.fn().mockResolvedValue({
      statusCode: 200,
      bodyText: JSON.stringify({
        code: 19021,
        msg: 'bad feishu-secret-123',
      }),
    });
    await expect(
      channel.send({ event: 'test', subject: '测试', text: '正文' }, failPost),
    ).rejects.toThrow('飞书返回错误码 19021：bad ***');
  });

  it('uses red template for task_failed, green for task_succeeded, and blue for custom_task_report', async () => {
    const channel = new FeishuNotificationChannel(
      buildRuntimeSettings({
        FEISHU_WEBHOOK_URL: 'https://open.feishu.cn/open-apis/bot/v2/hook/abc',
        FEISHU_WEBHOOK_SECRET: '',
      }) as never,
    );
    const postFn = jest.fn().mockResolvedValue({
      statusCode: 200,
      bodyText: JSON.stringify({ code: 0, msg: 'success' }),
    });

    const cases = [
      { event: 'task_failed' as const, template: 'red' },
      { event: 'task_succeeded' as const, template: 'green' },
      { event: 'custom_task_report' as const, template: 'blue' },
    ];
    for (const item of cases) {
      await channel.send(
        { event: item.event, subject: '主题', text: '正文' },
        postFn,
      );
      const [req] = postFn.mock.calls[postFn.mock.calls.length - 1] as [
        { body: string },
      ];
      const parsed = JSON.parse(req.body) as {
        card: { header: { template: string } };
      };
      expect(parsed.card.header.template).toBe(item.template);
    }
  });
});
