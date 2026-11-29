import {
  ADMIN_SESSION_COOKIE,
  getPreparedAdminRuntime,
} from './admin-credentials';

/**
 * 会话 Cookie 的读写。
 *
 * 不引入 cookie-parser：只需要读一个固定名字的 Cookie，手写解析比多一个
 * 运行依赖简单，也不会改变既有请求处理中间件的行为。
 */

/** 会话绝对有效期 8 小时。 */
export const ADMIN_SESSION_TTL_MS = 8 * 60 * 60 * 1000;

/** 解析 `Cookie` 请求头。同名 Cookie 取第一个（浏览器按 Path 具体度排序）。 */
export function parseCookieHeader(
  header: string | undefined,
): Record<string, string> {
  const cookies: Record<string, string> = {};
  if (!header) return cookies;
  for (const part of header.split(';')) {
    const index = part.indexOf('=');
    if (index <= 0) continue;
    const name = part.slice(0, index).trim();
    if (!name || Object.prototype.hasOwnProperty.call(cookies, name)) continue;
    const rawValue = part.slice(index + 1).trim();
    try {
      cookies[name] = decodeURIComponent(rawValue);
    } catch {
      cookies[name] = rawValue;
    }
  }
  return cookies;
}

/** 从请求头取出会话标识。 */
export function readSessionToken(
  cookieHeader: string | undefined,
): string | undefined {
  return parseCookieHeader(cookieHeader)[ADMIN_SESSION_COOKIE];
}

/**
 * 登录成功后下发的 Cookie。
 *
 * `Path=/api/admin` 让浏览器只在管理接口上携带它；省略 `Domain` 表示仅当前
 * 主机；`SameSite=Strict` 与 CSRF 头一起构成两层写请求防护。
 */
export function buildSessionCookie(token: string, secure: boolean): string {
  const attributes = [
    `${ADMIN_SESSION_COOKIE}=${encodeURIComponent(token)}`,
    'Path=/api/admin',
    'HttpOnly',
    'SameSite=Strict',
    `Max-Age=${Math.floor(ADMIN_SESSION_TTL_MS / 1000)}`,
  ];
  if (secure) attributes.push('Secure');
  return attributes.join('; ');
}

/** 退出登录：用同样的属性清空。 */
export function buildClearSessionCookie(secure: boolean): string {
  const attributes = [
    `${ADMIN_SESSION_COOKIE}=`,
    'Path=/api/admin',
    'HttpOnly',
    'SameSite=Strict',
    'Max-Age=0',
  ];
  if (secure) attributes.push('Secure');
  return attributes.join('; ');
}

/**
 * Cookie 是否必须带 `Secure`。
 *
 * 由部署的 Origin 决定而不是由请求推断：后台只允许 HTTPS 或回环 HTTP，
 * 反向代理终止 TLS 时请求本身是明文 HTTP，用请求判断会漏掉 Secure。
 */
export function shouldUseSecureCookie(): boolean {
  return getPreparedAdminRuntime().origin.startsWith('https://');
}
