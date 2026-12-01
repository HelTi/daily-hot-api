import { navigate, routeQuery } from '../../router';

export const POSTS_PATH = '/x-posts';
export const CONFIG_PATH = POSTS_PATH + '/config';
export const X_SYNC_RUNS_PATH = '/tasks?tab=runs&taskKey=x-posts-sync';

export function accountIdFromPath(path: string): string | undefined {
  return /^\/x-posts\/accounts\/([1-9][0-9]{0,19})$/.exec(path)?.[1];
}

export function isXPostsPath(path: string): boolean {
  return (
    path === POSTS_PATH || path === CONFIG_PATH || !!accountIdFromPath(path)
  );
}

export function accountPath(id: string, from: string): string {
  return (
    POSTS_PATH +
    '/accounts/' +
    id +
    '?' +
    new URLSearchParams({ from }).toString()
  );
}

export function returnPath(location: string): string {
  const from = routeQuery(location).get('from');
  return from && /^\/x-posts(?:\/config)?(?:\?|$)/.test(from)
    ? from
    : POSTS_PATH;
}

export function updateQuery(
  location: string,
  changes: Record<string, string | undefined>,
): void {
  const params = routeQuery(location);
  for (const [key, value] of Object.entries(changes)) {
    if (value) params.set(key, value);
    else params.delete(key);
  }
  const query = params.toString();
  navigate(location.split('?', 1)[0] + (query ? '?' + query : ''));
}

export function readPage(value: string | null): number {
  const page = Number(value);
  return Number.isInteger(page) && page >= 1 && page <= 100_000 ? page : 1;
}
