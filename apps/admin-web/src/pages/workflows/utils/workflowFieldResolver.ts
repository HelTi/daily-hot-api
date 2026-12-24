import type {
  WorkflowEditorDraft,
  WorkflowEditorLayout,
  WorkflowEditorNodeSpec,
  WorkflowExtractFieldEntry,
  WorkflowExtractFieldsMap,
  WorkflowExtractFieldType,
  WorkflowExtractScalarFieldType,
  WorkflowFieldSemanticSpec,
  WorkflowJsonSchema,
  WorkflowJsonSchemaScalarType,
  WorkflowNodeCapabilityInfo,
  WorkflowShapeNode,
  WorkflowValidationIssue,
} from '@contracts';
import {
  WORKFLOW_OUTPUT_NODE_ID,
  cloneJsonValue,
} from './workflowGraphAdapter';
import { WORKFLOW_UI_HARD_LIMITS } from './workflowLabels';

export type WorkflowFieldValueType =
  WorkflowExtractScalarFieldType | 'uri' | 'date-time';

export const WORKFLOW_FIELD_KEY_PATTERN = /^[a-zA-Z_][a-zA-Z0-9_-]{0,63}$/;

const FORBIDDEN_FIELD_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

/**
 * 统一校验字段英文名，返回清晰的中文错误提示；返回 `null` 表示合法。
 * 空字符串视为“尚未输入”，默认不报错（由按钮 disabled 控制）。
 */
export function validateWorkflowFieldKey(
  rawKey: string,
  existingKeys?: Iterable<string>,
): string | null {
  const key = rawKey.trim();
  if (!key) return null;
  if (key.includes('.')) {
    return '字段名不能包含点号（.）；如需嵌套结构，请先添加「对象」类型字段，再在其内部添加子字段';
  }
  if (FORBIDDEN_FIELD_KEYS.has(key)) {
    return `不能使用系统保留属性名「${key}」`;
  }
  if (!WORKFLOW_FIELD_KEY_PATTERN.test(key)) {
    return '字段名需以字母或下划线开头，仅含字母、数字、_ 或 -（最多 64 位）';
  }
  if (existingKeys) {
    for (const existing of existingKeys) {
      if (existing === key) {
        return `同级已存在同名字段「${key}」`;
      }
    }
  }
  return null;
}

export interface WorkflowUpstreamFieldOption {
  /** 标准引用路径，例如 `row.headline`、`row.shanghai_composite.latest` 或 `evidence.publishedAt`。 */
  ref: string;
  /** 来源分组：`row` 来自 AI 提取节点，`evidence` 来自证据元数据。 */
  group: 'row' | 'evidence';
  fieldKey: string;
  sourceNodeId: string | null;
  sourceNodeLabel: string;
  fieldLabel: string;
  valueType: WorkflowFieldValueType;
  description?: string;
  nullable?: boolean;
  enum?: Array<string | number>;
  /** 给人看的完整展示名：`节点显示名 → 字段路径（类型）`。 */
  displayLabel: string;
}

export interface FieldRefValidationResult {
  valid: boolean;
  reason?: 'empty' | 'missing_upstream' | 'field_not_found' | 'type_mismatch';
  message?: string;
  option?: WorkflowUpstreamFieldOption;
}

export interface EvidenceFieldMetaItem {
  key: string;
  label: string;
  valueType: WorkflowFieldValueType;
}

/** 对齐后端 `EVIDENCE_META_FIELDS` 的证据元数据字段目录。 */
export const EVIDENCE_FIELD_CATALOG: readonly EvidenceFieldMetaItem[] = [
  { key: 'title', label: '标题', valueType: 'string' },
  { key: 'excerpt', label: '摘要摘录', valueType: 'string' },
  { key: 'canonicalUrl', label: '规范原文链接', valueType: 'uri' },
  { key: 'url', label: '原始采集链接', valueType: 'uri' },
  { key: 'publishedAt', label: '原文发布时间', valueType: 'date-time' },
  { key: 'observedAt', label: '收录/观测时间', valueType: 'date-time' },
  { key: 'sourceName', label: '来源名称', valueType: 'string' },
  { key: 'source', label: '来源标识', valueType: 'string' },
  { key: 'ref', label: '证据引用编号（E#）', valueType: 'string' },
];

export const FIELD_VALUE_TYPE_LABELS: Record<WorkflowFieldValueType, string> = {
  string: '文本',
  number: '数值',
  integer: '整数',
  boolean: '布尔',
  uri: '网址',
  'date-time': '时间',
};

function getNodeDisplayLabel(
  node: WorkflowEditorNodeSpec,
  layout: WorkflowEditorLayout | null | undefined,
  capMap: ReadonlyMap<string, WorkflowNodeCapabilityInfo>,
): string {
  const custom = layout?.nodes?.[node.id]?.displayName?.trim();
  if (custom) return custom;
  return capMap.get(node.kind)?.label ?? node.kind;
}

/**
 * 按当前图依赖从目标节点（或 `__output__`）反向收集所有可达上游节点。
 */
export function collectReachableUpstreamNodes(
  draft: WorkflowEditorDraft,
  targetNodeId: string,
): WorkflowEditorNodeSpec[] {
  const nodeMap = new Map(draft.nodes.map((node) => [node.id, node]));
  const startIds: string[] = [];

  if (targetNodeId === WORKFLOW_OUTPUT_NODE_ID) {
    if (draft.output.rows && nodeMap.has(draft.output.rows)) {
      startIds.push(draft.output.rows);
    }
  } else {
    const target = nodeMap.get(targetNodeId);
    if (!target) return [];
    for (const depId of target.inputs) {
      if (nodeMap.has(depId)) {
        startIds.push(depId);
      }
    }
  }

  const visited = new Set<string>();
  const collected: WorkflowEditorNodeSpec[] = [];
  const queue = [...startIds];

  while (queue.length > 0) {
    const currentId = queue.shift()!;
    if (visited.has(currentId)) continue;
    visited.add(currentId);
    const node = nodeMap.get(currentId);
    if (!node) continue;
    collected.push(node);
    for (const depId of node.inputs) {
      if (!visited.has(depId) && nodeMap.has(depId)) {
        queue.push(depId);
      }
    }
  }

  return collected;
}

export interface NormalizedUiExtractField {
  type: WorkflowExtractFieldType;
  description: string;
  nullable: boolean;
  enum?: Array<string | number>;
  /** 当 `type === 'object'` 时保存递归子字段映射。 */
  properties?: Record<string, NormalizedUiExtractField>;
}

const MAX_EXTRACT_ENUM_ITEMS = 32;

function isValidScalarExtractType(
  raw: unknown,
): raw is WorkflowExtractScalarFieldType {
  return (
    raw === 'string' ||
    raw === 'number' ||
    raw === 'integer' ||
    raw === 'boolean'
  );
}

function stringifyEnumToken(raw: unknown): string {
  if (
    typeof raw === 'string' ||
    typeof raw === 'number' ||
    typeof raw === 'boolean'
  ) {
    return String(raw).trim();
  }
  return '';
}

/**
 * 按字段声明类型解析、校验并去重枚举值列表（`boolean` / `object` 不支持枚举）。
 */
