import { Injectable, Logger } from '@nestjs/common';
import * as cheerio from 'cheerio';
import { HttpClientService } from '../../http/http.service';
import { HotSource } from '../decorators/hot-source.decorator';
import { HotListSource } from '../interfaces/hot-list-source.interface';
import {
  HotListGetListResponse,
  HotListItem,
} from '../interfaces/hot-list.interface';
import { GetListOptions } from './source.types';

type NeteaseMusicChartKey = 'hot' | 'soaring' | 'new' | 'original';

const DEFAULT_CHART_KEY: NeteaseMusicChartKey = 'hot';
const MAX_ITEMS = 50;

const CHART_CONFIG: Record<
  NeteaseMusicChartKey,
  { id: string; label: string }
> = {
  hot: { id: '3778678', label: '热歌榜' },
  soaring: { id: '19723756', label: '飙升榜' },
  new: { id: '3779629', label: '新歌榜' },
  original: { id: '2884035', label: '原创榜' },
};

const CHART_TYPE_MAP: Record<NeteaseMusicChartKey, string> = {
  hot: '热歌榜',
  soaring: '飙升榜',
  new: '新歌榜',
  original: '原创榜',
};

const NETEASE_HEADERS = {
  Referer: 'https://music.163.com/',
};

interface NeteaseArtist {
  name?: string;
}

interface NeteaseAlbum {
  name?: string;
  picUrl?: string;
  publishTime?: number;
}

interface NeteaseTrack {
  id?: number | string;
  name?: string;
  alias?: string[];
  artists?: NeteaseArtist[];
  ar?: NeteaseArtist[];
  album?: NeteaseAlbum;
  al?: NeteaseAlbum;
  duration?: number;
  dt?: number;
}

interface NeteasePlaylistApiResponse {
  code?: number;
  result?: {
    updateTime?: number;
    tracks?: NeteaseTrack[];
  };
}

function resolveChartKey(options?: GetListOptions): NeteaseMusicChartKey {
  const raw =
    typeof options?.type === 'string' ? options.type.trim().toLowerCase() : '';
  if (raw === 'hot' || raw === '3778678') return 'hot';
  if (raw === 'soaring' || raw === '19723756') return 'soaring';
  if (raw === 'new' || raw === '3779629') return 'new';
  if (raw === 'original' || raw === '2884035') return 'original';
  return DEFAULT_CHART_KEY;
}

function normalizeSongId(raw?: number | string): string | undefined {
  if (typeof raw === 'number' && Number.isFinite(raw) && raw > 0) {
    return String(Math.trunc(raw));
  }
  if (typeof raw === 'string') {
    const trimmed = raw.trim();
    if (/^\d+$/.test(trimmed)) return trimmed;
  }
  return undefined;
}

function normalizeCoverUrl(raw?: string): string | undefined {
  const trimmed = raw?.trim();
  if (!trimmed) return undefined;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return undefined;
    }
    if (
      parsed.protocol === 'http:' &&
      parsed.hostname.endsWith('.music.126.net')
    ) {
      parsed.protocol = 'https:';
    }
    return parsed.href;
  } catch {
    return undefined;
  }
}

function formatDuration(ms?: number): string | undefined {
  if (typeof ms !== 'number' || !Number.isFinite(ms) || ms <= 0) {
    return undefined;
  }
  const totalSeconds = Math.round(ms / 1000);
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return `${minutes}:${String(seconds).padStart(2, '0')}`;
}

function normalizeTimestamp(raw?: number): number | undefined {
  return typeof raw === 'number' && Number.isFinite(raw) && raw > 0
    ? raw
    : undefined;
}

