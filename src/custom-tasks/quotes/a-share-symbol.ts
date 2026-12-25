import type { AShareExchange } from '../custom-tasks.types';

export interface NormalizedAShareSymbol {
  exchange: AShareExchange;
  code: string;
  symbol: string;
}

export const A_SHARE_BENCHMARK_SYMBOLS: readonly NormalizedAShareSymbol[] = [
  { exchange: 'SH', code: '000001', symbol: 'SH000001' },
  { exchange: 'SZ', code: '399001', symbol: 'SZ399001' },
  { exchange: 'SZ', code: '399006', symbol: 'SZ399006' },
  { exchange: 'SH', code: '000688', symbol: 'SH000688' },
  { exchange: 'SH', code: '000300', symbol: 'SH000300' },
];

export const A_SHARE_BENCHMARK_LABELS: Record<string, string> = {
  SH000001: '上证指数',
  SZ399001: '深证成指',
  SZ399006: '创业板指',
  SH000688: '科创50',
  SH000300: '沪深300',
};

/**
 * 根据 6 位 A 股代码规则推断交易所（支持股票与场内 ETF/LOF）。
 *
 * - 北交所：`92xxxx`、`8xxxxx`、`4xxxxx` -> `BJ`
 * - 上交所：`6xxxxx`、`5xxxxx`（沪市基金/ETF）、`9xxxxx`（B股） -> `SH`
 * - 深交所：`0xxxxx`、`3xxxxx`、`1xxxxx`（深市基金/ETF/LOF）、`2xxxxx`（B股） -> `SZ`
 */
export function inferAShareExchange(code: string): AShareExchange | null {
  if (!/^\d{6}$/.test(code)) return null;
  if (code.startsWith('92') || code.startsWith('8') || code.startsWith('4')) {
    return 'BJ';
  }
  if (code.startsWith('6') || code.startsWith('5') || code.startsWith('9')) {
    return 'SH';
  }
  if (
    code.startsWith('0') ||
    code.startsWith('3') ||
    code.startsWith('1') ||
    code.startsWith('2')
  ) {
    return 'SZ';
  }
  return null;
}

/**
 * 规范化 A 股标的代码。
 *
 * 支持 `600519`、`SH600519`、`sh600519`、`600519.SH`、`1.600519`、`0.000858`、`BJ832566` 等写法。
 * 显式传入的 `explicitExchange` 或代码内自带交易所前缀/后缀优先于号段推断，
 * 以便同时区分 `SH000001`（上证指数）与 `SZ000001`（平安银行）。
 */
export function parseAShareSymbol(
  rawCode: string,
  explicitExchange?: AShareExchange,
): NormalizedAShareSymbol | null {
  const cleaned = rawCode.trim().toUpperCase();
  if (!cleaned) return null;

  let code: string | null = null;
  let embeddedExchange: AShareExchange | undefined;

  const prefixMatch = cleaned.match(/^(SH|SZ|BJ)[._-]?(\d{6})$/);
  const suffixMatch = cleaned.match(/^(\d{6})[._-]?(SH|SZ|BJ)$/);
  const secidMatch = cleaned.match(/^([01])\.(\d{6})$/);
  const bareMatch = cleaned.match(/^(\d{6})$/);

  if (prefixMatch) {
    embeddedExchange = prefixMatch[1] as AShareExchange;
    code = prefixMatch[2];
  } else if (suffixMatch) {
    code = suffixMatch[1];
    embeddedExchange = suffixMatch[2] as AShareExchange;
  } else if (secidMatch) {
    code = secidMatch[2];
    if (secidMatch[1] === '1') {
      embeddedExchange = 'SH';
    }
  } else if (bareMatch) {
    code = bareMatch[1];
  }

  if (!code) return null;

  const exchange =
    explicitExchange ?? embeddedExchange ?? inferAShareExchange(code);
  if (!exchange) return null;

  return {
    exchange,
    code,
    symbol: `${exchange}${code}`,
  };
}

export function toEastmoneySecid(symbol: NormalizedAShareSymbol): string {
  const marketId = symbol.exchange === 'SH' ? 1 : 0;
  return `${marketId}.${symbol.code}`;
}

export function toTencentCode(symbol: NormalizedAShareSymbol): string {
  return `${symbol.exchange.toLowerCase()}${symbol.code}`;
}

function normalizeStockNameForMatch(raw: string): string {
  return raw
    .trim()
    .toUpperCase()
    .replace(/[\s*()（）【】[\]—–\-_·・.]/g, '')
    .replace(/^(?:ST|XD|XR|DR)+/, '');
}

/**
 * 粗略判断解析出的股票名称与行情接口返回的真实简称是否指向同一标的。
 * 仅用于提示潜在的「代码与名称张冠李戴」，纯代码或一方为空时不误报。
 */
export function isLikelySameStockName(
  parsedName?: string,
  verifiedName?: string,
): boolean {
  const rawParsed = parsedName?.trim() ?? '';
  const rawVerified = verifiedName?.trim() ?? '';
  if (!rawParsed || !rawVerified) return true;
  if (parseAShareSymbol(rawParsed)) return true;

  const a = normalizeStockNameForMatch(rawParsed);
  const b = normalizeStockNameForMatch(rawVerified);
  if (!a || !b) return true;
  if (a.includes(b) || b.includes(a)) return true;

  const [shorter, longer] = a.length <= b.length ? [a, b] : [b, a];
  if (shorter.length < 2) return false;
  let cursor = 0;
  for (const ch of shorter) {
    const found = longer.indexOf(ch, cursor);
    if (found < 0) return false;
    cursor = found + 1;
  }
  return true;
}
