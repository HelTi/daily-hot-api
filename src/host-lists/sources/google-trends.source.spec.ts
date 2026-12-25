import { HttpClientService } from '../../http/http.service';
import { GoogleTrendsSource } from './google-trends.source';

const trendsRss = (
  items: string,
  geo = 'US',
) => `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<rss xmlns:atom="http://www.w3.org/2005/Atom" xmlns:ht="https://trends.google.com/trending/rss" version="2.0">
  <channel>
    <title>Daily Search Trends</title>
    <link>https://trends.google.com/trending/rss?geo=${geo}</link>
    ${items}
  </channel>
</rss>`;

describe('GoogleTrendsSource', () => {
  const get = jest.fn();
  const http = { get } as unknown as HttpClientService;
  const metadata = {
    fromCache: true,
    updateTime: '2026-12-25T08:00:00.000Z',
  };

  beforeEach(() => {
    get.mockReset();
  });

  it('fetches US trends by default and maps ht:news_item fields', async () => {
    get.mockResolvedValue({
      ...metadata,
      data: trendsRss(`
        <item>
          <title>meta glasses</title>
          <ht:approx_traffic>20,000+</ht:approx_traffic>
          <description/>
          <link>https://trends.google.com/trending/rss?geo=US</link>
          <pubDate>Fri, 25 Dec 2026 00:00:00 -0800</pubDate>
          <ht:picture>https://encrypted-tbn0.gstatic.com/images?q=tbn:pic1</ht:picture>
          <ht:picture_source>CNN</ht:picture_source>
          <ht:news_item>
            <ht:news_item_title>Dutch court orders Meta to stop selling smart glasses</ht:news_item_title>
            <ht:news_item_snippet>Privacy ruling issued in Netherlands</ht:news_item_snippet>
            <ht:news_item_url>https://www.cnn.com/2026/12/24/meta-glasses</ht:news_item_url>
            <ht:news_item_picture>https://encrypted-tbn0.gstatic.com/images?q=tbn:news1</ht:news_item_picture>
            <ht:news_item_source>CNN</ht:news_item_source>
          </ht:news_item>
        </item>
      `),
    });

    const response = await new GoogleTrendsSource(http).getList({}, true);

    expect(get).toHaveBeenCalledWith({
      url: 'https://trends.google.com/trending/rss?geo=US',
      noCache: true,
      responseType: 'text',
      headers: {
        Accept: 'application/rss+xml, application/xml;q=0.9, text/xml;q=0.8',
      },
    });
    expect(response).toMatchObject({
      ...metadata,
      type: '美国热搜',
      params: {
        type: { name: '', type: {} },
        geo: {
          name: '国家/地区',
          type: expect.objectContaining({ US: '美国', HK: '中国香港' }),
        },
      },
      data: [
        {
          id: 'US:meta glasses',
          title: 'meta glasses',
          desc: 'Dutch court orders Meta to stop selling smart glasses — Privacy ruling issued in Netherlands',
          cover: 'https://encrypted-tbn0.gstatic.com/images?q=tbn:pic1',
          author: 'CNN',
          hot: 20000,
          timestamp: Date.parse('Fri, 25 Dec 2026 00:00:00 -0800'),
          url: 'https://www.cnn.com/2026/12/24/meta-glasses',
          mobileUrl: 'https://www.cnn.com/2026/12/24/meta-glasses',
        },
      ],
    });
    expect(Object.keys(response.params?.geo?.type ?? {})[0]).toBe('US');
  });

  it('parses approx_traffic tiers and preserves unknown non-empty strings', async () => {
    get.mockResolvedValue({
      ...metadata,
      data: trendsRss(`
        <item><title>t1</title><ht:approx_traffic>500+</ht:approx_traffic></item>
        <item><title>t2</title><ht:approx_traffic>20,000+</ht:approx_traffic></item>
        <item><title>t3</title><ht:approx_traffic>2M+</ht:approx_traffic></item>
        <item><title>t4</title><ht:approx_traffic>100K+</ht:approx_traffic></item>
        <item><title>t5</title><ht:approx_traffic>rising</ht:approx_traffic></item>
        <item><title>t6</title><ht:approx_traffic/></item>
      `),
    });

    const response = await new GoogleTrendsSource(http).getList({});

    expect(response.data.map((item) => item.hot)).toEqual([
      500,
      20000,
      2000000,
      100000,
      'rising',
      undefined,
    ]);
    expect(response.data[5]).not.toHaveProperty('hot');
  });

  it('ignores identical item links and deduplicates news URLs with explore fallback', async () => {
    get.mockResolvedValue({
      ...metadata,
      data: trendsRss(`
        <item>
          <title>topic A</title>
          <link>https://trends.google.com/trending/rss?geo=US</link>
        </item>
        <item>
          <title>topic B</title>
          <link>https://trends.google.com/trending/rss?geo=US</link>
          <ht:news_item>
            <ht:news_item_title>Unsafe link</ht:news_item_title>
            <ht:news_item_url>javascript:void(0)</ht:news_item_url>
            <ht:news_item_source>BadSource</ht:news_item_source>
          </ht:news_item>
        </item>
        <item>
          <title>topic C</title>
          <ht:news_item>
            <ht:news_item_title>Shared story</ht:news_item_title>
            <ht:news_item_url>https://news.example.com/shared</ht:news_item_url>
            <ht:news_item_source>News</ht:news_item_source>
          </ht:news_item>
        </item>
        <item>
          <title>topic D</title>
          <ht:news_item>
            <ht:news_item_title>Shared story duplicate</ht:news_item_title>
            <ht:news_item_url>https://news.example.com/shared</ht:news_item_url>
            <ht:news_item_source>News</ht:news_item_source>
          </ht:news_item>
        </item>
      `),
    });

    const response = await new GoogleTrendsSource(http).getList({});

    expect(response.data.map((item) => item.url)).toEqual([
      'https://trends.google.com/trends/explore?q=topic%20A&geo=US',
      'https://trends.google.com/trends/explore?q=topic%20B&geo=US',
      'https://news.example.com/shared',
      'https://trends.google.com/trends/explore?q=topic%20D&geo=US',
    ]);
    expect(new Set(response.data.map((item) => item.url)).size).toBe(4);
  });

  it.each([
    [{ geo: 'jp' }, 'JP', '日本热搜'],
    [{ type: 'hk' }, 'HK', '中国香港热搜'],
    [{ geo: 'br' }, 'BR', 'BR 热搜'],
    [{ geo: '../evil' }, 'US', '美国热搜'],
    [{ geo: 'USA' }, 'US', '美国热搜'],
    [{ geo: '12' }, 'US', '美国热搜'],
  ])(
    'normalizes geo for options=%j',
    async (options, expectedGeo, expectedType) => {
      get.mockResolvedValue({
        ...metadata,
        data: trendsRss(`<item><title>query</title></item>`, expectedGeo),
      });

      const response = await new GoogleTrendsSource(http).getList(options);

      expect(get).toHaveBeenCalledWith(
        expect.objectContaining({
          url: `https://trends.google.com/trending/rss?geo=${expectedGeo}`,
        }),
      );
      expect(response.type).toBe(expectedType);
      expect(response.data[0].id).toBe(`${expectedGeo}:query`);
    },
  );

  it.each([
    [
      '<html><title>Blocked</title></html>',
      'Invalid Google Trends RSS response',
    ],
    ['', 'Invalid Google Trends RSS response'],
    [trendsRss(''), 'No valid entries in Google Trends RSS'],
  ])('rejects unusable upstream payload (%#)', async (data, message) => {
    get.mockResolvedValue({ ...metadata, data });

    await expect(new GoogleTrendsSource(http).getList({})).rejects.toThrow(
      message,
    );
  });
});