function mapTracksToItems(
  tracks: NeteaseTrack[],
  playlistUpdateTime?: number,
): HotListItem[] {
  const data: HotListItem[] = [];
  const usedIds = new Set<string>();
  const usedUrls = new Set<string>();
  const safePlaylistTime = normalizeTimestamp(playlistUpdateTime);

  tracks.slice(0, MAX_ITEMS).forEach((track, index) => {
    const songId = normalizeSongId(track?.id);
    const title = track?.name?.trim();
    if (!songId || !title) return;

    const url = `https://music.163.com/song?id=${songId}`;
    if (usedUrls.has(url)) return;
    usedUrls.add(url);

    const id = usedIds.has(songId) ? `${songId}:${index}` : songId;
    usedIds.add(id);

    const mobileUrl = `https://y.music.163.com/m/song?id=${songId}`;
    const artists = track?.artists ?? track?.ar ?? [];
    const author =
      (Array.isArray(artists)
        ? artists
            .map((artist) => artist?.name?.trim())
            .filter((name): name is string => Boolean(name))
            .join(' / ')
        : '') || undefined;

    const album = track?.album ?? track?.al;
    const albumName = album?.name?.trim();
    const cover = normalizeCoverUrl(album?.picUrl);
    const alias = Array.isArray(track?.alias)
      ? track.alias.map((item) => item?.trim()).find(Boolean)
      : undefined;
    const duration = formatDuration(track?.duration ?? track?.dt);

    const descParts = [
      albumName ? `专辑《${albumName}》` : undefined,
      alias,
      duration ? `时长 ${duration}` : undefined,
    ].filter((part): part is string => Boolean(part));
    const desc = descParts.length > 0 ? descParts.join(' · ') : undefined;

    const timestamp =
      safePlaylistTime ?? normalizeTimestamp(album?.publishTime);

    data.push({
      id,
      title,
      ...(desc !== undefined ? { desc } : {}),
      ...(cover !== undefined ? { cover } : {}),
      ...(author !== undefined ? { author } : {}),
      ...(timestamp !== undefined ? { timestamp } : {}),
      url,
      mobileUrl,
    });
  });

  return data;
}

@Injectable()
@HotSource({
  name: 'netease-music',
  title: '网易云音乐',
  type: '热歌榜',
  link: 'https://music.163.com/discover/toplist',
  description: '网易云音乐官方排行榜（热歌榜、飙升榜、新歌榜、原创榜）',
})
export class NeteaseMusicSource implements HotListSource {
  private readonly logger = new Logger(NeteaseMusicSource.name);

  constructor(private readonly httpService: HttpClientService) {}

  async getList(
    options: GetListOptions = {},
    noCache?: boolean,
  ): Promise<HotListGetListResponse> {
    const chartKey = resolveChartKey(options);
    const chart = CHART_CONFIG[chartKey];

    let feedResult: {
      data: HotListItem[];
      fromCache?: boolean;
      updateTime?: string;
    };

    try {
      feedResult = await this.fetchFromPlaylistApi(chart.id, noCache);
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error);
      this.logger.warn(
        `NetEase Music playlist API failed for ${chartKey} (${reason}), falling back to toplist HTML`,
      );
      feedResult = await this.fetchFromToplistHtml(chart.id, noCache);
    }

    return {
      ...feedResult,
      type: chart.label,
      params: {
        type: {
          name: '榜单类型',
          type: CHART_TYPE_MAP,
        },
      },
    };
  }

  private async fetchFromPlaylistApi(chartId: string, noCache?: boolean) {
    const result = await this.httpService.get<NeteasePlaylistApiResponse>({
      url: `https://music.163.com/api/playlist/detail?id=${chartId}`,
      noCache,
      headers: {
        ...NETEASE_HEADERS,
        Accept: 'application/json',
      },
    });

    const tracks = result.data?.result?.tracks;
    if (result.data?.code !== 200 || !Array.isArray(tracks)) {
      throw new Error(
        `Invalid NetEase Music playlist API response (code=${result.data?.code ?? 'unknown'})`,
      );
    }

    const data = mapTracksToItems(tracks, result.data.result?.updateTime);
    if (data.length === 0) {
      throw new Error('No valid tracks in NetEase Music playlist API response');
    }

    return {
      data,
      fromCache: result.fromCache,
      updateTime: result.updateTime,
    };
  }

  private async fetchFromToplistHtml(chartId: string, noCache?: boolean) {
    const result = await this.httpService.get<string>({
      url: `https://music.163.com/discover/toplist?id=${chartId}`,
      noCache,
      responseType: 'text',
      headers: {
        ...NETEASE_HEADERS,
        Accept: 'text/html',
      },
    });

    if (typeof result.data !== 'string' || !result.data.trim()) {
      throw new Error('Invalid NetEase Music toplist HTML response');
    }

    const $ = cheerio.load(result.data);
    const rawJson = $('#song-list-pre-data').text().trim();
    if (!rawJson) {
      throw new Error('Invalid NetEase Music toplist HTML response');
    }

    let parsed: unknown;
    try {
      parsed = JSON.parse(rawJson);
    } catch {
      throw new Error('Invalid NetEase Music toplist HTML response');
    }

    if (!Array.isArray(parsed)) {
      throw new Error('Invalid NetEase Music toplist HTML response');
    }

    const data = mapTracksToItems(parsed as NeteaseTrack[]);
    if (data.length === 0) {
      throw new Error('No valid tracks in NetEase Music toplist HTML response');
    }

    return {
      data,
      fromCache: result.fromCache,
      updateTime: result.updateTime,
    };
  }
}
