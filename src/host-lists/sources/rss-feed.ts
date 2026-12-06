import { HttpClientService } from '../../http/http.service';
import { parseRSSFeed } from '../../utils/parseRSS';
import { HotListItem } from '../interfaces/hot-list.interface';

export async function fetchRssFeed(
  httpService: HttpClientService,
  url: string,
  noCache?: boolean,
) {
  const result = await httpService.get<string>({
    url,
    noCache,
    responseType: 'text',
    headers: {
      Accept:
        'application/rss+xml, application/atom+xml, application/xml;q=0.9',
    },
  });
  const feed = await parseRSSFeed(result.data).catch(() => {
    throw new Error(
      `Invalid RSS or Atom response from ${new URL(url).hostname}`,
    );
  });
  const data: HotListItem[] = [];

  for (const entry of feed.items) {
    const title = entry.title?.trim();
    const link = entry.link?.trim();
    const parsedLink = link ? URL.parse(link) : null;
    if (
      !title ||
      !link ||
      !parsedLink ||
      !['https:', 'http:'].includes(parsedLink.protocol)
    ) {
      continue;
    }

    const timestamp = Date.parse(entry.pubDate ?? '');
    data.push({
      id: entry.guid?.trim() || entry.id?.trim() || link,
      title,
      desc: entry.content?.trim() || '',
      author: entry.author,
      timestamp: Number.isFinite(timestamp) ? timestamp : undefined,
      url: link,
      mobileUrl: link,
    });
  }

  if (data.length === 0) {
    throw new Error(`No valid entries in feed from ${new URL(url).hostname}`);
  }

  return {
    data,
    fromCache: result.fromCache,
    updateTime: result.updateTime,
    lastBuildDate: feed.lastBuildDate,
  };
}
