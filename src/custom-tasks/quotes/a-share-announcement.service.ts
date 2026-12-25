import { Injectable, Logger, Optional } from '@nestjs/common';
import { CacheData, CacheService } from '../../cache/cache.service';
import { HttpClientService } from '../../http/http.service';
import type { CustomTaskPortfolioAnnouncement } from '../custom-tasks.types';
import type { NormalizedAShareSymbol } from './a-share-symbol';

const EASTMONEY_ANNOUNCEMENT_URL =
  'https://np-anotice-stock.eastmoney.com/api/security/ann/get';
const ANNOUNCEMENT_TIMEOUT_MS = 8_000;
const ANNOUNCEMENT_CACHE_TTL_SECONDS = 900;
const ANNOUNCEMENT_CACHE_PREFIX = 'custom-tasks:announcements:v1:';

interface EastmoneyAnnouncementRawItem {
  title?: string;
  notice_date?: string;
  art_code?: string;
  codes?: Array<{
    stock_code?: string;
    short_name?: string;
  }>;
  columns?: Array<{
    column_name?: string;
  }>;
}

interface EastmoneyAnnouncementResponse {
  data?: {
    list?: EastmoneyAnnouncementRawItem[];
  };
}

function normalizeDatePrefix(raw: string | undefined): string {
  const match = raw?.trim().match(/^(\d{4}-\d{2}-\d{2})/);
  return match ? match[1] : '';
}

function subtractDaysYmd(ymd: string, days: number): string {
  const match = ymd.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!match) return ymd;
  const date = new Date(
    Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])),
  );
  date.setUTCDate(date.getUTCDate() - Math.max(0, days));
  return date.toISOString().slice(0, 10);
}

@Injectable()
export class AShareAnnouncementService {
  private readonly logger = new Logger(AShareAnnouncementService.name);

  constructor(
    private readonly httpService: HttpClientService,
    @Optional() private readonly cacheService?: CacheService,
  ) {}

  async fetchRecentAnnouncements(
    holdings: readonly NormalizedAShareSymbol[],
    todayYmd: string,
    options: {
      lookbackDays?: number;
      maxTotal?: number;
      maxPerStock?: number;
    } = {},
  ): Promise<CustomTaskPortfolioAnnouncement[]> {
    const stockList = holdings.filter(
      (item, idx, arr) => arr.findIndex((x) => x.code === item.code) === idx,
    );
    if (stockList.length === 0) return [];

    const lookbackDays = options.lookbackDays ?? 2;
    const maxTotal = options.maxTotal ?? 20;
    const maxPerStock = options.maxPerStock ?? 3;
    const cutoffYmd = subtractDaysYmd(todayYmd, Math.max(0, lookbackDays - 1));
    const codes = stockList.map((item) => item.code).sort();
    const symbolByCode = new Map(stockList.map((item) => [item.code, item]));
    const cacheKey = `${ANNOUNCEMENT_CACHE_PREFIX}${todayYmd}:${lookbackDays}:${codes.join(',')}`;

    if (this.cacheService) {
      try {
        const cached =
          await this.cacheService.get<
            CacheData<CustomTaskPortfolioAnnouncement[]>
          >(cacheKey);
        if (Array.isArray(cached?.data)) {
          return cached.data.slice(0, maxTotal);
        }
      } catch (error) {
        this.logger.warn(
          `读取公告缓存失败：${
            error instanceof Error ? error.message : String(error)
          }`,
        );
      }
    }

    const url = new URL(EASTMONEY_ANNOUNCEMENT_URL);
    url.searchParams.set('ann_type', 'A');
    url.searchParams.set('client_source', 'web');
    url.searchParams.set('f_node', '0');
    url.searchParams.set('s_node', '0');
    url.searchParams.set('page_index', '1');
    url.searchParams.set('page_size', String(Math.min(50, maxTotal * 2)));
    url.searchParams.set('stock_list', codes.join(','));

    try {
      const response =
        await this.httpService.get<EastmoneyAnnouncementResponse>({
          url: url.toString(),
          noCache: true,
          ttl: 1,
          timeout: ANNOUNCEMENT_TIMEOUT_MS,
          retries: 1,
          headers: {
            Referer: 'https://data.eastmoney.com/',
          },
        });

      const rawList = response.data?.data?.list ?? [];
      const results: CustomTaskPortfolioAnnouncement[] = [];
      const perStockCount = new Map<string, number>();
      const seenKeys = new Set<string>();

      for (const item of rawList) {
        const title = item.title?.trim() ?? '';
        const publishedAt = normalizeDatePrefix(item.notice_date);
        const firstCode = item.codes?.[0];
        const code = firstCode?.stock_code?.trim() ?? '';
        if (!title || !code) continue;
        if (publishedAt && publishedAt < cutoffYmd) continue;

        const target = symbolByCode.get(code);
        if (!target) continue;

        const count = perStockCount.get(code) ?? 0;
        if (count >= maxPerStock) continue;

        const artCode = item.art_code?.trim() ?? '';
        const dedupeKey = artCode || `${code}:${title}:${publishedAt}`;
        if (seenKeys.has(dedupeKey)) continue;
        seenKeys.add(dedupeKey);

        const category = item.columns?.[0]?.column_name?.trim() || undefined;
        const announcementUrl = artCode
          ? `https://data.eastmoney.com/notices/detail/${encodeURIComponent(code)}/${encodeURIComponent(artCode)}.html`
          : undefined;

        results.push({
          symbol: target.symbol,
          code: target.code,
          stockName: firstCode?.short_name?.trim() || target.symbol,
          title,
          publishedAt: publishedAt || todayYmd,
          ...(category ? { category } : {}),
          ...(announcementUrl ? { url: announcementUrl } : {}),
          source: 'eastmoney',
        });
        perStockCount.set(code, count + 1);
        if (results.length >= maxTotal) break;
      }

      if (this.cacheService) {
        try {
          await this.cacheService.set(
            cacheKey,
            { data: results, updateTime: new Date().toISOString() },
            ANNOUNCEMENT_CACHE_TTL_SECONDS,
          );
        } catch (cacheError) {
          this.logger.warn(
            `写入公告缓存失败：${
              cacheError instanceof Error
                ? cacheError.message
                : String(cacheError)
            }`,
          );
        }
      }

      return results;
    } catch (error) {
      this.logger.warn(
        `直采东方财富个股公告失败，跳过公告注入：${
          error instanceof Error ? error.message : String(error)
        }`,
      );
      return [];
    }
  }
}
