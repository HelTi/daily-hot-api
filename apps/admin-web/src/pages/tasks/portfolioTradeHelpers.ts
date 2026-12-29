import type {
  CustomTaskAiAssistTradeDraft,
  CustomTaskPortfolioHolding,
  CustomTaskPortfolioInput,
  CustomTaskPortfolioTradeAction,
  CustomTaskPortfolioTradeRecord,
} from '@contracts';
import {
  MAX_PORTFOLIO_HOLDINGS,
  formatCurrencyYuan,
  normalizeDraftAShareSymbol,
  normalizePortfolioInput,
} from './customTaskHelpers';

export const MAX_RECENT_TRADES = 20;

export const TRADE_ACTION_LABELS: Record<
  CustomTaskPortfolioTradeAction,
  string
> = {
  buy: '买入 / 加仓',
  sell: '卖出 / 减仓',
  dividend: '现金分红',
  cash_in: '转入现金',
  cash_out: '转出现金',
};

export interface PortfolioTradeChangePreview {
  label: string;
  before: string;
  after: string;
}

export interface ApplyPortfolioTradesResult {
  nextPortfolio: CustomTaskPortfolioInput;
  appliedCount: number;
  summaries: string[];
  warnings: string[];
  changes: PortfolioTradeChangePreview[];
}

