import { Injectable, Logger } from '@nestjs/common';
import { HttpClientService } from '../../http/http.service';
import { HotSource } from '../decorators/hot-source.decorator';
import { HotListSource } from '../interfaces/hot-list-source.interface';
import {
  HotListGetListResponse,
  HotListItem,
} from '../interfaces/hot-list.interface';
import { GetListOptions } from './source.types';

type QqMusicChartKey = 'hot' | 'soaring' | 'new' | 'popular';

const DEFAULT_CHART_KEY: QqMusicChartKey = 'hot';
const MAX_ITEMS = 50;

const CHART_CONFIG: Record<QqMusicChartKey, { id: number; label: string }> = {
  hot: { id: 26, label: '热歌榜' },
  soaring: { id: 62, label: '飙升榜' },
  new: { id: 27, label: '新歌榜' },
  popular: { id: 4, label: '流行指数榜' },
};

const CHART_TYPE_MAP: Record<QqMusicChartKey, string> = {
  hot: '热歌榜',
  soaring: '飙升榜',
  new: '新歌榜',
  popular: '流行指数榜',
};

const QQ_MUSIC_HEADERS = {
  Referer: 'https://y.qq.com/',
  Accept: 'application/json',
};

interface QqSinger {
  name?: string;
}

interface QqMusicuRankItem {
  rank?: number;
  rankType?: number;
  rankValue?: string;
  songId?: number;
  albumMid?: string;
  title?: string;
  singerName?: string;
  cover?: string;
}

interface QqMusicuSongInfo {
  id?: number;
  mid?: string;
  name?: string;
  title?: string;
  subtitle?: string;
  singer?: QqSinger[];
  album?: {
    name?: string;
    mid?: string;
  };
  interval?: number;
  time_public?: string;
}

interface QqMusicuResponse {
  code?: number;
  detail?: {
    code?: number;
    data?: {
      data?: {
        title?: string;
        updateTime?: string;
        song?: QqMusicuRankItem[];
      };
      songInfoList?: QqMusicuSongInfo[];
    };
  };
}

interface QqV8SongData {
  songid?: number;
  songmid?: string;
  songname?: string;
  albumname?: string;
  albummid?: string;
  albumdesc?: string;
  singer?: QqSinger[];
  interval?: number;
}

interface QqV8Response {
  code?: number;
  date?: string;
  update_time?: string;
  songlist?: Array<{
    data?: QqV8SongData;
  }>;
}

function resolveChartKey(options?: GetListOptions): QqMusicChartKey {
  const raw =
    typeof options?.type === 'string' ? options.type.trim().toLowerCase() : '';
  if (raw === 'hot' || raw === '26') return 'hot';
  if (raw === 'soaring' || raw === '62') return 'soaring';
  if (raw === 'new' || raw === '27') return 'new';
  if (raw === 'popular' || raw === '4') return 'popular';
  return DEFAULT_CHART_KEY;
}

function normalizeCoverUrl(raw?: string): string | undefined {
  const trimmed = raw?.trim();
  if (!trimmed) return undefined;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return undefined;
    }
    if (parsed.protocol === 'http:' && parsed.hostname === 'y.gtimg.cn') {
      parsed.protocol = 'https:';
    }
    return parsed.href;
  } catch {
    return undefined;
  }
}

function albumCoverFromMid(albumMid?: string): string | undefined {
  const trimmed = albumMid?.trim();
  if (!trimmed) return undefined;
  return `https://y.gtimg.cn/music/photo_new/T002R300x300M000${encodeURIComponent(trimmed)}.jpg`;
}

function formatIntervalSeconds(seconds?: number): string | undefined {
  if (
    typeof seconds !== 'number' ||
    !Number.isFinite(seconds) ||
    seconds <= 0
  ) {
    return undefined;
  }
  const totalSeconds = Math.round(seconds);
  const minutes = Math.floor(totalSeconds / 60);
  const secs = totalSeconds % 60;
  return `${minutes}:${String(secs).padStart(2, '0')}`;
}

function parseDateTimestamp(
  ...values: Array<string | undefined>
): number | undefined {
  for (const raw of values) {
    const trimmed = raw?.trim();
    if (!trimmed) continue;
    const ts = Date.parse(trimmed);
    if (Number.isFinite(ts)) return ts;
  }
  return undefined;
}

