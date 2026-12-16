import { parseAShareSymbol } from './a-share-symbol';
import { EastmoneyQuoteProvider } from './eastmoney-quote.provider';

describe('EastmoneyQuoteProvider', () => {
  it('parses Eastmoney quote items keyed by secid without SH/SZ collision', async () => {
    const httpGet = jest.fn().mockResolvedValue({
      data: {
        data: {
          diff: [
            {
              f12: '600519',
              f13: 1,
              f14: '贵州茅台',
              f2: 1520.5,
              f3: 1.85,
              f4: 27.6,
              f18: 1492.9,
              f17: 1495,
              f15: 1530,
              f16: 1490,
              f5: 32000,
              f6: 4850000000,
              f8: 0.25,
            },
            {
              f12: '000001',
              f13: 1,
              f14: '上证指数',
              f2: 3410.12,
              f3: 0.52,
              f4: 17.64,
              f18: 3392.48,
            },
            {
              f12: '000001',
              f13: 0,
              f14: '平安银行',
              f2: 11.45,
              f3: -0.87,
              f4: -0.1,
              f18: 11.55,
            },
            {
              f12: '300750',
              f13: 0,
              f14: '宁德时代(停牌)',
              f2: '-',
              f3: '-',
              f4: '-',
              f18: 230.0,
            },
          ],
        },
      },
    });

    const provider = new EastmoneyQuoteProvider({ get: httpGet } as never);
    const quotes = await provider.fetchBatch([
      parseAShareSymbol('600519')!,
      parseAShareSymbol('000001', 'SH')!,
      parseAShareSymbol('000001', 'SZ')!,
      parseAShareSymbol('300750')!,
    ]);

    expect(quotes.get('SH600519')).toMatchObject({
      symbol: 'SH600519',
      name: '贵州茅台',
      price: 1520.5,
      changePercent: 1.85,
      prevClose: 1492.9,
      provider: 'eastmoney',
    });
    expect(quotes.get('SH000001')?.name).toBe('上证指数');
    expect(quotes.get('SZ000001')?.name).toBe('平安银行');
    expect(quotes.get('SZ300750')).toMatchObject({
      price: 230.0,
      change: 0,
      changePercent: 0,
    });
  });
});
