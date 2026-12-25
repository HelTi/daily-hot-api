import { HttpClientService } from '../../http/http.service';
import { AppStoreSource } from './app-store.source';

describe('AppStoreSource', () => {
  const get = jest.fn();
  const http = { get } as unknown as HttpClientService;
  const metadata = {
    fromCache: true,
    updateTime: '2026-12-25T08:30:00.000Z',
  };

  beforeEach(() => {
    get.mockReset();
  });

  it('fetches CN free apps from iTunes RSS by default, strips uo=2, and truncates summaries', async () => {
    const longSummary = '这是一个很长的应用简介。'.repeat(20);
    get.mockResolvedValue({
      ...metadata,
      data: {
        feed: {
          entry: [
            {
              'im:name': { label: '抖音' },
              'im:artist': { label: 'Beijing Microlive' },
              'im:image': [
                { label: 'https://is1-ssl.mzstatic.com/53.png' },
                { label: 'https://is1-ssl.mzstatic.com/100.png' },
              ],
              'im:price': {
                label: '获取',
                attributes: { amount: '0.00', currency: 'CNY' },
              },
              'im:releaseDate': { label: '2016-09-26T00:00:00-07:00' },
              summary: { label: `  ${longSummary}  ` },
              category: { attributes: { label: '摄影与录像' } },
              link: [
                {
                  attributes: {
                    rel: 'alternate',
                    href: 'https://apps.apple.com/cn/app/douyin/id1142110895?uo=2',
                  },
                },
                {
                  attributes: {
                    rel: 'enclosure',
                    href: 'https://is1-ssl.mzstatic.com/preview.png',
                  },
                },
              ],
              id: {
                label: 'https://apps.apple.com/cn/app/douyin/id1142110895?uo=2',
                attributes: { 'im:id': '1142110895' },
              },
            },
          ],
        },
      },
    });

    const response = await new AppStoreSource(http).getList({}, true);

    expect(get).toHaveBeenCalledWith({
      url: 'https://itunes.apple.com/cn/rss/topfreeapplications/limit=50/json',
      noCache: true,
      headers: { Accept: 'application/json' },
    });
    expect(response).toMatchObject({
      ...metadata,
      type: '中国大陆 · 免费榜',
      params: {
        type: {
          name: '榜单类型',
          type: { free: '免费榜', paid: '付费榜', grossing: '畅销榜' },
        },
        geo: {
          name: '国家/地区',
          type: expect.objectContaining({ CN: '中国大陆', US: '美国' }),
        },
      },
    });
    expect(Object.keys(response.params?.type?.type ?? {})[0]).toBe('free');
    expect(Object.keys(response.params?.geo?.type ?? {})[0]).toBe('CN');
    expect(response.data).toHaveLength(1);
    expect(response.data[0]).toMatchObject({
      id: 'CN:1142110895',
      title: '抖音',
      author: 'Beijing Microlive',
      cover: 'https://is1-ssl.mzstatic.com/100.png',
      timestamp: Date.parse('2016-09-26T00:00:00-07:00'),
      url: 'https://apps.apple.com/cn/app/douyin/id1142110895',
      mobileUrl: 'https://apps.apple.com/cn/app/douyin/id1142110895',
    });
    expect(response.data[0].desc).toMatch(/^\[摄影与录像\] .+…$/);
    expect(response.data[0]).not.toHaveProperty('hot');
  });

  it('includes paid price tag and handles single-object entry and link', async () => {
    get.mockResolvedValue({
      ...metadata,
      data: {
        feed: {
          entry: {
            'im:name': { label: 'Balatro' },
            'im:artist': { label: 'Playstack' },
            'im:image': { label: 'https://is1-ssl.mzstatic.com/balatro.png' },
            'im:price': {
              label: '$4.99',
              attributes: { amount: '4.99', currency: 'USD' },
            },
            summary: { label: 'Poker roguelike game' },
            category: { attributes: { label: 'Games' } },
            link: {
              attributes: {
                rel: 'alternate',
                href: 'https://apps.apple.com/us/app/balatro/id6502453075?uo=2&foo=1',
              },
            },
            id: {
              attributes: { 'im:id': '6502453075' },
            },
          },
        },
      },
    });

    const response = await new AppStoreSource(http).getList({
      type: 'paid',
      geo: 'us',
    });

    expect(get).toHaveBeenCalledWith(
      expect.objectContaining({
        url: 'https://itunes.apple.com/us/rss/toppaidapplications/limit=50/json',
      }),
    );
    expect(response.type).toBe('美国 · 付费榜');
    expect(response.data[0]).toMatchObject({
      id: 'US:6502453075',
      desc: '[Games · $4.99] Poker roguelike game',
      url: 'https://apps.apple.com/us/app/balatro/id6502453075?foo=1',
      cover: 'https://is1-ssl.mzstatic.com/balatro.png',
    });
  });

  it('fetches grossing chart and propagates iTunes errors without Marketing Tools fallback', async () => {
    const error = new Error('HTTP 503');
    get.mockRejectedValue(error);

    await expect(
      new AppStoreSource(http).getList({ type: 'grossing', geo: 'jp' }),
    ).rejects.toBe(error);

    expect(get).toHaveBeenCalledTimes(1);
    expect(get).toHaveBeenCalledWith(
      expect.objectContaining({
        url: 'https://itunes.apple.com/jp/rss/topgrossingapplications/limit=50/json',
      }),
    );
  });

  it.each([
    [
      { type: 'invalid', geo: '../bad' },
      'cn',
      '中国大陆 · 免费榜',
      'topfreeapplications',
    ],
    [{ geo: 'br' }, 'br', 'BR · 免费榜', 'topfreeapplications'],
  ])(
    'normalizes options=%j with safe fallbacks',
    async (options, country, expectedType, segment) => {
      get.mockResolvedValue({
        ...metadata,
        data: {
          feed: {
            entry: [
              {
                'im:name': { label: 'Sample App' },
                id: { attributes: { 'im:id': '123' } },
              },
            ],
          },
        },
      });

      const response = await new AppStoreSource(http).getList(options);

      expect(get).toHaveBeenCalledWith(
        expect.objectContaining({
          url: `https://itunes.apple.com/${country}/rss/${segment}/limit=50/json`,
        }),
      );
      expect(response.type).toBe(expectedType);
      expect(response.data[0].url).toBe(
        `https://apps.apple.com/${country}/app/id123`,
      );
    },
  );

  it('falls back to Marketing Tools RSS when iTunes fails for free/paid charts', async () => {
    get.mockRejectedValueOnce(new Error('timeout')).mockResolvedValueOnce({
      ...metadata,
      fromCache: false,
      data: {
        feed: {
          results: [
            {
              id: '6459478672',
              name: '豆包',
              artistName: 'Beijing Chuntian Zhiyun',
              artworkUrl100: 'https://is1-ssl.mzstatic.com/doubao.png',
              releaseDate: '2023-08-24',
              url: 'https://apps.apple.com/cn/app/doubao/id6459478672?uo=2',
              genres: [{ name: '效率' }, { name: '工具' }],
            },
          ],
        },
      },
    });

    const response = await new AppStoreSource(http).getList({ type: 'free' });

    expect(get).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({
        url: 'https://rss.marketingtools.apple.com/api/v2/cn/apps/top-free/50/apps.json',
      }),
    );
    expect(response).toMatchObject({
      fromCache: false,
      type: '中国大陆 · 免费榜',
      data: [
        {
          id: 'CN:6459478672',
          title: '豆包',
          author: 'Beijing Chuntian Zhiyun',
          cover: 'https://is1-ssl.mzstatic.com/doubao.png',
          desc: '效率 / 工具',
          timestamp: Date.parse('2023-08-24'),
          url: 'https://apps.apple.com/cn/app/doubao/id6459478672',
          mobileUrl: 'https://apps.apple.com/cn/app/doubao/id6459478672',
        },
      ],
    });
  });

  it('rejects empty feeds when both primary and fallback fail', async () => {
    get
      .mockResolvedValueOnce({ ...metadata, data: { feed: { entry: [] } } })
      .mockResolvedValueOnce({
        ...metadata,
        data: { feed: { results: [] } },
      });

    await expect(new AppStoreSource(http).getList({})).rejects.toThrow(
      'No valid entries in App Store Marketing Tools feed',
    );
  });

  it('rejects empty grossing feed directly from iTunes', async () => {
    get.mockResolvedValueOnce({ ...metadata, data: { feed: { entry: [] } } });

    await expect(
      new AppStoreSource(http).getList({ type: 'grossing' }),
    ).rejects.toThrow('No valid entries in App Store iTunes feed');
  });
});
