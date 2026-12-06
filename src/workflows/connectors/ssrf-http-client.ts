import { Injectable } from '@nestjs/common';
import { lookup as dnsLookup } from 'node:dns';
import * as https from 'node:https';
import { isIP } from 'node:net';
import * as iconv from 'iconv-lite';
import { isUrlAllowedByPrefixes } from './url-normalizer';

export const OFFICIAL_MAX_REDIRECTS = 3;
export const OFFICIAL_MAX_BODY_BYTES = 2 * 1024 * 1024;
export const OFFICIAL_DEFAULT_TIMEOUT_MS = 10_000;

const ALLOWED_CONTENT_TYPES = new Set([
  'text/html',
  'application/xhtml+xml',
  'application/atom+xml',
  'application/rss+xml',
  'text/xml',
  'application/xml',
]);

export type SsrfBlockCode =
  | 'ssrf_policy_denied'
  | 'ssrf_ip_literal'
  | 'ssrf_private_ip'
  | 'ssrf_redirect_limit'
  | 'ssrf_invalid_redirect'
  | 'official_unsupported_content_type'
  | 'official_body_too_large'
  | 'official_http_error'
  | 'official_network_error';

export class SsrfFetchError extends Error {
  constructor(
    public readonly code: SsrfBlockCode,
    message: string,
    public readonly statusCode?: number,
  ) {
    super(message);
    this.name = 'SsrfFetchError';
  }
}

export interface SsrfFetchResult {
  finalUrl: string;
  contentType: string;
  bodyText: string;
  byteLength: number;
}

export interface PinnedAddress {
  address: string;
  family: number;
}

type PinnedLookupCallback = (
  err: NodeJS.ErrnoException | null,
  address: string | PinnedAddress[],
  family?: number,
) => void;

/**
 * 构造绑定到已校验 IP 的 DNS lookup（DNS Pinning）。
 *
 * Node 20+ 的 `autoSelectFamily` 默认开启，`https.request`/`net.connect` 会以
 * `{ all: true }` 调用自定义 lookup，此时回调必须返回 `LookupAddress[]`；
 * 仍按旧式 `(address, family)` 返回会抛 `ERR_INVALID_IP_ADDRESS`，导致所有
 * 官网原文抓取失败。这里按 `options.all` 同时兼容两种回调契约。
 */
export function createPinnedLookup(
  pinned: PinnedAddress,
): (
  hostname: string,
  options: { all?: boolean },
  callback: PinnedLookupCallback,
) => void {
  return (_hostname, options, callback) => {
    if (options?.all) {
      callback(null, [{ address: pinned.address, family: pinned.family }]);
      return;
    }
    callback(null, pinned.address, pinned.family);
  };
}

export type DnsResolverFn = (
  hostname: string,
) => Promise<Array<{ address: string; family: number }>>;

function parseIpv4ToInt(ip: string): number | null {
  const parts = ip.split('.');
  if (parts.length !== 4) return null;
  let value = 0;
  for (const part of parts) {
    if (!/^\d{1,3}$/.test(part)) return null;
    const octet = Number(part);
    if (octet < 0 || octet > 255) return null;
    value = (value << 8) | octet;
  }
  return value >>> 0;
}

function inIpv4Cidr(ipInt: number, base: string, prefixLen: number): boolean {
  const baseInt = parseIpv4ToInt(base);
  if (baseInt === null) return false;
  const mask = prefixLen === 0 ? 0 : (~0 << (32 - prefixLen)) >>> 0;
  return (ipInt & mask) === (baseInt & mask);
}

/** 校验 IPv4 地址是否属于危险/非公网网段。 */
export function isBlockedIpv4(ip: string): boolean {
  const intVal = parseIpv4ToInt(ip);
  if (intVal === null) return true;
  return (
    inIpv4Cidr(intVal, '0.0.0.0', 8) || // 当前网络
    inIpv4Cidr(intVal, '10.0.0.0', 8) || // 私网 RFC1918
    inIpv4Cidr(intVal, '100.64.0.0', 10) || // CGNAT RFC6598
    inIpv4Cidr(intVal, '127.0.0.0', 8) || // 回环
    inIpv4Cidr(intVal, '169.254.0.0', 16) || // 链路本地 & 云元数据
    inIpv4Cidr(intVal, '172.16.0.0', 12) || // 私网 RFC1918
    inIpv4Cidr(intVal, '192.0.0.0', 24) || // IETF 协议保留
    inIpv4Cidr(intVal, '192.0.2.0', 24) || // TEST-NET-1
    inIpv4Cidr(intVal, '192.168.0.0', 16) || // 私网 RFC1918
    inIpv4Cidr(intVal, '198.18.0.0', 15) || // 基准测试 / TUN
    inIpv4Cidr(intVal, '198.51.100.0', 24) || // TEST-NET-2
    inIpv4Cidr(intVal, '203.0.113.0', 24) || // TEST-NET-3
    inIpv4Cidr(intVal, '224.0.0.0', 4) || // 组播
    inIpv4Cidr(intVal, '240.0.0.0', 4) // 保留 & 广播
  );
}

