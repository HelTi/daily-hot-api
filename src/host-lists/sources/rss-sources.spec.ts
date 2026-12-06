import { HttpClientService, HttpRequestError } from '../../http/http.service';
import { LinuxdoSource } from './linuxdo.source';
import { NodeseekSource } from './nodeseek.source';
import { NyTimesSource } from './nytimes.source';
import { ProductHuntSource } from './producthunt.source';

const rssFeed = (items: string) => `<?xml version="1.0"?>
  <rss version="2.0" xmlns:dc="http://purl.org/dc/elements/1.1/">
    <channel><title>Feed</title>${items}</channel>
  </rss>`;

describe('RSS-backed hot list sources', () => {
  const get = jest.fn();
  const http = { get } as unknown as HttpClientService;
  const metadata = {
    fromCache: true,
    updateTime: '2026-07-01T01:00:00.000Z',
  };

  beforeEach(() => {
    get.mockReset();
  });

  it('keeps NodeSeek GUIDs and skips entries without an HTTP article link', async () => {
    get.mockResolvedValue({
      ...metadata,
      data: rssFeed(`
        <item><title>社区帖子</title><guid>42</guid>
          <link>https://www.nodeseek.com/post-42-1</link>
          <dc:creator>作者</dc:creator><description>摘要</description>
          <pubDate>Wed, 01 Jul 2026 08:12:00 +0800</pubDate>
        </item>
        <item><title>Invalid link</title><link>javascript:void(0)</link></item>
        <item><title>No link</title></item>`),
    });

    const response = await new NodeseekSource(http).getList({}, true);

    expect(get).toHaveBeenCalledWith(
      expect.objectContaining({
        url: 'https://rss.nodeseek.com/',
        responseType: 'text',
        noCache: true,
      }),
    );
    expect(response).toMatchObject({
      ...metadata,
      type: '最新',
      data: [
        {
          id: '42',
          title: '社区帖子',
          desc: '摘要',
          author: '作者',
          url: 'https://www.nodeseek.com/post-42-1',
          timestamp: Date.UTC(2026, 6, 1, 0, 12),
        },
      ],
    });
  });

  it.each([
    [undefined, 'https://cn.nytimes.com/rss/', '中文网'],
    ['china', 'https://cn.nytimes.com/rss/', '中文网'],
    [
      'global',
      'https://rss.nytimes.com/services/xml/rss/nyt/World.xml',
      '全球版',
    ],
  ])('uses the New York Times edition for area=%s', async (area, url, type) => {
    get.mockResolvedValue({
      ...metadata,
      data: rssFeed(
        `<item><title>Story</title><link>${url}story</link></item>`,
      ),
    });

    const response = await new NyTimesSource(http).getList({ area }, false);

    expect(get).toHaveBeenCalledWith(
      expect.objectContaining({ url, noCache: false }),
    );
    expect(response).toMatchObject({
      ...metadata,
      type,
      params: { area: { type: { china: '中文网', global: '全球版' } } },
      data: [{ id: `${url}story`, url: `${url}story` }],
    });
  });

  it('maps Product Hunt Atom IDs, taglines and publication timestamps', async () => {
    get.mockResolvedValue({
      ...metadata,
      data: `<feed xmlns="http://www.w3.org/2005/Atom"><title>Product Hunt</title>
        <entry><id>tag:www.producthunt.com,2005:Post/123</id>
          <title>New product</title>
          <link rel="alternate" href="https://www.producthunt.com/products/example" />
          <published>2026-06-30T17:01:00-07:00</published>
          <updated>2026-07-01T09:00:00Z</updated>
          <author><name>Maker</name></author>
          <content type="html">&lt;p&gt;Short tagline&lt;/p&gt;&lt;p&gt;Discussion&lt;/p&gt;</content>
        </entry></feed>`,
    });

    const response = await new ProductHuntSource(http).getList({});

    expect(get).toHaveBeenCalledWith(
      expect.objectContaining({ url: 'https://www.producthunt.com/feed' }),
    );
    expect(response).toMatchObject({
      ...metadata,
      data: [
        {
          id: '123',
          title: 'New product',
          desc: 'Short tagline',
          author: 'Maker',
          timestamp: Date.UTC(2026, 6, 1, 0, 1),
          url: 'https://www.producthunt.com/products/example',
        },
      ],
    });
    expect(response.data[0]).not.toHaveProperty('hot');
  });

  it.each([
    ['<html><title>Service unavailable</title></html>', 'Invalid RSS or Atom'],
    [rssFeed(''), 'No valid entries'],
  ])(
    'reports an unusable upstream feed as a failure',
    async (data, message) => {
      get.mockResolvedValue({ ...metadata, data });

      await expect(new NodeseekSource(http).getList({})).rejects.toThrow(
        message,
      );
    },
  );

  it('keeps weekly JSON rankings and views when available on Linux.do', async () => {
    get.mockResolvedValue({
      ...metadata,
      data: {
        topic_list: { topics: [{ id: 42, title: 'Hot topic', views: 9 }] },
      },
    });

    const response = await new LinuxdoSource(http).getList({});

    expect(get).toHaveBeenCalledTimes(1);
    expect(response).toMatchObject({
      ...metadata,
      data: [{ id: 42, url: 'https://linux.do/t/42', hot: 9 }],
    });
  });

  it.each([
    new HttpRequestError('HTTP 403', 'https://linux.do', 403),
    '<html>Service unavailable</html>',
  ])(
    'uses the Linux.do weekly feed when the JSON endpoint fails',
    async (failure) => {
      if (failure instanceof Error) get.mockRejectedValueOnce(failure);
      else get.mockResolvedValueOnce({ ...metadata, data: failure });
      get.mockResolvedValueOnce({
        ...metadata,
        data: rssFeed(`<item><title>Hot topic</title>
        <guid>linux.do-topic-42</guid><link>https://linux.do/t/hot-topic/42</link>
      </item>`),
      });

      const response = await new LinuxdoSource(http).getList({}, true);

      expect(get).toHaveBeenNthCalledWith(
        2,
        expect.objectContaining({
          url: 'https://linux.do/top.rss?period=weekly',
          noCache: true,
        }),
      );
      expect(response).toMatchObject({
        ...metadata,
        data: [{ id: 42, url: 'https://linux.do/t/42' }],
      });
      expect(response.data[0]).not.toHaveProperty('hot');
    },
  );

  it('propagates a Linux.do rate limit without requesting the feed', async () => {
    const error = new HttpRequestError('HTTP 429', 'https://linux.do', 429);
    get.mockRejectedValue(error);

    await expect(new LinuxdoSource(http).getList({})).rejects.toBe(error);
    expect(get).toHaveBeenCalledTimes(1);
  });

  it('labels the Linux.do community feed and uses its build date after both weekly endpoints fail', async () => {
    const error = new HttpRequestError('HTTP 403', 'https://linux.do', 403);
    get.mockRejectedValueOnce(error).mockRejectedValueOnce(error);
    get.mockResolvedValueOnce({
      ...metadata,
      data: rssFeed(`
        <lastBuildDate>Wed, 01 Jul 2026 08:01:00 +0800</lastBuildDate>
        <item><title>Hot topic</title><link>https://linux.do/t/slug/42</link>
          <description><![CDATA[<p>Summary</p>]]></description>
        </item>
        <item><title>External link</title><link>https://example.com/t/43</link></item>`),
    });

    const response = await new LinuxdoSource(http).getList({}, true);

    expect(get).toHaveBeenNthCalledWith(
      3,
      expect.objectContaining({
        url: 'https://linuxdorss.longpink.com/top.xml',
        noCache: true,
      }),
    );
    expect(response).toMatchObject({
      type: '热门话题（社区镜像）',
      fromCache: metadata.fromCache,
      updateTime: '2026-07-01T00:01:00.000Z',
      data: [{ id: 42, url: 'https://linux.do/t/42', desc: 'Summary' }],
    });
  });
});
