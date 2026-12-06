import { HotHistoryConnector } from './hot-history.connector';

function buildConnector(items: Array<Record<string, unknown>>) {
  const fetchHotDataTask = {
    execute: jest.fn().mockResolvedValue({
      sourceName: 'zhihu',
      success: true,
      duration: 5,
      savedCount: items.length,
      totalCount: items.length,
      items,
    }),
  };
  const hotItemRepository = {
    getFirstSeenByTimeRange: jest.fn().mockResolvedValue([]),
    getDataByTimeRange: jest.fn().mockResolvedValue([]),
  };
  const hotListsService = { getSourceTitle: (source: string) => source };
  const connector = new HotHistoryConnector(
    fetchHotDataTask as never,
    hotItemRepository as never,
    hotListsService as never,
  );
  return { connector, fetchHotDataTask };
}

const rows = [
  {
    title: '示例热点',
    url: 'https://example.org/hot/1',
    timestamp: new Date('2026-11-30T09:00:00+08:00').getTime(),
  },
];

describe('HotHistoryConnector.readHotLists 观测时间口径', () => {
  const asOf = new Date('2026-12-01T08:30:00+08:00');
  const executedAt = new Date(asOf.getTime() + 2_000);

  it('window 采样把 observedAt 归一为运行窗口截止 asOf', async () => {
    const { connector } = buildConnector(rows);
    const result = await connector.readHotLists({
      sources: ['zhihu'],
      topPerSource: 10,
      sampling: 'window',
      now: executedAt,
      windowAsOf: asOf,
    });

    expect(result.available).toBe(true);
    expect(result.items).toHaveLength(1);
    expect(result.items[0].observedAt).toBe(asOf.toISOString());
    expect(result.observedThrough).toBeNull();
  });

  it('live 采样保留真实观测时间并记录 observedThrough', async () => {
    const { connector } = buildConnector(rows);
    const result = await connector.readHotLists({
      sources: ['zhihu'],
      topPerSource: 10,
      sampling: 'live',
      now: executedAt,
      windowAsOf: asOf,
    });

    expect(result.items[0].observedAt).toBe(executedAt.toISOString());
    expect(result.observedThrough).toEqual(executedAt);
  });

  it('windowAsOf 缺省时保持旧行为，回退到执行时刻', async () => {
    const { connector } = buildConnector(rows);
    const result = await connector.readHotLists({
      sources: ['zhihu'],
      topPerSource: 10,
      sampling: 'window',
      now: executedAt,
    });

    expect(result.items[0].observedAt).toBe(executedAt.toISOString());
    expect(result.observedThrough).toBeNull();
  });
});