function round2(value: number): number {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

function round3(value: number): number {
  return Math.round((value + Number.EPSILON) * 1000) / 1000;
}

function round4(value: number): number {
  return Math.round((value + Number.EPSILON) * 10000) / 10000;
}

function buildTradeId(dateYmd: string, idx: number): string {
  const rand = Math.random().toString(36).slice(2, 7);
  return `tr-${dateYmd.replaceAll('-', '')}-${idx}-${rand}`;
}

export function applyPortfolioTrades(
  portfolio: CustomTaskPortfolioInput,
  trades: readonly CustomTaskAiAssistTradeDraft[],
  todayYmd: string,
): ApplyPortfolioTradesResult {
  const current = normalizePortfolioInput(portfolio);
  const holdings: CustomTaskPortfolioHolding[] = current.holdings.map((h) => ({
    ...h,
  }));
  const beforeCash = current.cashBalance;
  let cash = current.cashBalance;

  const warnings: string[] = [];
  const summaries: string[] = [];
  const changes: PortfolioTradeChangePreview[] = [];
  const newRecords: CustomTaskPortfolioTradeRecord[] = [];
  let appliedCount = 0;

  const findHoldingIndex = (symbol: string) =>
    holdings.findIndex(
      (h) => normalizeDraftAShareSymbol(h.code, h.exchange) === symbol,
    );

  trades.forEach((trade, idx) => {
    const date =
      trade.date && /^\d{4}-\d{2}-\d{2}$/.test(trade.date)
        ? trade.date
        : todayYmd;

    if (trade.action === 'dividend' || trade.action === 'cash_in') {
      const amount =
        trade.amount !== undefined && trade.amount > 0 ? trade.amount : 0;
      if (amount <= 0) {
        warnings.push(
          `第 ${idx + 1} 条${TRADE_ACTION_LABELS[trade.action]}缺少有效金额，已跳过`,
        );
        return;
      }
      const prevCash = cash ?? 0;
      cash = round2(prevCash + amount);
      appliedCount += 1;
      const target = trade.verifiedName || trade.name || trade.code || '';
      summaries.push(
        `${TRADE_ACTION_LABELS[trade.action]}${target ? ` ${target}` : ''} +${formatCurrencyYuan(amount)}`,
      );
      newRecords.push({
        id: buildTradeId(date, idx),
        date,
        action: trade.action,
        ...(trade.code ? { code: trade.code } : {}),
        ...(trade.exchange ? { exchange: trade.exchange } : {}),
        ...(trade.verifiedName || trade.name
          ? { name: (trade.verifiedName || trade.name)!.slice(0, 32) }
          : {}),
        amount: round2(amount),
        ...(trade.note ? { note: trade.note.slice(0, 120) } : {}),
      });
      return;
    }

    if (trade.action === 'cash_out') {
      const amount =
        trade.amount !== undefined && trade.amount > 0 ? trade.amount : 0;
      if (amount <= 0) {
        warnings.push(`第 ${idx + 1} 条转出现金缺少有效金额，已跳过`);
        return;
      }
      const prevCash = cash ?? 0;
      const actualOut = Math.min(prevCash, amount);
      if (amount > prevCash) {
        warnings.push(
          `转出金额 ${formatCurrencyYuan(amount)} 超过当前现金 ${formatCurrencyYuan(prevCash)}，已按现金归零处理`,
        );
      }
      cash = round2(Math.max(0, prevCash - actualOut));
      appliedCount += 1;
      summaries.push(`转出现金 -${formatCurrencyYuan(actualOut)}`);
      newRecords.push({
        id: buildTradeId(date, idx),
        date,
        action: 'cash_out',
        amount: round2(actualOut),
        ...(trade.note ? { note: trade.note.slice(0, 120) } : {}),
      });
      return;
    }

    const symbol = trade.code
      ? normalizeDraftAShareSymbol(trade.code, trade.exchange)
      : null;
    if (!symbol) {
      warnings.push(
        `第 ${idx + 1} 条${TRADE_ACTION_LABELS[trade.action]}缺少有效的 6 位 A 股代码，已跳过`,
      );
      return;
    }
    const shares =
      trade.shares !== undefined && trade.shares > 0 ? trade.shares : 0;
    if (shares <= 0) {
      warnings.push(
        `${trade.verifiedName || trade.name || symbol} ${TRADE_ACTION_LABELS[trade.action]}缺少有效股数，已跳过`,
      );
      return;
    }

    const exchange = symbol.slice(0, 2) as 'SH' | 'SZ' | 'BJ';
    const code = symbol.slice(2);
    const resolvedName = (trade.verifiedName || trade.name)
      ?.trim()
      .slice(0, 32);
    const existingIdx = findHoldingIndex(symbol);

    if (trade.action === 'buy') {
      const buyPrice =
        trade.price !== undefined && trade.price > 0 ? trade.price : undefined;
      const cashDelta =
        trade.amount !== undefined && trade.amount > 0
          ? trade.amount
          : buyPrice !== undefined
            ? buyPrice * shares
            : undefined;

      if (existingIdx >= 0) {
        const existing = holdings[existingIdx];
        const prevShares = existing.shares ?? 0;
        const prevCost = existing.costPrice;
        const nextShares = round4(prevShares + shares);
        let nextCost = prevCost;
        if (buyPrice !== undefined) {
          if (prevShares > 0 && prevCost !== undefined && prevCost > 0) {
            nextCost = round3(
              (prevShares * prevCost + shares * buyPrice) / nextShares,
            );
          } else {
            nextCost = round3(buyPrice);
          }
        }
        holdings[existingIdx] = {
          ...existing,
          code,
          exchange,
          ...(existing.name || resolvedName
            ? { name: existing.name || resolvedName }
            : {}),
          shares: nextShares,
          ...(nextCost !== undefined ? { costPrice: nextCost } : {}),
        };
        changes.push({
          label: `${existing.name || resolvedName || symbol}`,
          before: `${prevShares}股${prevCost !== undefined ? ` @¥${prevCost}` : ''}`,
          after: `${nextShares}股${nextCost !== undefined ? ` @¥${nextCost}` : ''}`,
        });
      } else {
        if (holdings.length >= MAX_PORTFOLIO_HOLDINGS) {
          warnings.push(
            `已达 ${MAX_PORTFOLIO_HOLDINGS} 只持仓上限，无法新增 ${resolvedName || symbol}`,
          );
          return;
        }
        holdings.push({
          code,
          exchange,
          ...(resolvedName ? { name: resolvedName } : {}),
          shares: round4(shares),
          ...(buyPrice !== undefined ? { costPrice: round3(buyPrice) } : {}),
          ...(trade.note ? { note: trade.note.slice(0, 120) } : {}),
        });
        changes.push({
          label: `${resolvedName || symbol}（新建仓）`,
          before: '0股',
          after: `${round4(shares)}股${buyPrice !== undefined ? ` @¥${round3(buyPrice)}` : ''}`,
        });
      }

      if (cashDelta !== undefined && cash !== undefined) {
        if (cashDelta > cash) {
          warnings.push(
            `买入金额 ${formatCurrencyYuan(cashDelta)} 超过当前现金 ${formatCurrencyYuan(cash)}，现金已置为 ¥0.00`,
          );
        }
        cash = round2(Math.max(0, cash - cashDelta));
      }

      appliedCount += 1;
      summaries.push(
        `买入 ${resolvedName || symbol} ${shares}股${buyPrice !== undefined ? ` @¥${buyPrice}` : ''}`,
      );
      newRecords.push({
        id: buildTradeId(date, idx),
        date,
        action: 'buy',
        code,
        exchange,
        ...(resolvedName ? { name: resolvedName } : {}),
        shares: round4(shares),
        ...(buyPrice !== undefined ? { price: round3(buyPrice) } : {}),
        ...(cashDelta !== undefined ? { amount: round2(cashDelta) } : {}),
        ...(trade.note ? { note: trade.note.slice(0, 120) } : {}),
      });
      return;
    }

    // sell
    if (existingIdx < 0) {
      warnings.push(`当前持仓中未找到 ${resolvedName || symbol}，无法记录卖出`);
      return;
    }
    const existing = holdings[existingIdx];
    const prevShares = existing.shares ?? 0;
    const sellPrice =
      trade.price !== undefined && trade.price > 0 ? trade.price : undefined;
    const actualSellShares = Math.min(prevShares, shares);
    if (shares > prevShares) {
      warnings.push(
        `${existing.name || symbol} 卖出 ${shares} 股超过当前持仓 ${prevShares} 股，已按清仓 ${actualSellShares} 股计算`,
      );
    }
    const nextShares = round4(Math.max(0, prevShares - actualSellShares));
    const cashProceeds =
      trade.amount !== undefined && trade.amount > 0 && shares <= prevShares
        ? trade.amount
        : sellPrice !== undefined
          ? sellPrice * actualSellShares
          : undefined;
    const realizedPnl =
      sellPrice !== undefined && existing.costPrice !== undefined
        ? round2((sellPrice - existing.costPrice) * actualSellShares)
        : undefined;

    if (nextShares <= 0) {
      holdings.splice(existingIdx, 1);
      changes.push({
        label: `${existing.name || symbol}（清仓）`,
        before: `${prevShares}股`,
        after: '0股（已移除）',
      });
    } else {
      holdings[existingIdx] = {
        ...existing,
        shares: nextShares,
      };
      changes.push({
        label: `${existing.name || symbol}`,
        before: `${prevShares}股`,
        after: `${nextShares}股${existing.costPrice !== undefined ? ` @¥${existing.costPrice}` : ''}`,
      });
    }

    if (cashProceeds !== undefined) {
      cash = round2((cash ?? 0) + cashProceeds);
    }

    appliedCount += 1;
    summaries.push(
      `卖出 ${existing.name || symbol} ${actualSellShares}股${sellPrice !== undefined ? ` @¥${sellPrice}` : ''}${realizedPnl !== undefined ? `（预估已实现盈亏 ${realizedPnl >= 0 ? '+' : ''}${formatCurrencyYuan(realizedPnl)}）` : ''}`,
    );
    newRecords.push({
      id: buildTradeId(date, idx),
      date,
      action: 'sell',
      code,
      exchange,
      ...(existing.name || resolvedName
        ? { name: existing.name || resolvedName }
        : {}),
      shares: round4(actualSellShares),
      ...(sellPrice !== undefined ? { price: round3(sellPrice) } : {}),
      ...(cashProceeds !== undefined ? { amount: round2(cashProceeds) } : {}),
      ...(trade.note ? { note: trade.note.slice(0, 120) } : {}),
    });
  });

  if (cash !== beforeCash) {
    changes.unshift({
      label: '现金及货基',
      before:
        beforeCash !== undefined ? formatCurrencyYuan(beforeCash) : '未填',
      after: cash !== undefined ? formatCurrencyYuan(cash) : '未填',
    });
  }

  const mergedTrades = [
    ...newRecords.reverse(),
    ...(current.recentTrades ?? []),
  ].slice(0, MAX_RECENT_TRADES);

  const nextPortfolio: CustomTaskPortfolioInput = {
    enabled: current.enabled,
    ...(cash !== undefined ? { cashBalance: cash } : {}),
    ...(current.skipNonTradingDays !== undefined
      ? { skipNonTradingDays: current.skipNonTradingDays }
      : {}),
    ...(mergedTrades.length > 0 ? { recentTrades: mergedTrades } : {}),
    holdings,
  };

  return {
    nextPortfolio,
    appliedCount,
    summaries,
    warnings,
    changes,
  };
}
