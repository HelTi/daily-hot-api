import { EventEmitter } from 'node:events';
import {
  maskUrlTarget,
  postJsonHttps,
  validateHttpsWebhookUrl,
} from './notification-http';

describe('notification-http', () => {
  it('validates HTTPS webhook URLs and rejects HTTP, localhost, credentials, and IP literals', () => {
    expect(
      validateHttpsWebhookUrl(
        'https://open.feishu.cn/open-apis/bot/v2/hook/secret-token',
      ),
    ).toBeNull();

    expect(validateHttpsWebhookUrl('http://open.feishu.cn/hook')).toContain(
      'https://',
    );
    expect(validateHttpsWebhookUrl('https://localhost/hook')).toContain(
      'localhost',
    );
    expect(validateHttpsWebhookUrl('https://127.0.0.1/hook')).toContain(
      'IP 字面量',
    );
    expect(
      validateHttpsWebhookUrl('https://user:pass@example.com/hook'),
    ).toContain('用户名或密码');
  });

  it('masks secret path segments and query strings in targets', () => {
    expect(
      maskUrlTarget(
        'https://oapi.dingtalk.com/robot/send?access_token=super-secret-token',
      ),
    ).toBe('https://oapi.dingtalk.com/robot/send');
    expect(
      maskUrlTarget(
        'https://open.feishu.cn/open-apis/bot/v2/hook/1234567890abcdef',
      ),
    ).toBe('https://open.feishu.cn/open-apis/bot/v2/…');
  });

  it('blocks private DNS resolutions and HTTP redirects during postJsonHttps', async () => {
    await expect(
      postJsonHttps({
        url: 'https://hook.example.com/notify/secret',
        body: '{}',
        dnsResolver: jest
          .fn()
          .mockResolvedValue([{ address: '127.0.0.1', family: 4 }]),
      }),
    ).rejects.toThrow('受限私网或保留网段');

    const requester = jest.fn((_url, _opts, cb) => {
      const req = new EventEmitter() as EventEmitter & {
        write: jest.Mock;
        end: jest.Mock;
        destroy: jest.Mock;
      };
      req.write = jest.fn();
      req.end = jest.fn(() => {
        const res = new EventEmitter() as EventEmitter & {
          statusCode: number;
          resume: jest.Mock;
        };
        res.statusCode = 302;
        res.resume = jest.fn();
        cb(res);
      });
      req.destroy = jest.fn();
      return req as never;
    });

    await expect(
      postJsonHttps({
        url: 'https://hook.example.com/notify/secret',
        body: '{"ok":true}',
        dnsResolver: jest
          .fn()
          .mockResolvedValue([{ address: '93.184.216.34', family: 4 }]),
        requester,
      }),
    ).rejects.toThrow('不允许重定向');
  });
});
