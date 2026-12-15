import { isIP } from 'node:net';

export const DEFAULT_SMTP_PORT = 465;
export const MAX_EMAIL_RECIPIENTS = 20;

export interface ParsedSmtpHost {
  host: string;
  port: number;
  secure: boolean;
}

export interface EmailSmtpConfig {
  host: string;
  port: number;
  secure: boolean;
  user: string;
  pass: string;
  recipients: string[];
  recipient: string;
}

export type EmailSmtpConfigCheck =
  | { ok: true; config: EmailSmtpConfig }
  | {
      ok: false;
      reason:
        | 'unconfigured'
        | 'incomplete'
        | 'invalid_host'
        | 'invalid_user'
        | 'invalid_to';
      missing?: string[];
      message: string;
    };

const HOSTNAME_PATTERN =
  /^[a-zA-Z0-9](?:[a-zA-Z0-9-]*[a-zA-Z0-9])?(?:\.[a-zA-Z0-9](?:[a-zA-Z0-9-]*[a-zA-Z0-9])?)*$/;

// eslint-disable-next-line no-control-regex
const CONTROL_OR_WHITESPACE_PATTERN = /[\s\x00-\x1f\x7f]/u;

const EMAIL_PATTERN =
  /^[^\s@<>(),;:"\\[\]]+@[^\s@<>(),;:"\\[\]]+\.[^\s@<>(),;:"\\[\]]+$/;

/**
 * 解析 `EMAIL_SMTP_HOST`：支持 `host`（默认 465 SSL）与 `host:port`（非 465 走 STARTTLS）。
 * 支持域名、IPv4 与带方括号的 IPv6（如 `[::1]:1025`）。
 */
export function parseSmtpHost(raw: string): ParsedSmtpHost | null {
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > 255) return null;
  if (CONTROL_OR_WHITESPACE_PATTERN.test(trimmed)) return null;
  if (
    trimmed.includes('://') ||
    trimmed.includes('/') ||
    trimmed.includes('@') ||
    trimmed.includes('?') ||
    trimmed.includes('#')
  ) {
    return null;
  }

  let hostPart: string;
  let port = DEFAULT_SMTP_PORT;

  if (trimmed.startsWith('[')) {
    const closeIndex = trimmed.indexOf(']');
    if (closeIndex <= 1) return null;
    hostPart = trimmed.slice(1, closeIndex);
    if (isIP(hostPart) !== 6) return null;
    const rest = trimmed.slice(closeIndex + 1);
    if (rest.length > 0) {
      if (!rest.startsWith(':')) return null;
      const parsedPort = parsePort(rest.slice(1));
      if (parsedPort === null) return null;
      port = parsedPort;
    }
  } else {
    const colonIndex = trimmed.indexOf(':');
    if (colonIndex === -1) {
      hostPart = trimmed;
    } else {
      if (trimmed.indexOf(':', colonIndex + 1) !== -1) return null;
      hostPart = trimmed.slice(0, colonIndex);
      const parsedPort = parsePort(trimmed.slice(colonIndex + 1));
      if (parsedPort === null) return null;
      port = parsedPort;
    }
    if (!hostPart) return null;
    if (isIP(hostPart) === 0 && !HOSTNAME_PATTERN.test(hostPart)) return null;
  }

  return {
    host: hostPart,
    port,
    secure: port === DEFAULT_SMTP_PORT,
  };
}

function parsePort(raw: string): number | null {
  if (!/^\d{1,5}$/.test(raw)) return null;
  const port = Number(raw);
  return Number.isInteger(port) && port >= 1 && port <= 65535 ? port : null;
}

export function isValidEmailAddress(raw: string): boolean {
  // eslint-disable-next-line no-control-regex
  if (/[\r\n\x00-\x1f\x7f]/u.test(raw)) return false;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > 254) return false;
  if (CONTROL_OR_WHITESPACE_PATTERN.test(trimmed)) return false;
  if (!EMAIL_PATTERN.test(trimmed)) return false;
  const domain = trimmed.slice(trimmed.lastIndexOf('@') + 1);
  if (domain.startsWith('.') || domain.endsWith('.') || domain.includes('..')) {
    return false;
  }
  return true;
}

