import type { AShareQuote } from '../custom-tasks.types';
import {
  buildPortfolioSnapshot,
  extractBenchmarkQuotes,
  formatPortfolioVolumeAndDisciplineContext,
  isTradingDayFromQuotes,
} from './portfolio-calculator';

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

  it('computes benchmarks, excess return vs HS300, amplitude, discipline alerts, and trading-day check', () => {
    const quotes = new Map<string, AShareQuote>([
      [
        'SH688018',
        {
          symbol: 'SH688018',
          exchange: 'SH',
          code: '688018',
          name: '乐鑫科技',
          price: 150,
          prevClose: 160,
          open: 158,
          high: 162,
          low: 146,
          changePercent: -6.25,
          amountYuan: 1_250_000_000,
          turnoverPercent: 5.2,
          quoteTime: '2026-12-25 15:00:00',
          provider: 'tencent',
        },
      ],
      [
        'SH000300',
        {
          symbol: 'SH000300',
          exchange: 'SH',
          code: '000300',
          name: '沪深300',
          price: 4000,
          changePercent: -1.25,
          quoteTime: '2026-12-25 15:00:00',
          provider: 'tencent',
        },
      ],
    ]);

    const benchmarks = extractBenchmarkQuotes(quotes);
    expect(benchmarks).toHaveLength(1);
    expect(benchmarks[0].name).toBe('沪深300');

    expect(isTradingDayFromQuotes(quotes, '2026-12-25')).toBe(true);
    expect(isTradingDayFromQuotes(quotes, '2026-12-26')).toBe(false);

    const snapshot = buildPortfolioSnapshot(
      {
        enabled: true,
        holdings: [
          {
            code: '688018',
            exchange: 'SH',
            shares: 1000,
            costPrice: 165,
            stopLossPrice: 155,
          },
        ],
      },
      quotes,
      ['tencent'],
      new Date('2026-12-25T07:05:00.000Z'),
      'Asia/Shanghai',
      {
        benchmarks,
        announcements: [
          {
            symbol: 'SH688018',
            code: '688018',
            stockName: '乐鑫科技',
            title: '业绩预告',
            publishedAt: '2026-12-25',
            source: 'eastmoney',
          },
        ],
      },
    );

    expect(snapshot.holdings[0].amplitudePercent).toBe(10);
    expect(snapshot.excessDayReturnVsHs300).toBe(-5);
    expect(snapshot.disciplineAlerts).toHaveLength(1);
    expect(snapshot.disciplineAlerts?.[0].kind).toBe('stop_loss');
    expect(snapshot.markdownTable).toContain('**大盘基准**');
    expect(snapshot.markdownTable).toContain('**纪律预警**');

    const extra = formatPortfolioVolumeAndDisciplineContext(snapshot, [
      {
        id: 't1',
        date: '2026-12-25',
        action: 'sell',
        code: '688018',
        name: '乐鑫科技',
        shares: 200,
        price: 158,
      },
    ]);
    expect(extra).toContain('12.50亿');
    expect(extra).toContain('换手 5.20%');
    expect(extra).toContain('业绩预告');
    expect(extra).toContain('卖出 乐鑫科技 200股');
  });
});
