import { getAdminHotListSources, getAdminJson } from './admin';

export interface HotHistoryItem {
  _id: string;
  source: string;
  title: string;
  desc?: string;
  hot?: number | string;
  url: string;
  timestamp?: number | null;
  createdAt?: string | null;
}

export interface HotHistoryFilters {
  keyword?: string;
  source?: string;
  startDate?: string;
  endDate?: string;
}

export interface HotHistoryQuery extends HotHistoryFilters {
  page: number;
  limit: number;
  sortBy: 'timestamp' | 'title';
  sortOrder: 'asc' | 'desc';
}

interface HotHistoryResponse {
  data: HotHistoryItem[];
  total: number;
}

export function searchHotHistory(query: HotHistoryQuery) {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(query)) {
    if (value !== undefined && value !== '') params.set(key, String(value));
  }
  return getAdminJson<HotHistoryResponse>(`/hot-history/search?${params}`);
}

export function listHotHistorySources() {
  return getAdminJson<string[]>('/hot-history/sources');
}

export async function getHotSourceTitles() {
  const { sources } = await getAdminHotListSources();
  return new Map(sources.map(({ name, title }) => [name, title]));
}
