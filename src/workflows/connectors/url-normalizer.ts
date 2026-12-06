const TRACKING_PARAM_PREFIXES = ['utm_', 'spm', 'fbclid', 'gclid', 'mc_'];
const TRACKING_PARAM_NAMES = new Set([
  'ref',
  'source',
  'from',
  'share_id',
  'igshid',
]);

/**
 * 规范化 URL：
 * - 仅允许 http: / https:；
 * - 移除 hash 片段与常见追踪参数；
 * - 查询参数按键排序，便于跨来源稳定去重。
 */
export function normalizeCanonicalUrl(rawUrl: string): string | null {
  try {
    const parsed = new URL(rawUrl.trim());
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return null;
    }
    parsed.hash = '';
    const keptEntries: Array<[string, string]> = [];
    for (const [key, value] of parsed.searchParams.entries()) {
      const lower = key.toLowerCase();
      if (
        TRACKING_PARAM_NAMES.has(lower) ||
        TRACKING_PARAM_PREFIXES.some((prefix) => lower.startsWith(prefix))
      ) {
        continue;
      }
      keptEntries.push([key, value]);
    }
    keptEntries.sort(([a], [b]) => a.localeCompare(b));
    parsed.search = '';
    for (const [k, v] of keptEntries) {
      parsed.searchParams.append(k, v);
    }
    return parsed.toString();
  } catch {
    return null;
  }
}

/**
 * 核验目标 URL 是否严格落在允许的 HTTPS 前缀策略内：
 * - 必须为 https:、默认 443 端口、不含用户名/密码；
 * - origin 与允许前缀一致，且 pathname 匹配路径前缀边界（避免 `/notes-evil` 绕过 `/notes`）。
 */
export function isUrlAllowedByPrefixes(
  rawUrl: string,
  allowedPrefixes: readonly string[],
): boolean {
  if (allowedPrefixes.length === 0) return false;
  let target: URL;
  try {
    target = new URL(rawUrl);
  } catch {
    return false;
  }
  if (
    target.protocol !== 'https:' ||
    (target.port !== '' && target.port !== '443') ||
    target.username ||
    target.password
  ) {
    return false;
  }

  for (const prefix of allowedPrefixes) {
    let base: URL;
    try {
      base = new URL(prefix);
    } catch {
      continue;
    }
    if (base.origin !== target.origin) continue;
    const basePath = base.pathname;
    if (basePath === '/' || target.pathname === basePath) return true;
    const prefixWithSlash = basePath.endsWith('/') ? basePath : `${basePath}/`;
    if (target.pathname.startsWith(prefixWithSlash)) return true;
  }

  return false;
}