export function parseEnumValuesForType(
  rawItems: readonly unknown[],
  type: WorkflowExtractFieldType,
): { values: Array<string | number>; invalidItems: string[] } {
  if (type === 'boolean' || type === 'object') {
    const invalidItems = rawItems.map(stringifyEnumToken).filter(Boolean);
    return { values: [], invalidItems };
  }

  const values: Array<string | number> = [];
  const invalidItems: string[] = [];
  const seen = new Set<string | number>();

  for (const raw of rawItems) {
    if (raw === null || raw === undefined) continue;
    let parsed: string | number | null = null;
    if (type === 'string') {
      const text = stringifyEnumToken(raw);
      if (!text) continue;
      parsed = text.slice(0, 100);
    } else if (type === 'integer') {
      const num =
        typeof raw === 'number'
          ? raw
          : typeof raw === 'string' && raw.trim() !== ''
            ? Number(raw.trim())
            : Number.NaN;
      if (Number.isInteger(num)) {
        parsed = num;
      } else {
        const label = stringifyEnumToken(raw);
        if (label) invalidItems.push(label);
      }
    } else if (type === 'number') {
      const num =
        typeof raw === 'number'
          ? raw
          : typeof raw === 'string' && raw.trim() !== ''
            ? Number(raw.trim())
            : Number.NaN;
      if (Number.isFinite(num)) {
        parsed = num;
      } else {
        const label = stringifyEnumToken(raw);
        if (label) invalidItems.push(label);
      }
    }

    if (parsed !== null && !seen.has(parsed)) {
      seen.add(parsed);
      values.push(parsed);
      if (values.length >= MAX_EXTRACT_ENUM_ITEMS) break;
    }
  }

  return { values, invalidItems };
}

export function normalizeUiExtractFieldEntry(
  raw: unknown,
  depth = 1,
): NormalizedUiExtractField {
  if (isValidScalarExtractType(raw)) {
    return { type: raw, description: '', nullable: false };
  }
  if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
    const rec = raw as Record<string, unknown>;
    if (rec.type === 'object') {
      const props =
        depth < WORKFLOW_UI_HARD_LIMITS.maxExtractDepth
          ? normalizeUiExtractFields(rec.properties, depth + 1)
          : {};
      return {
        type: 'object',
        description: typeof rec.description === 'string' ? rec.description : '',
        nullable: false,
        properties: props,
      };
    }
    const fieldType: WorkflowExtractScalarFieldType = isValidScalarExtractType(
      rec.type,
    )
      ? rec.type
      : 'string';
    const parsedEnum =
      fieldType !== 'boolean' && Array.isArray(rec.enum)
        ? parseEnumValuesForType(rec.enum, fieldType).values
        : [];
    return {
      type: fieldType,
      description: typeof rec.description === 'string' ? rec.description : '',
      nullable: rec.nullable === true,
      ...(parsedEnum.length > 0 ? { enum: parsedEnum } : {}),
    };
  }
  return { type: 'string', description: '', nullable: false };
}

export function normalizeUiExtractFields(
  rawFields: unknown,
  depth = 1,
): Record<string, NormalizedUiExtractField> {
  const result: Record<string, NormalizedUiExtractField> = {};
  if (
    depth > WORKFLOW_UI_HARD_LIMITS.maxExtractDepth ||
    !rawFields ||
    typeof rawFields !== 'object' ||
    Array.isArray(rawFields)
  ) {
    return result;
  }
  for (const [key, val] of Object.entries(
    rawFields as Record<string, unknown>,
  )) {
    if (!key) continue;
    result[key] = normalizeUiExtractFieldEntry(val, depth);
  }
  return result;
}

export function serializeUiExtractFieldEntry(
  spec: NormalizedUiExtractField,
): WorkflowExtractFieldEntry {
  const trimmedDesc = spec.description.trim();
  if (spec.type === 'object') {
    return {
      type: 'object',
      ...(trimmedDesc ? { description: trimmedDesc } : {}),
      properties: serializeUiExtractFields(spec.properties ?? {}),
    };
  }
  const cleanEnum =
    spec.type !== 'boolean' && spec.enum && spec.enum.length > 0
      ? parseEnumValuesForType(spec.enum, spec.type).values
      : [];
  if (!trimmedDesc && !spec.nullable && cleanEnum.length === 0) {
    return spec.type;
  }
  return {
    type: spec.type,
    ...(trimmedDesc ? { description: trimmedDesc } : {}),
    ...(spec.nullable ? { nullable: true } : {}),
    ...(cleanEnum.length > 0 ? { enum: cleanEnum } : {}),
  };
}

export function serializeUiExtractFields(
  fields: Record<string, NormalizedUiExtractField>,
): WorkflowExtractFieldsMap {
  const out: WorkflowExtractFieldsMap = {};
  for (const [key, spec] of Object.entries(fields)) {
    out[key] = serializeUiExtractFieldEntry(spec);
  }
  return out;
}

export interface FlattenedUiExtractScalarField {
  path: string;
  spec: NormalizedUiExtractField & { type: WorkflowExtractScalarFieldType };
}

/** 递归展开所有标量叶子提取字段（按点分路径，如 `shanghai_composite.latest`）。 */
export function flattenUiExtractScalarFields(
  fields: Record<string, NormalizedUiExtractField>,
  prefix = '',
): FlattenedUiExtractScalarField[] {
  const result: FlattenedUiExtractScalarField[] = [];
  for (const [key, spec] of Object.entries(fields)) {
    const path = prefix ? `${prefix}.${key}` : key;
    if (spec.type === 'object') {
      result.push(...flattenUiExtractScalarFields(spec.properties ?? {}, path));
    } else {
      result.push({
        path,
        spec: spec as NormalizedUiExtractField & {
          type: WorkflowExtractScalarFieldType;
        },
      });
    }
  }
  return result;
}

/** 统计整棵提取字段树的总字段数（含对象容器与全部子字段，对齐后端配额统计口径）。 */
export function countUiExtractFields(
  fields: Record<string, NormalizedUiExtractField>,
): number {
  let total = 0;
  for (const spec of Object.values(fields)) {
    total += 1;
    if (spec.type === 'object' && spec.properties) {
      total += countUiExtractFields(spec.properties);
    }
  }
  return total;
}

export type SampleJsonImportResult =
  | {
      ok: true;
      fields: Record<string, NormalizedUiExtractField>;
      fieldCount: number;
      warnings: string[];
    }
  | {
      ok: false;
      error: string;
    };

function stripJsonCodeFences(raw: string): string {
  const trimmed = raw.trim();
  const fenced = /^```(?:json)?\s*([\s\S]*?)\s*```$/i.exec(trimmed);
  return fenced ? fenced[1].trim() : trimmed;
}

/**
 * 从管理员粘贴的 JSON 样例自动推导嵌套提取字段树。
 * 支持顶层对象（如 `{ "shanghai_composite": { "code": "000001.SH", ... } }`）
 * 或顶层对象数组（自动取首条对象推导字段）。
 */
