import { Injectable, Logger } from '@nestjs/common';
import { HttpClientService } from '../../http/http.service';
import { HotSource } from '../decorators/hot-source.decorator';
import { HotListSource } from '../interfaces/hot-list-source.interface';
import {
  HotListGetListResponse,
  HotListItem,
} from '../interfaces/hot-list.interface';
import { GetListOptions } from './source.types';

type MaoyanBoxType = 'box' | 'split';

const DEFAULT_BOX_TYPE: MaoyanBoxType = 'box';
const MAX_ITEMS = 50;
const PLAIN_NUMBER_PATTERN = /^\d+(?:\.\d+)?$/;

const BOX_TYPE_MAP: Record<MaoyanBoxType, string> = {
  box: '综合票房',
  split: '分账票房',
};

const MAOYAN_HEADERS = {
  Accept: 'application/json',
  Referer: 'https://piaofang.maoyan.com/dashboard',
};

interface MaoyanSplitUnit {
  num?: string;
  unit?: string;
}

interface MaoyanMovieInfo {
  movieId?: number | string;
  movieName?: string;
  releaseInfo?: string;
}

interface MaoyanDashboardItem {
  avgSeatView?: string;
  box?: number;
  boxRate?: string;
  boxSplitUnit?: MaoyanSplitUnit;
  movieInfo?: MaoyanMovieInfo;
  showCountRate?: string;
  splitBox?: number;
  splitBoxRate?: string;
  splitBoxSplitUnit?: MaoyanSplitUnit;
  sumBoxDesc?: string;
  sumSplitBoxDesc?: string;
}

interface MaoyanDashboardResponse {
  movieList?: {
    list?: MaoyanDashboardItem[];
    updateInfo?: {
      updateTimestamp?: number;
    };
  };
}

interface MaoyanBoxListItem {
  boxDesc?: string;
  boxRate?: string;
  movieInfo?: MaoyanMovieInfo;
  showCountRate?: string;
  sumBoxDesc?: string;
}

interface MaoyanBoxListResponse {
  boxOffice?: {
    data?: {
      list?: MaoyanBoxListItem[];
      updateInfo?: {
        updateTimestamp?: number;
      };
    };
  };
}

function resolveBoxType(options?: GetListOptions): MaoyanBoxType {
  const raw =
    typeof options?.type === 'string' ? options.type.trim().toLowerCase() : '';
  if (raw === 'split') return 'split';
  if (raw === 'box' || raw === 'comprehensive') return 'box';
  return DEFAULT_BOX_TYPE;
}

function formatYuanLabel(yuan: number): string {
  if (yuan >= 1e8) return `${(yuan / 1e8).toFixed(2)}亿`;
  if (yuan >= 1e4) return `${(yuan / 1e4).toFixed(2)}万`;
  return `${yuan}元`;
}

function formatBoxAmount(
  rawCents?: number,
  splitUnit?: MaoyanSplitUnit,
): { hot?: number; label?: string } {
  const numText = splitUnit?.num?.trim() ?? '';
  const unitText = splitUnit?.unit?.trim() ?? '';
  const hasPlainSplitUnit =
    PLAIN_NUMBER_PATTERN.test(numText) && unitText.length > 0;

  if (
    typeof rawCents === 'number' &&
    Number.isFinite(rawCents) &&
    rawCents >= 0
  ) {
    const yuan = Math.round(rawCents / 100);
    return {
      hot: yuan,
      label: hasPlainSplitUnit
        ? `${numText}${unitText}`
        : formatYuanLabel(yuan),
    };
  }

  if (PLAIN_NUMBER_PATTERN.test(numText)) {
    return { label: `${numText}${unitText}` };
  }

  return {};
}

function normalizeMovieId(raw?: number | string): string | undefined {
  if (typeof raw === 'number' && Number.isFinite(raw) && raw > 0) {
    return String(Math.trunc(raw));
  }
  if (typeof raw === 'string') {
    const trimmed = raw.trim();
    if (/^\d+$/.test(trimmed)) return trimmed;
  }
  return undefined;
}

