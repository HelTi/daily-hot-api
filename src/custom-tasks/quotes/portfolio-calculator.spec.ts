import type { AShareQuote } from '../custom-tasks.types';
import {
  buildPortfolioSnapshot,
  extractBenchmarkQuotes,
  extractRecentTradeSymbolsForDate,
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

  it('adjusts day PnL for same-day buys matching the 2026-12-28 live run and formats 3-decimal cost prices', () => {
    const quotes = new Map<string, AShareQuote>([
      [
        'SZ002756',
        {
          symbol: 'SZ002756',
          exchange: 'SZ',
          code: '002756',
          name: '永兴材料',
          price: 31.8,
          prevClose: 31.8,
          change: 0,
          changePercent: 0,
          quoteTime: '2026-12-28 16:14:45',
          provider: 'tencent',
        },
      ],
      [
        'SH600563',
        {
          symbol: 'SH600563',
          exchange: 'SH',
          code: '600563',
          name: '法拉电子',
          price: 110.71,
          prevClose: 110.9,
          change: -0.19,
          changePercent: -0.17,
          quoteTime: '2026-12-28 16:14:53',
          provider: 'tencent',
        },
      ],
      [
        'SH603296',
        {
          symbol: 'SH603296',
          exchange: 'SH',
          code: '603296',
          name: '华勤技术',
          price: 63.46,
          prevClose: 65.95,
          change: -2.49,
          changePercent: -3.78,
          quoteTime: '2026-12-28 16:14:48',
          provider: 'tencent',
        },
      ],
      [
        'SH603890',
        {
          symbol: 'SH603890',
          exchange: 'SH',
          code: '603890',
          name: '春秋电子',
          price: 10.66,
          prevClose: 10.84,
          change: -0.18,
          changePercent: -1.66,
          quoteTime: '2026-12-28 16:14:45',
          provider: 'tencent',
        },
      ],
      [
        'SH688676',
        {
          symbol: 'SH688676',
          exchange: 'SH',
          code: '688676',
          name: '金盘科技',
          price: 47.76,
          prevClose: 47.88,
          change: -0.12,
          changePercent: -0.25,
          quoteTime: '2026-12-28 16:14:39',
          provider: 'tencent',
        },
      ],
    ]);

    const snapshot = buildPortfolioSnapshot(
      {
        enabled: true,
        cashBalance: 39348,
        recentTrades: [
          {
            id: 't1',
            date: '2026-12-28',
            action: 'buy',
            code: '603890',
            exchange: 'SH',
            name: '春秋电子',
            shares: 400,
            price: 10.69,
            amount: 4276,
          },
          {
            id: 't2',
            date: '2026-12-28',
            action: 'buy',
            code: '603296',
            exchange: 'SH',
            name: '华勤技术',
            shares: 100,
            price: 63.76,
            amount: 6376,
          },
        ],
        holdings: [
          { code: '002756', exchange: 'SZ', shares: 1300, costPrice: 32.826 },
          { code: '600563', exchange: 'SH', shares: 400, costPrice: 112.641 },
          { code: '603296', exchange: 'SH', shares: 400, costPrice: 66.863 },
          { code: '603890', exchange: 'SH', shares: 2900, costPrice: 11.562 },
          { code: '688676', exchange: 'SH', shares: 936, costPrice: 49.5 },
        ],
      },
      quotes,
      ['tencent'],
      new Date('2026-12-28T12:30:54.056Z'),
      'Asia/Shanghai',
    );

    const bySymbol = new Map(snapshot.holdings.map((h) => [h.symbol, h]));
    expect(bySymbol.get('SZ002756')?.dayPnl).toBe(0);
    expect(bySymbol.get('SH600563')?.dayPnl).toBe(-76);
    expect(bySymbol.get('SH603296')?.dayPnl).toBe(-777);
    expect(bySymbol.get('SH603890')?.dayPnl).toBe(-462);
    expect(bySymbol.get('SH688676')?.dayPnl).toBe(-112.32);
    expect(snapshot.totalDayPnl).toBe(-1427.32);
    expect(snapshot.markdownTable).toContain('| 32.826 |');
    expect(snapshot.markdownTable).toContain('| 112.641 |');
    expect(snapshot.markdownTable).toContain('| 49.50 |');
    expect(snapshot.markdownTable).toContain(
      '已结合今日调仓折算当日盈亏（不含佣金税费）',
    );
  });

  it('handles new positions, partial sells, liquidations, day trading, historical trades, and oversell/dirty buy guards', () => {
    const quotes = new Map<string, AShareQuote>([
      [
        'SH600001',
        {
          symbol: 'SH600001',
          exchange: 'SH',
          code: '600001',
          name: '新开仓股',
          price: 11,
          prevClose: 10,
          quoteTime: '2026-12-28 15:00:00',
          provider: 'tencent',
        },
      ],
      [
        'SH600002',
        {
          symbol: 'SH600002',
          exchange: 'SH',
          code: '600002',
          name: '减仓股',
          price: 22,
          prevClose: 20,
          quoteTime: '2026-12-28 15:00:00',
          provider: 'tencent',
        },
      ],
      [
        'SH600003',
        {
          symbol: 'SH600003',
          exchange: 'SH',
          code: '600003',
          name: '清仓股',
          price: 30,
          prevClose: 32,
          quoteTime: '2026-12-28 15:00:00',
          provider: 'tencent',
        },
      ],
      [
        'SZ000004',
        {
          symbol: 'SZ000004',
          exchange: 'SZ',
          code: '000004',
          name: '做T股',
          price: 50,
          prevClose: 50,
          quoteTime: '2026-12-28 15:00:00',
          provider: 'tencent',
        },
      ],
      [
        'SZ000005',
        {
          symbol: 'SZ000005',
          exchange: 'SZ',
          code: '000005',
          name: '历史流水股',
          price: 10.5,
          prevClose: 10,
          quoteTime: '2026-12-28 15:00:00',
          provider: 'tencent',
        },
      ],
    ]);

    const extraSymbols = extractRecentTradeSymbolsForDate(
      [
        {
          id: 'c1',
          date: '2026-12-28',
          action: 'sell',
          code: '600003',
          exchange: 'SH',
          shares: 100,
          price: 31,
        },
        {
          id: 'h1',
          date: '2026-12-27',
          action: 'buy',
          code: '600099',
          exchange: 'SH',
          shares: 100,
          price: 5,
        },
      ],
      '2026-12-28',
      new Set(['SH600001']),
    );
    expect(extraSymbols.map((s) => s.symbol)).toEqual(['SH600003']);

    const snapshot = buildPortfolioSnapshot(
      {
        enabled: true,
        recentTrades: [
          // 新建仓：买 100@10.5，收 11 -> +50
          {
            id: 't-new',
            date: '2026-12-28',
            action: 'buy',
            code: '600001',
            exchange: 'SH',
            shares: 100,
            price: 10.5,
          },
          // 部分卖出：原 300 股，卖 100@21（昨收 20 -> +100），剩 200（+2*200=+400）-> +500
          {
            id: 't-sell',
            date: '2026-12-28',
            action: 'sell',
            code: '600002',
            exchange: 'SH',
            shares: 100,
            price: 21,
          },
          // 当日清仓（不在 holdings 中）：卖 100@31（昨收 32 -> -100）
          {
            id: 't-clear',
            date: '2026-12-28',
            action: 'sell',
            code: '600003',
            exchange: 'SH',
            shares: 100,
            price: 31,
          },
          // 同日做 T：昨收 50，收 50，买 200@49 (+200) + 卖 200@51 (+200) = +400
          {
            id: 't-tbuy',
            date: '2026-12-28',
            action: 'buy',
            code: '000004',
            exchange: 'SZ',
            shares: 200,
            price: 49,
          },
          {
            id: 't-tsell',
            date: '2026-12-28',
            action: 'sell',
            code: '000004',
            exchange: 'SZ',
            shares: 200,
            price: 51,
          },
          // 非当日历史流水：不计入，按 100*(10.5-10)=+50
          {
            id: 't-old',
            date: '2026-12-27',
            action: 'buy',
            code: '000005',
            exchange: 'SZ',
            shares: 100,
            price: 9,
          },
        ],
        holdings: [
          { code: '600001', exchange: 'SH', shares: 100, costPrice: 10.5 },
          { code: '600002', exchange: 'SH', shares: 200, costPrice: 19 },
          { code: '000004', exchange: 'SZ', shares: 300, costPrice: 48 },
          { code: '000005', exchange: 'SZ', shares: 100, costPrice: 9 },
        ],
      },
      quotes,
      ['tencent'],
      new Date('2026-12-28T07:05:00.000Z'),
      'Asia/Shanghai',
    );

    const bySymbol = new Map(snapshot.holdings.map((h) => [h.symbol, h]));
    expect(bySymbol.get('SH600001')?.dayPnl).toBe(50);
    expect(bySymbol.get('SH600002')?.dayPnl).toBe(500);
    expect(bySymbol.get('SZ000004')?.dayPnl).toBe(400);
    expect(bySymbol.get('SZ000005')?.dayPnl).toBe(50);
    // 50 + 500 + (-100) + 400 + 50 = 900
    expect(snapshot.totalDayPnl).toBe(900);

    // 异常数据保护：买入股数超过当前持仓+卖出股数时不产生负数开盘股数
    const dirtySnapshot = buildPortfolioSnapshot(
      {
        enabled: true,
        recentTrades: [
          {
            id: 'dirty-buy',
            date: '2026-12-28',
            action: 'buy',
            code: '600001',
            exchange: 'SH',
            shares: 500,
            price: 10.5,
          },
        ],
        holdings: [{ code: '600001', exchange: 'SH', shares: 100 }],
      },
      quotes,
      ['tencent'],
      new Date('2026-12-28T07:05:00.000Z'),
      'Asia/Shanghai',
    );
    // effectiveBoughtShares clamped to 100, effectiveBoughtCost = 1050, dayPnl = 100*(11-10.5) = 50
    expect(dirtySnapshot.holdings[0].dayPnl).toBe(50);
    expect(dirtySnapshot.totalDayPnlPercent).toBeCloseTo((50 / 1050) * 100, 2);
  });
});
