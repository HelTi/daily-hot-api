export const MONITORS_MENU_KEY = 'monitors';
export const MONITORS_PATH = '/monitors';
export const MONITORS_RULES_PATH = '/monitors/rules';
export const MONITORS_NEW_PATH = '/monitors/rules/new';
export const MONITORS_HITS_PATH = '/monitors/hits';
export const MONITORS_SETTINGS_PATH = '/monitors/settings';

const RESERVED_SEGMENTS = new Set(['rules', 'hits', 'settings', 'new']);

export type MonitorRouteMatch =
  | { view: 'rules' }
  | { view: 'new' }
  | { view: 'edit'; id: string }
  | { view: 'hits' }
  | { view: 'settings' };

export function isMonitorsPath(path: string): boolean {
  return path === MONITORS_PATH || path.startsWith(`${MONITORS_PATH}/`);
}

export function monitorEditPath(id: string): string {
  return `${MONITORS_RULES_PATH}/${encodeURIComponent(id)}`;
}

export function resolveLegacyMonitorsPath(location: string): string {
  const start = location.indexOf('?');
  const tab = new URLSearchParams(
    start < 0 ? '' : location.slice(start + 1),
  ).get('tab');
  if (tab === 'hits') return MONITORS_HITS_PATH;
  if (tab === 'settings') return MONITORS_SETTINGS_PATH;
  return MONITORS_RULES_PATH;
}

export function monitorRouteMatch(path: string): MonitorRouteMatch | null {
  if (path === MONITORS_PATH || path === MONITORS_RULES_PATH) {
    return { view: 'rules' };
  }
  if (path === MONITORS_HITS_PATH) return { view: 'hits' };
  if (path === MONITORS_SETTINGS_PATH) return { view: 'settings' };
  if (path === MONITORS_NEW_PATH || path === '/monitors/new') {
    return { view: 'new' };
  }

  const ruleEditMatch = /^\/monitors\/rules\/([^/]+)$/.exec(path);
  if (ruleEditMatch && ruleEditMatch[1] !== 'new') {
    return { view: 'edit', id: decodeURIComponent(ruleEditMatch[1]) };
  }

  const legacyEditMatch = /^\/monitors\/([^/]+)$/.exec(path);
  if (legacyEditMatch && !RESERVED_SEGMENTS.has(legacyEditMatch[1])) {
    return { view: 'edit', id: decodeURIComponent(legacyEditMatch[1]) };
  }

  return null;
}

export function monitorMenuSelectedKey(path: string): string {
  const match = monitorRouteMatch(path);
  if (match?.view === 'hits') return MONITORS_HITS_PATH;
  if (match?.view === 'settings') return MONITORS_SETTINGS_PATH;
  return MONITORS_RULES_PATH;
}