function normalizeTimestamp(raw?: number): number | undefined {
  return typeof raw === 'number' && Number.isFinite(raw) && raw > 0
    ? raw
    : undefined;
}

@Injectable()
@HotSource({
  name: 'maoyan',
  title: '猫眼电影',
  type: '实时票房榜',
  link: 'https://piaofang.maoyan.com/dashboard',
  description: '猫眼专业版实时电影票房榜',
})
export class MaoyanSource implements HotListSource {
  private readonly logger = new Logger(MaoyanSource.name);

  constructor(private readonly httpService: HttpClientService) {}

  async getList(
    options: GetListOptions = {},
    noCache?: boolean,
  ): Promise<HotListGetListResponse> {
    const boxType = resolveBoxType(options);

    let feedResult: {
      data: HotListItem[];
      fromCache?: boolean;
      updateTime?: string;
    };

    try {
      feedResult = await this.fetchFromDashboard(boxType, noCache);
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error);
      this.logger.warn(
        `Maoyan dashboard-ajax failed for ${boxType} (${reason}), falling back to getBoxList`,
      );
      feedResult = await this.fetchFromBoxList(boxType, noCache);
    }

    return {
      ...feedResult,
      type: `实时${BOX_TYPE_MAP[boxType]}`,
      params: {
        type: {
          name: '票房口径',
          type: BOX_TYPE_MAP,
        },
      },
    };
  }

  private async fetchFromDashboard(boxType: MaoyanBoxType, noCache?: boolean) {
    const result = await this.httpService.get<MaoyanDashboardResponse>({
      url: 'https://piaofang.maoyan.com/dashboard-ajax/movie',
      noCache,
      headers: MAOYAN_HEADERS,
    });

    const rawList = result.data?.movieList?.list;
    if (!Array.isArray(rawList)) {
      throw new Error('Invalid Maoyan dashboard response');
    }

    const sorted =
      boxType === 'split'
        ? [...rawList].sort((a, b) => (b?.splitBox ?? 0) - (a?.splitBox ?? 0))
        : rawList;
    const sliced = sorted.slice(0, MAX_ITEMS);
    const timestamp = normalizeTimestamp(
      result.data?.movieList?.updateInfo?.updateTimestamp,
    );

    const data: HotListItem[] = [];
    const usedIds = new Set<string>();
    const usedUrls = new Set<string>();

    sliced.forEach((item, index) => {
      const movieId = normalizeMovieId(item?.movieInfo?.movieId);
      const title = item?.movieInfo?.movieName?.trim();
      if (!movieId || !title) return;

      const url = `https://www.maoyan.com/films/${movieId}`;
      if (usedUrls.has(url)) return;
      usedUrls.add(url);

      const id = usedIds.has(movieId) ? `${movieId}:${index}` : movieId;
      usedIds.add(id);

      const mobileUrl = `https://m.maoyan.com/asgard/movie/${movieId}`;
      const author = item?.movieInfo?.releaseInfo?.trim() || undefined;

      const isSplit = boxType === 'split';
      const rawCents = isSplit ? item?.splitBox : item?.box;
      const splitUnit = isSplit ? item?.splitBoxSplitUnit : item?.boxSplitUnit;
      const rate = (isSplit ? item?.splitBoxRate : item?.boxRate)?.trim();
      const sumDesc = (
        isSplit ? item?.sumSplitBoxDesc : item?.sumBoxDesc
      )?.trim();
      const showCountRate = item?.showCountRate?.trim();
      const avgSeatView = item?.avgSeatView?.trim();

      const { hot, label } = formatBoxAmount(rawCents, splitUnit);
      const descParts = [
        label ? `实时${BOX_TYPE_MAP[boxType]} ${label}` : undefined,
        rate ? `票房占比 ${rate}` : undefined,
        showCountRate ? `排片占比 ${showCountRate}` : undefined,
        avgSeatView ? `上座率 ${avgSeatView}` : undefined,
        sumDesc ? `累计 ${sumDesc}` : undefined,
      ].filter((part): part is string => Boolean(part));
      const desc = descParts.length > 0 ? descParts.join(' · ') : undefined;

      data.push({
        id,
        title,
        ...(desc !== undefined ? { desc } : {}),
        ...(author !== undefined ? { author } : {}),
        ...(hot !== undefined ? { hot } : {}),
        ...(timestamp !== undefined ? { timestamp } : {}),
        url,
        mobileUrl,
      });
    });

    if (data.length === 0) {
      throw new Error('No valid entries in Maoyan dashboard response');
    }

    return {
      data,
      fromCache: result.fromCache,
      updateTime: result.updateTime,
    };
  }

  private async fetchFromBoxList(boxType: MaoyanBoxType, noCache?: boolean) {
    // 猫眼 getBoxList 的参数语义：isSplit=true 返回综合票房，isSplit=false 返回分账票房
    const isSplitParam = boxType === 'box' ? 'true' : 'false';
    const result = await this.httpService.get<MaoyanBoxListResponse>({
      url: `https://piaofang.maoyan.com/getBoxList?date=1&isSplit=${isSplitParam}`,
      noCache,
      headers: MAOYAN_HEADERS,
    });

    const rawList = result.data?.boxOffice?.data?.list;
    if (!Array.isArray(rawList)) {
      throw new Error('Invalid Maoyan box list response');
    }

    const timestamp = normalizeTimestamp(
      result.data?.boxOffice?.data?.updateInfo?.updateTimestamp,
    );

    const data: HotListItem[] = [];
    const usedIds = new Set<string>();
    const usedUrls = new Set<string>();

    rawList.forEach((item, index) => {
      const movieId = normalizeMovieId(item?.movieInfo?.movieId);
      const title = item?.movieInfo?.movieName?.trim();
      if (!movieId || !title) return;

      const url = `https://www.maoyan.com/films/${movieId}`;
      if (usedUrls.has(url)) return;
      usedUrls.add(url);

      const id = usedIds.has(movieId) ? `${movieId}:${index}` : movieId;
      usedIds.add(id);

      const mobileUrl = `https://m.maoyan.com/asgard/movie/${movieId}`;
      const author = item?.movieInfo?.releaseInfo?.trim() || undefined;

      const boxDesc = item?.boxDesc?.trim() ?? '';
      const hasNumericBox = PLAIN_NUMBER_PATTERN.test(boxDesc);
      const hot = hasNumericBox
        ? Math.round(Number(boxDesc) * 10_000)
        : undefined;
      const label = hasNumericBox ? `${boxDesc}万` : undefined;
      const rate = item?.boxRate?.trim();
      const showCountRate = item?.showCountRate?.trim();
      const sumDesc = item?.sumBoxDesc?.trim();

      const descParts = [
        label ? `实时${BOX_TYPE_MAP[boxType]} ${label}` : undefined,
        rate ? `票房占比 ${rate}` : undefined,
        showCountRate ? `排片占比 ${showCountRate}` : undefined,
        sumDesc ? `累计 ${sumDesc}` : undefined,
      ].filter((part): part is string => Boolean(part));
      const desc = descParts.length > 0 ? descParts.join(' · ') : undefined;

      data.push({
        id,
        title,
        ...(desc !== undefined ? { desc } : {}),
        ...(author !== undefined ? { author } : {}),
        ...(hot !== undefined ? { hot } : {}),
        ...(timestamp !== undefined ? { timestamp } : {}),
        url,
        mobileUrl,
      });
    });

    if (data.length === 0) {
      throw new Error('No valid entries in Maoyan box list response');
    }

    return {
      data,
      fromCache: result.fromCache,
      updateTime: result.updateTime,
    };
  }
}
