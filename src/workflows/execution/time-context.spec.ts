import type { SearchProvider } from '../../daily-brief/interfaces/search-provider.interface';
import { WorkflowSearchConnector } from '../connectors/search.connector';
import {
  formatDateInTimezone,
  formatDateTimeInTimezone,
  resolveSearchQueryTemplates,
  resolveSearchTimeRange,
} from './time-context';

describe('Workflow P0 time-context & search freshness', () => {
  it('formats dates and resolves dynamic placeholders accurately across timezone boundaries', () => {
    // 2026-12-08T02:15:00Z -> Asia/Shanghai 12-08 10:15, America/New_York 12-07 21:15
    const asOf = new Date('2026-12-08T02:15:00.000Z');
    const windowStart = new Date('2026-12-07T02:15:00.000Z');

    expect(formatDateInTimezone(asOf, 'Asia/Shanghai')).toBe('2026-12-08');
    expect(formatDateTimeInTimezone(asOf, 'Asia/Shanghai')).toBe(
      '2026-12-08 10:15',
    );
    expect(formatDateInTimezone(asOf, 'America/New_York')).toBe('2026-12-07');

    const shanghaiQueries = resolveSearchQueryTemplates(
      [
        '纳指 {{today}} 收盘 {{ DATE }}',
        '美股 {{yesterday}} {{year}} {{month}} {{windowStart}} {{unknown}}',
      ],
      { asOf, windowStart, timezone: 'Asia/Shanghai' },
    );
    expect(shanghaiQueries).toEqual([
      '纳指 2026-12-08 收盘 2026-12-08',
      '美股 2026-12-07 2026 2026-12 2026-12-07 {{unknown}}',
    ]);

    const nyQueries = resolveSearchQueryTemplates(
      ['Nasdaq close {{today}} prev {{yesterday}}'],
      { asOf, windowStart, timezone: 'America/New_York' },
    );
    expect(nyQueries).toEqual(['Nasdaq close 2026-12-07 prev 2026-12-06']);
  });

  it('resolves timeRange automatically from window span or preserves explicit overrides', () => {
    const asOf = new Date('2026-12-08T00:00:00.000Z');
    const hoursAgo = (h: number) => new Date(asOf.getTime() - h * 3_600_000);

    expect(resolveSearchTimeRange(undefined, hoursAgo(24), asOf)).toBe('day');
    expect(resolveSearchTimeRange('auto', hoursAgo(36), asOf)).toBe('day');
    expect(resolveSearchTimeRange('auto', hoursAgo(72), asOf)).toBe('week');
    expect(resolveSearchTimeRange('auto', hoursAgo(168), asOf)).toBe('week');
    expect(resolveSearchTimeRange('auto', hoursAgo(500), asOf)).toBe('month');
    expect(resolveSearchTimeRange('auto', hoursAgo(1000), asOf)).toBe('year');

    expect(resolveSearchTimeRange('month', hoursAgo(24), asOf)).toBe('month');
    expect(resolveSearchTimeRange('none', hoursAgo(24), asOf)).toBeUndefined();
  });

  it('passes timeRange to search provider and isolates cache keys per timeRange', async () => {
    const cacheStore = new Map<string, unknown>();
    const cacheService = {
      get: jest.fn((key: string) => Promise.resolve(cacheStore.get(key))),
      set: jest.fn((key: string, val: unknown) => {
        cacheStore.set(key, val);
        return Promise.resolve();
      }),
    };

    const tavilySearchMock = jest.fn((query: string) =>
      Promise.resolve([
        {
          title: `Result for ${query}`,
          url: 'https://example.com/nasdaq',
          content: 'close 19850',
        },
      ]),
    );
    const tavilyMock: SearchProvider = {
      name: 'tavily',
      isConfigured: () => true,
      search: tavilySearchMock,
    };
    const deepseekMock: SearchProvider = {
      name: 'deepseek',
      isConfigured: () => false,
      search: jest.fn(),
    };

    const connector = new WorkflowSearchConnector(
      tavilyMock as never,
      deepseekMock as never,
      cacheService as never,
    );

    const now = new Date('2026-12-08T02:00:00.000Z');
    await connector.execute({
      queries: ['Nasdaq 2026-12-08'],
      providers: ['tavily'],
      maxResultsPerQuery: 5,
      timeRange: 'day',
      now,
      reserveSearchCall: () => Promise.resolve({ allowed: true }),
    });
    expect(tavilySearchMock).toHaveBeenCalledWith('Nasdaq 2026-12-08', {
      signal: undefined,
      maxResults: 5,
      timeRange: 'day',
    });

    // 同查询词但切换 timeRange='week' 不应命中 'day' 缓存
    await connector.execute({
      queries: ['Nasdaq 2026-12-08'],
      providers: ['tavily'],
      maxResultsPerQuery: 5,
      timeRange: 'week',
      now,
      reserveSearchCall: () => Promise.resolve({ allowed: true }),
    });
    expect(tavilySearchMock).toHaveBeenCalledTimes(2);
    expect(tavilySearchMock).toHaveBeenLastCalledWith('Nasdaq 2026-12-08', {
      signal: undefined,
      maxResults: 5,
      timeRange: 'week',
    });
  });

  it('uses cache by default and bypasses/refreshes cache when bypassCache is true', async () => {
    const cacheStore = new Map<string, unknown>();
    const cacheService = {
      get: jest.fn((key: string) => Promise.resolve(cacheStore.get(key))),
      set: jest.fn((key: string, val: unknown) => {
        cacheStore.set(key, val);
        return Promise.resolve();
      }),
    };

    let callSeq = 0;
    const tavilySearchMock = jest.fn(() => {
      callSeq += 1;
      return Promise.resolve([
        {
          title: `Result #${callSeq}`,
          url: `https://example.com/item-${callSeq}`,
          content: `content #${callSeq}`,
        },
      ]);
    });
    const tavilyMock: SearchProvider = {
      name: 'tavily',
      isConfigured: () => true,
      search: tavilySearchMock,
    };
    const deepseekMock: SearchProvider = {
      name: 'deepseek',
      isConfigured: () => false,
      search: jest.fn(),
    };

    const connector = new WorkflowSearchConnector(
      tavilyMock as never,
      deepseekMock as never,
      cacheService as never,
    );

    const now = new Date('2026-12-20T04:50:00.000Z');
    const baseInput = {
      queries: ['上证指数 最新收盘'],
      providers: ['tavily' as const],
      maxResultsPerQuery: 8,
      timeRange: 'week' as const,
      now,
      reserveSearchCall: () => Promise.resolve({ allowed: true }),
    };

    const first = await connector.execute(baseInput);
    expect(tavilySearchMock).toHaveBeenCalledTimes(1);
    expect(first.cacheHits).toBe(0);
    expect(first.items[0].title).toBe('Result #1');

    // 第二次默认命中缓存，不重复调用上游
    const cached = await connector.execute(baseInput);
    expect(tavilySearchMock).toHaveBeenCalledTimes(1);
    expect(cached.cacheHits).toBe(1);
    expect(cached.items[0].title).toBe('Result #1');

    // 传入 bypassCache: true 跳过缓存并刷新缓存
    const bypassed = await connector.execute({
      ...baseInput,
      bypassCache: true,
    });
    expect(tavilySearchMock).toHaveBeenCalledTimes(2);
    expect(bypassed.cacheHits).toBe(0);
    expect(bypassed.items[0].title).toBe('Result #2');

    // 随后默认查询应命中刷新后的新结果
    const refreshed = await connector.execute(baseInput);
    expect(tavilySearchMock).toHaveBeenCalledTimes(2);
    expect(refreshed.cacheHits).toBe(1);
    expect(refreshed.items[0].title).toBe('Result #2');
  });
});
