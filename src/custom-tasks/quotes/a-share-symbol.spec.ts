import {
  inferAShareExchange,
  parseAShareSymbol,
  toEastmoneySecid,
  toTencentCode,
} from './a-share-symbol';

describe('a-share-symbol', () => {
  it('infers exchanges accurately for SH/SZ/BJ codes and ETFs', () => {
    expect(inferAShareExchange('600519')).toBe('SH');
    expect(inferAShareExchange('688981')).toBe('SH');
    expect(inferAShareExchange('510300')).toBe('SH');
    expect(inferAShareExchange('000858')).toBe('SZ');
    expect(inferAShareExchange('300750')).toBe('SZ');
    expect(inferAShareExchange('159915')).toBe('SZ');
    expect(inferAShareExchange('832566')).toBe('BJ');
    expect(inferAShareExchange('430047')).toBe('BJ');
    expect(inferAShareExchange('920001')).toBe('BJ');
    expect(inferAShareExchange('12345')).toBeNull();
  });

  it('normalizes prefixed/suffixed/secid symbols and respects explicit exchange overrides', () => {
    expect(parseAShareSymbol('600519')).toEqual({
      exchange: 'SH',
      code: '600519',
      symbol: 'SH600519',
    });
    expect(parseAShareSymbol('sz300750')).toEqual({
      exchange: 'SZ',
      code: '300750',
      symbol: 'SZ300750',
    });
    expect(parseAShareSymbol('832566.bj')).toEqual({
      exchange: 'BJ',
      code: '832566',
      symbol: 'BJ832566',
    });
    expect(parseAShareSymbol('1.600519')).toEqual({
      exchange: 'SH',
      code: '600519',
      symbol: 'SH600519',
    });
    // 上证指数 vs 平安银行：显式交易所优先于号段推断
    expect(parseAShareSymbol('000001', 'SH')).toEqual({
      exchange: 'SH',
      code: '000001',
      symbol: 'SH000001',
    });
    expect(parseAShareSymbol('000001')).toEqual({
      exchange: 'SZ',
      code: '000001',
      symbol: 'SZ000001',
    });
    expect(parseAShareSymbol('NVDA')).toBeNull();
  });

  it('formats Eastmoney secids and Tencent codes', () => {
    const sh = parseAShareSymbol('600519')!;
    const sz = parseAShareSymbol('300750')!;
    const bj = parseAShareSymbol('832566')!;
    expect(toEastmoneySecid(sh)).toBe('1.600519');
    expect(toEastmoneySecid(sz)).toBe('0.300750');
    expect(toEastmoneySecid(bj)).toBe('0.832566');
    expect(toTencentCode(sh)).toBe('sh600519');
    expect(toTencentCode(sz)).toBe('sz300750');
    expect(toTencentCode(bj)).toBe('bj832566');
  });
});
