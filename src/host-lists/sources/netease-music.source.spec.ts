import { HttpClientService } from '../../http/http.service';
import { NeteaseMusicSource } from './netease-music.source';

describe('NeteaseMusicSource', () => {
  const get = jest.fn();
  const http = { get } as unknown as HttpClientService;
  const metadata = {
    fromCache: true,
    updateTime: '2026-12-25T08:50:00.000Z',
  };

  beforeEach(() => {
    get.mockReset();
  });

  it('fetches hot chart by default, upgrades cover URL to HTTPS, omits hot, and caps at 50 items', async () => {
    const tracks = Array.from({ length: 55 }, (_, i) => ({
      id: 10000 + i,
      name: `歌曲${i}`,
      alias: i === 0 ? ['影视主题曲'] : [],
      artists:
        i === 0 ? [{ name: '周笔畅' }, { name: '范晓萱' }] : [{ name: '歌手' }],
      album: {
        name: `专辑${i}`,
        picUrl: 'http://p2.music.126.net/cover.jpg',
        publishTime: 1700000000000,
      },
      duration: 208888,
    }));
    get.mockResolvedValue({
      ...metadata,
      data: {
        code: 200,
        result: {
          updateTime: 1798158155165,
          tracks,
        },
      },
    });

    const response = await new NeteaseMusicSource(http).getList({}, true);

    expect(get).toHaveBeenCalledWith({
      url: 'https://music.163.com/api/playlist/detail?id=3778678',
      noCache: true,
      headers: {
        Referer: 'https://music.163.com/',
        Accept: 'application/json',
      },
    });
    expect(response).toMatchObject({
      ...metadata,
      type: '热歌榜',
      params: {
        type: {
          name: '榜单类型',
          type: {
            hot: '热歌榜',
            soaring: '飙升榜',
            new: '新歌榜',
            original: '原创榜',
          },
        },
      },
    });
    expect(Object.keys(response.params?.type?.type ?? {})[0]).toBe('hot');
    expect(response.data).toHaveLength(50);
    expect(response.data[0]).toEqual({
      id: '10000',
      title: '歌曲0',
      author: '周笔畅 / 范晓萱',
      cover: 'https://p2.music.126.net/cover.jpg',
      desc: '专辑《专辑0》 · 影视主题曲 · 时长 3:29',
      timestamp: 1798158155165,
      url: 'https://music.163.com/song?id=10000',
      mobileUrl: 'https://y.music.163.com/m/song?id=10000',
    });
    expect(response.data[0]).not.toHaveProperty('hot');
  });

  it.each([
    ['soaring', '19723756', '飙升榜'],
    ['new', '3779629', '新歌榜'],
    ['original', '2884035', '原创榜'],
    ['19723756', '19723756', '飙升榜'],
    ['unknown', '3778678', '热歌榜'],
  ])(
    'maps type=%s to playlist id=%s (%s)',
    async (type, expectedId, expectedLabel) => {
      get.mockResolvedValue({
        ...metadata,
        data: {
          code: 200,
          result: {
            tracks: [{ id: 1, name: 'Track' }],
          },
        },
      });

      const response = await new NeteaseMusicSource(http).getList({ type });

      expect(get).toHaveBeenCalledWith(
        expect.objectContaining({
          url: `https://music.163.com/api/playlist/detail?id=${expectedId}`,
        }),
      );
      expect(response.type).toBe(expectedLabel);
    },
  );

  it('falls back to discover/toplist HTML textarea when playlist API returns non-200 code', async () => {
    const html = `<html><body><textarea id="song-list-pre-data">${JSON.stringify(
      [
        {
          id: 2163210456,
          name: '两 难',
          artists: [{ name: '加木' }],
          album: {
            name: '两 难',
            picUrl: 'http://p1.music.126.net/pic.jpg',
            publishTime: 1723824000000,
          },
          duration: 170000,
        },
      ],
    )}</textarea></body></html>`;

    get
      .mockResolvedValueOnce({
        ...metadata,
        data: { code: -460 },
      })
      .mockResolvedValueOnce({
        ...metadata,
        fromCache: false,
        data: html,
      });

    const response = await new NeteaseMusicSource(http).getList({});

    expect(get).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({
        url: 'https://music.163.com/discover/toplist?id=3778678',
        responseType: 'text',
      }),
    );
    expect(response).toMatchObject({
      fromCache: false,
      type: '热歌榜',
      data: [
        {
          id: '2163210456',
          title: '两 难',
          author: '加木',
          cover: 'https://p1.music.126.net/pic.jpg',
          desc: '专辑《两 难》 · 时长 2:50',
          timestamp: 1723824000000,
          url: 'https://music.163.com/song?id=2163210456',
          mobileUrl: 'https://y.music.163.com/m/song?id=2163210456',
        },
      ],
    });
  });

  it('rejects when both API and HTML fallback are unusable', async () => {
    get
      .mockRejectedValueOnce(new Error('network error'))
      .mockResolvedValueOnce({
        ...metadata,
        data: '<html><body>No data</body></html>',
      });

    await expect(new NeteaseMusicSource(http).getList({})).rejects.toThrow(
      'Invalid NetEase Music toplist HTML response',
    );
  });
});
