import { Injectable, Logger } from '@nestjs/common';
import { HttpClientService } from '../../http/http.service';
import { HotSource } from '../decorators/hot-source.decorator';
import { HotListSource } from '../interfaces/hot-list-source.interface';
import {
  HotListGetListResponse,
  HotListItem,
} from '../interfaces/hot-list.interface';
import { GetListOptions } from './source.types';

type AppStoreChartType = 'free' | 'paid' | 'grossing';

const DEFAULT_CHART_TYPE: AppStoreChartType = 'free';
const DEFAULT_GEO = 'CN';
const GEO_CODE_PATTERN = /^[A-Z]{2}$/;
const DEFAULT_FETCH_LIMIT = 50;
const SUMMARY_MAX_LENGTH = 160;

const CHART_TYPE_MAP: Record<AppStoreChartType, string> = {
  free: '免费榜',
  paid: '付费榜',
  grossing: '畅销榜',
};

const ITUNES_CHART_SEGMENT: Record<AppStoreChartType, string> = {
  free: 'topfreeapplications',
  paid: 'toppaidapplications',
  grossing: 'topgrossingapplications',
};

const MARKETING_TOOLS_CHART_SEGMENT: Partial<
  Record<AppStoreChartType, string>
> = {
  free: 'top-free',
  paid: 'top-paid',
};

const GEO_MAP: Record<string, string> = {
  CN: '中国大陆',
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
};

interface ItunesLabelNode {
  label?: string;
}

interface ItunesLinkNode {
  attributes?: {
    rel?: string;
    href?: string;
  };
}

interface ItunesEntry {
  'im:name'?: ItunesLabelNode;
  'im:artist'?: ItunesLabelNode;
  'im:image'?: ItunesLabelNode[] | ItunesLabelNode;
  'im:price'?: {
    label?: string;
    attributes?: {
      amount?: string;
      currency?: string;
    };
  };
  'im:releaseDate'?: ItunesLabelNode;
  summary?: ItunesLabelNode;
  category?: {
    attributes?: {
      label?: string;
    };
  };
  link?: ItunesLinkNode[] | ItunesLinkNode;
  id?: {
    label?: string;
    attributes?: {
      'im:id'?: string;
    };
  };
}

interface ItunesFeedResponse {
  feed?: {
    entry?: ItunesEntry[] | ItunesEntry;
  };
}

interface MarketingToolsResult {
  id?: string;
  name?: string;
  artistName?: string;
  artworkUrl100?: string;
  releaseDate?: string;
  url?: string;
  genres?: Array<{ name?: string }>;
}

interface MarketingToolsFeedResponse {
  feed?: {
    results?: MarketingToolsResult[];
  };
}

function isChartType(value: string): value is AppStoreChartType {
  return value === 'free' || value === 'paid' || value === 'grossing';
}

function resolveChartType(options?: GetListOptions): AppStoreChartType {
  const raw =
    typeof options?.type === 'string' ? options.type.trim().toLowerCase() : '';
  return isChartType(raw) ? raw : DEFAULT_CHART_TYPE;
}

function resolveGeo(options?: GetListOptions): string {
  const raw =
    typeof options?.geo === 'string' ? options.geo.trim().toUpperCase() : '';
  return GEO_CODE_PATTERN.test(raw) ? raw : DEFAULT_GEO;
}

function normalizeAppUrl(raw?: string): string | undefined {
  const trimmed = raw?.trim();
  if (!trimmed) return undefined;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return undefined;
    }
    if (parsed.hostname === 'apps.apple.com') {
      parsed.searchParams.delete('uo');
    }
    return parsed.href;
  } catch {
    return undefined;
  }
}

function truncateSummary(raw?: string): string {
  const normalized = (raw ?? '').replace(/\s+/g, ' ').trim();
  if (!normalized) return '';
  if (normalized.length <= SUMMARY_MAX_LENGTH) return normalized;
  return `${normalized.slice(0, SUMMARY_MAX_LENGTH).trimEnd()}…`;
}

