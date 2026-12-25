import { Injectable } from '@nestjs/common';
import * as cheerio from 'cheerio';
import { HttpClientService } from '../../http/http.service';
import { HotSource } from '../decorators/hot-source.decorator';
import { HotListSource } from '../interfaces/hot-list-source.interface';
import {
  HotListGetListResponse,
  HotListItem,
} from '../interfaces/hot-list.interface';
import { GetListOptions } from './source.types';

const DEFAULT_GEO = 'US';
const GEO_CODE_PATTERN = /^[A-Z]{2}$/;

const GEO_MAP: Record<string, string> = {
  US: '美国',
  HK: '中国香港',
  TW: '中国台湾',
  JP: '日本',
  KR: '韩国',
  SG: '新加坡',
  GB: '英国',
  DE: '德国',
  FR: '法国',
  CA: '加拿大',
  AU: '澳大利亚',
  IN: '印度',
};

const TRAFFIC_MULTIPLIERS: Record<string, number> = {
  '': 1,
  K: 1_000,
  M: 1_000_000,
  B: 1_000_000_000,
  万: 10_000,
  亿: 100_000_000,
};

interface NewsItemEntry {
  title: string;
  snippet: string;
  url: string;
  picture: string;
  source: string;
}

function sanitizeHttpUrl(raw?: string): string | undefined {
  const trimmed = raw?.trim();
  if (!trimmed) return undefined;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
      return parsed.href;
    }
  } catch {
    return undefined;
  }
  return undefined;
}

function parseApproxTraffic(raw?: string): number | string | undefined {
  const trimmed = raw?.trim();
  if (!trimmed) return undefined;

  const cleaned = trimmed.replaceAll(',', '').replace(/\+$/, '').trim();
  const match = /^(\d+(?:\.\d+)?)\s*([KMBkmb万亿]?)$/.exec(cleaned);
  if (!match) return trimmed;

  const num = Number(match[1]);
  const unit = match[2].toUpperCase();
  const multiplier = TRAFFIC_MULTIPLIERS[unit];
  if (!Number.isFinite(num) || multiplier === undefined) {
    return trimmed;
  }

  const value = Math.round(num * multiplier);
  return Number.isFinite(value) && value > 0 ? value : trimmed;
}

function resolveGeo(options?: GetListOptions): string {
  const rawGeo =
    typeof options?.geo === 'string' && options.geo.trim()
      ? options.geo
      : typeof options?.type === 'string'
        ? options.type
        : '';
  const normalized = rawGeo.trim().toUpperCase();
  return GEO_CODE_PATTERN.test(normalized) ? normalized : DEFAULT_GEO;
}

@Injectable()
@HotSource({
  name: 'google-trends',
  title: 'Google Trends',
  type: '热搜趋势',
  link: 'https://trends.google.com/trending',
  description: 'Google 每日搜索趋势',
})
export class GoogleTrendsSource implements HotListSource {
  constructor(private readonly httpService: HttpClientService) {}

  async getList(
    options: GetListOptions = {},
    noCache?: boolean,
  ): Promise<HotListGetListResponse> {
    const geo = resolveGeo(options);
    const url = `https://trends.google.com/trending/rss?geo=${geo}`;
    const result = await this.httpService.get<string>({
      url,
      noCache,
      responseType: 'text',
      headers: {
        Accept: 'application/rss+xml, application/xml;q=0.9, text/xml;q=0.8',
      },
    });

    if (typeof result.data !== 'string' || !result.data.trim()) {
      throw new Error('Invalid Google Trends RSS response');
    }

    const $ = cheerio.load(result.data, { xml: true });
    if ($('rss > channel').length === 0) {
      throw new Error('Invalid Google Trends RSS response');
    }

    const data: HotListItem[] = [];
    const usedIds = new Set<string>();
    const usedUrls = new Set<string>();

    $('rss > channel > item').each((index, el) => {
      const $item = $(el);
      const title = $item.children('title').first().text().trim();
      if (!title) return;

      const newsItems: NewsItemEntry[] = [];
      $item.children('ht\\:news_item').each((_, newsEl) => {
        const $news = $(newsEl);
        newsItems.push({
          title: $news.children('ht\\:news_item_title').first().text().trim(),
          snippet: $news
            .children('ht\\:news_item_snippet')
            .first()
            .text()
            .trim(),
          url: $news.children('ht\\:news_item_url').first().text().trim(),
          picture: $news
            .children('ht\\:news_item_picture')
            .first()
            .text()
            .trim(),
          source: $news.children('ht\\:news_item_source').first().text().trim(),
        });
      });

      let matchedNews: NewsItemEntry | undefined;
      let resolvedUrl: string | undefined;
      for (const entry of newsItems) {
        const candidateUrl = sanitizeHttpUrl(entry.url);
        if (candidateUrl && !usedUrls.has(candidateUrl)) {
          matchedNews = entry;
          resolvedUrl = candidateUrl;
          break;
        }
      }

      if (!resolvedUrl) {
        resolvedUrl = `https://trends.google.com/trends/explore?q=${encodeURIComponent(title)}&geo=${geo}`;
      }
      usedUrls.add(resolvedUrl);

      const primaryNews = matchedNews ?? newsItems[0];
      const baseId = `${geo}:${title}`;
      const id = usedIds.has(baseId) ? `${baseId}:${index}` : baseId;
      usedIds.add(id);

      const itemDescription = $item
        .children('description')
        .first()
        .text()
        .trim();
      const desc =
        primaryNews?.title &&
        primaryNews.snippet &&
        primaryNews.snippet !== primaryNews.title
          ? `${primaryNews.title} — ${primaryNews.snippet}`
          : primaryNews?.title || itemDescription || undefined;

      const author =
        primaryNews?.source ||
        $item.children('ht\\:picture_source').first().text().trim() ||
        undefined;

      const cover =
        sanitizeHttpUrl($item.children('ht\\:picture').first().text()) ??
        sanitizeHttpUrl(primaryNews?.picture);

      const hot = parseApproxTraffic(
        $item.children('ht\\:approx_traffic').first().text(),
      );

      const pubDate = $item.children('pubDate').first().text().trim();
      const parsedTimestamp = pubDate ? Date.parse(pubDate) : Number.NaN;
      const timestamp = Number.isFinite(parsedTimestamp)
        ? parsedTimestamp
        : undefined;

      data.push({
        id,
        title,
        ...(desc !== undefined ? { desc } : {}),
        ...(cover !== undefined ? { cover } : {}),
        ...(author !== undefined ? { author } : {}),
        ...(hot !== undefined ? { hot } : {}),
        ...(timestamp !== undefined ? { timestamp } : {}),
        url: resolvedUrl,
        mobileUrl: resolvedUrl,
      });
    });

    if (data.length === 0) {
      throw new Error('No valid entries in Google Trends RSS');
    }

    return {
      data,
      type: GEO_MAP[geo] ? `${GEO_MAP[geo]}热搜` : `${geo} 热搜`,
      fromCache: result.fromCache,
      updateTime: result.updateTime,
      params: {
        type: {
          name: '',
          type: {},
        },
        geo: {
          name: '国家/地区',
          type: GEO_MAP,
        },
      },
    };
  }
}
