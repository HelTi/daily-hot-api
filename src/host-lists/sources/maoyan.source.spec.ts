import { HttpClientService } from '../../http/http.service';
import { MaoyanSource } from './maoyan.source';

describe('MaoyanSource', () => {
  const get = jest.fn();
  const http = { get } as unknown as HttpClientService;
  const metadata = {
    fromCache: true,
    updateTime: '2026-12-25T08:45:00.000Z',
  };

  beforeEach(() => {
    get.mockReset();
  });

  it('fetches comprehensive box office from dashboard-ajax by default and converts cents to yuan', async () => {
    get.mockResolvedValue({
      ...metadata,
      data: {
        movieList: {
          updateInfo: { updateTimestamp: 1798188232937 },
          list: [
            {
              movieInfo: {
                movieId: 1474442,
                movieName: '复仇者联盟5',
                releaseInfo: '上映10天',
              },
              box: 1599183785,
              boxRate: '71.9%',
              boxSplitUnit: { num: '1599.18', unit: '万' },
              showCountRate: '58.0%',
              avgSeatView: '1.3%',
              sumBoxDesc: '9.01亿',
              splitBox: 1447824812,
              splitBoxRate: '71.7%',
              splitBoxSplitUnit: { num: '1447.82', unit: '万' },
              sumSplitBoxDesc: '8.14亿',
            },
          ],
        },
      },
    });

    const response = await new MaoyanSource(http).getList({}, true);

    expect(get).toHaveBeenCalledWith({
      url: 'https://piaofang.maoyan.com/dashboard-ajax/movie',
      noCache: true,
      headers: {
        Accept: 'application/json',
        Referer: 'https://piaofang.maoyan.com/dashboard',
      },
    });
    expect(response).toMatchObject({
      ...metadata,
      type: '实时综合票房',
      params: {
        type: {
          name: '票房口径',
          type: { box: '综合票房', split: '分账票房' },
        },
      },
      data: [
        {
          id: '1474442',
          title: '复仇者联盟5',
          author: '上映10天',
          hot: 15991838,
          timestamp: 1798188232937,
          desc: '实时综合票房 1599.18万 · 票房占比 71.9% · 排片占比 58.0% · 上座率 1.3% · 累计 9.01亿',
          url: 'https://www.maoyan.com/films/1474442',
          mobileUrl: 'https://m.maoyan.com/asgard/movie/1474442',
        },
      ],
    });
    expect(Object.keys(response.params?.type?.type ?? {})[0]).toBe('box');
  });

  it('sorts by splitBox descending when type=split and caps at 50 items', async () => {
    const list = Array.from({ length: 55 }, (_, i) => ({
      movieInfo: { movieId: 1000 + i, movieName: `电影${i}` },
      box: (60 - i) * 10000,
      splitBox: (i + 1) * 100000,
      splitBoxRate: '1.0%',
      splitBoxSplitUnit: { num: `${i + 1}0`, unit: '万' },
      sumSplitBoxDesc: '1亿',
    }));
    get.mockResolvedValue({
      ...metadata,
      data: { movieList: { list } },
    });

    const response = await new MaoyanSource(http).getList({ type: 'split' });

    expect(response.type).toBe('实时分账票房');
    expect(response.data).toHaveLength(50);
    expect(response.data[0]).toMatchObject({
      id: '1054',
      title: '电影54',
      hot: 55000,
      desc: '实时分账票房 550万 · 票房占比 1.0% · 累计 1亿',
    });
    expect(response.data[1].id).toBe('1053');
  });

  it('formats box office label from integer cents when splitUnit.num is obfuscated', async () => {
    get.mockResolvedValue({
      ...metadata,
      data: {
        movieList: {
          list: [
            {
              movieInfo: { movieId: 1, movieName: '大片A' },
              box: 12345678900,
              boxSplitUnit: { num: '\ue123\ue456', unit: '亿' },
            },
            {
              movieInfo: { movieId: 2, movieName: '电影B' },
              box: 5678900,
              boxSplitUnit: { num: '\ue111', unit: '万' },
            },
            {
              movieInfo: { movieId: 3, movieName: '小片C' },
              box: 85000,
              boxSplitUnit: { num: '\ue222', unit: '元' },
            },
          ],
        },
      },
    });

    const response = await new MaoyanSource(http).getList({});

    expect(response.data.map((item) => item.desc)).toEqual([
      '实时综合票房 1.23亿',
      '实时综合票房 5.68万',
      '实时综合票房 850元',
    ]);
  });

  it.each([
    ['box', 'true', '实时综合票房'],
    ['split', 'false', '实时分账票房'],
  ])(
    'falls back to getBoxList with isSplit=%s when dashboard fails for type=%s',
    async (type, expectedIsSplit, expectedLabel) => {
      get.mockRejectedValueOnce(new Error('timeout')).mockResolvedValueOnce({
        ...metadata,
        fromCache: false,
        data: {
          boxOffice: {
            data: {
              updateInfo: { updateTimestamp: 1798188233175 },
              list: [
                {
                  movieInfo: {
                    movieId: 1474442,
                    movieName: '复仇者联盟5',
                    releaseInfo: '上映10天',
                  },
                  boxDesc: '1600.35',
                  boxRate: '71.9%',
                  showCountRate: '58.0%',
                  sumBoxDesc: '9.01亿',
                },
              ],
            },
          },
        },
      });

      const response = await new MaoyanSource(http).getList({ type });

      expect(get).toHaveBeenNthCalledWith(
        2,
        expect.objectContaining({
          url: `https://piaofang.maoyan.com/getBoxList?date=1&isSplit=${expectedIsSplit}`,
        }),
      );
      expect(response).toMatchObject({
        fromCache: false,
        type: expectedLabel,
        data: [
          {
            id: '1474442',
            title: '复仇者联盟5',
            author: '上映10天',
            hot: 16003500,
            timestamp: 1798188233175,
            desc: `${expectedLabel} 1600.35万 · 票房占比 71.9% · 排片占比 58.0% · 累计 9.01亿`,
            url: 'https://www.maoyan.com/films/1474442',
            mobileUrl: 'https://m.maoyan.com/asgard/movie/1474442',
          },
        ],
      });
    },
  );

  it('rejects empty or invalid responses when both primary and fallback fail', async () => {
    get
      .mockResolvedValueOnce({ ...metadata, data: { movieList: { list: [] } } })
      .mockResolvedValueOnce({
        ...metadata,
        data: { boxOffice: { data: { list: [] } } },
      });

    await expect(new MaoyanSource(http).getList({})).rejects.toThrow(
      'No valid entries in Maoyan box list response',
    );
  });
});
