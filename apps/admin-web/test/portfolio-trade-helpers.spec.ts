import {
  MAX_RECENT_TRADES,
  applyPortfolioTrades,
} from '../src/pages/tasks/portfolioTradeHelpers';

describe('portfolioTradeHelpers', () => {
  it('recomputes weighted cost on buy, deducts cash, and adds new holdings', () => {
    const res = applyPortfolioTrades(
      {
        enabled: true,
        cashBalance: 50000,
        holdings: [
          {
            code: '688018',
            exchange: 'SH',
            name: '乐鑫科技',
            shares: 1000,
            costPrice: 160,
          },
        ],
      },
      [
        {
          action: 'buy',
          code: '688018',
          exchange: 'SH',
          shares: 200,
          price: 172,
          date: '2026-12-25',
        },
      ],
      '2026-12-25',
    );

    expect(res.appliedCount).toBe(1);
    expect(res.nextPortfolio.holdings[0]).toMatchObject({
      code: '688018',
      shares: 1200,
      costPrice: 162,
    });
    expect(res.nextPortfolio.cashBalance).toBe(15600);
    expect(res.nextPortfolio.recentTrades).toHaveLength(1);
    expect(res.warnings).toHaveLength(0);
  });

  it('handles partial sell, full liquidation, dividend, cash transfers, and oversell clamping', () => {
    const res = applyPortfolioTrades(
      {
        enabled: true,
        cashBalance: 10000,
        holdings: [
          {
            code: '688018',
            exchange: 'SH',
            name: '乐鑫科技',
            shares: 1000,
            costPrice: 165,
          },
          {
            code: '300750',
            exchange: 'SZ',
            name: '宁德时代',
            shares: 100,
            costPrice: 200,
          },
        ],
      },
      [
        { action: 'sell', code: '688018', shares: 200, price: 158 },
        { action: 'sell', code: '300750', shares: 500, price: 210 },
        { action: 'dividend', code: '600519', name: '贵州茅台', amount: 1500 },
        { action: 'cash_in', amount: 5000 },
        { action: 'cash_out', amount: 2000 },
      ],
      '2026-12-25',
    );

    expect(res.nextPortfolio.holdings).toHaveLength(1);
    expect(res.nextPortfolio.holdings[0].shares).toBe(800);
    expect(res.nextPortfolio.cashBalance).toBe(
      10000 + 200 * 158 + 100 * 210 + 1500 + 5000 - 2000,
    );
    expect(res.warnings.some((w) => w.includes('超过当前持仓'))).toBe(true);
    expect(res.summaries.some((s) => s.includes('预估已实现盈亏'))).toBe(true);
  });

  it('caps recentTrades at MAX_RECENT_TRADES', () => {
    const existingTrades = Array.from({ length: MAX_RECENT_TRADES }, (_, i) => ({
      id: `old-${i}`,
      date: '2026-12-01',
      action: 'cash_in' as const,
      amount: 100,
    }));
    const res = applyPortfolioTrades(
      { enabled: true, cashBalance: 0, recentTrades: existingTrades, holdings: [] },
      [{ action: 'cash_in', amount: 500 }],
      '2026-12-25',
    );
    expect(res.nextPortfolio.recentTrades).toHaveLength(MAX_RECENT_TRADES);
    expect(res.nextPortfolio.recentTrades?.[0].amount).toBe(500);
  });

  it('rounds recomputed weighted cost price and trade price to at most 3 decimals', () => {
    const res = applyPortfolioTrades(
      {
        enabled: true,
        cashBalance: 50000,
        holdings: [
          {
            code: '603296',
            exchange: 'SH',
            name: '华勤技术',
            shares: 300,
            costPrice: 67.897,
          },
        ],
      },
      [
        {
          action: 'buy',
          code: '603296',
          exchange: 'SH',
          shares: 100,
          price: 63.76,
          date: '2026-12-28',
        },
      ],
      '2026-12-28',
    );

    // (300 * 67.897 + 100 * 63.76) / 400 = 66.86275 -> 66.863
    expect(res.nextPortfolio.holdings[0].costPrice).toBe(66.863);
  });
});