function toArray<T>(value?: T[] | T): T[] {
  if (Array.isArray(value)) return value;
  return value ? [value] : [];
}

function pickItunesCover(images?: ItunesLabelNode[] | ItunesLabelNode) {
  const list = toArray(images);
  for (let i = list.length - 1; i >= 0; i--) {
    const cover = normalizeAppUrl(list[i]?.label);
    if (cover) return cover;
  }
  return undefined;
}

function pickItunesUrl(
  entry: ItunesEntry,
  country: string,
  appId?: string,
): string | undefined {
  const links = toArray(entry.link);
  const alternate = links.find((item) => item?.attributes?.rel === 'alternate');
  const fromAlternate = normalizeAppUrl(alternate?.attributes?.href);
  if (fromAlternate) return fromAlternate;

  for (const link of links) {
    const candidate = normalizeAppUrl(link?.attributes?.href);
    if (candidate) return candidate;
  }

  return (
    normalizeAppUrl(entry.id?.label) ??
    (appId ? `https://apps.apple.com/${country}/app/id${appId}` : undefined)
  );
}

@Injectable()
@HotSource({
  name: 'app-store',
  title: 'App Store',
  type: '排行榜',
  link: 'https://apps.apple.com/cn/charts/iphone',
  description: 'Apple App Store 免费榜、付费榜与畅销榜',
})
export class AppStoreSource implements HotListSource {
  private readonly logger = new Logger(AppStoreSource.name);

  constructor(private readonly httpService: HttpClientService) {}

  async getList(
    options: GetListOptions = {},
    noCache?: boolean,
  ): Promise<HotListGetListResponse> {
    const chartType = resolveChartType(options);
    const geo = resolveGeo(options);
    const country = geo.toLowerCase();

    let feedResult: {
      data: HotListItem[];
      fromCache?: boolean;
      updateTime?: string;
    };

    try {
      feedResult = await this.fetchFromItunes(country, chartType, geo, noCache);
    } catch (error) {
      const marketingChart = MARKETING_TOOLS_CHART_SEGMENT[chartType];
      if (!marketingChart) {
        throw error;
      }
      const reason = error instanceof Error ? error.message : String(error);
      this.logger.warn(
        `App Store iTunes RSS failed for ${geo}/${chartType} (${reason}), falling back to Marketing Tools RSS`,
      );
      feedResult = await this.fetchFromMarketingTools(
        country,
        marketingChart,
        geo,
        noCache,
      );
    }

    return {
      ...feedResult,
      type: `${GEO_MAP[geo] ?? geo} · ${CHART_TYPE_MAP[chartType]}`,
      params: {
        type: {
          name: '榜单类型',
          type: CHART_TYPE_MAP,
        },
        geo: {
          name: '国家/地区',
          type: GEO_MAP,
        },
      },
    };
  }