export function inferExtractFieldsFromSampleJson(
  rawJsonText: string,
): SampleJsonImportResult {
  const cleaned = stripJsonCodeFences(rawJsonText);
  if (!cleaned) {
    return { ok: false, error: '请先粘贴一段 JSON 样例' };
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(cleaned);
  } catch (err) {
    return {
      ok: false,
      error: `JSON 解析失败：${err instanceof Error ? err.message : String(err)}`,
    };
  }

  const warnings: string[] = [];
  let targetRoot: unknown = parsed;
  if (Array.isArray(parsed)) {
    if (
      parsed.length === 0 ||
      typeof parsed[0] !== 'object' ||
      parsed[0] === null ||
      Array.isArray(parsed[0])
    ) {
      return {
        ok: false,
        error: '顶层数组样例至少需要包含 1 个 JSON 对象作为首条元素',
      };
    }
    targetRoot = parsed[0];
    warnings.push('已自动取顶层数组的第 1 个对象推导字段结构');
  }

  if (
    !targetRoot ||
    typeof targetRoot !== 'object' ||
    Array.isArray(targetRoot)
  ) {
    return { ok: false, error: 'JSON 样例顶层必须是对象（如 { ... }）' };
  }

  const state = { count: 0 };

  const convertObject = (
    obj: Record<string, unknown>,
    pathPrefix: string,
    depth: number,
  ):
    | { ok: true; fields: Record<string, NormalizedUiExtractField> }
    | { ok: false; error: string } => {
    if (depth > WORKFLOW_UI_HARD_LIMITS.maxExtractDepth) {
      return {
        ok: false,
        error: `字段「${pathPrefix}」嵌套层数超过上限（最多 ${WORKFLOW_UI_HARD_LIMITS.maxExtractDepth} 层）`,
      };
    }
    const entries = Object.entries(obj);
    if (entries.length === 0) {
      return {
        ok: false,
        error: pathPrefix
          ? `对象字段「${pathPrefix}」不能为空对象，请至少包含 1 个子字段`
          : 'JSON 样例不能为空对象，请至少包含 1 个字段',
      };
    }

    const fields: Record<string, NormalizedUiExtractField> = {};
    for (const [key, value] of entries) {
      const keyErr = validateWorkflowFieldKey(key);
      if (keyErr) {
        return {
          ok: false,
          error: `字段「${pathPrefix ? `${pathPrefix}.${key}` : key}」命名不合法：${keyErr}`,
        };
      }
      state.count += 1;
      if (state.count > WORKFLOW_UI_HARD_LIMITS.maxFields) {
        return {
          ok: false,
          error: `总字段数超过上限（最多 ${WORKFLOW_UI_HARD_LIMITS.maxFields} 个）`,
        };
      }

      const fullPath = pathPrefix ? `${pathPrefix}.${key}` : key;
      if (value === null) {
        warnings.push(
          `字段「${fullPath}」样例值为 null，已默认按可空文本（string | null）导入，可按需修改类型`,
        );
        fields[key] = { type: 'string', description: '', nullable: true };
      } else if (typeof value === 'string') {
        fields[key] = { type: 'string', description: '', nullable: false };
      } else if (typeof value === 'number') {
        fields[key] = { type: 'number', description: '', nullable: false };
      } else if (typeof value === 'boolean') {
        fields[key] = { type: 'boolean', description: '', nullable: false };
      } else if (Array.isArray(value)) {
        return {
          ok: false,
          error: `字段「${fullPath}」是数组类型，AI 提取字段暂不支持嵌套数组（可改为对象结构或使用列表数组输出模式）`,
        };
      } else if (typeof value === 'object') {
        const nested = convertObject(
          value as Record<string, unknown>,
          fullPath,
          depth + 1,
        );
        if (!nested.ok) return nested;
        fields[key] = {
          type: 'object',
          description: '',
          nullable: false,
          properties: nested.fields,
        };
      }
    }
    return { ok: true, fields };
  };

  const converted = convertObject(targetRoot as Record<string, unknown>, '', 1);
  if (!converted.ok) return converted;
  return {
    ok: true,
    fields: converted.fields,
    fieldCount: state.count,
    warnings,
  };
}

/**
 * 解析目标节点（或 `__output__`）当前可引用的所有上游 `row.*`（含嵌套点分路径）与 `evidence.*` 字段。
 */
export function resolveAvailableUpstreamFields(
  draft: WorkflowEditorDraft,
  layout: WorkflowEditorLayout | null | undefined,
  capabilities: readonly WorkflowNodeCapabilityInfo[],
  targetNodeId: string,
): WorkflowUpstreamFieldOption[] {
  const capMap = new Map(capabilities.map((cap) => [cap.kind as string, cap]));
  const upstreamNodes = collectReachableUpstreamNodes(draft, targetNodeId);
  if (upstreamNodes.length === 0) {
    return [];
  }

  const options: WorkflowUpstreamFieldOption[] = [];
  const seenRefs = new Set<string>();

  for (const node of upstreamNodes) {
    if (node.kind !== 'ai.extract') continue;
    const normalizedMap = normalizeUiExtractFields(node.params?.fields);
    const flatLeaves = flattenUiExtractScalarFields(normalizedMap);
    const sourceLabel = getNodeDisplayLabel(node, layout, capMap);
    for (const { path: fieldPath, spec: fieldSpec } of flatLeaves) {
      const ref = `row.${fieldPath}`;
      if (seenRefs.has(ref)) continue;
      seenRefs.add(ref);
      const valueType: WorkflowExtractScalarFieldType = fieldSpec.type;
      const typeLabel = FIELD_VALUE_TYPE_LABELS[valueType];
      options.push({
        ref,
        group: 'row',
        fieldKey: fieldPath,
        sourceNodeId: node.id,
        sourceNodeLabel: sourceLabel,
        fieldLabel: fieldPath,
        valueType,
        ...(fieldSpec.description.trim()
          ? { description: fieldSpec.description.trim() }
          : {}),
        ...(fieldSpec.nullable ? { nullable: true } : {}),
        ...(fieldSpec.enum?.length ? { enum: fieldSpec.enum } : {}),
        displayLabel: `${sourceLabel} → ${fieldPath}（${typeLabel}${fieldSpec.nullable ? ' · 可空' : ''}）`,
      });
    }
  }

  for (const meta of EVIDENCE_FIELD_CATALOG) {
    const ref = `evidence.${meta.key}`;
    const typeLabel = FIELD_VALUE_TYPE_LABELS[meta.valueType];
    options.push({
      ref,
      group: 'evidence',
      fieldKey: meta.key,
      sourceNodeId: null,
      sourceNodeLabel: '证据元数据',
      fieldLabel: meta.label,
      valueType: meta.valueType,
      displayLabel: `证据元数据 → ${meta.label}（${typeLabel}）`,
    });
  }

  return options;
}

export interface ValidateFieldReferenceOptions {
  allowEmpty?: boolean;
  expectedType?: WorkflowFieldValueType | 'scalar';
}

function isTypeCompatible(
  actual: WorkflowFieldValueType,
  expected: WorkflowFieldValueType | 'scalar',
): boolean {
  if (expected === 'scalar') return true;
  if (actual === expected) return true;
  if (expected === 'string') {
    return actual === 'string' || actual === 'uri' || actual === 'date-time';
  }
  if (expected === 'number') {
    return actual === 'number' || actual === 'integer';
  }
  return false;
}

