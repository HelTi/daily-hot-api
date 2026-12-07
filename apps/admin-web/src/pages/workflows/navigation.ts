export const WORKFLOWS_PATH = '/workflows';
export const WORKFLOWS_NEW_PATH = '/workflows/new';
export const WORKFLOWS_OFFICIAL_SOURCES_PATH = '/workflows/official-sources';

export function isWorkflowsPath(path: string): boolean {
  return path === WORKFLOWS_PATH || path.startsWith(`${WORKFLOWS_PATH}/`);
}

export function workflowDetailPath(id: string): string {
  return `${WORKFLOWS_PATH}/${encodeURIComponent(id)}`;
}

export function workflowRunDetailPath(id: string, runId: string): string {
  return `${WORKFLOWS_PATH}/${encodeURIComponent(id)}/runs/${encodeURIComponent(runId)}`;
}

export function workflowRouteMatch(
  path: string,
):
  | { view: 'list' }
  | { view: 'new' }
  | { view: 'official-sources' }
  | { view: 'detail'; id: string }
  | { view: 'run'; id: string; runId: string }
  | null {
  if (path === WORKFLOWS_PATH) return { view: 'list' };
  if (path === WORKFLOWS_NEW_PATH) return { view: 'new' };
  if (path === WORKFLOWS_OFFICIAL_SOURCES_PATH) {
    return { view: 'official-sources' };
  }

  const runMatch = /^\/workflows\/([^/]+)\/runs\/([^/]+)$/.exec(path);
  if (runMatch) {
    return {
      view: 'run',
      id: decodeURIComponent(runMatch[1]),
      runId: decodeURIComponent(runMatch[2]),
    };
  }

  const detailMatch = /^\/workflows\/([^/]+)$/.exec(path);
  if (
    detailMatch &&
    detailMatch[1] !== 'new' &&
    detailMatch[1] !== 'official-sources'
  ) {
    return {
      view: 'detail',
      id: decodeURIComponent(detailMatch[1]),
    };
  }

  return null;
}

export function createIdempotencyKey(): string {
  if (
    typeof crypto !== 'undefined' &&
    typeof crypto.randomUUID === 'function'
  ) {
    return crypto.randomUUID();
  }
  return `wf-${Date.now()}-${Math.random().toString(36).slice(2, 12)}`;
}