export function parseEmailRecipients(
  raw: string,
): { ok: true; recipients: string[] } | { ok: false; message: string } {
  // eslint-disable-next-line no-control-regex
  if (/[\r\n\x00-\x1f\x7f]/u.test(raw)) {
    return { ok: false, message: '收件邮箱不能包含换行或控制字符' };
  }
  const trimmed = raw.trim();
  if (!trimmed) {
    return { ok: true, recipients: [] };
  }

  const parts = trimmed.split(',');
  const recipients: string[] = [];
  const seen = new Set<string>();
  for (const part of parts) {
    const email = part.trim();
    if (!email) {
      return {
        ok: false,
        message: '收件邮箱列表不能包含空项或多余逗号',
      };
    }
    if (!isValidEmailAddress(email)) {
      return { ok: false, message: `存在无效的邮箱地址：${email}` };
    }
    const lower = email.toLowerCase();
    if (seen.has(lower)) {
      return { ok: false, message: `存在重复的收件邮箱：${email}` };
    }
    seen.add(lower);
    recipients.push(email);
  }

  if (recipients.length > MAX_EMAIL_RECIPIENTS) {
    return {
      ok: false,
      message: `最多支持 ${MAX_EMAIL_RECIPIENTS} 个收件邮箱`,
    };
  }

  return { ok: true, recipients };
}

export function resolveEmailSmtpConfig(raw: {
  host: string;
  user: string;
  pass: string;
  to: string;
}): EmailSmtpConfigCheck {
  const host = raw.host.trim();
  const user = raw.user.trim();
  const pass = raw.pass.trim();
  const to = raw.to.trim();

  if (!host && !user && !pass && !to) {
    return {
      ok: false,
      reason: 'unconfigured',
      message: '未配置邮箱通知参数',
    };
  }

  const missing: string[] = [];
  if (!host) missing.push('SMTP 服务器地址 (EMAIL_SMTP_HOST)');
  if (!user) missing.push('发件邮箱账号 (EMAIL_USER)');
  if (!pass) missing.push('邮箱密码 / 授权码 (EMAIL_PASS)');
  if (!to) missing.push('管理员收件邮箱 (EMAIL_TO)');
  if (missing.length > 0) {
    return {
      ok: false,
      reason: 'incomplete',
      missing,
      message: `邮箱通知配置不完整，缺少：${missing.join('、')}`,
    };
  }

  const parsedHost = parseSmtpHost(host);
  if (!parsedHost) {
    return {
      ok: false,
      reason: 'invalid_host',
      message:
        'SMTP 服务器地址格式无效，请填写主机名或 主机:端口（例如 smtp.qq.com 或 smtp.gmail.com:587）',
    };
  }

  if (!isValidEmailAddress(user)) {
    return {
      ok: false,
      reason: 'invalid_user',
      message: '发件邮箱账号格式无效，请填写有效的邮箱地址',
    };
  }

  const parsedTo = parseEmailRecipients(to);
  if (!parsedTo.ok || parsedTo.recipients.length === 0) {
    return {
      ok: false,
      reason: 'invalid_to',
      message: parsedTo.ok
        ? '管理员收件邮箱不能为空'
        : `管理员收件邮箱格式无效：${parsedTo.message}`,
    };
  }

  return {
    ok: true,
    config: {
      host: parsedHost.host,
      port: parsedHost.port,
      secure: parsedHost.secure,
      user,
      pass,
      recipients: parsedTo.recipients,
      recipient: parsedTo.recipients.join(', '),
    },
  };
}

/** 脱敏错误消息，确保邮箱密码/授权码绝不会泄露到日志或接口响应。 */
export function redactSecret(error: unknown, secrets: string[]): string {
  const raw =
    error instanceof Error
      ? error.message
      : typeof error === 'string'
        ? error
        : '未知错误';
  let safe = raw.replace(/[\r\n]+/g, ' ').trim();
  for (const secret of secrets) {
    if (!secret) continue;
    safe = safe.split(secret).join('***');
    const trimmed = secret.trim();
    if (trimmed && trimmed !== secret) {
      safe = safe.split(trimmed).join('***');
    }
  }
  return safe.slice(0, 300) || '未知错误';
}