/** 核验单个字段引用在当前上游拓扑与类型约束下是否有效。 */
export function validateFieldReference(
  ref: string | null | undefined,
  availableFields: readonly WorkflowUpstreamFieldOption[],
  options: ValidateFieldReferenceOptions = {},
): FieldRefValidationResult {
  const trimmed = typeof ref === 'string' ? ref.trim() : '';
  if (!trimmed) {
    if (options.allowEmpty) {
      return { valid: true };
    }
    return {
      valid: false,
      reason: 'empty',
      message: '尚未选择上游字段引用',
    };
  }

  if (availableFields.length === 0) {
    return {
      valid: false,
      reason: 'missing_upstream',
      message: `引用「${trimmed}」当前无可用上游，请检查连线`,
    };
  }

  const matched = availableFields.find((item) => item.ref === trimmed);
  if (!matched) {
    return {
      valid: false,
      reason: 'field_not_found',
      message: trimmed.startsWith('row.')
        ? `上游未提供提取字段「${trimmed}」（可能 AI 节点已断开、删除或字段已改名）`
        : `未找到上游字段「${trimmed}」`,
    };
  }

  if (
    options.expectedType &&
    !isTypeCompatible(matched.valueType, options.expectedType)
  ) {
    return {
      valid: false,
      reason: 'type_mismatch',
      option: matched,
      message: `字段「${trimmed}」类型为 ${FIELD_VALUE_TYPE_LABELS[matched.valueType]}，与当前期望类型 ${FIELD_VALUE_TYPE_LABELS[options.expectedType as WorkflowFieldValueType] ?? options.expectedType} 不兼容`,
    };
  }

  return { valid: true, option: matched };
}

function collectShapeRefs(
  node: WorkflowShapeNode | undefined,
  bucket: Set<string>,
): void {
  if (!node || typeof node !== 'object') return;
  if ('field' in node && typeof node.field === 'string') {
    bucket.add(node.field);
    return;
  }
  if ('each' in node) {
    collectShapeRefs(node.each, bucket);
    return;
  }
  if ('first' in node) {
    collectShapeRefs(node.first, bucket);
    return;
  }
  if ('object' in node && node.object) {
    for (const child of Object.values(node.object)) {
      collectShapeRefs(child, bucket);
    }
    return;
  }
  if ('groupBy' in node && node.groupBy) {
    if (typeof node.groupBy.by === 'string') {
      bucket.add(node.groupBy.by);
    }
    collectShapeRefs(node.groupBy.item, bucket);
  }
}

function collectEmptyExtractObjectPaths(
  fields: Record<string, NormalizedUiExtractField>,
  prefix = '',
): string[] {
  const emptyPaths: string[] = [];
  for (const [key, spec] of Object.entries(fields)) {
    const path = prefix ? `${prefix}.${key}` : key;
    if (spec.type === 'object') {
      const childKeys = Object.keys(spec.properties ?? {});
      if (childKeys.length === 0) {
        emptyPaths.push(path);
      } else {
        emptyPaths.push(
          ...collectEmptyExtractObjectPaths(spec.properties ?? {}, path),
        );
      }
    }
  }
  return emptyPaths;
}

function collectEmptyOutputObjectPaths(
  rows: readonly EditableOutputBindingRow[],
  prefix = '',
): string[] {
  const emptyPaths: string[] = [];
  for (const row of rows) {
    const path = prefix ? `${prefix}.${row.outputKey}` : row.outputKey;
    if (row.schemaType === 'object') {
      if (!row.children || row.children.length === 0) {
        emptyPaths.push(path);
      } else {
        emptyPaths.push(...collectEmptyOutputObjectPaths(row.children, path));
      }
    }
  }
  return emptyPaths;
}

function countWebSearchQueries(nodes: readonly WorkflowEditorNodeSpec[]): {
  totalQueries: number;
  firstSearchNodeId?: string;
} {
  let totalQueries = 0;
  let firstSearchNodeId: string | undefined;
  for (const node of nodes) {
    if (node.kind !== 'web.search') continue;
    if (!firstSearchNodeId) firstSearchNodeId = node.id;
    const queries = Array.isArray(node.params?.queries)
      ? node.params.queries.filter(
          (item): item is string =>
            typeof item === 'string' && item.trim().length > 0,
        )
      : [];
    totalQueries += queries.length;
  }
  return { totalQueries, firstSearchNodeId };
}

/**
 * 当网页搜索关键词总数超过当前 `limits.searchCalls` 时，自动抬高单次搜索预算上限（最高至平台硬上限），
 * 避免用户新增关键词或通过 AI 生成搜索词后试跑触发 `budget_exhausted` / `coverage_incomplete`。
 */
export function syncSearchCallsBudget(
  draft: WorkflowEditorDraft,
): WorkflowEditorDraft {
  const { totalQueries } = countWebSearchQueries(draft.nodes);
  if (totalQueries <= draft.limits.searchCalls) {
    return draft;
  }
  const nextSearchCalls = Math.min(
    totalQueries,
    WORKFLOW_UI_HARD_LIMITS.searchCalls,
  );
  if (nextSearchCalls === draft.limits.searchCalls) {
    return draft;
  }
  return {
    ...draft,
    limits: {
      ...draft.limits,
      searchCalls: nextSearchCalls,
    },
  };
}

/**
 * 前端即时草稿校验（与后端校验互补，用于断开上游、删除节点或字段改名后立即高亮失效引用）。
 */
