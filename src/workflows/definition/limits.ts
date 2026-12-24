/**
 * 自定义简报工作流的平台硬上限、标识符规范与字段白名单。
 */

export const WORKFLOW_OUTPUT_NODE_ID = '__output__';

export const WORKFLOW_MAX_NODES = 16;
export const WORKFLOW_MAX_FIELDS = 128;
export const WORKFLOW_MAX_DEPTH = 8;
export const WORKFLOW_MAX_EXTRACT_DEPTH = 4;
export const WORKFLOW_MAX_AI_EXTRACT_NODES = 1;
export const WORKFLOW_MAX_SCHEMA_BYTES = 32 * 1024;
export const WORKFLOW_MAX_PAYLOAD_BYTES = 256 * 1024;
export const WORKFLOW_MAX_EDITOR_DRAFT_BYTES = 64 * 1024;
export const WORKFLOW_MAX_EDITOR_LAYOUT_BYTES = 16 * 1024;
export const WORKFLOW_LAYOUT_COORD_MIN = -100_000;
export const WORKFLOW_LAYOUT_COORD_MAX = 100_000;
export const WORKFLOW_LAYOUT_ZOOM_MIN = 0.1;
export const WORKFLOW_LAYOUT_ZOOM_MAX = 4;
export const WORKFLOW_LAYOUT_DISPLAY_NAME_MAX_LENGTH = 64;

export const WORKFLOW_HARD_LIMITS = {
  searchCalls: 6,
  articleReads: 12,
  modelCalls: 3,
  maxEvidence: 40,
  deadlineMs: 180_000,
} as const;

export const WORKFLOW_SLUG_PATTERN = /^[a-z0-9][a-z0-9-]{1,47}$/;

export const WORKFLOW_RESERVED_SLUGS = new Set([
  'new',
  'api',
  'admin',
  'feeds',
  'latest',
  'status',
  'schema',
  'method',
  'issues',
  'health',
  'ready',
]);

export const WORKFLOW_NODE_ID_PATTERN = /^[a-zA-Z][a-zA-Z0-9_-]{0,47}$/;
export const WORKFLOW_FIELD_NAME_PATTERN = /^[a-zA-Z_][a-zA-Z0-9_-]{0,63}$/;

export const FORBIDDEN_PROPERTY_NAMES = new Set([
  '__proto__',
  'constructor',
  'prototype',
]);

/** `evidence.<field>` 允许绑定的元数据字段。 */
export const EVIDENCE_META_FIELDS = new Set([
  'ref',
  'source',
  'sourceName',
  'url',
  'canonicalUrl',
  'title',
  'excerpt',
  'observedAt',
  'publishedAt',
]);

/** 经服务端核验的原文链接绑定源，`readerView.sourceUrl` 必须可追溯至此集合。 */
export const VERIFIED_EVIDENCE_URL_BINDINGS = new Set([
  'evidence.canonicalUrl',
  'evidence.url',
]);

export function isSafePropertyName(key: string): boolean {
  return (
    key.length > 0 &&
    !FORBIDDEN_PROPERTY_NAMES.has(key) &&
    WORKFLOW_FIELD_NAME_PATTERN.test(key)
  );
}

export function isSafeFieldPath(
  path: string,
  maxDepth = WORKFLOW_MAX_EXTRACT_DEPTH,
): boolean {
  if (!path) return false;
  const segments = path.split('.');
  if (segments.length === 0 || segments.length > maxDepth) return false;
  return segments.every((seg) => isSafePropertyName(seg));
}

export function isValidWorkflowSlug(slug: string): boolean {
  return WORKFLOW_SLUG_PATTERN.test(slug) && !WORKFLOW_RESERVED_SLUGS.has(slug);
}