function expandIpv6ToWords(ip: string): number[] | null {
  const withoutZone = ip.split('%')[0].toLowerCase();
  // 处理 IPv4 尾段，例如 ::ffff:127.0.0.1 或 64:ff9b::169.254.169.254
  let normalized = withoutZone;
  const lastColon = normalized.lastIndexOf(':');
  if (lastColon !== -1 && normalized.slice(lastColon + 1).includes('.')) {
    const ipv4Part = normalized.slice(lastColon + 1);
    const v4Int = parseIpv4ToInt(ipv4Part);
    if (v4Int === null) return null;
    const hi = ((v4Int >>> 16) & 0xffff).toString(16);
    const lo = (v4Int & 0xffff).toString(16);
    normalized = `${normalized.slice(0, lastColon)}:${hi}:${lo}`;
  }

  const halves = normalized.split('::');
  if (halves.length > 2) return null;

  const parseGroups = (part: string): number[] | null => {
    if (part === '') return [];
    const tokens = part.split(':');
    const out: number[] = [];
    for (const token of tokens) {
      if (!/^[0-9a-f]{1,4}$/.test(token)) return null;
      out.push(Number.parseInt(token, 16));
    }
    return out;
  };

  const left = parseGroups(halves[0]);
  if (left === null) return null;

  if (halves.length === 1) {
    return left.length === 8 ? left : null;
  }

  const right = parseGroups(halves[1]);
  if (right === null) return null;

  const missing = 8 - (left.length + right.length);
  if (missing < 1) return null;
  return [...left, ...Array<number>(missing).fill(0), ...right];
}

/** 校验 IPv6 地址是否属于危险/非公网网段（含 IPv4 映射、NAT64、ULA、链路本地、回环、组播）。 */
export function isBlockedIpv6(ip: string): boolean {
  const words = expandIpv6ToWords(ip);
  if (!words) return true;

  const isAllZero = words.every((w) => w === 0);
  if (isAllZero) return true; // ::/128 未指定地址

  const isLoopback = words.slice(0, 7).every((w) => w === 0) && words[7] === 1;
  if (isLoopback) return true; // ::1

  // ::ffff:0:0/96 IPv4 映射地址
  if (words.slice(0, 5).every((w) => w === 0) && words[5] === 0xffff) {
    const v4 = `${(words[6] >>> 8) & 0xff}.${words[6] & 0xff}.${(words[7] >>> 8) & 0xff}.${words[7] & 0xff}`;
    return isBlockedIpv4(v4);
  }

  // 64:ff9b::/96 NAT64 知名转换前缀
  if (
    words[0] === 0x0064 &&
    words[1] === 0xff9b &&
    words[2] === 0 &&
    words[3] === 0 &&
    words[4] === 0 &&
    words[5] === 0
  ) {
    return true;
  }

  // fc00::/7 唯一本地地址（ULA）
  if ((words[0] & 0xfe00) === 0xfc00) return true;
  // fe80::/10 链路本地地址
  if ((words[0] & 0xffc0) === 0xfe80) return true;
  // ff00::/8 组播地址
  if ((words[0] & 0xff00) === 0xff00) return true;
  // 2001:db8::/32 文档测试地址
  if (words[0] === 0x2001 && words[1] === 0x0db8) return true;
  // 2002::/16 6to4 / 2001:0000::/32 Teredo 隧道地址
  if (words[0] === 0x2002 || (words[0] === 0x2001 && words[1] === 0x0000)) {
    return true;
  }

  return false;
}

