const POLICY_NAME_PATTERN = /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,63}$/;
const FORBIDDEN_POLICY_NAMES = new Set([
  '__proto__',
  'constructor',
  'prototype',
]);

export const OFFICIAL_SOURCE_MAX_PREFIXES = 50;
export const OFFICIAL_SOURCE_PREFIX_MAX_LENGTH = 512;
export const OFFICIAL_SOURCE_DESCRIPTION_MAX_LENGTH = 200;

function isIpv4Literal(host: string): boolean {
  const parts = host.split('.');
  if (parts.length !== 4) return false;
  return parts.every((part) => {
    if (!/^\d{1,3}$/.test(part)) return false;
    const n = Number(part);
    return n >= 0 && n <= 255;
  });
}

function isIpOrLocalhostHost(rawHost: string): boolean {
  const unbracketed = rawHost.replace(/^\[|\]$/g, '');
  const lower = unbracketed.toLowerCase();
  if (lower === 'localhost' || lower.endsWith('.localhost')) {
    return true;
  }
  if (isIpv4Literal(unbracketed)) {
    return true;
  }
  // IPv6 字面量在 URL.hostname 中带方括号或包含冒号
  if (rawHost.startsWith('[') || unbracketed.includes(':')) {
    return true;
  }
  // 纯整数或十六进制单段 host（如 2130706433 / 0x7f000001）
  if (/^(0x[0-9a-f]+|\d+)$/i.test(unbracketed)) {
    return true;
  }
  return false;
}

export function validatePolicyNameClient(raw: string): string | null {
  const policy = raw.trim();
  if (!policy) {
    return '策略名称不能为空';
  }
  if (FORBIDDEN_POLICY_NAMES.has(policy) || !POLICY_NAME_PATTERN.test(policy)) {
    return '策略名称须以字母或数字开头，仅允许字母、数字、_ 或 -（1–64 字符）';
  }
  return null;
}

export interface OfficialSourcePrefixLineError {
  line: number;
  value: string;
  message: string;
}

export function parseOfficialSourcePrefixLines(rawText: string): {
  prefixes: string[];
  errors: OfficialSourcePrefixLineError[];
} {
  const lines = rawText.split(/\r?\n/);
  const prefixes: string[] = [];
  const seen = new Set<string>();
  const errors: OfficialSourcePrefixLineError[] = [];

  for (let i = 0; i < lines.length; i += 1) {
    const trimmed = lines[i].trim();
    if (!trimmed) continue;

    if (trimmed.length > OFFICIAL_SOURCE_PREFIX_MAX_LENGTH) {
      errors.push({
        line: i + 1,
        value: trimmed,
        message: `长度不能超过 ${OFFICIAL_SOURCE_PREFIX_MAX_LENGTH} 字符`,
      });
      continue;
    }

    let parsed: URL;
    try {
      parsed = new URL(trimmed);
    } catch {
      errors.push({
        line: i + 1,
        value: trimmed,
        message: '不是合法的 URL（请以 https:// 开头）',
      });
      continue;
    }

    if (parsed.protocol !== 'https:') {
      errors.push({
        line: i + 1,
        value: trimmed,
        message: '仅允许 https:// 协议',
      });
      continue;
    }

    if (parsed.port !== '' && parsed.port !== '443') {
      errors.push({
        line: i + 1,
        value: trimmed,
        message: '仅允许默认 443 端口',
      });
      continue;
    }

    if (parsed.username || parsed.password) {
      errors.push({
        line: i + 1,
        value: trimmed,
        message: '不允许包含用户名或密码',
      });
      continue;
    }

    if (parsed.search || parsed.hash) {
      errors.push({
        line: i + 1,
        value: trimmed,
        message: 'URL 前缀不允许包含查询参数（?）或锚点（#）',
      });
      continue;
    }

    if (isIpOrLocalhostHost(parsed.hostname)) {
      errors.push({
        line: i + 1,
        value: trimmed,
        message: '不允许使用 IP 字面量或 localhost',
      });
      continue;
    }

    const normalized = `${parsed.origin}${parsed.pathname}`;
    if (!seen.has(normalized)) {
      seen.add(normalized);
      prefixes.push(normalized);
    }
  }

  if (prefixes.length === 0 && errors.length === 0) {
    errors.push({
      line: 1,
      value: '',
      message: '请至少填写 1 条允许的 HTTPS 官网前缀',
    });
  } else if (prefixes.length > OFFICIAL_SOURCE_MAX_PREFIXES) {
    errors.push({
      line: lines.length,
      value: '',
      message: `单条策略最多配置 ${OFFICIAL_SOURCE_MAX_PREFIXES} 个 URL 前缀`,
    });
  }

  return { prefixes, errors };
}
