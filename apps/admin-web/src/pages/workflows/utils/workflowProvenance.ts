export interface WorkflowProvenanceRow {
  pointer: string;
  displayPath: string;
  valueText: string;
  refs: string[];
}

function unescapeJsonPointerSegment(segment: string): string {
  return segment.replace(/~1/g, '/').replace(/~0/g, '~');
}

/**
 * 将 RFC 6901 JSON Pointer 格式化为可读字段路径（例如 `/items/0/title` -> `items[0].title`）。
 */
export function formatJsonPointerDisplayPath(pointer: string): string {
  if (!pointer || pointer === '/') {
    return pointer || '$';
  }
  const segments = pointer
    .replace(/^\/+/, '')
    .split('/')
    .map(unescapeJsonPointerSegment)
    .filter((segment) => segment.length > 0);
  if (segments.length === 0) {
    return '$';
  }
  return segments
    .map((segment, index) => {
      if (/^\d+$/.test(segment)) {
        return `[${segment}]`;
      }
      return index === 0 ? segment : `.${segment}`;
    })
    .join('');
}

/**
 * 按 JSON Pointer 读取对象或数组中的对应字段值。
 */
export function readValueByJsonPointer(
  payload: unknown,
  pointer: string,
): unknown {
  if (!pointer || pointer === '/') {
    return payload;
  }
  const segments = pointer
    .replace(/^\/+/, '')
    .split('/')
    .map(unescapeJsonPointerSegment);
  let current: unknown = payload;
  for (const segment of segments) {
    if (current === null || current === undefined) {
      return undefined;
    }
    if (Array.isArray(current)) {
      if (!/^\d+$/.test(segment)) {
        return undefined;
      }
      current = current[Number(segment)];
      continue;
    }
    if (typeof current === 'object') {
      current = (current as Record<string, unknown>)[segment];
      continue;
    }
    return undefined;
  }
  return current;
}

function formatProvenanceValueText(value: unknown, maxLength = 80): string {
  if (value === undefined) {
    return '—';
  }
  if (value === null) {
    return 'null';
  }
  const raw =
    typeof value === 'string'
      ? value
      : typeof value === 'number' || typeof value === 'boolean'
        ? String(value)
        : JSON.stringify(value);
  if (raw === undefined) {
    return '—';
  }
  const normalized = raw.replace(/\s+/g, ' ').trim();
  if (normalized.length <= maxLength) {
    return normalized;
  }
  return `${normalized.slice(0, maxLength)}…`;
}

/**
 * 从试跑返回的 `payload` 与 `provenance` 提取可溯源字段列表，并对每个字段的引用去重。
 */
export function extractProvenanceFieldRows(
  payload: unknown,
  provenance: Record<string, string[]> | null | undefined,
): WorkflowProvenanceRow[] {
  if (!provenance) {
    return [];
  }
  const rows: WorkflowProvenanceRow[] = [];
  for (const [pointer, rawRefs] of Object.entries(provenance)) {
    const refs = Array.from(
      new Set(
        (rawRefs ?? []).filter(
          (ref): ref is string => typeof ref === 'string' && ref.length > 0,
        ),
      ),
    );
    if (refs.length === 0) {
      continue;
    }
    const value = readValueByJsonPointer(payload, pointer);
    rows.push({
      pointer,
      displayPath: formatJsonPointerDisplayPath(pointer),
      valueText: formatProvenanceValueText(value),
      refs,
    });
  }
  return rows;
}

/**
 * 按出现顺序收集整份 `provenance` 中的唯一证据引用编号。
 */
export function collectUniqueProvenanceRefs(
  provenance: Record<string, string[]> | null | undefined,
): string[] {
  if (!provenance) {
    return [];
  }
  const seen = new Set<string>();
  const refs: string[] = [];
  for (const list of Object.values(provenance)) {
    for (const ref of list ?? []) {
      if (typeof ref === 'string' && ref.length > 0 && !seen.has(ref)) {
        seen.add(ref);
        refs.push(ref);
      }
    }
  }
  return refs;
}
