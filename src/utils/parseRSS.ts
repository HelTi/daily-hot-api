import RSSParser from 'rss-parser';

/**
 * 提取 RSS 内容
 * @param content HTML 内容
 * @returns RSS 内容
 */
export const extractRss = (content: string): string | null => {
  // 匹配 <rss> 标签及内容
  const rssRegex = /(<rss[\s\S]*?<\/rss>)/i;
  const matches = content.match(rssRegex);
  return matches ? matches[0] : null;
};

/**
 * 解析已经下载的 RSS 或 Atom 内容
 * @param rssContent XML 内容
 * @returns 解析后的 RSS 内容
 */
export const parseRSSFeed = async (rssContent: string) => {
  const parser = new RSSParser<
    { lastBuildDate?: string },
    { id?: string; author?: string }
  >();
  const feed = await parser.parseString(rssContent);
  return {
    lastBuildDate: feed.lastBuildDate,
    items: feed.items.map((item) => ({
      title: item.title,
      link: item.link,
      pubDate: item.pubDate,
      author: item.creator ?? item.author,
      content: item.content,
      contentSnippet: item.contentSnippet,
      guid: item.guid,
      id: item.id,
      categories: item.categories,
    })),
  };
};

export const parseRSS = async (rssContent: string) =>
  (await parseRSSFeed(rssContent)).items;