function buildSongUrls(
  songMid?: string,
  songId?: string,
): { url: string; mobileUrl: string } | undefined {
  if (songMid) {
    const encoded = encodeURIComponent(songMid);
    return {
      url: `https://y.qq.com/n/ryqq/songDetail/${encoded}`,
      mobileUrl: `https://i.y.qq.com/v8/playsong.html?songmid=${encoded}`,
    };
  }
  if (songId) {
    const encoded = encodeURIComponent(songId);
    return {
      url: `https://y.qq.com/n/ryqq/songDetail/${encoded}`,
      mobileUrl: `https://i.y.qq.com/v8/playsong.html?songid=${encoded}`,
    };
  }
  return undefined;
}

function joinSingers(singers?: QqSinger[]): string | undefined {
  if (!Array.isArray(singers)) return undefined;
  const names = singers
    .map((singer) => singer?.name?.trim())
    .filter((name): name is string => Boolean(name));
  return names.length > 0 ? names.join(' / ') : undefined;
}

@Injectable()
@HotSource({
  name: 'qq-music',
  title: 'QQ 音乐',
  type: '热歌榜',
  link: 'https://y.qq.com/n/ryqq/toplist/26',
  description: 'QQ 音乐巅峰榜（热歌榜、飙升榜、新歌榜、流行指数榜）',
})
export class QqMusicSource implements HotListSource {
  private readonly logger = new Logger(QqMusicSource.name);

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
      feedResult = await this.fetchFromMusicu(chart.id, noCache);
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error);
      this.logger.warn(
        `QQ Music musicu API failed for ${chartKey} (${reason}), falling back to v8 toplist`,
      );
      feedResult = await this.fetchFromToplistV8(chart.id, noCache);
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

  private async fetchFromMusicu(topId: number, noCache?: boolean) {
    const result = await this.httpService.post<QqMusicuResponse>({
      url: 'https://u.y.qq.com/cgi-bin/musicu.fcg',
      noCache,
      headers: {
        ...QQ_MUSIC_HEADERS,
        'Content-Type': 'application/json',
      },
      data: {
        detail: {
          module: 'musicToplist.ToplistInfoServer',
          method: 'GetDetail',
          param: { topId, offset: 0, num: MAX_ITEMS },
        },
        comm: { ct: 24, cv: 0 },
      },
    });

    const detailData = result.data?.detail?.data;
    if (
      result.data?.code !== 0 ||
      result.data?.detail?.code !== 0 ||
      !detailData
    ) {
      throw new Error(
        `Invalid QQ Music musicu response (code=${result.data?.code ?? 'unknown'}, detailCode=${result.data?.detail?.code ?? 'unknown'})`,
      );
    }

    const songInfoList = Array.isArray(detailData.songInfoList)
      ? detailData.songInfoList
      : [];
    const infoById = new Map<number, QqMusicuSongInfo>();
    for (const info of songInfoList) {
      if (typeof info?.id === 'number' && Number.isFinite(info.id)) {
        infoById.set(info.id, info);
      }
    }

    const rankList =
      Array.isArray(detailData.data?.song) && detailData.data.song.length > 0
        ? detailData.data.song
        : [];
    const entries: Array<{
      rankItem?: QqMusicuRankItem;
      songInfo?: QqMusicuSongInfo;
    }> =
      rankList.length > 0
        ? rankList.slice(0, MAX_ITEMS).map((rankItem) => ({
            rankItem,
            songInfo:
              typeof rankItem?.songId === 'number'
                ? infoById.get(rankItem.songId)
                : undefined,
          }))
        : songInfoList.slice(0, MAX_ITEMS).map((songInfo) => ({ songInfo }));

    const chartUpdateTime = detailData.data?.updateTime;
    const data: HotListItem[] = [];
    const usedIds = new Set<string>();
    const usedUrls = new Set<string>();

    entries.forEach(({ rankItem, songInfo }, index) => {
      const numericId = songInfo?.id ?? rankItem?.songId;
      const songId =
        typeof numericId === 'number' &&
        Number.isFinite(numericId) &&
        numericId > 0
          ? String(Math.trunc(numericId))
          : undefined;
      const songMid = songInfo?.mid?.trim() || undefined;
      const title =
        songInfo?.title?.trim() ||
        songInfo?.name?.trim() ||
        rankItem?.title?.trim();
      const urls = buildSongUrls(songMid, songId);
      if (!title || !urls || usedUrls.has(urls.url)) return;
      usedUrls.add(urls.url);

      const baseId = songMid ?? songId ?? title;
      const id = usedIds.has(baseId) ? `${baseId}:${index}` : baseId;
      usedIds.add(id);

      const author =
        joinSingers(songInfo?.singer) ??
        (rankItem?.singerName?.trim() || undefined);
      const cover =
        normalizeCoverUrl(rankItem?.cover) ??
        albumCoverFromMid(songInfo?.album?.mid ?? rankItem?.albumMid);

      const albumName = songInfo?.album?.name?.trim();
      const subtitle = songInfo?.subtitle?.trim();
      const duration = formatIntervalSeconds(songInfo?.interval);
      const descParts = [
        albumName ? `专辑《${albumName}》` : undefined,
        subtitle,
        duration ? `时长 ${duration}` : undefined,
      ].filter((part): part is string => Boolean(part));
      const desc = descParts.length > 0 ? descParts.join(' · ') : undefined;

      const hot =
        rankItem?.rankType === 6 && rankItem.rankValue?.trim()
          ? rankItem.rankValue.trim()
          : undefined;
      const timestamp = parseDateTimestamp(
        chartUpdateTime,
        songInfo?.time_public,
      );

      data.push({
        id,
        title,
        ...(desc !== undefined ? { desc } : {}),
        ...(cover !== undefined ? { cover } : {}),
        ...(author !== undefined ? { author } : {}),
        ...(hot !== undefined ? { hot } : {}),
        ...(timestamp !== undefined ? { timestamp } : {}),
        url: urls.url,
        mobileUrl: urls.mobileUrl,
      });
    });

    if (data.length === 0) {
      throw new Error('No valid tracks in QQ Music musicu response');
    }

    return {
      data,
      fromCache: result.fromCache,
      updateTime: result.updateTime,
    };
  }

  private async fetchFromToplistV8(topId: number, noCache?: boolean) {
    const url = `https://c.y.qq.com/v8/fcg-bin/fcg_v8_toplist_cp.fcg?tpl=3&page=detail&topid=${topId}&type=top&song_begin=0&song_num=${MAX_ITEMS}&format=json&inCharset=utf8&outCharset=utf-8`;
    const result = await this.httpService.get<QqV8Response>({
      url,
      noCache,
      headers: QQ_MUSIC_HEADERS,
    });

    if (result.data?.code !== 0 || !Array.isArray(result.data?.songlist)) {
      throw new Error(
        `Invalid QQ Music v8 toplist response (code=${result.data?.code ?? 'unknown'})`,
      );
    }

    const timestamp = parseDateTimestamp(
      result.data.update_time,
      result.data.date,
    );
    const data: HotListItem[] = [];
    const usedIds = new Set<string>();
    const usedUrls = new Set<string>();

    result.data.songlist.slice(0, MAX_ITEMS).forEach((entry, index) => {
      const song = entry?.data;
      const songId =
        typeof song?.songid === 'number' &&
        Number.isFinite(song.songid) &&
        song.songid > 0
          ? String(Math.trunc(song.songid))
          : undefined;
      const songMid = song?.songmid?.trim() || undefined;
      const title = song?.songname?.trim();
      const urls = buildSongUrls(songMid, songId);
      if (!title || !urls || usedUrls.has(urls.url)) return;
      usedUrls.add(urls.url);

      const baseId = songMid ?? songId ?? title;
      const id = usedIds.has(baseId) ? `${baseId}:${index}` : baseId;
      usedIds.add(id);

      const author = joinSingers(song?.singer);
      const cover = albumCoverFromMid(song?.albummid);
      const albumName = song?.albumname?.trim();
      const albumDesc = song?.albumdesc?.trim();
      const duration = formatIntervalSeconds(song?.interval);
      const descParts = [
        albumName ? `专辑《${albumName}》` : undefined,
        albumDesc,
        duration ? `时长 ${duration}` : undefined,
      ].filter((part): part is string => Boolean(part));
      const desc = descParts.length > 0 ? descParts.join(' · ') : undefined;

      data.push({
        id,
        title,
        ...(desc !== undefined ? { desc } : {}),
        ...(cover !== undefined ? { cover } : {}),
        ...(author !== undefined ? { author } : {}),
        ...(timestamp !== undefined ? { timestamp } : {}),
        url: urls.url,
        mobileUrl: urls.mobileUrl,
      });
    });

    if (data.length === 0) {
      throw new Error('No valid tracks in QQ Music v8 toplist response');
    }

    return {
      data,
      fromCache: result.fromCache,
      updateTime: result.updateTime,
    };
  }
}
