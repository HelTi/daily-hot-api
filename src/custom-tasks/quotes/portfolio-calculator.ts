import type {
  AShareQuote,
  AShareQuoteProviderName,
  CustomTaskPortfolioAnnouncement,
  CustomTaskPortfolioBenchmarkQuote,
  CustomTaskPortfolioDisciplineAlert,
  CustomTaskPortfolioHoldingSnapshot,
  CustomTaskPortfolioInput,
  CustomTaskPortfolioSnapshot,
  CustomTaskPortfolioTradeRecord,
} from '../custom-tasks.types';
import {
  A_SHARE_BENCHMARK_LABELS,
  A_SHARE_BENCHMARK_SYMBOLS,
  parseAShareSymbol,
  type NormalizedAShareSymbol,
} from './a-share-symbol';

const PROVIDER_LABELS: Record<AShareQuoteProviderName, string> = {
  eastmoney: '东方财富',
  tencent: '腾讯财经',
};

function round2(value: number): number {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

function formatYmdInTimezone(date: Date, timezone: string): string {
  try {
    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone: timezone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).formatToParts(date);
    const get = (type: string) =>
      parts.find((p) => p.type === type)?.value ?? '';
    const year = get('year');
    const month = get('month');
    const day = get('day');
    if (year && month && day) return `${year}-${month}-${day}`;
  } catch {
    // fall through to UTC ISO slice
  }
  return date.toISOString().slice(0, 10);
}

function extractQuoteDateYmd(quoteTime?: string): string | undefined {
  const match = quoteTime?.trim().match(/^(\d{4}-\d{2}-\d{2})/);
  return match?.[1];
}

function formatCostPrice(value: number | undefined): string {
  if (value === undefined) return '—';
  const rounded = Math.round((value + Number.EPSILON) * 1000) / 1000;
  if (Number.isInteger(rounded)) return String(rounded);
  const fixed3 = rounded.toFixed(3);
  if (!fixed3.endsWith('0')) return fixed3;
  return rounded.toFixed(2);
}

interface DailyTradeAggregation {
  date: string;
  symbol: string;
  boughtShares: number;
  boughtCost: number;
  soldShares: number;
  soldProceeds: number;
  count: number;
}

function aggregateRecentTrades(
  recentTrades?: readonly CustomTaskPortfolioTradeRecord[],
): Map<string, DailyTradeAggregation> {
  const map = new Map<string, DailyTradeAggregation>();
  if (!recentTrades || recentTrades.length === 0) return map;

  for (const trade of recentTrades) {
    if (trade.action !== 'buy' && trade.action !== 'sell') continue;
    if (!trade.code || !trade.date) continue;
    const shares =
      trade.shares !== undefined &&
      Number.isFinite(trade.shares) &&
      trade.shares > 0
        ? trade.shares
        : undefined;
    if (shares === undefined) continue;

    const tradeValue =
      trade.amount !== undefined &&
      Number.isFinite(trade.amount) &&
      trade.amount > 0
        ? trade.amount
        : trade.price !== undefined &&
            Number.isFinite(trade.price) &&
            trade.price > 0
          ? trade.price * shares
          : undefined;
    if (tradeValue === undefined) continue;

    const normalized = parseAShareSymbol(trade.code, trade.exchange);
    const symbol = normalized?.symbol ?? trade.code.trim().toUpperCase();
    const key = `${trade.date}|${symbol}`;
    let entry = map.get(key);
    if (!entry) {
      entry = {
        date: trade.date,
        symbol,
        boughtShares: 0,
        boughtCost: 0,
        soldShares: 0,
        soldProceeds: 0,
        count: 0,
      };
      map.set(key, entry);
    }

    if (trade.action === 'buy') {
      entry.boughtShares += shares;
      entry.boughtCost += tradeValue;
    } else {
      entry.soldShares += shares;
      entry.soldProceeds += tradeValue;
    }
    entry.count += 1;
  }

  return map;
}

