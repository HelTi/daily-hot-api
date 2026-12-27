export const MONITORS_PATH = '/monitors';
export const MONITORS_NEW_PATH = '/monitors/new';

export function isMonitorsPath(path: string): boolean {
  return path === MONITORS_PATH || path.startsWith(`${MONITORS_PATH}/`);
}

export function monitorEditPath(id: string): string {
  return `${MONITORS_PATH}/${encodeURIComponent(id)}`;
}

export function monitorRouteMatch(
  path: string,
): { view: 'list' } | { view: 'new' } | { view: 'edit'; id: string } | null {
  if (path === MONITORS_PATH) return { view: 'list' };
  if (path === MONITORS_NEW_PATH) return { view: 'new' };
  const match = /^\/monitors\/([^/]+)$/.exec(path);
  if (match && match[1] !== 'new') {
    return { view: 'edit', id: decodeURIComponent(match[1]) };
  }
  return null;
}