export function collectInstantDraftIssues(
  draft: WorkflowEditorDraft,
  layout: WorkflowEditorLayout | null | undefined,
  capabilities: readonly WorkflowNodeCapabilityInfo[],
): WorkflowValidationIssue[] {
  const issues: WorkflowValidationIssue[] = [];
  const capMap = new Map(capabilities.map((cap) => [cap.kind as string, cap]));
  const nodeIds = new Set(draft.nodes.map((node) => node.id));

  if (draft.nodes.length === 0) {
    issues.push({
      path: '/nodes',
      code: 'dag_empty_nodes',
      message: '流程中还没有业务节点，请从左侧节点库添加至少一个来源节点',
    });
  }

  for (const reqId of draft.coverage.requiredInputs) {
    if (!nodeIds.has(reqId)) {
      issues.push({
        path: '/coverage/requiredInputs',
        code: 'broken_required_input',
        message: `必查来源「${reqId}」已不存在于当前画布中，请在「流程设置」中移除或恢复该节点`,
      });
    }
  }

  for (const node of draft.nodes) {
    const cap = capMap.get(node.kind);
    if (!cap) {
      issues.push({
        path: `/nodes/${node.id}/kind`,
        code: 'node_unknown_kind',
        message: `未知节点类型「${node.kind}」（只读保留，删除后才可保存执行版本）`,
        nodeId: node.id,
      });
      continue;
    }

    if (cap.minInputs > 0 && node.inputs.length < cap.minInputs) {
      issues.push({
        path: `/nodes/${node.id}/inputs`,
        code: 'node_missing_inputs',
        message: `节点「${getNodeDisplayLabel(node, layout, capMap)}」至少需要连接 ${cap.minInputs} 个上游节点`,
        nodeId: node.id,
      });
    }

    if (node.kind === 'ai.extract') {
      const normalized = normalizeUiExtractFields(node.params?.fields);
      const emptyObjects = collectEmptyExtractObjectPaths(normalized);
      for (const emptyPath of emptyObjects) {
        issues.push({
          path: `/nodes/${node.id}/params/fields/${emptyPath}`,
          code: 'empty_extract_object_field',
          message: `对象字段「${emptyPath}」至少需要添加 1 个子字段`,
          nodeId: node.id,
        });
      }
    }

    if (node.kind === 'rows.select') {
      const available = resolveAvailableUpstreamFields(
        draft,
        layout,
        capabilities,
        node.id,
      );
      const orderBy =
        typeof node.params.orderBy === 'string' ? node.params.orderBy : '';
      const orderCheck = validateFieldReference(orderBy, available);
      if (!orderCheck.valid) {
        issues.push({
          path: `/nodes/${node.id}/params/orderBy`,
          code: 'invalid_field_reference',
          message: `排序字段无效：${orderCheck.message}`,
          nodeId: node.id,
        });
      }
      const distinctBy =
        typeof node.params.distinctBy === 'string'
          ? node.params.distinctBy
          : '';
      if (distinctBy.trim()) {
        const distinctCheck = validateFieldReference(distinctBy, available, {
          allowEmpty: true,
        });
        if (!distinctCheck.valid) {
          issues.push({
            path: `/nodes/${node.id}/params/distinctBy`,
            code: 'invalid_field_reference',
            message: `去重字段无效：${distinctCheck.message}`,
            nodeId: node.id,
          });
        }
      }
    }
  }

  if (!draft.output.rows) {
    issues.push({
      path: '/output/rows',
      code: 'output_rows_missing',
      message: '尚未连接到「简报输出」终点，请拖线或使用列表辅助连接输出源',
      nodeId: WORKFLOW_OUTPUT_NODE_ID,
    });
  } else if (!nodeIds.has(draft.output.rows)) {
    issues.push({
      path: '/output/rows',
      code: 'output_rows_not_found',
      message: `输出终点引用的上游节点「${draft.output.rows}」不存在`,
      nodeId: WORKFLOW_OUTPUT_NODE_ID,
    });
  }

  const outputFields = resolveAvailableUpstreamFields(
    draft,
    layout,
    capabilities,
    WORKFLOW_OUTPUT_NODE_ID,
  );
  const shapeRefs = new Set<string>();
  collectShapeRefs(draft.output.shape, shapeRefs);
  for (const ref of shapeRefs) {
    if (ref === 'group.key') continue;
    const check = validateFieldReference(ref, outputFields);
    if (!check.valid) {
      issues.push({
        path: '/output/shape',
        code: 'broken_output_field_binding',
        message: `输出字段映射失效：${check.message}`,
        nodeId: WORKFLOW_OUTPUT_NODE_ID,
      });
    }
  }

  const inspectedOutput = inspectEditableOutputBindings(draft);
  if (inspectedOutput) {
    for (const emptyPath of collectEmptyOutputObjectPaths(
      inspectedOutput.rows,
    )) {
      issues.push({
        path: `/output/shape/${emptyPath}`,
        code: 'empty_output_object_field',
        message: `输出对象字段「${emptyPath}」至少需要包含 1 个子字段`,
        nodeId: WORKFLOW_OUTPUT_NODE_ID,
      });
    }
  }

  const nodesForSearchCheck = draft.output.rows
    ? collectReachableUpstreamNodes(draft, WORKFLOW_OUTPUT_NODE_ID)
    : draft.nodes;
  const { totalQueries, firstSearchNodeId } =
    countWebSearchQueries(nodesForSearchCheck);
  if (totalQueries > draft.limits.searchCalls) {
    const overHardLimit = totalQueries > WORKFLOW_UI_HARD_LIMITS.searchCalls;
    issues.push({
      path: '/limits/searchCalls',
      code: 'limits_search_calls_insufficient',
      message: overHardLimit
        ? `可达网页搜索节点共配置了 ${totalQueries} 条关键词，超出平台单次搜索上限（最多 ${WORKFLOW_UI_HARD_LIMITS.searchCalls} 次）；请精简搜索关键词总数`
        : `可达网页搜索节点共配置了 ${totalQueries} 条关键词，超出单次运行搜索预算上限（当前 ${draft.limits.searchCalls} 次）；请精简关键词或在「流程设置」中将搜索调用上限调至至少 ${totalQueries}`,
      ...(firstSearchNodeId ? { nodeId: firstSearchNodeId } : {}),
    });
  }

  return issues;
}

export type WorkflowEditorIssue = WorkflowValidationIssue & {
  origin: 'local' | 'server';
};

