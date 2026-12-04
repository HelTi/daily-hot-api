import type {
  WorkflowEditorDraft,
  WorkflowEditorLayout,
  WorkflowEditorNodeSpec,
  WorkflowExtractFieldType,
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

export type WorkflowFieldValueType =
  WorkflowExtractFieldType | 'uri' | 'date-time';

export interface WorkflowUpstreamFieldOption {
  /** 标准引用路径，例如 `row.headline` 或 `evidence.publishedAt`。 */
  ref: string;
  /** 来源分组：`row` 来自 AI 提取节点，`evidence` 来自证据元数据。 */
  group: 'row' | 'evidence';
  fieldKey: string;
  sourceNodeId: string | null;
  sourceNodeLabel: string;
  fieldLabel: string;
  valueType: WorkflowFieldValueType;
  /** 给人看的完整展示名：`节点显示名 → 中文字段名（类型）`。 */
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

function isValidExtractType(raw: unknown): raw is WorkflowExtractFieldType {
  return (
    raw === 'string' ||
    raw === 'number' ||
    raw === 'integer' ||
    raw === 'boolean'
  );
}

/**
 * 解析目标节点（或 `__output__`）当前可引用的所有上游 `row.*` 与 `evidence.*` 字段。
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
    const rawFields = node.params?.fields;
    if (
      !rawFields ||
      typeof rawFields !== 'object' ||
      Array.isArray(rawFields)
    ) {
      continue;
    }
    const sourceLabel = getNodeDisplayLabel(node, layout, capMap);
    for (const [fieldKey, fieldTypeRaw] of Object.entries(rawFields)) {
      if (!fieldKey) continue;
      const ref = `row.${fieldKey}`;
      if (seenRefs.has(ref)) continue;
      seenRefs.add(ref);
      const valueType: WorkflowExtractFieldType = isValidExtractType(
        fieldTypeRaw,
      )
        ? fieldTypeRaw
        : 'string';
      const typeLabel = FIELD_VALUE_TYPE_LABELS[valueType];
      options.push({
        ref,
        group: 'row',
        fieldKey,
        sourceNodeId: node.id,
        sourceNodeLabel: sourceLabel,
        fieldLabel: fieldKey,
        valueType,
        displayLabel: `${sourceLabel} → ${fieldKey}（${typeLabel}）`,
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

export interface EditableOutputBindingRow {
  outputKey: string;
  sourceRef: string;
  schemaType: WorkflowJsonSchemaScalarType;
  format?: 'date-time' | 'uri';
  minLength?: number;
  maxLength?: number;
  required: boolean;
  semantic?: WorkflowFieldSemanticSpec;
}

export interface EditableOutputBindingsContext {
  /** 外层数组属性名（如 `items` / `updates`），null 表示裸数组。 */
  listKey: string | null;
  rows: EditableOutputBindingRow[];
  arraySchema: WorkflowJsonSchema;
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

function semanticPointerForOutputField(
  listKey: string | null,
  outputKey: string,
): string {
  return listKey ? `/${listKey}/*/${outputKey}` : `/*/${outputKey}`;
}

/**
 * 解析标准列表输出绑定结构（单层 `{ [listKey]: [{...}] }` 或裸数组 `[{...}]`），
 * 以便属性面板用可视化字段表配对上游字段。分组或复杂结构返回 null 交由高级 JSON 视图处理。
 */
export function inspectEditableOutputBindings(
  draft: WorkflowEditorDraft,
): EditableOutputBindingsContext | null {
  let listKey: string | null = null;
  let itemShapeObj: Record<string, WorkflowShapeNode> | null = null;
  let arraySchema: WorkflowJsonSchema | null = null;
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
    listKey = null;
    itemShapeObj = draft.output.shape.each.object;
    arraySchema = draft.output.schema;
    itemSchema = draft.output.schema.items;
  }

  if (!itemShapeObj || !arraySchema || !itemSchema) {
    return null;
  }

  const requiredSet = new Set(itemSchema.required ?? []);
  const rows: EditableOutputBindingRow[] = [];

  for (const [outputKey, fieldNode] of Object.entries(itemShapeObj)) {
    if (
      !fieldNode ||
      typeof fieldNode !== 'object' ||
      !('field' in fieldNode)
    ) {
      // 存在 count/嵌套 object 等复杂算子时退出简化可视化模式
      return null;
    }
    const propSchema = itemSchema.properties?.[outputKey];
    const ptr = semanticPointerForOutputField(listKey, outputKey);
    const semantic = draft.output.fieldSemantics?.[ptr];
    rows.push({
      outputKey,
      sourceRef: fieldNode.field,
      schemaType: getScalarSchemaType(propSchema),
      format: propSchema?.format,
      minLength: propSchema?.minLength,
      maxLength: propSchema?.maxLength,
      required: requiredSet.has(outputKey),
      semantic: semantic ? { ...semantic } : undefined,
    });
  }

  return {
    listKey,
    rows,
    arraySchema,
  };
}

/**
 * 将可视化输出字段表写回 `draft.output.shape`、`schema` 与 `fieldSemantics`。
 */
export function applyOutputBindingChanges(
  draft: WorkflowEditorDraft,
  listKey: string | null,
  nextRows: readonly EditableOutputBindingRow[],
  maxItems?: number,
): WorkflowEditorDraft {
  const nextDraft = cloneJsonValue(draft);

  const shapeObj: Record<string, WorkflowShapeNode> = {};
  const properties: Record<string, WorkflowJsonSchema> = {};
  const required: string[] = [];
  const nextSemantics: Record<string, WorkflowFieldSemanticSpec> = {};

  // 先保留非当前条目路径的语义声明
  const prefix = listKey ? `/${listKey}/*/` : '/*/';
  if (nextDraft.output.fieldSemantics) {
    for (const [ptr, sem] of Object.entries(nextDraft.output.fieldSemantics)) {
      if (!ptr.startsWith(prefix)) {
        nextSemantics[ptr] = sem;
      }
    }
  }

  for (const row of nextRows) {
    const key = row.outputKey.trim();
    if (!key) continue;

    shapeObj[key] = { field: row.sourceRef };
    properties[key] = {
      type: row.schemaType,
      ...(row.format ? { format: row.format } : {}),
      ...(row.schemaType === 'string' && !row.format
        ? {
            minLength: row.minLength ?? 1,
            maxLength: row.maxLength ?? 500,
          }
        : {}),
    };
    if (row.required) {
      required.push(key);
    }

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
        nextSemantics[semanticPointerForOutputField(listKey, key)] = cleaned;
      }
    }
  }

  const itemSchema: WorkflowJsonSchema = {
    type: 'object',
    additionalProperties: false,
    required,
    properties,
  };

  if (listKey) {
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
