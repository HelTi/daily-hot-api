import type {
  AShareQuote,
  AShareQuoteProviderName,
  CustomTaskPortfolioHoldingSnapshot,
  CustomTaskPortfolioInput,
  CustomTaskPortfolioSnapshot,
} from '../custom-tasks.types';
import { parseAShareSymbol } from './a-share-symbol';

const PROVIDER_LABELS: Record<AShareQuoteProviderName, string> = {
  eastmoney: '东方财富',
  tencent: '腾讯财经',
};

function round2(value: number): number {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

function formatPrice(value: number | undefined): string {
  if (value === undefined) return '—';
  const decimals = value >= 100 ? 2 : value >= 10 ? 2 : 3;
  return value
    .toFixed(decimals)
    .replace(/\.?0+$/, (m) => (m.startsWith('.') ? '' : m));
}

function formatMoney(value: number | undefined, signed = false): string {
  if (value === undefined) return '—';
  const sign = signed && value > 0 ? '+' : value < 0 ? '-' : '';
  const abs = Math.abs(value);
  return `${sign}${abs.toLocaleString('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

function formatPercent(value: number | undefined, signed = false): string {
  if (value === undefined) return '—';
  const sign = signed && value > 0 ? '+' : '';
  return `${sign}${value.toFixed(2)}%`;
}

function escapeCell(raw: string | undefined): string {
  if (!raw) return '—';
  return (
    raw
      .replaceAll('|', '\\|')
      .replace(/[\r\n]+/g, ' ')
      .trim() || '—'
  );
}

function formatReadableTime(date: Date, timezone: string): string {
  try {
    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone: timezone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hour12: false,
    }).formatToParts(date);
    const get = (type: string) =>
      parts.find((p) => p.type === type)?.value ?? '';
    return `${get('year')}-${get('month')}-${get('day')} ${get('hour')}:${get('minute')}:${get('second')}`;
  } catch {
    return date.toISOString();
  }
}

export function buildPortfolioSnapshot(
  portfolio: CustomTaskPortfolioInput,
  quotes: ReadonlyMap<string, AShareQuote>,
  providersUsed: readonly AShareQuoteProviderName[],
  fetchedAt: Date = new Date(),
  timezone = 'Asia/Shanghai',
): CustomTaskPortfolioSnapshot {
  const rows: CustomTaskPortfolioHoldingSnapshot[] = [];
  const missingCodes: string[] = [];

  let totalMarketValueRaw = 0;
  let hasAnyMarketValue = false;
  let totalCostValueRaw = 0;
  let hasAnyCostValue = false;
  let totalDayPnlRaw = 0;
  let totalPrevValueForDayPnl = 0;
  let hasAnyDayPnl = false;
  let totalPnlRaw = 0;
  let totalCostForPnl = 0;
  let hasAnyTotalPnl = false;

  for (const holding of portfolio.holdings) {
    const normalized = parseAShareSymbol(holding.code, holding.exchange);
    const symbol = normalized?.symbol ?? holding.code.trim().toUpperCase();
    const exchange = normalized?.exchange ?? holding.exchange ?? 'SH';
    const code = normalized?.code ?? holding.code.trim();
    const quote = quotes.get(symbol);

    const shares =
      holding.shares !== undefined && holding.shares > 0
        ? holding.shares
        : undefined;
    const costPrice =
      holding.costPrice !== undefined && holding.costPrice > 0
        ? holding.costPrice
        : undefined;

    if (!quote) {
      missingCodes.push(symbol);
      rows.push({
        symbol,
        exchange,
        code,
        name: holding.name?.trim() || symbol,
        ...(shares !== undefined ? { shares } : {}),
        ...(costPrice !== undefined ? { costPrice } : {}),
        ...(holding.weightPercent !== undefined
          ? { weightPercent: holding.weightPercent }
          : {}),
        ...(holding.note ? { note: holding.note } : {}),
        quoteStatus: 'unavailable',
      });
      continue;
    }

    const price = quote.price;
    const marketValue =
      shares !== undefined ? round2(price * shares) : undefined;
    const costValue =
      shares !== undefined && costPrice !== undefined
        ? round2(costPrice * shares)
        : undefined;

    const unitDayDelta =
      quote.prevClose !== undefined && quote.prevClose > 0
        ? price - quote.prevClose
        : quote.change;
    const dayPnl =
      shares !== undefined && unitDayDelta !== undefined
        ? round2(unitDayDelta * shares)
        : undefined;

    const totalPnl =
      shares !== undefined && costPrice !== undefined
        ? round2((price - costPrice) * shares)
        : undefined;
    const totalPnlPercent =
      costPrice !== undefined
        ? round2(((price - costPrice) / costPrice) * 100)
        : undefined;

    if (marketValue !== undefined) {
      hasAnyMarketValue = true;
      totalMarketValueRaw += price * shares!;
    }
    if (costValue !== undefined) {
      hasAnyCostValue = true;
      totalCostValueRaw += costPrice! * shares!;
    }
    if (
      dayPnl !== undefined &&
      shares !== undefined &&
      unitDayDelta !== undefined
    ) {
      hasAnyDayPnl = true;
      totalDayPnlRaw += unitDayDelta * shares;
      const baseUnitPrice =
        quote.prevClose !== undefined && quote.prevClose > 0
          ? quote.prevClose
          : price - unitDayDelta;
      if (baseUnitPrice > 0) {
        totalPrevValueForDayPnl += baseUnitPrice * shares;
      }
    }
    if (
      totalPnl !== undefined &&
      shares !== undefined &&
      costPrice !== undefined
    ) {
      hasAnyTotalPnl = true;
      totalPnlRaw += (price - costPrice) * shares;
      totalCostForPnl += costPrice * shares;
    }

    rows.push({
      symbol,
      exchange,
      code,
      name: quote.name?.trim() || holding.name?.trim() || symbol,
      ...(shares !== undefined ? { shares } : {}),
      ...(costPrice !== undefined ? { costPrice } : {}),
      ...(holding.weightPercent !== undefined
        ? { weightPercent: holding.weightPercent }
        : {}),
      ...(holding.note ? { note: holding.note } : {}),
      quoteStatus: 'ok',
      provider: quote.provider,
      price,
      ...(quote.prevClose !== undefined ? { prevClose: quote.prevClose } : {}),
      ...(quote.change !== undefined ? { change: quote.change } : {}),
      ...(quote.changePercent !== undefined
        ? { changePercent: quote.changePercent }
        : {}),
      ...(quote.quoteTime ? { quoteTime: quote.quoteTime } : {}),
      ...(marketValue !== undefined ? { marketValue } : {}),
      ...(costValue !== undefined ? { costValue } : {}),
      ...(dayPnl !== undefined ? { dayPnl } : {}),
      ...(totalPnl !== undefined ? { totalPnl } : {}),
      ...(totalPnlPercent !== undefined ? { totalPnlPercent } : {}),
    });
  }

  const cashBalance =
    portfolio.cashBalance !== undefined && portfolio.cashBalance >= 0
      ? round2(portfolio.cashBalance)
      : undefined;

  const totalMarketValue = hasAnyMarketValue
    ? round2(totalMarketValueRaw)
    : undefined;
  const totalAssetValue =
    totalMarketValue !== undefined
      ? round2(totalMarketValueRaw + (cashBalance ?? 0))
      : cashBalance;

  if (totalAssetValue !== undefined && totalAssetValue > 0) {
    for (const row of rows) {
      if (row.marketValue !== undefined) {
        row.actualWeightPercent = round2(
          (row.marketValue / totalAssetValue) * 100,
        );
      }
    }
  }

  const totalCostValue = hasAnyCostValue
    ? round2(totalCostValueRaw)
    : undefined;
  const totalDayPnl = hasAnyDayPnl ? round2(totalDayPnlRaw) : undefined;
  const totalDayPnlPercent =
    hasAnyDayPnl && totalPrevValueForDayPnl > 0
      ? round2((totalDayPnlRaw / totalPrevValueForDayPnl) * 100)
      : undefined;
  const totalPnl = hasAnyTotalPnl ? round2(totalPnlRaw) : undefined;
  const totalPnlPercent =
    hasAnyTotalPnl && totalCostForPnl > 0
      ? round2((totalPnlRaw / totalCostForPnl) * 100)
      : undefined;

  const markdownTable = formatPortfolioMarkdown({
    fetchedAt,
    timezone,
    providersUsed,
    rows,
    missingCodes,
    cashBalance,
    totalMarketValue,
    totalAssetValue,
    totalDayPnl,
    totalDayPnlPercent,
    totalPnl,
    totalPnlPercent,
  });

  return {
    fetchedAt: fetchedAt.toISOString(),
    providersUsed: [...providersUsed],
    holdings: rows,
    missingCodes,
    ...(cashBalance !== undefined ? { cashBalance } : {}),
    ...(totalMarketValue !== undefined ? { totalMarketValue } : {}),
    ...(totalAssetValue !== undefined ? { totalAssetValue } : {}),
    ...(totalCostValue !== undefined ? { totalCostValue } : {}),
    ...(totalDayPnl !== undefined ? { totalDayPnl } : {}),
    ...(totalDayPnlPercent !== undefined ? { totalDayPnlPercent } : {}),
    ...(totalPnl !== undefined ? { totalPnl } : {}),
    ...(totalPnlPercent !== undefined ? { totalPnlPercent } : {}),
    markdownTable,
  };
}

function formatPortfolioMarkdown(input: {
  fetchedAt: Date;
  timezone: string;
  providersUsed: readonly AShareQuoteProviderName[];
  rows: readonly CustomTaskPortfolioHoldingSnapshot[];
  missingCodes: readonly string[];
  cashBalance?: number;
  totalMarketValue?: number;
  totalAssetValue?: number;
  totalDayPnl?: number;
  totalDayPnlPercent?: number;
  totalPnl?: number;
  totalPnlPercent?: number;
}): string {
  const header =
    '| 标的 | 代码 | 最新价 | 今日涨跌 | 成本价 | 累计盈亏 | 持仓市值 | 当日盈亏 | 仓位占比 | 备注 |';
  const separator =
    '| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |';

  const bodyLines = input.rows.map((row) => {
    const priceCell =
      row.quoteStatus === 'unavailable' ? '行情暂缺' : formatPrice(row.price);
    const changeCell =
      row.quoteStatus === 'unavailable'
        ? '—'
        : formatPercent(row.changePercent, true);
    const costCell = formatPrice(row.costPrice);
    const cumPnlCell =
      row.totalPnl !== undefined && row.totalPnlPercent !== undefined
        ? `${formatMoney(row.totalPnl, true)} (${formatPercent(row.totalPnlPercent, true)})`
        : row.totalPnlPercent !== undefined
          ? formatPercent(row.totalPnlPercent, true)
          : '—';
    const marketValueCell = formatMoney(row.marketValue);
    const dayPnlCell = formatMoney(row.dayPnl, true);
    const weightNum = row.actualWeightPercent ?? row.weightPercent;
    const weightCell = formatPercent(weightNum, false);

    return `| ${escapeCell(row.name)} | ${escapeCell(row.symbol)} | ${priceCell} | ${changeCell} | ${costCell} | ${cumPnlCell} | ${marketValueCell} | ${dayPnlCell} | ${weightCell} | ${escapeCell(row.note)} |`;
  });

  const summaryParts: string[] = [];
  if (input.totalMarketValue !== undefined) {
    summaryParts.push(`股票市值 ¥${formatMoney(input.totalMarketValue)}`);
  }
  if (input.cashBalance !== undefined) {
    summaryParts.push(`现金及货基 ¥${formatMoney(input.cashBalance)}`);
  }
  if (input.totalAssetValue !== undefined) {
    summaryParts.push(`账户总资产 ¥${formatMoney(input.totalAssetValue)}`);
  }
  if (input.totalDayPnl !== undefined) {
    const pct =
      input.totalDayPnlPercent !== undefined
        ? ` (${formatPercent(input.totalDayPnlPercent, true)})`
        : '';
    summaryParts.push(
      `当日预估盈亏 ¥${formatMoney(input.totalDayPnl, true)}${pct}`,
    );
  }
  if (input.totalPnl !== undefined) {
    const pct =
      input.totalPnlPercent !== undefined
        ? ` (${formatPercent(input.totalPnlPercent, true)})`
        : '';
    summaryParts.push(
      `持仓累计盈亏 ¥${formatMoney(input.totalPnl, true)}${pct}`,
    );
  }

  const providerText =
    input.providersUsed.length > 0
      ? input.providersUsed.map((p) => PROVIDER_LABELS[p]).join(' / ')
      : '暂无可用行情源';

  const footerLines: string[] = [];
  if (summaryParts.length > 0) {
    footerLines.push(`> **组合汇总**：${summaryParts.join(' · ')}`);
  }
  footerLines.push(
    `> 行情来源：${providerText} · 采集时间：${formatReadableTime(input.fetchedAt, input.timezone)}${
      input.missingCodes.length > 0
        ? ` · 未获取到行情（${input.missingCodes.join(', ')}）`
        : ''
    }`,
  );

  return [header, separator, ...bodyLines, '', ...footerLines].join('\n');
}