export function isBlockedIpAddress(ip: string): boolean {
  const family = isIP(ip);
  if (family === 4) return isBlockedIpv4(ip);
  if (family === 6) return isBlockedIpv6(ip);
  return true;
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

function detectCharset(contentTypeHeader: string, buffer: Buffer): string {
  const headerMatch = /charset\s*=\s*"?([a-zA-Z0-9._-]+)"?/i.exec(
    contentTypeHeader,
  );
  if (headerMatch?.[1] && iconv.encodingExists(headerMatch[1])) {
    return headerMatch[1];
  }
  const headSample = buffer.subarray(0, 2048).toString('latin1');
  const metaMatch =
    /<meta[^>]+charset\s*=\s*["']?\s*([a-zA-Z0-9._-]+)\s*["']?/i.exec(
      headSample,
    );
  if (metaMatch?.[1] && iconv.encodingExists(metaMatch[1])) {
    return metaMatch[1];
  }
  return 'utf-8';
}

export interface SsrfFetchOptions {
  allowedPrefixes: readonly string[];
  signal?: AbortSignal;
  timeoutMs?: number;
  maxBytes?: number;
  maxRedirects?: number;
  dnsResolver?: DnsResolverFn;
}

/**
 * 基于 Node.js 内置 `node:https` 实现的 SSRF 安全客户端：
 * - 零新增外部依赖，支持自定义 DNS Pinning、显式 TLS SNI 证书主机名绑定、
 *   手动逐跳重定向核验、流式字节上限截断与 `iconv-lite` 编码解码。
 */
@Injectable()
export class SsrfHttpClient {
  async fetchOfficialPage(
    initialUrl: string,
    options: SsrfFetchOptions,
  ): Promise<SsrfFetchResult> {
    const maxRedirects = options.maxRedirects ?? OFFICIAL_MAX_REDIRECTS;
    const maxBytes = options.maxBytes ?? OFFICIAL_MAX_BODY_BYTES;
    const timeoutMs = options.timeoutMs ?? OFFICIAL_DEFAULT_TIMEOUT_MS;
    const resolver = options.dnsResolver ?? defaultDnsResolver;

    let currentUrl = initialUrl;

    for (let hop = 0; hop <= maxRedirects; hop += 1) {
      if (options.signal?.aborted) {
        throw new SsrfFetchError('official_network_error', '请求已取消');
      }

      if (!isUrlAllowedByPrefixes(currentUrl, options.allowedPrefixes)) {
        throw new SsrfFetchError(
          'ssrf_policy_denied',
          `目标地址不在允许的官方来源策略范围内: ${currentUrl}`,
        );
      }

      const parsed = new URL(currentUrl);
      const hostname = parsed.hostname.replace(/^\[|\]$/g, '');
      if (isIP(hostname) !== 0 || hostname.toLowerCase() === 'localhost') {
        throw new SsrfFetchError(
          'ssrf_ip_literal',
          `禁止直接访问 IP 字面量或 localhost: ${hostname}`,
        );
      }

      const records = await resolver(hostname).catch((err) => {
        throw new SsrfFetchError(
          'official_network_error',
          `DNS 解析失败（${hostname}）: ${
            err instanceof Error ? err.message : String(err)
          }`,
        );
      });

      if (records.length === 0) {
        throw new SsrfFetchError(
          'official_network_error',
          `DNS 未返回可用地址: ${hostname}`,
        );
      }

      for (const rec of records) {
        if (isBlockedIpAddress(rec.address)) {
          throw new SsrfFetchError(
            'ssrf_private_ip',
            `目标主机 ${hostname} 解析到受限地址，已拦截`,
          );
        }
      }

      const pinned = records[0];
      const hopResult = await this.performSingleHttpsRequest(
        parsed,
        hostname,
        pinned,
        timeoutMs,
        maxBytes,
        options.signal,
      );

      if (hopResult.redirectLocation !== undefined) {
        if (hop >= maxRedirects) {
          throw new SsrfFetchError(
            'ssrf_redirect_limit',
            `重定向次数超过上限（最多 ${maxRedirects} 跳）`,
          );
        }
        try {
          currentUrl = new URL(hopResult.redirectLocation, parsed).toString();
        } catch {
          throw new SsrfFetchError(
            'ssrf_invalid_redirect',
            `重定向目标地址非法: ${hopResult.redirectLocation}`,
          );
        }
        continue;
      }

      return {
        finalUrl: currentUrl,
        contentType: hopResult.contentType,
        bodyText: hopResult.bodyText,
        byteLength: hopResult.byteLength,
      };
    }

    throw new SsrfFetchError(
      'ssrf_redirect_limit',
      `重定向次数超过上限（最多 ${maxRedirects} 跳）`,
    );
  }

  private performSingleHttpsRequest(
    url: URL,
    hostname: string,
    pinned: PinnedAddress,
    timeoutMs: number,
    maxBytes: number,
    externalSignal?: AbortSignal,
  ): Promise<
    | { redirectLocation: string }
    | {
        redirectLocation?: undefined;
        contentType: string;
        bodyText: string;
        byteLength: number;
      }
  > {
    // 取消可能发生在 DNS 解析期间；此时若继续创建请求并在已 abort 分支里
    // destroy(err)，错误监听尚未注册会触发 unhandled 'error' 并让进程退出。
    if (externalSignal?.aborted) {
      return Promise.reject(
        new SsrfFetchError('official_network_error', '请求已取消'),
      );
    }
    return new Promise((resolve, reject) => {
      const req = https.request(
        {
          protocol: 'https:',
          hostname,
          port: 443,
          path: `${url.pathname}${url.search}`,
          method: 'GET',
          servername: hostname,
          rejectUnauthorized: true,
          headers: {
            Accept:
              'text/html,application/xhtml+xml,application/atom+xml,application/rss+xml;q=0.9,*/*;q=0.1',
            'User-Agent': 'daily-hot-api-workflow/1.0 (+official-read)',
            'Accept-Encoding': 'identity',
          },
          // 强制绑定到刚刚校验过的公网 IP，杜绝 DNS Rebinding。
          lookup: createPinnedLookup(pinned),
          timeout: timeoutMs,
        },
        (res) => {
          const status = res.statusCode ?? 0;

          // 手动处理重定向，交给外层循环重跑策略与 IP 校验
          if (
            status === 301 ||
            status === 302 ||
            status === 303 ||
            status === 307 ||
            status === 308
          ) {
            const location = res.headers.location;
            res.resume();
            if (!location || typeof location !== 'string') {
              reject(
                new SsrfFetchError(
                  'ssrf_invalid_redirect',
                  `HTTP ${status} 缺少 Location 响应头`,
                  status,
                ),
              );
              return;
            }
            resolve({ redirectLocation: location });
            return;
          }

          if (status < 200 || status >= 300) {
            res.resume();
            reject(
              new SsrfFetchError(
                'official_http_error',
                `官方页面返回 HTTP ${status}`,
                status,
              ),
            );
            return;
          }

          const rawContentType = String(res.headers['content-type'] ?? '');
          const mime = rawContentType.split(';')[0].trim().toLowerCase();
          if (!ALLOWED_CONTENT_TYPES.has(mime)) {
            res.resume();
            reject(
              new SsrfFetchError(
                'official_unsupported_content_type',
                `不支持的官方响应类型: ${mime || 'unknown'}`,
                status,
              ),
            );
            return;
          }

          const chunks: Buffer[] = [];
          let totalBytes = 0;
          let abortedForSize = false;

          res.on('data', (chunk: Buffer) => {
            totalBytes += chunk.length;
            if (totalBytes > maxBytes) {
              abortedForSize = true;
              res.destroy();
              req.destroy();
              reject(
                new SsrfFetchError(
                  'official_body_too_large',
                  `响应体超过 ${maxBytes} 字节上限`,
                  status,
                ),
              );
              return;
            }
            chunks.push(chunk);
          });

          res.on('end', () => {
            if (abortedForSize) return;
            const buffer = Buffer.concat(chunks, totalBytes);
            const charset = detectCharset(rawContentType, buffer);
            const bodyText = iconv.decode(buffer, charset);
            resolve({
              contentType: mime,
              bodyText,
              byteLength: totalBytes,
            });
          });

          res.on('error', (err) => {
            if (abortedForSize) return;
            reject(
              new SsrfFetchError(
                'official_network_error',
                `读取响应流失败: ${err.message}`,
              ),
            );
          });
        },
      );

      const onAbort = () => {
        req.destroy(new Error('Aborted'));
      };
      if (externalSignal) {
        if (externalSignal.aborted) {
          // 尚未注册 error 监听，必须无错误地销毁，避免 unhandled 'error'。
          req.destroy();
          reject(new SsrfFetchError('official_network_error', '请求已取消'));
          return;
        }
        externalSignal.addEventListener('abort', onAbort, { once: true });
      }

      const cleanup = () => {
        if (externalSignal) {
          externalSignal.removeEventListener('abort', onAbort);
        }
      };

      req.on('timeout', () => {
        req.destroy();
        cleanup();
        reject(
          new SsrfFetchError(
            'official_network_error',
            `请求超时（>${timeoutMs}ms）`,
          ),
        );
      });

      req.on('error', (err) => {
        cleanup();
        reject(
          new SsrfFetchError(
            'official_network_error',
            `官方页面网络错误: ${err.message}`,
          ),
        );
      });

      req.on('close', cleanup);
      req.end();
    });
  }
}