  private async fetchFromItunes(
    country: string,
    chartType: AppStoreChartType,
    geo: string,
    noCache?: boolean,
  ) {
    const url = `https://itunes.apple.com/${country}/rss/${ITUNES_CHART_SEGMENT[chartType]}/limit=${DEFAULT_FETCH_LIMIT}/json`;
    const result = await this.httpService.get<ItunesFeedResponse>({
      url,
      noCache,
      headers: {
        Accept: 'application/json',
      },
    });

    const entries = toArray(result.data?.feed?.entry);
    const data: HotListItem[] = [];
    const usedIds = new Set<string>();
    const usedUrls = new Set<string>();

    entries.forEach((entry, index) => {
      const title = entry?.['im:name']?.label?.trim();
      if (!title) return;

      const appId = entry?.id?.attributes?.['im:id']?.trim() || undefined;
      const resolvedUrl = pickItunesUrl(entry, country, appId);
      if (!resolvedUrl || usedUrls.has(resolvedUrl)) return;
      usedUrls.add(resolvedUrl);

      const baseId = `${geo}:${appId || title}`;
      const id = usedIds.has(baseId) ? `${baseId}:${index}` : baseId;
      usedIds.add(id);

      const author = entry?.['im:artist']?.label?.trim() || undefined;
      const cover = pickItunesCover(entry?.['im:image']);

      const tags: string[] = [];
      const category = entry?.category?.attributes?.label?.trim();
      if (category) tags.push(category);
      const priceAmount = Number(entry?.['im:price']?.attributes?.amount);
      const priceLabel = entry?.['im:price']?.label?.trim();
      if (Number.isFinite(priceAmount) && priceAmount > 0 && priceLabel) {
        tags.push(priceLabel);
      }
      const snippet = truncateSummary(entry?.summary?.label);
      const desc =
        tags.length > 0
          ? snippet
            ? `[${tags.join(' · ')}] ${snippet}`
            : `[${tags.join(' · ')}]`
          : snippet || undefined;

      const releaseDate = entry?.['im:releaseDate']?.label?.trim();
      const parsedTimestamp = releaseDate
        ? Date.parse(releaseDate)
        : Number.NaN;
      const timestamp = Number.isFinite(parsedTimestamp)
        ? parsedTimestamp
        : undefined;

      data.push({
        id,
        title,
        ...(desc !== undefined ? { desc } : {}),
        ...(cover !== undefined ? { cover } : {}),
        ...(author !== undefined ? { author } : {}),
        ...(timestamp !== undefined ? { timestamp } : {}),
        url: resolvedUrl,
        mobileUrl: resolvedUrl,
      });
    });

    if (data.length === 0) {
      throw new Error('No valid entries in App Store iTunes feed');
    }

    return {
      data,
      fromCache: result.fromCache,
      updateTime: result.updateTime,
    };
  }

  private async fetchFromMarketingTools(
    country: string,
    marketingChart: string,
    geo: string,
    noCache?: boolean,
  ) {
    const url = `https://rss.marketingtools.apple.com/api/v2/${country}/apps/${marketingChart}/${DEFAULT_FETCH_LIMIT}/apps.json`;
    const result = await this.httpService.get<MarketingToolsFeedResponse>({
      url,
      noCache,
      headers: {
        Accept: 'application/json',
      },
    });

    const results = result.data?.feed?.results;
    if (!Array.isArray(results)) {
      throw new Error('Invalid App Store Marketing Tools response');
    }

    const data: HotListItem[] = [];
    const usedIds = new Set<string>();
    const usedUrls = new Set<string>();

    results.forEach((item, index) => {
      const title = item?.name?.trim();
      if (!title) return;

      const appId = item?.id?.trim() || undefined;
      const resolvedUrl =
        normalizeAppUrl(item?.url) ??
        (appId
          ? `https://apps.apple.com/${country}/app/id${appId}`
          : undefined);
      if (!resolvedUrl || usedUrls.has(resolvedUrl)) return;
      usedUrls.add(resolvedUrl);

      const baseId = `${geo}:${appId || title}`;
      const id = usedIds.has(baseId) ? `${baseId}:${index}` : baseId;
      usedIds.add(id);

      const author = item?.artistName?.trim() || undefined;
      const cover = normalizeAppUrl(item?.artworkUrl100);
      const genres = Array.isArray(item?.genres)
        ? item.genres
            .map((genre) => genre?.name?.trim())
            .filter((name): name is string => Boolean(name))
            .join(' / ')
        : '';
      const desc = genres || undefined;

      const releaseDate = item?.releaseDate?.trim();
      const parsedTimestamp = releaseDate
        ? Date.parse(releaseDate)
        : Number.NaN;
      const timestamp = Number.isFinite(parsedTimestamp)
        ? parsedTimestamp
        : undefined;

      data.push({
        id,
        title,
        ...(desc !== undefined ? { desc } : {}),
        ...(cover !== undefined ? { cover } : {}),
        ...(author !== undefined ? { author } : {}),
        ...(timestamp !== undefined ? { timestamp } : {}),
        url: resolvedUrl,
        mobileUrl: resolvedUrl,
      });
    });

    if (data.length === 0) {
      throw new Error('No valid entries in App Store Marketing Tools feed');
    }

    return {
      data,
      fromCache: result.fromCache,
      updateTime: result.updateTime,
    };
  }
}
