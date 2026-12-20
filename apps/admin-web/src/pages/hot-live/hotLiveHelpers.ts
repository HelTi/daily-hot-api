import type { AdminHotListItem, AdminHotListSourceInfo } from '@contracts';

export type HotLiveViewMode = 'detail' | 'compact';

export const DEFAULT_QUICK_SOURCES = [
  'zhihu',
  'baidu',
  'toutiao',
  'bilibili',
  'douyin',
  'kuaishou',
  'weibo',
  'hupu',
  'weread',
  'geekpark',
  'guokr',
  'cls',
  'github',
] as const;

const FAVORITES_STORAGE_KEY = 'dha_admin_hot_live_favorites_v1';
const VIEW_MODE_STORAGE_KEY = 'dha_admin_hot_live_view_v1';

const MIN_VALID_TIMESTAMP_MS = Date.UTC(2015, 0, 1);
const MAX_FUTURE_OFFSET_MS = 24 * 60 * 60 * 1000;
const NUMBER_FORMAT = new Intl.NumberFormat('zh-CN');

export interface FilteredHotItem {
  rank: number;
  key: string;
  item: AdminHotListItem;
}

/**
 * 组装快速切换栏平台：收藏优先排前，其次默认热门平台，再补充当前选中平台。
 * 自动过滤未知或重复来源。
 */
export function buildQuickSources(
  allSources: readonly AdminHotListSourceInfo[],
  favorites: readonly string[],
  activeSource?: string,
  maxDefaults = 10,
): AdminHotListSourceInfo[] {
  if (allSources.length === 0) return [];
  const byName = new Map(allSources.map((source) => [source.name, source]));
  const result: AdminHotListSourceInfo[] = [];
  const added = new Set<string>();

  const pushIfValid = (name: string) => {
    if (added.has(name)) return;
    const found = byName.get(name);
    if (!found) return;
    added.add(name);
    result.push(found);
  };

  for (const name of favorites) pushIfValid(name);

  let defaultsCount = 0;
  for (const name of DEFAULT_QUICK_SOURCES) {
    if (defaultsCount >= maxDefaults) break;
    if (!added.has(name) && byName.has(name)) {
      pushIfValid(name);
      defaultsCount++;
    }
  }

  // 若默认热门源命中不足（例如精简注册表场景），补齐前面几个可用平台
  for (const source of allSources) {
    if (result.length >= maxDefaults) break;
    pushIfValid(source.name);
  }

  if (activeSource) pushIfValid(activeSource);
  return result;
}

export function buildItemKey(
  source: string,
  item: Pick<AdminHotListItem, 'id' | 'url' | 'title'>,
  index: number,
): string {
  const idPart =
    item.id !== undefined && item.id !== null && String(item.id).trim() !== ''
      ? String(item.id).trim()
      : '';
  const unique = idPart || item.url?.trim() || item.title.trim();
  return `${source}::${unique}::${index}`;
}

export function sanitizeHttpUrl(raw?: string): string | undefined {
  if (!raw || !raw.trim()) return undefined;
  try {
    const parsed = new URL(raw.trim());
    if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
      return parsed.href;
    }
  } catch {
    return undefined;
  }
  return undefined;
}

export function formatHotScore(hot: AdminHotListItem['hot']): string | null {
  if (hot === undefined || hot === null) return null;
  if (typeof hot === 'number') {
    if (!Number.isFinite(hot) || hot <= 0) return null;
    if (hot >= 100_000_000) {
      return `${(hot / 100_000_000).toFixed(1)}亿`;
    }
    if (hot >= 10_000) {
      const wan = hot / 10_000;
      const formatted =
        wan >= 100
          ? String(Math.round(wan))
          : wan.toFixed(1).replace(/\.0$/, '');
      return `${formatted}万`;
    }
    return NUMBER_FORMAT.format(Math.round(hot));
  }
  const text = String(hot).trim();
  if (!text || text === '0') return null;
  return text;
}

export function formatHotItemTime(
  timestamp: number | undefined,
  nowMs: number = Date.now(),
): string | null {
  if (
    typeof timestamp !== 'number' ||
    !Number.isFinite(timestamp) ||
    timestamp <= 0
  ) {
    return null;
  }
  const ms = timestamp < 1e12 ? timestamp * 1000 : timestamp;
  if (ms < MIN_VALID_TIMESTAMP_MS || ms > nowMs + MAX_FUTURE_OFFSET_MS) {
    return null;
  }
  const date = new Date(ms);
  if (Number.isNaN(date.getTime())) return null;
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  const hour = String(date.getHours()).padStart(2, '0');
  const minute = String(date.getMinutes()).padStart(2, '0');
  return `${month}/${day} ${hour}:${minute}`;
}

export function filterHotItems(
  items: readonly AdminHotListItem[],
  source: string,
  keyword: string,
): FilteredHotItem[] {
  const normalizedKeyword = keyword.trim().toLowerCase();
  const filtered: FilteredHotItem[] = [];

  for (let index = 0; index < items.length; index++) {
    const item = items[index];
    if (normalizedKeyword) {
      const haystacks = [item.title, item.desc ?? '', item.author ?? ''];
      const matched = haystacks.some((field) =>
        field.toLowerCase().includes(normalizedKeyword),
      );
      if (!matched) continue;
    }
    filtered.push({
      rank: index + 1,
      key: buildItemKey(source, item, index),
      item,
    });
  }

  return filtered;
}

function readJsonArray(key: string): string[] {
  try {
    const raw = window.localStorage.getItem(key);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((item): item is string => typeof item === 'string');
  } catch {
    return [];
  }
}

function writeJsonArray(key: string, values: readonly string[]): void {
  try {
    window.localStorage.setItem(key, JSON.stringify(values));
  } catch {
    // 隐私模式或存储空间满时静默降级
  }
}

export function loadFavoriteSources(): string[] {
  return readJsonArray(FAVORITES_STORAGE_KEY);
}

export function saveFavoriteSources(favorites: readonly string[]): void {
  writeJsonArray(FAVORITES_STORAGE_KEY, favorites);
}

export function loadHotLiveViewMode(): HotLiveViewMode {
  try {
    const raw = window.localStorage.getItem(VIEW_MODE_STORAGE_KEY);
    return raw === 'compact' ? 'compact' : 'detail';
  } catch {
    return 'detail';
  }
}

export function saveHotLiveViewMode(mode: HotLiveViewMode): void {
  try {
    window.localStorage.setItem(VIEW_MODE_STORAGE_KEY, mode);
  } catch {
    // 静默降级
  }
}
