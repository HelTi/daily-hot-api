import type { AShareQuote } from '../custom-tasks.types';
import { buildPortfolioSnapshot } from './portfolio-calculator';

describe('portfolio-calculator', () => {
  it('computes accurate market value, day/cumulative PnL, weights, and markdown table', () => {
    const quotes = new Map<string, AShareQuote>([
      [
        'SH600519',
        {
          symbol: 'SH600519',
          exchange: 'SH',
          code: '600519',
          name: '贵州茅台',
          price: 1520,
          prevClose: 1500,
          change: 20,
          changePercent: 1.33,
          provider: 'eastmoney',
        },
      ],
      [
        'SZ300750',
        {
          symbol: 'SZ300750',
          exchange: 'SZ',
          code: '300750',
          name: '宁德时代',
          price: 210,
          prevClose: 220,
          change: -10,
          changePercent: -4.55,
          provider: 'tencent',
        },
      ],
    ]);

    const snapshot = buildPortfolioSnapshot(
      {
        enabled: true,
        cashBalance: 10000,
        holdings: [
          {
            code: '600519',
            exchange: 'SH',
            shares: 100,
            costPrice: 1400,
            note: '核心底仓 | 批价',
          },
          {
            code: '300750',
            exchange: 'SZ',
            shares: 200,
            costPrice: 220,
          },
          {
            code: '510300',
            exchange: 'SH',
            name: '沪深300ETF',
            shares: 1000,
            costPrice: 3.8,
          },
        ],
      },
      quotes,
      ['eastmoney', 'tencent'],
      new Date('2026-12-16T07:05:00.000Z'),
      'Asia/Shanghai',
    );

    expect(snapshot.totalMarketValue).toBe(194000);
    expect(snapshot.totalAssetValue).toBe(204000);
    expect(snapshot.totalDayPnl).toBe(0); // +2000 + (-2000)
    expect(snapshot.totalPnl).toBe(10000); // +12000 + (-2000)
    expect(snapshot.missingCodes).toEqual(['SH510300']);
    expect(snapshot.holdings[0].marketValue).toBe(152000);
    expect(snapshot.holdings[0].actualWeightPercent).toBeCloseTo(74.51, 2);
    expect(snapshot.holdings[2].quoteStatus).toBe('unavailable');
    expect(snapshot.markdownTable).toContain('| 贵州茅台 | SH600519 |');
    expect(snapshot.markdownTable).toContain('核心底仓 \\| 批价');
    expect(snapshot.markdownTable).toContain('行情暂缺');
    expect(snapshot.markdownTable).toContain('东方财富 / 腾讯财经');
    expect(snapshot.markdownTable).toContain('2026-12-16 15:05:00');
  });

  it('prefers live quote name over cached holding name and falls back when unavailable', () => {
    const quotes = new Map<string, AShareQuote>([
      [
        'SH600519',
        {
          symbol: 'SH600519',
          exchange: 'SH',
          code: '600519',
          name: '贵州茅台',
          price: 1500,
          prevClose: 1480,
          provider: 'eastmoney',
        },
      ],
    ]);

    const snapshot = buildPortfolioSnapshot(
      {
        enabled: true,
        holdings: [
          {
            code: '600519',
            exchange: 'SH',
            name: '旧简称',
            shares: 100,
          },
          {
            code: '510300',
            exchange: 'SH',
            name: '沪深300ETF',
            shares: 1000,
          },
        ],
      },
      quotes,
      ['eastmoney'],
    );

    expect(snapshot.holdings[0].name).toBe('贵州茅台');
    expect(snapshot.holdings[1].name).toBe('沪深300ETF');
    expect(snapshot.holdings[1].quoteStatus).toBe('unavailable');
  });
});
