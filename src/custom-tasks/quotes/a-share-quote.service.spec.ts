import { parseAShareSymbol } from './a-share-symbol';
import { AShareQuoteService } from './a-share-quote.service';

describe('AShareQuoteService', () => {
  it('uses primary Eastmoney quotes and falls back to Tencent only for missing or failed symbols', async () => {
    const eastmoney = {
      name: 'eastmoney' as const,
      fetchBatch: jest.fn().mockResolvedValue(
        new Map([
          [
            'SH600519',
            {
              symbol: 'SH600519',
              exchange: 'SH' as const,
              code: '600519',
              name: '贵州茅台',
              price: 1520,
              provider: 'eastmoney' as const,
            },
          ],
        ]),
      ),
    };
    const tencent = {
      name: 'tencent' as const,
      fetchBatch: jest.fn().mockResolvedValue(
        new Map([
          [
            'SZ300750',
            {
              symbol: 'SZ300750',
              exchange: 'SZ' as const,
              code: '300750',
              name: '宁德时代',
              price: 235,
              provider: 'tencent' as const,
            },
          ],
        ]),
      ),
    };
    const cacheService = {
      get: jest.fn().mockResolvedValue(null),
      set: jest.fn().mockResolvedValue(undefined),
    };

    const service = new AShareQuoteService(
      eastmoney as never,
      tencent as never,
      cacheService as never,
    );

    const res = await service.fetchQuotes([
      parseAShareSymbol('600519')!,
      parseAShareSymbol('300750')!,
      parseAShareSymbol('832566')!,
    ]);

    expect(tencent.fetchBatch).toHaveBeenCalledWith([
      parseAShareSymbol('300750')!,
      parseAShareSymbol('832566')!,
    ]);
    expect(res.quotes.get('SH600519')?.provider).toBe('eastmoney');
    expect(res.quotes.get('SZ300750')?.provider).toBe('tencent');
    expect(res.providersUsed).toEqual(['eastmoney', 'tencent']);
    expect(res.missingSymbols).toEqual(['BJ832566']);
    expect(cacheService.set).toHaveBeenCalledTimes(2);
  });

  it('degrades gracefully without throwing when both providers throw', async () => {
    const eastmoney = {
      name: 'eastmoney' as const,
      fetchBatch: jest.fn().mockRejectedValue(new Error('timeout')),
    };
    const tencent = {
      name: 'tencent' as const,
      fetchBatch: jest.fn().mockRejectedValue(new Error('network error')),
    };

    const service = new AShareQuoteService(
      eastmoney as never,
      tencent as never,
    );
    const res = await service.fetchQuotes([parseAShareSymbol('600519')!]);

    expect(res.quotes.size).toBe(0);
    expect(res.providersUsed).toEqual([]);
    expect(res.missingSymbols).toEqual(['SH600519']);
  });
});
