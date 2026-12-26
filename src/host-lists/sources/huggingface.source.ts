import { Injectable } from '@nestjs/common';
import { HttpClientService } from '../../http/http.service';
import { HotSource } from '../decorators/hot-source.decorator';
import { HotListSource } from '../interfaces/hot-list-source.interface';
import {
  HotListGetListResponse,
  HotListItem,
} from '../interfaces/hot-list.interface';
import { GetListOptions } from './source.types';

type HuggingFaceBoardType = 'models' | 'spaces' | 'papers';

const DEFAULT_BOARD_TYPE: HuggingFaceBoardType = 'models';
const TRENDING_LIMIT = 20;
const PAPERS_LIMIT = 30;
const SPACE_DESC_MAX_LENGTH = 200;
const PAPER_DESC_MAX_LENGTH = 240;

const BOARD_TYPE_MAP: Record<HuggingFaceBoardType, string> = {
  models: 'Trending Models',
  spaces: 'Trending Spaces',
  papers: 'Daily Papers',
};

interface HfAuthorData {
  fullname?: string;
  name?: string;
  avatarUrl?: string;
}

interface HfTrendingRepoData {
  id?: string;
  title?: string;
  author?: string;
  authorData?: HfAuthorData;
  likes?: number;
  downloads?: number;
  pipeline_tag?: string;
  numParameters?: number;
  sdk?: string;
  shortDescription?: string;
  ai_short_description?: string;
  ai_category?: string;
  lastModified?: string;
  createdAt?: string;
}

interface HfTrendingResponse {
  recentlyTrending?: Array<{
    repoType?: string;
    repoData?: HfTrendingRepoData;
  }>;
}

interface HfOrganization {
  fullname?: string;
  name?: string;
}

interface HfPaperEntry {
  publishedAt?: string;
  title?: string;
  summary?: string;
  thumbnail?: string;
  organization?: HfOrganization;
  paper?: {
    id?: string;
    title?: string;
    summary?: string;
    ai_summary?: string;
    upvotes?: number;
    publishedAt?: string;
    submittedOnDailyAt?: string;
    organization?: HfOrganization;
    authors?: Array<{ name?: string }>;
  };
}

function resolveBoardType(options?: GetListOptions): HuggingFaceBoardType {
  const raw =
    typeof options?.type === 'string' ? options.type.trim().toLowerCase() : '';
  if (raw === 'model' || raw === 'models') return 'models';
  if (raw === 'space' || raw === 'spaces') return 'spaces';
  if (
    raw === 'paper' ||
    raw === 'papers' ||
    raw === 'daily-papers' ||
    raw === 'daily_papers'
  ) {
    return 'papers';
  }
  return DEFAULT_BOARD_TYPE;
}

function resolveHfAssetUrl(raw?: string): string | undefined {
  const trimmed = raw?.trim();
  if (!trimmed) return undefined;
  const candidate = trimmed.startsWith('/')
    ? `https://huggingface.co${trimmed}`
    : trimmed;
  try {
    const parsed = new URL(candidate);
    if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
      return parsed.href;
    }
  } catch {
    return undefined;
  }
  return undefined;
}

function encodeRepoPath(repoId: string): string {
  return repoId
    .split('/')
    .map((segment) => encodeURIComponent(segment))
    .join('/');
}

function truncateText(raw: string | undefined, maxLength: number): string {
  const normalized = (raw ?? '').replace(/\s+/g, ' ').trim();
  if (!normalized) return '';
  if (normalized.length <= maxLength) return normalized;
  return `${normalized.slice(0, maxLength).trimEnd()}…`;
}

function formatParamCount(num?: number): string | undefined {
  if (typeof num !== 'number' || !Number.isFinite(num) || num <= 0) {
    return undefined;
  }
  if (num >= 1e9) {
    const billions = (num / 1e9).toFixed(num >= 1e11 ? 0 : 1);
    return `${billions.replace(/\.0$/, '')}B 参数`;
  }
  if (num >= 1e6) {
    return `${Math.round(num / 1e6)}M 参数`;
  }
  return `${Math.round(num).toLocaleString('en-US')} 参数`;
}

