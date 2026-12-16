import * as iconv from 'iconv-lite';
import { parseAShareSymbol } from './a-share-symbol';
import { TencentQuoteProvider } from './tencent-quote.provider';

describe('TencentQuoteProvider', () => {
  it('decodes GBK buffer payloads and parses stock quotes cleanly', async () => {
    const buildFields = (
      name: string,
      code: string,
      price: string,
      prevClose: string,
      change: string,
      changePercent: string,
    ) => {
      const arr = new Array<string>(40).fill('');
      arr[1] = name;
      arr[2] = code;
      arr[3] = price;
      arr[4] = prevClose;
      arr[5] = prevClose;
      arr[6] = '12500';
      arr[30] = '20261216150000';
      arr[31] = change;
      arr[32] = changePercent;
      arr[33] = price;
      arr[34] = prevClose;
      arr[37] = '15000';
      arr[38] = '0.68';
      return arr.join('~');
    };

    const gbkText = [
      `v_sh600519="${buildFields('贵州茅台', '600519', '1518.00', '1500.00', '18.00', '1.20')}";`,
      `v_sz300750="${buildFields('宁德时代', '300750', '228.50', '230.00', '-1.50', '-0.65')}";`,
    ].join('\n');

    const httpGet = jest.fn().mockResolvedValue({
      data: iconv.encode(gbkText, 'gbk'),
    });

    const provider = new TencentQuoteProvider({ get: httpGet } as never);
    const quotes = await provider.fetchBatch([
      parseAShareSymbol('600519')!,
      parseAShareSymbol('300750')!,
    ]);

    expect(quotes.get('SH600519')).toMatchObject({
      symbol: 'SH600519',
      name: '贵州茅台',
      price: 1518,
      prevClose: 1500,
      change: 18,
      changePercent: 1.2,
      amountYuan: 150_000_000,
      quoteTime: '2026-12-16 15:00:00',
      provider: 'tencent',
    });
    expect(quotes.get('SZ300750')).toMatchObject({
      symbol: 'SZ300750',
      name: '宁德时代',
      price: 228.5,
      changePercent: -0.65,
      provider: 'tencent',
    });
  });
});
