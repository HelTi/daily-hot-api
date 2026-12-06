import * as http from 'node:http';
import type { AddressInfo } from 'node:net';
import { SsrfHttpClient, createPinnedLookup } from './ssrf-http-client';

describe('createPinnedLookup（DNS Pinning lookup 契约）', () => {
  const pinned = { address: '203.0.113.10', family: 4 };

  it('options.all 为 true 时返回地址数组（Node autoSelectFamily 契约）', () => {
    const callback = jest.fn();
    createPinnedLookup(pinned)('official.example', { all: true }, callback);

    expect(callback).toHaveBeenCalledWith(null, [
      { address: '203.0.113.10', family: 4 },
    ]);
  });

  it('options.all 缺省或为 false 时返回 (address, family) 旧式形式', () => {
    const legacyCallback = jest.fn();
    createPinnedLookup(pinned)('official.example', {}, legacyCallback);
    expect(legacyCallback).toHaveBeenCalledWith(null, '203.0.113.10', 4);

    const explicitFalse = jest.fn();
    createPinnedLookup(pinned)(
      'official.example',
      { all: false },
      explicitFalse,
    );
    expect(explicitFalse).toHaveBeenCalledWith(null, '203.0.113.10', 4);
  });

  it('取消发生在 DNS 解析期间时以 official_network_error 拒绝，而不是抛出未处理 error', async () => {
    const client = new SsrfHttpClient();
    const controller = new AbortController();
    const dnsResolver = jest.fn(() => {
      // 模拟解析期间租约丢失/超时触发取消
      controller.abort();
      return Promise.resolve([{ address: '93.184.216.34', family: 4 }]);
    });

    await expect(
      client.fetchOfficialPage('https://official.example/releases/1', {
        allowedPrefixes: ['https://official.example/'],
        signal: controller.signal,
        dnsResolver,
      }),
    ).rejects.toMatchObject({
      code: 'official_network_error',
      message: '请求已取消',
    });
  });

  it('可被 Node HTTP 客户端直接使用，不会触发 ERR_INVALID_IP_ADDRESS', async () => {
    const server = http.createServer((_req, res) => {
      res.writeHead(200, { 'Content-Type': 'text/plain' });
      res.end('pinned-ok');
    });
    await new Promise<void>((resolve) =>
      server.listen(0, '127.0.0.1', resolve),
    );
    const port = (server.address() as AddressInfo).port;

    try {
      const body = await new Promise<string>((resolve, reject) => {
        const request = http.request(
          {
            hostname: 'pinned.example.test',
            port,
            path: '/',
            method: 'GET',
            lookup: createPinnedLookup({ address: '127.0.0.1', family: 4 }),
          },
          (response) => {
            let text = '';
            response.on('data', (chunk) => {
              text += chunk.toString();
            });
            response.on('end', () => resolve(text));
          },
        );
        request.on('error', reject);
        request.end();
      });

      expect(body).toBe('pinned-ok');
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });
});