export function extractRecentTradeSymbolsForDate(
  recentTrades: readonly CustomTaskPortfolioTradeRecord[] | undefined,
  targetDateYmd: string,
  existingSymbols?: ReadonlySet<string>,
): NormalizedAShareSymbol[] {
  if (!recentTrades || recentTrades.length === 0) return [];
  const seen = new Set<string>(existingSymbols ?? []);
  const result: NormalizedAShareSymbol[] = [];

  for (const trade of recentTrades) {
    if (trade.date !== targetDateYmd) continue;
    if (trade.action !== 'buy' && trade.action !== 'sell') continue;
    if (!trade.code) continue;
    const normalized = parseAShareSymbol(trade.code, trade.exchange);
    if (!normalized || seen.has(normalized.symbol)) continue;
    seen.add(normalized.symbol);
    result.push(normalized);
  }

  return result;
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

export function extractBenchmarkQuotes(
  quotes: ReadonlyMap<string, AShareQuote>,
): CustomTaskPortfolioBenchmarkQuote[] {
  const result: CustomTaskPortfolioBenchmarkQuote[] = [];
  for (const sym of A_SHARE_BENCHMARK_SYMBOLS) {
    const quote = quotes.get(sym.symbol);
    if (!quote) continue;
    result.push({
      symbol: sym.symbol,
      name: A_SHARE_BENCHMARK_LABELS[sym.symbol] || quote.name || sym.symbol,
      price: quote.price,
      ...(quote.change !== undefined ? { change: quote.change } : {}),
      ...(quote.changePercent !== undefined
        ? { changePercent: quote.changePercent }
        : {}),
      ...(quote.quoteTime ? { quoteTime: quote.quoteTime } : {}),
      provider: quote.provider,
    });
  }
  return result;
}

/**
 * 依据行情最新成交时间戳判断 `todayYmd` 是否为 A 股交易日。
 * 若全部行情均缺失 `quoteTime`，则退化为 `timezone` 下的周一至周五判断。
 */
export function isTradingDayFromQuotes(
  quotes: ReadonlyMap<string, AShareQuote>,
  todayYmd: string,
  now: Date = new Date(),
  timezone = 'Asia/Shanghai',
): boolean {
  let sawQuoteTime = false;
  for (const quote of quotes.values()) {
    const qTime = quote.quoteTime?.trim();
    if (!qTime) continue;
    sawQuoteTime = true;
    if (qTime.startsWith(todayYmd)) {
      return true;
    }
  }
  if (sawQuoteTime) {
    return false;
  }
  try {
    const weekday = new Intl.DateTimeFormat('en-US', {
      timeZone: timezone,
      weekday: 'short',
    }).format(now);
    return weekday !== 'Sat' && weekday !== 'Sun';
  } catch {
    const day = now.getUTCDay();
    return day !== 0 && day !== 6;
  }
}

function formatAmountYi(amountYuan: number | undefined): string {
  if (amountYuan === undefined || !Number.isFinite(amountYuan)) return '—';
  if (amountYuan >= 100_000_000) {
    return `${(amountYuan / 100_000_000).toFixed(2)}亿`;
  }
  if (amountYuan >= 10_000) {
    return `${(amountYuan / 10_000).toFixed(0)}万`;
  }
  return `${round2(amountYuan)}元`;
}

export function formatPortfolioVolumeAndDisciplineContext(
  snapshot: CustomTaskPortfolioSnapshot,
  recentTrades?: readonly CustomTaskPortfolioTradeRecord[],
): string {
  const sections: string[] = [];

  if (snapshot.benchmarks && snapshot.benchmarks.length > 0) {
    const items = snapshot.benchmarks.map((b) => {
      const priceText = b.price !== undefined ? ` ${formatPrice(b.price)}` : '';
      const pctText =
        b.changePercent !== undefined
          ? ` (${formatPercent(b.changePercent, true)})`
          : '';
      return `${b.name}${priceText}${pctText}`;
    });
    const excessText =
      snapshot.excessDayReturnVsHs300 !== undefined
        ? `；组合当日相对沪深300超额收益 ${formatPercent(snapshot.excessDayReturnVsHs300, true)}`
        : '';
    sections.push(`【大盘与基准指数】：${items.join(' | ')}${excessText}`);
  }

  const volumeLines = snapshot.holdings
    .filter((row) => row.quoteStatus === 'ok')
    .map((row) => {
      const parts: string[] = [];
      if (row.changePercent !== undefined) {
        parts.push(`涨跌 ${formatPercent(row.changePercent, true)}`);
      }
      if (row.actualWeightPercent !== undefined) {
        parts.push(`仓位 ${formatPercent(row.actualWeightPercent, false)}`);
      }
      if (row.amplitudePercent !== undefined) {
        parts.push(`振幅 ${formatPercent(row.amplitudePercent, false)}`);
      }
      if (row.turnoverPercent !== undefined) {
        parts.push(`换手 ${formatPercent(row.turnoverPercent, false)}`);
      }
      if (row.amountYuan !== undefined) {
        parts.push(`成交额 ${formatAmountYi(row.amountYuan)}`);
      }
      if (
        row.open !== undefined &&
        row.high !== undefined &&
        row.low !== undefined
      ) {
        parts.push(
          `开/高/低 ${formatPrice(row.open)}/${formatPrice(row.high)}/${formatPrice(row.low)}`,
        );
      }
      if (row.stopLossPrice !== undefined) {
        parts.push(`止损位 ${formatPrice(row.stopLossPrice)}`);
      }
      if (row.takeProfitPrice !== undefined) {
        parts.push(`止盈位 ${formatPrice(row.takeProfitPrice)}`);
      }
      return `- ${row.name} (${row.symbol})：${parts.join(' · ')}`;
    });
  if (volumeLines.length > 0) {
    sections.push(`【个股量价与观察位】：\n${volumeLines.join('\n')}`);
  }

  if (snapshot.disciplineAlerts && snapshot.disciplineAlerts.length > 0) {
    sections.push(
      `【纪律预警（系统按观察价确定性触发，请重点提示）】：\n${snapshot.disciplineAlerts
        .map((a) => `- ${a.message}`)
        .join('\n')}`,
    );
  }

  if (snapshot.announcements && snapshot.announcements.length > 0) {
    sections.push(
      `【系统已直采的持仓近期官方公告（无需再消耗搜索配额重复检索这些公告）】：\n${snapshot.announcements
        .map(
          (ann) =>
            `- [${ann.publishedAt}] ${ann.stockName} (${ann.code})${ann.category ? ` [${ann.category}]` : ''}：${ann.title}${ann.url ? ` (${ann.url})` : ''}`,
        )
        .join('\n')}`,
    );
  }

  if (recentTrades && recentTrades.length > 0) {
    const actionLabels: Record<
      CustomTaskPortfolioTradeRecord['action'],
      string
    > = {
      buy: '买入',
      sell: '卖出',
      dividend: '分红',
      cash_in: '转入现金',
      cash_out: '转出现金',
    };
    sections.push(
      `【近期调仓流水（供复盘对照操作纪律）】：\n${recentTrades
        .slice(0, 8)
        .map((t) => {
          const target = t.name || t.code || '';
          const qty = t.shares !== undefined ? ` ${t.shares}股` : '';
          const price =
            t.price !== undefined ? ` @${formatPrice(t.price)}` : '';
          const amt =
            t.amount !== undefined ? ` 金额¥${formatMoney(t.amount)}` : '';
          return `- [${t.date}] ${actionLabels[t.action]} ${target}${qty}${price}${amt}${t.note ? `（${t.note}）` : ''}`;
        })
        .join('\n')}`,
    );
  }

  return sections.join('\n\n');
}

export function buildPortfolioSnapshot(
  portfolio: CustomTaskPortfolioInput,
  quotes: ReadonlyMap<string, AShareQuote>,
  providersUsed: readonly AShareQuoteProviderName[],
  fetchedAt: Date = new Date(),
  timezone = 'Asia/Shanghai',
  options: {
    benchmarks?: CustomTaskPortfolioBenchmarkQuote[];
    announcements?: CustomTaskPortfolioAnnouncement[];
  } = {},
): CustomTaskPortfolioSnapshot {
  const rows: CustomTaskPortfolioHoldingSnapshot[] = [];
  const missingCodes: string[] = [];
  const disciplineAlerts: CustomTaskPortfolioDisciplineAlert[] = [];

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
  const snapshotDateYmd = formatYmdInTimezone(fetchedAt, timezone);
  const tradeMap = aggregateRecentTrades(portfolio.recentTrades);
  const seenHoldingSymbols = new Set<string>();
  let adjustedTodayTradeCount = 0;

  for (const holding of portfolio.holdings) {
    const normalized = parseAShareSymbol(holding.code, holding.exchange);
    const symbol = normalized?.symbol ?? holding.code.trim().toUpperCase();
    const exchange = normalized?.exchange ?? holding.exchange ?? 'SH';
    const code = normalized?.code ?? holding.code.trim();
    seenHoldingSymbols.add(symbol);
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
        ...(holding.stopLossPrice !== undefined
          ? { stopLossPrice: holding.stopLossPrice }
          : {}),
        ...(holding.takeProfitPrice !== undefined
          ? { takeProfitPrice: holding.takeProfitPrice }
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
    const basePrevPrice =
      unitDayDelta !== undefined
        ? quote.prevClose !== undefined && quote.prevClose > 0
          ? quote.prevClose
          : price - unitDayDelta
        : 0;
    const tradeDateYmd =
      extractQuoteDateYmd(quote.quoteTime) ?? snapshotDateYmd;
    const dayTrades =
      shares !== undefined && unitDayDelta !== undefined
        ? tradeMap.get(`${tradeDateYmd}|${symbol}`)
        : undefined;

    let rawDayPnl: number | undefined;
    let dayPnl: number | undefined;
    let dayPnlBaseValue = 0;
    if (shares !== undefined && unitDayDelta !== undefined) {
      if (dayTrades && basePrevPrice > 0) {
        const effectiveBoughtShares = Math.min(
          dayTrades.boughtShares,
          shares + dayTrades.soldShares,
        );
        const effectiveBoughtCost =
          dayTrades.boughtShares > 0
            ? dayTrades.boughtCost *
              (effectiveBoughtShares / dayTrades.boughtShares)
            : 0;
        const openingShares = Math.max(
          0,
          shares - effectiveBoughtShares + dayTrades.soldShares,
        );
        rawDayPnl =
          shares * unitDayDelta +
          (effectiveBoughtShares * basePrevPrice - effectiveBoughtCost) +
          (dayTrades.soldProceeds - dayTrades.soldShares * basePrevPrice);
        dayPnlBaseValue = openingShares * basePrevPrice + effectiveBoughtCost;
        adjustedTodayTradeCount += dayTrades.count;
      } else {
        rawDayPnl = unitDayDelta * shares;
        dayPnlBaseValue = basePrevPrice > 0 ? basePrevPrice * shares : 0;
      }
      dayPnl = round2(rawDayPnl);
    }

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
      rawDayPnl !== undefined &&
      dayPnl !== undefined &&
      shares !== undefined &&
      unitDayDelta !== undefined
    ) {
      hasAnyDayPnl = true;
      totalDayPnlRaw += rawDayPnl;
      if (dayPnlBaseValue > 0) {
        totalPrevValueForDayPnl += dayPnlBaseValue;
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

    const resolvedName = quote.name?.trim() || holding.name?.trim() || symbol;
    const amplitudePercent =
      quote.prevClose !== undefined &&
      quote.prevClose > 0 &&
      quote.high !== undefined &&
      quote.low !== undefined
        ? round2(((quote.high - quote.low) / quote.prevClose) * 100)
        : undefined;

    if (
      holding.stopLossPrice !== undefined &&
      holding.stopLossPrice > 0 &&
      price <= holding.stopLossPrice
    ) {
      const diffPercent = round2(
        ((price - holding.stopLossPrice) / holding.stopLossPrice) * 100,
      );
      disciplineAlerts.push({
        symbol,
        code,
        name: resolvedName,
        kind: 'stop_loss',
        price,
        triggerPrice: holding.stopLossPrice,
        diffPercent,
        message: `${resolvedName} (${symbol}) 现价 ${formatPrice(price)} 已触及/跌破止损观察位 ${formatPrice(holding.stopLossPrice)}（${formatPercent(diffPercent, true)}）`,
      });
    }
    if (
      holding.takeProfitPrice !== undefined &&
      holding.takeProfitPrice > 0 &&
      price >= holding.takeProfitPrice
    ) {
      const diffPercent = round2(
        ((price - holding.takeProfitPrice) / holding.takeProfitPrice) * 100,
      );
      disciplineAlerts.push({
        symbol,
        code,
        name: resolvedName,
        kind: 'take_profit',
        price,
        triggerPrice: holding.takeProfitPrice,
        diffPercent,
        message: `${resolvedName} (${symbol}) 现价 ${formatPrice(price)} 已触及/突破止盈观察位 ${formatPrice(holding.takeProfitPrice)}（${formatPercent(diffPercent, true)}）`,
      });
    }

    rows.push({
      symbol,
      exchange,
      code,
      name: resolvedName,
      ...(shares !== undefined ? { shares } : {}),
      ...(costPrice !== undefined ? { costPrice } : {}),
      ...(holding.weightPercent !== undefined
        ? { weightPercent: holding.weightPercent }
        : {}),
      ...(holding.stopLossPrice !== undefined
        ? { stopLossPrice: holding.stopLossPrice }
        : {}),
      ...(holding.takeProfitPrice !== undefined
        ? { takeProfitPrice: holding.takeProfitPrice }
        : {}),
      ...(holding.note ? { note: holding.note } : {}),
      quoteStatus: 'ok',
      provider: quote.provider,
      price,
      ...(quote.prevClose !== undefined ? { prevClose: quote.prevClose } : {}),
      ...(quote.open !== undefined ? { open: quote.open } : {}),
      ...(quote.high !== undefined ? { high: quote.high } : {}),
      ...(quote.low !== undefined ? { low: quote.low } : {}),
      ...(quote.change !== undefined ? { change: quote.change } : {}),
      ...(quote.changePercent !== undefined
        ? { changePercent: quote.changePercent }
        : {}),
      ...(amplitudePercent !== undefined ? { amplitudePercent } : {}),
      ...(quote.amountYuan !== undefined
        ? { amountYuan: quote.amountYuan }
        : {}),
      ...(quote.turnoverPercent !== undefined
        ? { turnoverPercent: quote.turnoverPercent }
        : {}),
      ...(quote.quoteTime ? { quoteTime: quote.quoteTime } : {}),
      ...(marketValue !== undefined ? { marketValue } : {}),
      ...(costValue !== undefined ? { costValue } : {}),
      ...(dayPnl !== undefined ? { dayPnl } : {}),
      ...(totalPnl !== undefined ? { totalPnl } : {}),
      ...(totalPnlPercent !== undefined ? { totalPnlPercent } : {}),
    });
  }

  for (const entry of tradeMap.values()) {
    if (seenHoldingSymbols.has(entry.symbol)) continue;
    const quote = quotes.get(entry.symbol);
    if (!quote) continue;
    const quoteDateYmd =
      extractQuoteDateYmd(quote.quoteTime) ?? snapshotDateYmd;
    if (quoteDateYmd !== entry.date) continue;

    const unitDayDelta =
      quote.prevClose !== undefined && quote.prevClose > 0
        ? quote.price - quote.prevClose
        : quote.change;
    const basePrevPrice =
      unitDayDelta !== undefined
        ? quote.prevClose !== undefined && quote.prevClose > 0
          ? quote.prevClose
          : quote.price - unitDayDelta
        : 0;
    if (basePrevPrice <= 0) continue;

    const effectiveBoughtShares = Math.min(
      entry.boughtShares,
      entry.soldShares,
    );
    const effectiveBoughtCost =
      entry.boughtShares > 0
        ? entry.boughtCost * (effectiveBoughtShares / entry.boughtShares)
        : 0;
    const openingShares = Math.max(0, entry.soldShares - effectiveBoughtShares);
    const clearedDayPnl =
      effectiveBoughtShares * basePrevPrice -
      effectiveBoughtCost +
      (entry.soldProceeds - entry.soldShares * basePrevPrice);
    hasAnyDayPnl = true;
    totalDayPnlRaw += clearedDayPnl;
    totalPrevValueForDayPnl +=
      openingShares * basePrevPrice + effectiveBoughtCost;
    adjustedTodayTradeCount += entry.count;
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

  const benchmarks = options.benchmarks ?? [];
  const hs300 = benchmarks.find((b) => b.symbol === 'SH000300');
  const excessDayReturnVsHs300 =
    totalDayPnlPercent !== undefined && hs300?.changePercent !== undefined
      ? round2(totalDayPnlPercent - hs300.changePercent)
      : undefined;
  const announcements = options.announcements ?? [];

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
    benchmarks,
    excessDayReturnVsHs300,
    disciplineAlerts,
    hasIntradayTradeAdjustment: adjustedTodayTradeCount > 0,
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
    ...(benchmarks.length > 0 ? { benchmarks } : {}),
    ...(excessDayReturnVsHs300 !== undefined ? { excessDayReturnVsHs300 } : {}),
    ...(announcements.length > 0 ? { announcements } : {}),
    ...(disciplineAlerts.length > 0 ? { disciplineAlerts } : {}),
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
  benchmarks?: readonly CustomTaskPortfolioBenchmarkQuote[];
  excessDayReturnVsHs300?: number;
  disciplineAlerts?: readonly CustomTaskPortfolioDisciplineAlert[];
  hasIntradayTradeAdjustment?: boolean;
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
    const costCell = formatCostPrice(row.costPrice);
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
  if (input.benchmarks && input.benchmarks.length > 0) {
    const benchmarkText = input.benchmarks
      .map(
        (b) =>
          `${b.name} ${b.price !== undefined ? formatPrice(b.price) : '—'} (${formatPercent(b.changePercent, true)})`,
      )
      .join(' · ');
    const excessText =
      input.excessDayReturnVsHs300 !== undefined
        ? ` · 相对沪深300 ${formatPercent(input.excessDayReturnVsHs300, true)}`
        : '';
    footerLines.push(`> **大盘基准**：${benchmarkText}${excessText}`);
  }
  if (input.disciplineAlerts && input.disciplineAlerts.length > 0) {
    footerLines.push(
      `> **纪律预警**：${input.disciplineAlerts.map((a) => a.message).join('；')}`,
    );
  }
  footerLines.push(
    `> 行情来源：${providerText} · 采集时间：${formatReadableTime(input.fetchedAt, input.timezone)}${
      input.hasIntradayTradeAdjustment
        ? ' · 已结合今日调仓折算当日盈亏（不含佣金税费）'
        : ''
    }${
      input.missingCodes.length > 0
        ? ` · 未获取到行情（${input.missingCodes.join(', ')}）`
        : ''
    }`,
  );

  return [header, separator, ...bodyLines, '', ...footerLines].join('\n');
}
