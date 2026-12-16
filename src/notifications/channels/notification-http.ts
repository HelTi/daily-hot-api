import { lookup as dnsLookup } from 'node:dns';
import * as https from 'node:https';
import type { ClientRequest, IncomingMessage } from 'node:http';
import { isIP } from 'node:net';
import {
  createPinnedLookup,
  isBlockedIpAddress,
  type DnsResolverFn,
} from '../../workflows/connectors/ssrf-http-client';
import { redactSecret } from './email-smtp.config';

const DEFAULT_TIMEOUT_MS = 10_000;
const MAX_RESPONSE_BYTES = 256 * 1024;

export interface PostJsonHttpsResult {
  statusCode: number;
  bodyText: string;
}

export type HttpsRequesterFn = (
  url: string,
  options: https.RequestOptions,
  callback: (res: IncomingMessage) => void,
) => ClientRequest;

export interface PostJsonHttpsOptions {
  url: string;
  body: string;
  headers?: Record<string, string>;
  timeoutMs?: number;
  secrets?: readonly string[];
  dnsResolver?: DnsResolverFn;
  requester?: HttpsRequesterFn;
}

function defaultDnsResolver(
  hostname: string,
): Promise<Array<{ address: string; family: number }>> {
  return new Promise((resolve, reject) => {
    dnsLookup(hostname, { all: true, verbatim: true }, (err, addresses) => {
      if (err) {
        reject(err);
        return;
      }
      resolve(addresses);
    });
  });
}

/**
 * 校验通知 Webhook URL：强制 HTTPS、禁止内嵌凭据、禁止 localhost 与 IP 字面量。
 */
export function validateHttpsWebhookUrl(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed) return 'Webhook 地址不能为空';

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return 'Webhook 地址不是合法的 URL';
  }

  if (parsed.protocol !== 'https:') {
    return '出于安全限制，通知 Webhook 仅支持 https:// 地址';
  }
  if (parsed.username || parsed.password) {
    return 'Webhook 地址不能包含用户名或密码';
  }

  const host = parsed.hostname.replace(/^\[|\]$/g, '').toLowerCase();
  if (!host) {
    return 'Webhook 地址缺少主机名';
  }
  if (
    host === 'localhost' ||
    host.endsWith('.localhost') ||
    host.endsWith('.local')
  ) {
    return '禁止使用 localhost 或本地域名作为通知地址';
  }
  if (isIP(host) !== 0) {
    return '禁止使用 IP 字面量作为通知地址';
  }

  return null;
}

/**
 * 脱敏展示通知目标（仅保留协议、域名与截断路径，去掉查询串和后续 Token）。
 */
export function maskUrlTarget(raw: string): string {
  try {
    const parsed = new URL(raw.trim());
    const pathname = parsed.pathname || '/';
    const safePath =
      pathname.length > 18 ? `${pathname.slice(0, 18)}…` : pathname;
    return `${parsed.protocol}//${parsed.host}${safePath}`;
  } catch {
    return '***';
  }
}

export function safeJsonParse(raw: string): Record<string, unknown> | null {
  try {
    const parsed = JSON.parse(raw) as unknown;
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

/**
 * 带 SSRF 防护（HTTPS、禁 IP 字面量、DNS 解析过滤私网/回环并 Pinning、禁重定向）
 * 的 JSON POST 客户端。
 */
export async function postJsonHttps(
  options: PostJsonHttpsOptions,
): Promise<PostJsonHttpsResult> {
  const urlError = validateHttpsWebhookUrl(options.url);
  if (urlError) {
    throw new Error(urlError);
  }

  const parsed = new URL(options.url);
  const host = parsed.hostname.replace(/^\[|\]$/g, '');
  const dnsResolver = options.dnsResolver ?? defaultDnsResolver;
  const requester =
    options.requester ??
    ((target, reqOptions, cb) => https.request(target, reqOptions, cb));
  const secrets = [...(options.secrets ?? []), options.url];

  const resolved = await dnsResolver(host);
  if (resolved.length === 0) {
    throw new Error(`DNS 解析未返回地址：${host}`);
  }
  for (const addr of resolved) {
    if (isBlockedIpAddress(addr.address)) {
      throw new Error(`目标地址解析到受限私网或保留网段，已拦截（${host}）`);
    }
  }
  const pinned = resolved[0];
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const bodyBuffer = Buffer.from(options.body, 'utf8');

  return new Promise<PostJsonHttpsResult>((resolve, reject) => {
    let settled = false;
    const finish = (err?: Error, value?: PostJsonHttpsResult) => {
      if (settled) return;
      settled = true;
      if (err) {
        reject(new Error(redactSecret(err, secrets)));
      } else if (value) {
        resolve(value);
      }
    };

    const req = requester(
      options.url,
      {
        method: 'POST',
        timeout: timeoutMs,
        lookup: createPinnedLookup(pinned),
        headers: {
          'Content-Type': 'application/json; charset=utf-8',
          'Content-Length': String(bodyBuffer.byteLength),
          ...(options.headers ?? {}),
        },
      },
      (res) => {
        const statusCode = res.statusCode ?? 0;
        if (statusCode >= 300 && statusCode < 400) {
          res.resume();
          finish(new Error(`通知接口不允许重定向（HTTP ${statusCode}）`));
          return;
        }

        const chunks: Buffer[] = [];
        let totalBytes = 0;

        res.on('data', (chunk: Buffer | string) => {
          const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
          totalBytes += buf.byteLength;
          if (totalBytes > MAX_RESPONSE_BYTES) {
            req.destroy();
            finish(new Error('通知响应体积过大，已终止读取'));
            return;
          }
          chunks.push(buf);
        });

        res.on('end', () => {
          finish(undefined, {
            statusCode,
            bodyText: Buffer.concat(chunks).toString('utf8'),
          });
        });

        res.on('error', (err) => finish(err));
      },
    );

    req.on('timeout', () => {
      req.destroy(new Error(`请求超时（${timeoutMs} ms）`));
    });
    req.on('error', (err) => finish(err));
    req.write(bodyBuffer);
    req.end();
  });
}