function formatAuthors(authors?: Array<{ name?: string }>): string | undefined {
  if (!Array.isArray(authors)) return undefined;
  const names = authors
    .map((author) => author?.name?.trim())
    .filter((name): name is string => Boolean(name));
  if (names.length === 0) return undefined;
  if (names.length <= 3) return names.join(', ');
  return `${names.slice(0, 3).join(', ')} et al.`;
}

function parseTimestamp(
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

@Injectable()
@HotSource({
  name: 'huggingface',
  title: 'Hugging Face',
  type: 'Trending Models',
  link: 'https://huggingface.co/models?sort=trending',
  description: 'Hugging Face Trending Models / Spaces / Daily Papers',
})
export class HuggingFaceSource implements HotListSource {
  constructor(private readonly httpService: HttpClientService) {}

  async getList(
    options: GetListOptions = {},
    noCache?: boolean,
  ): Promise<HotListGetListResponse> {
    const boardType = resolveBoardType(options);
    const result =
      boardType === 'models'
        ? await this.fetchModels(noCache)
        : boardType === 'spaces'
          ? await this.fetchSpaces(noCache)
          : await this.fetchPapers(noCache);

    if (result.data.length === 0) {
      throw new Error('No valid entries in Hugging Face response');
    }

    return {
      ...result,
      type: BOARD_TYPE_MAP[boardType],
      params: {
        type: {
          name: '榜单类型',
          type: BOARD_TYPE_MAP,
        },
      },
    };
  }

  private async fetchModels(noCache?: boolean) {
    const result = await this.httpService.get<HfTrendingResponse>({
      url: `https://huggingface.co/api/trending?type=model&limit=${TRENDING_LIMIT}`,
      noCache,
      headers: {
        Accept: 'application/json',
      },
    });

    const items = result.data?.recentlyTrending;
    if (!Array.isArray(items)) {
      throw new Error('Invalid Hugging Face API response');
    }

    const data: HotListItem[] = [];
    const usedIds = new Set<string>();
    const usedUrls = new Set<string>();

    items.forEach((entry, index) => {
      const repo = entry?.repoData;
      const repoId = repo?.id?.trim();
      if (!repoId) return;

      const url = `https://huggingface.co/${encodeRepoPath(repoId)}`;
      if (usedUrls.has(url)) return;
      usedUrls.add(url);

      const baseId = `model:${repoId}`;
      const id = usedIds.has(baseId) ? `${baseId}:${index}` : baseId;
      usedIds.add(id);

      const author =
        repo?.authorData?.fullname?.trim() ||
        repo?.author?.trim() ||
        repoId.split('/')[0] ||
        undefined;
      const cover = resolveHfAssetUrl(repo?.authorData?.avatarUrl);
      const hot =
        typeof repo?.likes === 'number' && Number.isFinite(repo.likes)
          ? repo.likes
          : undefined;
      const descParts = [
        repo?.pipeline_tag?.trim(),
        formatParamCount(repo?.numParameters),
        typeof repo?.downloads === 'number' &&
        Number.isFinite(repo.downloads) &&
        repo.downloads > 0
          ? `下载 ${Math.round(repo.downloads).toLocaleString('en-US')}`
          : undefined,
      ].filter((part): part is string => Boolean(part));
      const desc = descParts.length > 0 ? descParts.join(' · ') : undefined;
      const timestamp = parseTimestamp(repo?.lastModified, repo?.createdAt);

      data.push({
        id,
        title: repoId,
        ...(desc !== undefined ? { desc } : {}),
        ...(cover !== undefined ? { cover } : {}),
        ...(author !== undefined ? { author } : {}),
        ...(hot !== undefined ? { hot } : {}),
        ...(timestamp !== undefined ? { timestamp } : {}),
        url,
        mobileUrl: url,
      });
    });

    return {
      data,
      fromCache: result.fromCache,
      updateTime: result.updateTime,
    };
  }

  private async fetchSpaces(noCache?: boolean) {
    const result = await this.httpService.get<HfTrendingResponse>({
      url: `https://huggingface.co/api/trending?type=space&limit=${TRENDING_LIMIT}`,
      noCache,
      headers: {
        Accept: 'application/json',
      },
    });

    const items = result.data?.recentlyTrending;
    if (!Array.isArray(items)) {
      throw new Error('Invalid Hugging Face API response');
    }

    const data: HotListItem[] = [];
    const usedIds = new Set<string>();
    const usedUrls = new Set<string>();

    items.forEach((entry, index) => {
      const repo = entry?.repoData;
      const repoId = repo?.id?.trim();
      if (!repoId) return;

      const url = `https://huggingface.co/spaces/${encodeRepoPath(repoId)}`;
      if (usedUrls.has(url)) return;
      usedUrls.add(url);

      const baseId = `space:${repoId}`;
      const id = usedIds.has(baseId) ? `${baseId}:${index}` : baseId;
      usedIds.add(id);

      const title = repo?.title?.trim() || repoId;
      const author =
        repo?.authorData?.fullname?.trim() ||
        repo?.author?.trim() ||
        repoId.split('/')[0] ||
        undefined;
      const cover = resolveHfAssetUrl(repo?.authorData?.avatarUrl);
      const hot =
        typeof repo?.likes === 'number' && Number.isFinite(repo.likes)
          ? repo.likes
          : undefined;
      const tags = [repo?.ai_category?.trim(), repo?.sdk?.trim()].filter(
        (tag): tag is string => Boolean(tag),
      );
      const body = truncateText(
        repo?.shortDescription || repo?.ai_short_description,
        SPACE_DESC_MAX_LENGTH,
      );
      const desc =
        tags.length > 0
          ? body
            ? `[${tags.join(' · ')}] ${body}`
            : `[${tags.join(' · ')}]`
          : body || undefined;
      const timestamp = parseTimestamp(repo?.lastModified, repo?.createdAt);

      data.push({
        id,
        title,
        ...(desc !== undefined ? { desc } : {}),
        ...(cover !== undefined ? { cover } : {}),
        ...(author !== undefined ? { author } : {}),
        ...(hot !== undefined ? { hot } : {}),
        ...(timestamp !== undefined ? { timestamp } : {}),
        url,
        mobileUrl: url,
      });
    });

    return {
      data,
      fromCache: result.fromCache,
      updateTime: result.updateTime,
    };
  }

  private async fetchPapers(noCache?: boolean) {
    const result = await this.httpService.get<HfPaperEntry[]>({
      url: `https://huggingface.co/api/daily_papers?limit=${PAPERS_LIMIT}`,
      noCache,
      headers: {
        Accept: 'application/json',
      },
    });

    const items = result.data;
    if (!Array.isArray(items)) {
      throw new Error('Invalid Hugging Face API response');
    }

    const data: HotListItem[] = [];
    const usedIds = new Set<string>();
    const usedUrls = new Set<string>();

    items.forEach((entry, index) => {
      const paperId = entry?.paper?.id?.trim();
      const title = entry?.title?.trim() || entry?.paper?.title?.trim();
      if (!paperId || !title) return;

      const url = `https://huggingface.co/papers/${encodeURIComponent(paperId)}`;
      if (usedUrls.has(url)) return;
      usedUrls.add(url);

      const baseId = `paper:${paperId}`;
      const id = usedIds.has(baseId) ? `${baseId}:${index}` : baseId;
      usedIds.add(id);

      const author =
        entry?.organization?.fullname?.trim() ||
        entry?.organization?.name?.trim() ||
        entry?.paper?.organization?.fullname?.trim() ||
        entry?.paper?.organization?.name?.trim() ||
        formatAuthors(entry?.paper?.authors);
      const cover = resolveHfAssetUrl(entry?.thumbnail);
      const upvotes = entry?.paper?.upvotes;
      const hot =
        typeof upvotes === 'number' && Number.isFinite(upvotes) && upvotes >= 0
          ? upvotes
          : undefined;
      const desc =
        truncateText(
          entry?.paper?.ai_summary || entry?.summary || entry?.paper?.summary,
          PAPER_DESC_MAX_LENGTH,
        ) || undefined;
      const timestamp = parseTimestamp(
        entry?.publishedAt,
        entry?.paper?.publishedAt,
        entry?.paper?.submittedOnDailyAt,
      );

      data.push({
        id,
        title,
        ...(desc !== undefined ? { desc } : {}),
        ...(cover !== undefined ? { cover } : {}),
        ...(author !== undefined ? { author } : {}),
        ...(hot !== undefined ? { hot } : {}),
        ...(timestamp !== undefined ? { timestamp } : {}),
        url,
        mobileUrl: url,
      });
    });

    return {
      data,
      fromCache: result.fromCache,
      updateTime: result.updateTime,
    };
  }
}