export function mergeWorkflowValidationIssues(
  local: readonly WorkflowValidationIssue[],
  server: readonly WorkflowValidationIssue[],
): WorkflowEditorIssue[] {
  const seen = new Set<string>();
  const combined = [
    ...local.map((issue) => ({ ...issue, origin: 'local' as const })),
    ...server.map((issue) => ({ ...issue, origin: 'server' as const })),
  ];
  return combined.filter((issue) => {
    const key = JSON.stringify([
      issue.code,
      issue.path,
      issue.nodeId ?? '',
      issue.edgeId ?? '',
    ]);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

export type EditableOutputStructureMode = 'list' | 'single_object';

export interface EditableOutputBindingRow {
  outputKey: string;
  /** 标量字段为 `row.*` / `evidence.*` 引用；`schemaType === 'object'` 时为空字符串。 */
  sourceRef: string;
  schemaType: WorkflowJsonSchemaScalarType | 'object';
  nullable?: boolean;
  enum?: Array<string | number>;
  description?: string;
  format?: 'date-time' | 'uri';
  minLength?: number;
  maxLength?: number;
  required: boolean;
  semantic?: WorkflowFieldSemanticSpec;
  /** 当 `schemaType === 'object'` 时的嵌套子字段列表。 */
  children?: EditableOutputBindingRow[];
}

export interface EditableOutputBindingsContext {
  mode: EditableOutputStructureMode;
  /** 外层数组属性名（如 `items` / `updates`），null 表示裸数组或单对象模式。 */
  listKey: string | null;
  rows: EditableOutputBindingRow[];
  arraySchema?: WorkflowJsonSchema;
}

function getScalarSchemaType(
  schema: WorkflowJsonSchema | undefined,
): WorkflowJsonSchemaScalarType {
  if (!schema) return 'string';
  if (typeof schema.type === 'string') {
    if (schema.type === 'object' || schema.type === 'array') return 'string';
    return schema.type;
  }
  if (Array.isArray(schema.type)) {
    return schema.type.find((item) => item !== 'null') ?? 'string';
  }
  return 'string';
}

function isSchemaNullable(schema: WorkflowJsonSchema | undefined): boolean {
  if (!schema) return false;
  if (schema.type === 'null') return true;
  return Array.isArray(schema.type) && schema.type.includes('null');
}

function semanticPointerForOutputPath(
  listKey: string | null,
  pathSegments: readonly string[],
  mode: EditableOutputStructureMode = 'list',
): string {
  const joined = pathSegments.join('/');
  if (mode === 'single_object') {
    return `/${joined}`;
  }
  return listKey ? `/${listKey}/*/${joined}` : `/*/${joined}`;
}

function inspectObjectBindingNodes(
  shapeObj: Record<string, WorkflowShapeNode>,
  schemaObj: WorkflowJsonSchema | undefined,
  fieldSemantics: Record<string, WorkflowFieldSemanticSpec> | undefined,
  listKey: string | null,
  mode: EditableOutputStructureMode,
  parentSegments: readonly string[],
  depth: number,
): EditableOutputBindingRow[] | null {
  if (depth > WORKFLOW_UI_HARD_LIMITS.maxExtractDepth + 1) {
    return null;
  }
  const requiredSet = new Set(schemaObj?.required ?? []);
  const rows: EditableOutputBindingRow[] = [];

  for (const [outputKey, fieldNode] of Object.entries(shapeObj)) {
    if (!fieldNode || typeof fieldNode !== 'object') {
      return null;
    }
    const propSchema = schemaObj?.properties?.[outputKey];
    const segments = [...parentSegments, outputKey];
    const ptr = semanticPointerForOutputPath(listKey, segments, mode);
    const semantic = fieldSemantics?.[ptr];

    if ('object' in fieldNode && fieldNode.object) {
      if (propSchema && propSchema.type !== 'object') {
        return null;
      }
      const children = inspectObjectBindingNodes(
        fieldNode.object,
        propSchema,
        fieldSemantics,
        listKey,
        mode,
        segments,
        depth + 1,
      );
      if (!children) return null;
      rows.push({
        outputKey,
        sourceRef: '',
        schemaType: 'object',
        ...(propSchema?.description
          ? { description: propSchema.description }
          : {}),
        required: requiredSet.has(outputKey),
        semantic: semantic ? { ...semantic } : undefined,
        children,
      });
      continue;
    }

    if (!('field' in fieldNode)) {
      // 存在 count / groupBy / 嵌套 each 等高级算子时退出简化可视化模式
      return null;
    }

    const scalarType = getScalarSchemaType(propSchema);
    const parsedEnum =
      scalarType !== 'boolean' &&
      scalarType !== 'null' &&
      Array.isArray(propSchema?.enum)
        ? parseEnumValuesForType(
            propSchema.enum.filter((item) => item !== null),
            scalarType,
          ).values
        : [];
    rows.push({
      outputKey,
      sourceRef: fieldNode.field,
      schemaType: scalarType,
      ...(isSchemaNullable(propSchema) ? { nullable: true } : {}),
      ...(parsedEnum.length > 0 ? { enum: parsedEnum } : {}),
      ...(propSchema?.description
        ? { description: propSchema.description }
        : {}),
      format: propSchema?.format,
      minLength: propSchema?.minLength,
      maxLength: propSchema?.maxLength,
      required: requiredSet.has(outputKey),
      semantic: semantic ? { ...semantic } : undefined,
    });
  }

  return rows;
}

/**
 * 解析标准输出绑定结构（支持标量字段及多层嵌套对象）：
 * - 列表结构（`{ [listKey]: [{...}] }` 或裸数组 `[{...}]`）
 * - 单对象结构（`{ first: { object: {...} } }`）
 * 分组计数（`groupBy` / `count`）等聚合结构返回 null 交由高级 JSON 视图处理。
 */
export function inspectEditableOutputBindings(
  draft: WorkflowEditorDraft,
): EditableOutputBindingsContext | null {
  let mode: EditableOutputStructureMode = 'list';
  let listKey: string | null = null;
  let itemShapeObj: Record<string, WorkflowShapeNode> | null = null;
  let arraySchema: WorkflowJsonSchema | undefined;
  let itemSchema: WorkflowJsonSchema | null = null;

  if ('object' in draft.output.shape) {
    const entries = Object.entries(draft.output.shape.object);
    if (entries.length === 1) {
      const [key, child] = entries[0];
      const arrSchema = draft.output.schema.properties?.[key];
      if (
        child &&
        'each' in child &&
        'object' in child.each &&
        arrSchema?.type === 'array' &&
        arrSchema.items?.type === 'object'
      ) {
        mode = 'list';
        listKey = key;
        itemShapeObj = child.each.object;
        arraySchema = arrSchema;
        itemSchema = arrSchema.items;
      }
    }
  } else if (
    'each' in draft.output.shape &&
    'object' in draft.output.shape.each &&
    draft.output.schema.type === 'array' &&
    draft.output.schema.items?.type === 'object'
  ) {
    mode = 'list';
    listKey = null;
    itemShapeObj = draft.output.shape.each.object;
    arraySchema = draft.output.schema;
    itemSchema = draft.output.schema.items;
  } else if (
    'first' in draft.output.shape &&
    'object' in draft.output.shape.first &&
    draft.output.schema.type === 'object'
  ) {
    mode = 'single_object';
    listKey = null;
    itemShapeObj = draft.output.shape.first.object;
    itemSchema = draft.output.schema;
  }

  if (!itemShapeObj || !itemSchema) {
    return null;
  }

  const rows = inspectObjectBindingNodes(
    itemShapeObj,
    itemSchema,
    draft.output.fieldSemantics,
    listKey,
    mode,
    [],
    1,
  );
  if (!rows) {
    return null;
  }

  return {
    mode,
    listKey,
    rows,
    ...(arraySchema ? { arraySchema } : {}),
  };
}

function serializeOutputBindingTree(
  rows: readonly EditableOutputBindingRow[],
  listKey: string | null,
  mode: EditableOutputStructureMode,
  parentSegments: readonly string[],
  semanticsOut: Record<string, WorkflowFieldSemanticSpec>,
): {
  shapeObj: Record<string, WorkflowShapeNode>;
  schemaObj: WorkflowJsonSchema;
} {
  const shapeObj: Record<string, WorkflowShapeNode> = {};
  const properties: Record<string, WorkflowJsonSchema> = {};
  const required: string[] = [];

  for (const row of rows) {
    const key = row.outputKey.trim();
    if (!key) continue;

    const segments = [...parentSegments, key];
    const trimmedDesc = row.description?.trim();

    if (row.semantic) {
      const cleaned: WorkflowFieldSemanticSpec = {};
      if (row.semantic.label?.trim()) cleaned.label = row.semantic.label.trim();
      if (row.semantic.unit?.trim()) cleaned.unit = row.semantic.unit.trim();
      if (row.semantic.timeMeaning?.trim()) {
        cleaned.timeMeaning = row.semantic.timeMeaning.trim();
      }
      if (row.semantic.aggregation?.trim()) {
        cleaned.aggregation = row.semantic.aggregation.trim();
      }
      if (Object.keys(cleaned).length > 0) {
        semanticsOut[semanticPointerForOutputPath(listKey, segments, mode)] =
          cleaned;
      }
    }

    if (row.schemaType === 'object') {
      const nested = serializeOutputBindingTree(
        row.children ?? [],
        listKey,
        mode,
        segments,
        semanticsOut,
      );
      shapeObj[key] = { object: nested.shapeObj };
      properties[key] = {
        ...nested.schemaObj,
        ...(trimmedDesc ? { description: trimmedDesc } : {}),
      };
      if (row.required) {
        required.push(key);
      }
      continue;
    }

    shapeObj[key] = { field: row.sourceRef };
    const scalarType = row.schemaType === 'null' ? 'string' : row.schemaType;
    const schemaType: WorkflowJsonSchema['type'] = row.nullable
      ? [scalarType, 'null']
      : scalarType;
    const cleanEnum =
      scalarType !== 'boolean' && row.enum && row.enum.length > 0
        ? parseEnumValuesForType(row.enum, scalarType).values
        : [];
    properties[key] = {
      type: schemaType,
      ...(trimmedDesc ? { description: trimmedDesc } : {}),
      ...(cleanEnum.length > 0
        ? { enum: row.nullable ? [...cleanEnum, null] : [...cleanEnum] }
        : {}),
      ...(row.format ? { format: row.format } : {}),
      ...(scalarType === 'string' && !row.format && cleanEnum.length === 0
        ? {
            minLength: row.minLength ?? 1,
            maxLength: row.maxLength ?? 500,
          }
        : {}),
    };
    if (row.required) {
      required.push(key);
    }
  }

  return {
    shapeObj,
    schemaObj: {
      type: 'object',
      additionalProperties: false,
      required,
      properties,
    },
  };
}

/**
 * 将可视化输出字段树写回 `draft.output.shape`、`schema` 与 `fieldSemantics`。
 */
export function applyOutputBindingChanges(
  draft: WorkflowEditorDraft,
  listKey: string | null,
  nextRows: readonly EditableOutputBindingRow[],
  maxItems?: number,
  options?: { mode?: EditableOutputStructureMode },
): WorkflowEditorDraft {
  const mode: EditableOutputStructureMode = options?.mode ?? 'list';
  const nextDraft = cloneJsonValue(draft);
  const nextSemantics: Record<string, WorkflowFieldSemanticSpec> = {};

  const { shapeObj, schemaObj: itemSchema } = serializeOutputBindingTree(
    nextRows,
    listKey,
    mode,
    [],
    nextSemantics,
  );

  if (mode === 'single_object') {
    nextDraft.output.shape = {
      first: {
        object: shapeObj,
      },
    };
    nextDraft.output.schema = itemSchema;
  } else if (listKey) {
    const prevArr = nextDraft.output.schema.properties?.[listKey];
    nextDraft.output.shape = {
      object: {
        [listKey]: {
          each: {
            object: shapeObj,
          },
        },
      },
    };
    nextDraft.output.schema = {
      type: 'object',
      additionalProperties: false,
      required: [listKey],
      properties: {
        [listKey]: {
          type: 'array',
          ...(maxItems !== undefined
            ? { maxItems }
            : prevArr?.maxItems !== undefined
              ? { maxItems: prevArr.maxItems }
              : {}),
          items: itemSchema,
        },
      },
    };
  } else {
    nextDraft.output.shape = {
      each: {
        object: shapeObj,
      },
    };
    nextDraft.output.schema = {
      type: 'array',
      ...(maxItems !== undefined
        ? { maxItems }
        : nextDraft.output.schema.maxItems !== undefined
          ? { maxItems: nextDraft.output.schema.maxItems }
          : {}),
      items: itemSchema,
    };
  }

  nextDraft.output.fieldSemantics =
    Object.keys(nextSemantics).length > 0 ? nextSemantics : undefined;

  return nextDraft;
}

function indexOutputRowsByPath(
  rows: readonly EditableOutputBindingRow[],
  prefix = '',
): Map<string, EditableOutputBindingRow> {
  const map = new Map<string, EditableOutputBindingRow>();
  for (const row of rows) {
    const path = prefix ? `${prefix}.${row.outputKey}` : row.outputKey;
    map.set(path, row);
    if (row.schemaType === 'object' && row.children) {
      for (const [childPath, childRow] of indexOutputRowsByPath(
        row.children,
        path,
      )) {
        map.set(childPath, childRow);
      }
    }
  }
  return map;
}

function buildOutputRowsFromExtractTree(
  fields: Record<string, NormalizedUiExtractField>,
  existingByPath: ReadonlyMap<string, EditableOutputBindingRow>,
  prefix = '',
): EditableOutputBindingRow[] {
  const out: EditableOutputBindingRow[] = [];
  for (const [key, spec] of Object.entries(fields)) {
    const path = prefix ? `${prefix}.${key}` : key;
    const prev = existingByPath.get(path);
    if (spec.type === 'object') {
      out.push({
        outputKey: key,
        sourceRef: '',
        schemaType: 'object',
        ...(spec.description.trim()
          ? { description: spec.description.trim() }
          : {}),
        required: prev ? prev.required : true,
        semantic: prev?.semantic ?? { label: key },
        children: buildOutputRowsFromExtractTree(
          spec.properties ?? {},
          existingByPath,
          path,
        ),
      });
      continue;
    }

    out.push({
      outputKey: key,
      sourceRef: `row.${path}`,
      schemaType: spec.type,
      ...(spec.nullable ? { nullable: true } : {}),
      ...(spec.enum?.length ? { enum: [...spec.enum] } : {}),
      ...(spec.description.trim()
        ? { description: spec.description.trim() }
        : {}),
      ...(prev?.format && spec.type === 'string'
        ? { format: prev.format }
        : {}),
      required: prev ? prev.required : true,
      semantic: prev?.semantic ?? { label: key },
    });
  }
  return out;
}

/**
 * 切换输出 JSON 结构形态（列表数组 vs 顶层单对象）。
 * 切换到单对象时自动设置 `deliveryMode = 'api_only'`、`readerView = null`
 * 与 `coverage.onEmpty = 'retain_previous'`，保证直接通过编译校验。
 */
export function switchOutputStructureMode(
  draft: WorkflowEditorDraft,
  targetMode: EditableOutputStructureMode,
): WorkflowEditorDraft {
  const inspected = inspectEditableOutputBindings(draft);
  if (inspected && inspected.mode === targetMode) {
    return draft;
  }

  let rows: EditableOutputBindingRow[] = inspected ? [...inspected.rows] : [];
  if (rows.length === 0) {
    const extractNode = draft.nodes.find((n) => n.kind === 'ai.extract');
    const aiFields = normalizeUiExtractFields(extractNode?.params?.fields);
    if (Object.keys(aiFields).length > 0) {
      rows = buildOutputRowsFromExtractTree(aiFields, new Map());
    } else {
      rows = [
        {
          outputKey: 'title',
          sourceRef: 'evidence.title',
          schemaType: 'string',
          required: true,
          semantic: { label: '标题' },
        },
      ];
    }
  }

  if (targetMode === 'single_object') {
    const applied = applyOutputBindingChanges(draft, null, rows, undefined, {
      mode: 'single_object',
    });
    applied.output.deliveryMode = 'api_only';
    applied.output.readerView = null;
    applied.coverage = {
      ...applied.coverage,
      onEmpty: 'retain_previous',
    };
    return applied;
  }

  const listKey = inspected?.listKey ?? 'items';
  const rowsSelectNode = draft.nodes.find((n) => n.kind === 'rows.select');
  const defaultMax =
    typeof rowsSelectNode?.params?.take === 'number'
      ? rowsSelectNode.params.take
      : 20;
  return applyOutputBindingChanges(draft, listKey, rows, defaultMax, {
    mode: 'list',
  });
}

/**
 * 将 `ai.extract` 节点的自定义字段树（含嵌套对象、类型、提取描述、枚举与可空性）一键同步到输出终点。
 * - 若为 `reader_and_api` 列表模式，自动保留末尾的顶层 `evidence.*` 元数据字段（如 `sourceUrl`），避免破坏阅读卡片映射；
 * - 若指定 `targetMode: 'single_object'` 或当前已是单对象模式，仅输出提取字段树并同步契约描述。
 */
export function syncExtractFieldsToOutput(
  draft: WorkflowEditorDraft,
  options?: { targetMode?: EditableOutputStructureMode },
): WorkflowEditorDraft {
  const extractNode = draft.nodes.find((n) => n.kind === 'ai.extract');
  if (!extractNode) return draft;
  const aiFields = normalizeUiExtractFields(extractNode.params?.fields);
  const aiEntries = Object.entries(aiFields);
  if (aiEntries.length === 0) return draft;

  const currentInspected = inspectEditableOutputBindings(draft);
  const targetMode: EditableOutputStructureMode =
    options?.targetMode ?? currentInspected?.mode ?? 'list';

  const existingByPath = indexOutputRowsByPath(currentInspected?.rows ?? []);
  const syncedRows = buildOutputRowsFromExtractTree(aiFields, existingByPath);

  // 在列表模式 + 阅读页模式下保留非 row.* 的顶层证据元数据字段（如 sourceUrl / observedAt）
  const effectiveDelivery =
    targetMode === 'single_object'
      ? 'api_only'
      : (draft.output.deliveryMode ?? 'reader_and_api');
  if (
    targetMode === 'list' &&
    effectiveDelivery === 'reader_and_api' &&
    currentInspected
  ) {
    const usedKeys = new Set(syncedRows.map((r) => r.outputKey));
    for (const prevRow of currentInspected.rows) {
      if (
        prevRow.schemaType !== 'object' &&
        prevRow.sourceRef.startsWith('evidence.') &&
        !usedKeys.has(prevRow.outputKey)
      ) {
        syncedRows.push(prevRow);
      }
    }
  }

  const listKey =
    targetMode === 'single_object'
      ? null
      : (currentInspected?.listKey ?? 'items');
  const nextDraft = applyOutputBindingChanges(
    draft,
    listKey,
    syncedRows,
    undefined,
    { mode: targetMode },
  );

  if (targetMode === 'single_object') {
    nextDraft.output.deliveryMode = 'api_only';
    nextDraft.output.readerView = null;
    nextDraft.coverage = {
      ...nextDraft.coverage,
      onEmpty: 'retain_previous',
    };
  } else if (
    nextDraft.output.readerView &&
    nextDraft.output.readerView.layout === 'list'
  ) {
    const topScalarEntries = aiEntries.filter(([, s]) => s.type !== 'object');
    const firstStringKey =
      topScalarEntries.find(
        ([, s]) => s.type === 'string' && !s.nullable,
      )?.[0] ??
      topScalarEntries[0]?.[0] ??
      aiEntries[0][0];
    const validOutputKeys = new Set(
      syncedRows
        .filter((r) => r.schemaType !== 'object')
        .map((r) => r.outputKey),
    );
    const rv = nextDraft.output.readerView;
    nextDraft.output.readerView = {
      ...rv,
      title: validOutputKeys.has(rv.title) ? rv.title : firstStringKey,
      summary:
        rv.summary && validOutputKeys.has(rv.summary) ? rv.summary : undefined,
    };
  }

  // 同步清理 rows.select 中已失效的 row.* 引用，并在单对象模式下将保留条数同步为 1
  const validAiScalarPathSet = new Set(
    flattenUiExtractScalarFields(aiFields).map((item) => item.path),
  );
  nextDraft.nodes = nextDraft.nodes.map((node) => {
    if (node.kind !== 'rows.select') return node;
    const nextParams = { ...node.params };
    if (
      typeof nextParams.orderBy === 'string' &&
      nextParams.orderBy.startsWith('row.') &&
      !validAiScalarPathSet.has(nextParams.orderBy.slice(4))
    ) {
      nextParams.orderBy = 'evidence.observedAt';
    }
    if (
      typeof nextParams.distinctBy === 'string' &&
      nextParams.distinctBy.startsWith('row.') &&
      !validAiScalarPathSet.has(nextParams.distinctBy.slice(4))
    ) {
      delete nextParams.distinctBy;
    }
    if (targetMode === 'single_object') {
      nextParams.take = 1;
    }
    return { ...node, params: nextParams };
  });

  return nextDraft;
}

export interface ExtractOutputSyncDrift {
  missingInOutput: string[];
  removedFromExtract: string[];
  mismatchedFields: string[];
  staleRowsSelectRefs: string[];
  hasDrift: boolean;
}

function collectOutputScalarLeafRows(
  rows: readonly EditableOutputBindingRow[],
  prefix = '',
): Array<{ outputPath: string; row: EditableOutputBindingRow }> {
  const out: Array<{ outputPath: string; row: EditableOutputBindingRow }> = [];
  for (const row of rows) {
    const path = prefix ? `${prefix}.${row.outputKey}` : row.outputKey;
    if (row.schemaType === 'object') {
      if (row.children) {
        out.push(...collectOutputScalarLeafRows(row.children, path));
      }
    } else {
      out.push({ outputPath: path, row });
    }
  }
  return out;
}

/**
 * 检测 `ai.extract` 字段树与下游 `rows.select` / `__output__` 之间是否存在未同步偏差，
 * 用于在属性面板给出防呆告警与高亮「同步字段至输出终点」按钮。
 */
export function detectExtractOutputSyncDrift(
  draft: WorkflowEditorDraft,
): ExtractOutputSyncDrift | null {
  const extractNode = draft.nodes.find((n) => n.kind === 'ai.extract');
  if (!extractNode) return null;

  const aiFields = normalizeUiExtractFields(extractNode.params?.fields);
  const aiScalarLeaves = flattenUiExtractScalarFields(aiFields);
  const aiScalarByPath = new Map(
    aiScalarLeaves.map((item) => [item.path, item.spec]),
  );

  const staleRowsSelectRefs: string[] = [];
  const seenStaleSelect = new Set<string>();
  for (const node of draft.nodes) {
    if (node.kind !== 'rows.select') continue;
    for (const refKey of ['orderBy', 'distinctBy'] as const) {
      const refVal = node.params?.[refKey];
      if (typeof refVal === 'string' && refVal.startsWith('row.')) {
        const fieldPath = refVal.slice(4);
        if (!aiScalarByPath.has(fieldPath) && !seenStaleSelect.has(fieldPath)) {
          seenStaleSelect.add(fieldPath);
          staleRowsSelectRefs.push(fieldPath);
        }
      }
    }
  }

  const missingInOutput: string[] = [];
  const removedFromExtract: string[] = [];
  const mismatchedFields: string[] = [];

  const inspected = inspectEditableOutputBindings(draft);
  if (inspected) {
    const referencedAiPaths = new Set<string>();
    const seenRemoved = new Set<string>();
    const seenMismatched = new Set<string>();

    const leafBindings = collectOutputScalarLeafRows(inspected.rows);
    for (const { outputPath, row } of leafBindings) {
      if (!row.sourceRef.startsWith('row.')) continue;
      const aiPath = row.sourceRef.slice(4);
      referencedAiPaths.add(aiPath);
      const spec = aiScalarByPath.get(aiPath);
      if (!spec) {
        if (!seenRemoved.has(aiPath)) {
          seenRemoved.add(aiPath);
          removedFromExtract.push(aiPath);
        }
        continue;
      }

      const typeMismatch = row.schemaType !== spec.type;
      const nullableMismatch = Boolean(row.nullable) !== spec.nullable;
      const aiEnum = spec.enum ?? [];
      const outEnum = row.enum ?? [];
      const enumMismatch =
        aiEnum.length !== outEnum.length ||
        aiEnum.some((v, idx) => outEnum[idx] !== v);
      const descMismatch =
        spec.description.trim() !== '' &&
        (row.description ?? '').trim() !== spec.description.trim();

      if (
        (typeMismatch || nullableMismatch || enumMismatch || descMismatch) &&
        !seenMismatched.has(outputPath)
      ) {
        seenMismatched.add(outputPath);
        mismatchedFields.push(outputPath);
      }
    }

    for (const { path } of aiScalarLeaves) {
      if (!referencedAiPaths.has(path)) {
        missingInOutput.push(path);
      }
    }
  }

  const hasDrift =
    missingInOutput.length > 0 ||
    removedFromExtract.length > 0 ||
    mismatchedFields.length > 0 ||
    staleRowsSelectRefs.length > 0;

  return {
    missingInOutput,
    removedFromExtract,
    mismatchedFields,
    staleRowsSelectRefs,
    hasDrift,
  };
}
