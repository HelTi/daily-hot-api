import { HttpClientService } from '../../http/http.service';
import { QqMusicSource } from './qq-music.source';

describe('QqMusicSource', () => {
  const get = jest.fn();
  const post = jest.fn();
  const http = { get, post } as unknown as HttpClientService;
  const metadata = {
    fromCache: true,
    updateTime: '2026-12-25T08:55:00.000Z',
  };

  beforeEach(() => {
    get.mockReset();
    post.mockReset();
  });

  it('fetches hot chart by default via musicu.fcg POST, joins rank and songInfo, and omits hot for rankType=3', async () => {
    post.mockResolvedValue({
      ...metadata,
      data: {
        code: 0,
        detail: {
          code: 0,
          data: {
            data: {
              title: '热歌榜',
              updateTime: '2026-12-25',
              song: [
                {
                  rank: 1,
                  rankType: 3,
                  rankValue: '0',
                  songId: 1251167,
                  albumMid: '003J6fvc0bVJon',
                  title: '葡萄成熟时',
                  singerName: '陈奕迅',
                  cover:
                    'http://y.gtimg.cn/music/photo_new/T002R300x300M000003J6fvc0bVJon_5.jpg',
                },
              ],
            },
            songInfoList: [
              {
                id: 1251167,
                mid: '0029Zemv0kR1ur',
                title: '葡萄成熟时',
                subtitle: '经典现场',
                singer: [{ name: '陈奕迅' }, { name: '黄伟文' }],
                album: { name: 'U 87', mid: '003J6fvc0bVJon' },
                interval: 277,
                time_public: '2005-06-07',
              },
            ],
          },
        },
      },
    });

    const response = await new QqMusicSource(http).getList({}, true);

    expect(post).toHaveBeenCalledWith({
      url: 'https://u.y.qq.com/cgi-bin/musicu.fcg',
      noCache: true,
      headers: {
        Referer: 'https://y.qq.com/',
        Accept: 'application/json',
        'Content-Type': 'application/json',
      },
      data: {
        detail: {
          module: 'musicToplist.ToplistInfoServer',
          method: 'GetDetail',
          param: { topId: 26, offset: 0, num: 50 },
        },
        comm: { ct: 24, cv: 0 },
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
            popular: '流行指数榜',
          },
        },
      },
    });
    expect(Object.keys(response.params?.type?.type ?? {})[0]).toBe('hot');
    expect(response.data).toEqual([
      {
        id: '0029Zemv0kR1ur',
        title: '葡萄成熟时',
        author: '陈奕迅 / 黄伟文',
        cover:
          'https://y.gtimg.cn/music/photo_new/T002R300x300M000003J6fvc0bVJon_5.jpg',
        desc: '专辑《U 87》 · 经典现场 · 时长 4:37',
        timestamp: Date.parse('2026-12-25'),
        url: 'https://y.qq.com/n/ryqq/songDetail/0029Zemv0kR1ur',
        mobileUrl: 'https://i.y.qq.com/v8/playsong.html?songmid=0029Zemv0kR1ur',
      },
    ]);
    expect(response.data[0]).not.toHaveProperty('hot');
  });

  it.each([
    ['soaring', 62, '飙升榜', '81%'],
    ['popular', 4, '流行指数榜', '149%'],
  ])(
    'preserves surge percentage as hot on %s chart (topId=%d)',
    async (type, topId, expectedLabel, surge) => {
      post.mockResolvedValue({
        ...metadata,
        data: {
          code: 0,
          detail: {
            code: 0,
            data: {
              data: {
                song: [
                  {
                    rank: 1,
                    rankType: 6,
                    rankValue: surge,
                    songId: 8798,
                    albumMid: '003Z5p2o40ZnnR',
                  },
                ],
              },
              songInfoList: [
                {
                  id: 8798,
                  mid: '004Sktnw0KnoIF',
                  title: '圣诞结',
                  singer: [{ name: '陈奕迅' }],
                  album: { name: '七', mid: '003Z5p2o40ZnnR' },
                  interval: 282,
                },
              ],
            },
          },
        },
      });

      const response = await new QqMusicSource(http).getList({ type });

      expect(post).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            detail: expect.objectContaining({
              param: { topId, offset: 0, num: 50 },
            }),
          }),
        }),
      );
      expect(response.type).toBe(expectedLabel);
      expect(response.data[0].hot).toBe(surge);
    },
  );

  it.each([
    ['new', 27, '新歌榜'],
    ['62', 62, '飙升榜'],
    ['unknown', 26, '热歌榜'],
  ])('maps type=%s to topId=%d (%s)', async (type, topId, expectedLabel) => {
    post.mockResolvedValue({
      ...metadata,
      data: {
        code: 0,
        detail: {
          code: 0,
          data: {
            songInfoList: [{ id: 1, mid: 'm1', title: 'Track' }],
          },
        },
      },
    });

    const response = await new QqMusicSource(http).getList({ type });

    expect(post).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          detail: expect.objectContaining({
            param: { topId, offset: 0, num: 50 },
          }),
        }),
      }),
    );
    expect(response.type).toBe(expectedLabel);
  });

  it('falls back to v8 GET endpoint when musicu returns non-zero detail code', async () => {
    post.mockResolvedValueOnce({
      ...metadata,
      data: { code: 0, detail: { code: -1 } },
    });
    get.mockResolvedValueOnce({
      ...metadata,
      fromCache: false,
      data: {
        code: 0,
        date: '2026-12-25',
        songlist: [
          {
            data: {
              songid: 1251167,
              songmid: '0029Zemv0kR1ur',
              songname: '葡萄成熟时',
              albumname: 'U 87',
              albummid: '003J6fvc0bVJon',
              albumdesc: '',
              singer: [{ name: '陈奕迅' }],
              interval: 277,
            },
          },
        ],
      },
    });

    const response = await new QqMusicSource(http).getList({ type: 'hot' });

    expect(get).toHaveBeenCalledWith({
      url: 'https://c.y.qq.com/v8/fcg-bin/fcg_v8_toplist_cp.fcg?tpl=3&page=detail&topid=26&type=top&song_begin=0&song_num=50&format=json&inCharset=utf8&outCharset=utf-8',
      noCache: undefined,
      headers: {
        Referer: 'https://y.qq.com/',
        Accept: 'application/json',
      },
    });
    expect(response).toMatchObject({
      fromCache: false,
      type: '热歌榜',
      data: [
        {
          id: '0029Zemv0kR1ur',
          title: '葡萄成熟时',
          author: '陈奕迅',
          cover:
            'https://y.gtimg.cn/music/photo_new/T002R300x300M000003J6fvc0bVJon.jpg',
          desc: '专辑《U 87》 · 时长 4:37',
          timestamp: Date.parse('2026-12-25'),
          url: 'https://y.qq.com/n/ryqq/songDetail/0029Zemv0kR1ur',
          mobileUrl:
            'https://i.y.qq.com/v8/playsong.html?songmid=0029Zemv0kR1ur',
        },
      ],
    });
  });

  it('rejects when both musicu and v8 endpoints fail or return empty data', async () => {
    post.mockRejectedValueOnce(new Error('timeout'));
    get.mockResolvedValueOnce({
      ...metadata,
      data: { code: 0, songlist: [] },
    });

    await expect(new QqMusicSource(http).getList({})).rejects.toThrow(
      'No valid tracks in QQ Music v8 toplist response',
    );
  });
});
