import type {
  WorkflowJsonSchema,
  WorkflowNodeSpec,
  WorkflowValidationIssue,
} from '../workflow.types';
import { WORKFLOW_OUTPUT_NODE_ID } from './limits';
import {
  type NormalizedExtractScalarFieldSpec,
  collectExtractScalarFieldMap,
} from './node-registry';
import type { ShapeBindingIndex } from './projector';

/**
 * 输出投影（shape）、公开 JSON 契约（schema）与节点产出字段之间的静态一致性校验。
 *
 * 编译器原先只分别校验 shape 绑定是否存在、schema 是否是受限 Draft-07 子集，
 * 但两者之间没有交叉校验：把 AI 字段类型从 string 改成 number、把 shape 绑定换到
 * 数字字段、或把运行时可能为 null 的 evidence.publishedAt 绑到非可空必填字段，
 * 都能编译通过并作为同主版修订立即激活，导致下一期起每次执行输出校验失败。
 * 这里在发布前拒绝这类“编译通过但必然运行失败”的定义。
 */

export type ContractSourceType = 'string' | 'number' | 'integer' | 'boolean';

export interface ContractBindingTypes {
  /** 输出 JSON Pointer（数组项用 `*`）-> 绑定字段的静态标量类型。 */
  types: Record<string, ContractSourceType>;
  /** 运行时可能为 null 的绑定路径。 */
  nullable: Set<string>;
  /** 绑定来源声明的枚举值限制（若存在）。 */
  enums: Record<string, Array<string | number>>;
}

export interface ContractConsistencyResult {
  issues: WorkflowValidationIssue[];
  bindingTypes: ContractBindingTypes;
}

const EVIDENCE_FIELD_TYPES: Record<string, ContractSourceType> = {
  ref: 'string',
  source: 'string',
  sourceName: 'string',
  url: 'string',
  canonicalUrl: 'string',
  title: 'string',
  excerpt: 'string',
  observedAt: 'string',
  publishedAt: 'string',
};

const ACQUISITION_KINDS = new Set([
  'web.search',
  'official.read',
  'hot.list',
  'history.read',
]);

/** 只有官方原文节点的 requirePublishedAt=true 能保证发布时间非空。 */
const PUBLISHED_AT_GUARANTEE_KIND = 'official.read';

function escapePointer(segment: string): string {
  return segment.replace(/~/g, '~0').replace(/\//g, '~1');
}

function unescapePointer(segment: string): string {
  return segment.replace(/~1/g, '/').replace(/~0/g, '~');
}

function joinPointer(base: string, segment: string): string {
  return `${base}/${escapePointer(segment)}`;
}

function shapePathToSpecPath(pointer: string): string {
  return `/output/shape${pointer}`;
}

function schemaTypes(schema: WorkflowJsonSchema): Set<string> {
  const raw = schema.type;
  return new Set(Array.isArray(raw) ? raw : [raw]);
}

function isObjectSchema(schema: WorkflowJsonSchema | undefined): boolean {
  return Boolean(schema && schemaTypes(schema).has('object'));
}

function resolveSchemaNode(
  root: WorkflowJsonSchema,
  pointer: string,
): WorkflowJsonSchema | null {
  if (pointer === '') return root;
  if (!pointer.startsWith('/')) return null;
  let current: WorkflowJsonSchema | undefined = root;
  for (const rawSegment of pointer.slice(1).split('/')) {
    if (!current) return null;
    const segment = unescapePointer(rawSegment);
    if (segment === '*') {
      current = current.items;
      continue;
    }
    current = current.properties?.[segment];
  }
  return current ?? null;
}

function collectAiFieldSpecs(
  nodes: readonly WorkflowNodeSpec[],
): Record<string, NormalizedExtractScalarFieldSpec> {
  const result: Record<string, NormalizedExtractScalarFieldSpec> = {};
  for (const node of nodes) {
    if (node.kind !== 'ai.extract') continue;
    const normalized = collectExtractScalarFieldMap(node.params.fields);
    for (const [name, spec] of Object.entries(normalized)) {
      result[name] = spec;
    }
  }
  return result;
}

/**
 * 从最终输出节点向上找“最近的采集节点”（遇到采集节点就停止继续向上），
 * 用于判断进入输出的证据实际来自哪些采集器。
 */
function collectNearestAcquisitionNodes(
  nodes: readonly WorkflowNodeSpec[],
  outputRowsId: string,
): WorkflowNodeSpec[] {
  const byId = new Map(nodes.map((node) => [node.id, node]));
  const visited = new Set<string>();
  const acquisitions: WorkflowNodeSpec[] = [];
  const stack = [outputRowsId];
  while (stack.length > 0) {
    const id = stack.pop()!;
    if (visited.has(id)) continue;
    visited.add(id);
    const node = byId.get(id);
    if (!node) continue;
    if (ACQUISITION_KINDS.has(node.kind)) {
      acquisitions.push(node);
      continue;
    }
    for (const input of node.inputs) stack.push(input);
  }
  return acquisitions;
}

function publishedAtGuaranteed(
  nodes: readonly WorkflowNodeSpec[],
  outputRowsId: string,
): boolean {
  const acquisitions = collectNearestAcquisitionNodes(nodes, outputRowsId);
  if (acquisitions.length === 0) return false;
  return acquisitions.every(
    (node) =>
      node.kind === PUBLISHED_AT_GUARANTEE_KIND &&
      node.params.requirePublishedAt === true,
  );
}

interface ResolvedRefType {
  type: ContractSourceType | null;
  nullable: boolean;
  enum?: Array<string | number>;
}

function resolveRefType(
  refPath: string,
  rowFields: Record<string, NormalizedExtractScalarFieldSpec>,
  publishedAtSafe: boolean,
): ResolvedRefType {
  const dotIdx = refPath.indexOf('.');
  if (dotIdx < 0) return { type: null, nullable: false };
  const root = refPath.slice(0, dotIdx);
  const member = refPath.slice(dotIdx + 1);
  if (root === 'evidence' && member) {
    return {
      type: EVIDENCE_FIELD_TYPES[member] ?? null,
      nullable: member === 'publishedAt' && !publishedAtSafe ? true : false,
    };
  }
  if (root === 'row' && member) {
    const spec = rowFields[member];
    return {
      type: spec?.type ?? null,
      nullable: spec?.nullable ?? false,
      ...(spec?.enum?.length ? { enum: spec.enum } : {}),
    };
  }
  return { type: null, nullable: false };
}

function findEnclosingGroupPath(
  outputPath: string,
  groupTypes: ReadonlyMap<string, ResolvedRefType>,
): string | null {
  let match: string | null = null;
  for (const groupPath of groupTypes.keys()) {
    if (outputPath === groupPath || outputPath.startsWith(`${groupPath}/`)) {
      if (match === null || groupPath.length > match.length) {
        match = groupPath;
      }
    }
  }
  return match;
}

export function buildContractBindingTypes(input: {
  shapeIndex: ShapeBindingIndex;
  nodes: readonly WorkflowNodeSpec[];
  outputRowsId: string;
}): ContractBindingTypes {
  const rowFields = collectAiFieldSpecs(input.nodes);
  const publishedAtSafe = publishedAtGuaranteed(
    input.nodes,
    input.outputRowsId,
  );

  const groupTypes = new Map<string, ResolvedRefType>();
  for (const [groupPath, byRef] of Object.entries(
    input.shapeIndex.groupByBindings,
  )) {
    groupTypes.set(
      groupPath,
      resolveRefType(byRef, rowFields, publishedAtSafe),
    );
  }

  const types: Record<string, ContractSourceType> = {};
  const nullable = new Set<string>();
  const enums: Record<string, Array<string | number>> = {};
  for (const [outputPath, refPath] of Object.entries(
    input.shapeIndex.fieldBindings,
  )) {
    let resolved: ResolvedRefType;
    if (refPath === 'group.key') {
      const groupPath = findEnclosingGroupPath(outputPath, groupTypes);
      resolved = groupPath
        ? (groupTypes.get(groupPath) ?? { type: null, nullable: false })
        : { type: null, nullable: false };
    } else {
      resolved = resolveRefType(refPath, rowFields, publishedAtSafe);
    }
    if (resolved.type) types[outputPath] = resolved.type;
    if (resolved.nullable) nullable.add(outputPath);
    if (resolved.enum?.length) enums[outputPath] = resolved.enum;
  }

  return { types, nullable, enums };
}

function isTypeCompatible(
  sourceType: ContractSourceType,
  declared: ReadonlySet<string>,
): boolean {
  switch (sourceType) {
    case 'string':
      return declared.has('string');
    case 'boolean':
      return declared.has('boolean');
    case 'number':
      return declared.has('number');
    case 'integer':
      return declared.has('integer') || declared.has('number');
  }
}

function formatDeclaredTypes(declared: ReadonlySet<string>): string {
  return [...declared].join(' | ');
}

/**
 * 校验 schema 中每个必填字段都能被 shape 生产出来，并递归数组项。
 */
function checkRequiredFieldsProduced(
  schema: WorkflowJsonSchema | undefined,
  pointer: string,
  shapeIndex: ShapeBindingIndex,
  issues: WorkflowValidationIssue[],
): void {
  if (!schema) return;
  const types = schemaTypes(schema);

  if (types.has('array')) {
    checkRequiredFieldsProduced(
      schema.items,
      `${pointer}/*`,
      shapeIndex,
      issues,
    );
    return;
  }

  if (!types.has('object')) return;

  for (const requiredKey of schema.required ?? []) {
    const childPointer = joinPointer(pointer, requiredKey);
    const produced =
      shapeIndex.nodeKinds[childPointer] !== undefined ||
      shapeIndex.fieldBindings[childPointer] !== undefined;
    if (!produced) {
      issues.push({
        path: shapePathToSpecPath(childPointer),
        code: 'contract_required_field_unproduced',
        message: `契约必填字段 "${requiredKey}" 在输出投影中没有对应绑定，发布后必然校验失败`,
        nodeId: WORKFLOW_OUTPUT_NODE_ID,
      });
      continue;
    }
    const childSchema = isObjectSchema(schema)
      ? schema.properties?.[requiredKey]
      : undefined;
    checkRequiredFieldsProduced(childSchema, childPointer, shapeIndex, issues);
  }
}

/**
 * 校验 shape ↔ schema ↔ 节点产出的类型一致性，并返回每个绑定路径的静态类型，
 * 供 `validateReaderView` 继续校验阅读映射字段类型。
 */
export function validateContractConsistency(input: {
  shapeIndex: ShapeBindingIndex;
  schema: WorkflowJsonSchema;
  nodes: readonly WorkflowNodeSpec[];
  outputRowsId: string;
}): ContractConsistencyResult {
  const issues: WorkflowValidationIssue[] = [];
  const bindingTypes = buildContractBindingTypes({
    shapeIndex: input.shapeIndex,
    nodes: input.nodes,
    outputRowsId: input.outputRowsId,
  });

  const allShapePaths = new Set([
    ...Object.keys(input.shapeIndex.nodeKinds),
    ...Object.keys(input.shapeIndex.fieldBindings),
  ]);

  for (const pointer of allShapePaths) {
    const schemaNode = resolveSchemaNode(input.schema, pointer);
    if (!schemaNode) {
      issues.push({
        path: shapePathToSpecPath(pointer),
        code: 'contract_missing_schema_field',
        message: `投影字段 "${pointer || '/'}" 未在公开输出契约中声明，发布后会被 additionalProperties/类型校验拒绝`,
        nodeId: WORKFLOW_OUTPUT_NODE_ID,
      });
      continue;
    }

    const kind = input.shapeIndex.nodeKinds[pointer];
    const declared = schemaTypes(schemaNode);

    if (kind === 'object') {
      if (!declared.has('object')) {
        issues.push({
          path: shapePathToSpecPath(pointer),
          code: 'contract_shape_kind_mismatch',
          message: `投影节点 "${pointer || '/'}" 是对象，契约声明为 ${formatDeclaredTypes(declared)}`,
          nodeId: WORKFLOW_OUTPUT_NODE_ID,
        });
      }
      continue;
    }

    if (kind === 'each' || kind === 'groupBy') {
      if (!declared.has('array')) {
        issues.push({
          path: shapePathToSpecPath(pointer),
          code: 'contract_shape_kind_mismatch',
          message: `投影节点 "${pointer || '/'}" 是数组，契约声明为 ${formatDeclaredTypes(declared)}`,
          nodeId: WORKFLOW_OUTPUT_NODE_ID,
        });
      }
      continue;
    }

    if (kind === 'count') {
      if (!declared.has('integer') && !declared.has('number')) {
        issues.push({
          path: shapePathToSpecPath(pointer),
          code: 'contract_type_mismatch',
          message: `投影节点 "${pointer || '/'}" 是计数（integer），契约声明为 ${formatDeclaredTypes(declared)}`,
          nodeId: WORKFLOW_OUTPUT_NODE_ID,
        });
      }
      continue;
    }

    // kind === 'field'
    const sourceType = bindingTypes.types[pointer];
    if (!sourceType) continue;
    if (bindingTypes.nullable.has(pointer) && !declared.has('null')) {
      const refBinding = input.shapeIndex.fieldBindings[pointer] ?? '';
      const hint = refBinding.startsWith('row.')
        ? `请将输出契约字段类型声明为 ["${sourceType}", "null"]，或在 AI 提取节点中关闭该字段的“允许为空”`
        : '必要时应在官方读取节点启用 requirePublishedAt，或将契约字段声明为可空类型';
      issues.push({
        path: shapePathToSpecPath(pointer),
        code: 'contract_nullable_binding',
        message: `投影字段 "${pointer}" 绑定的来源在运行时可能为 null，但契约未声明 null 类型（${hint}）`,
        nodeId: WORKFLOW_OUTPUT_NODE_ID,
      });
      continue;
    }
    if (
      bindingTypes.nullable.has(pointer) &&
      Array.isArray(schemaNode.enum) &&
      !schemaNode.enum.includes(null)
    ) {
      issues.push({
        path: shapePathToSpecPath(pointer),
        code: 'contract_nullable_binding',
        message: `投影字段 "${pointer}" 运行时可能为 null，但契约 enum 未包含 null（请重新同步输出字段或将 null 加入 enum）`,
        nodeId: WORKFLOW_OUTPUT_NODE_ID,
      });
      continue;
    }
    if (!isTypeCompatible(sourceType, declared)) {
      issues.push({
        path: shapePathToSpecPath(pointer),
        code: 'contract_type_mismatch',
        message: `投影字段 "${pointer}" 绑定来源类型为 ${sourceType}，契约声明为 ${formatDeclaredTypes(declared)}，发布后输出校验必然失败`,
        nodeId: WORKFLOW_OUTPUT_NODE_ID,
      });
      continue;
    }
    const sourceEnum = bindingTypes.enums[pointer];
    if (sourceEnum && Array.isArray(schemaNode.enum)) {
      const schemaEnumSet = new Set(schemaNode.enum);
      const missing = sourceEnum.filter((v) => !schemaEnumSet.has(v));
      if (missing.length > 0) {
        issues.push({
          path: shapePathToSpecPath(pointer),
          code: 'contract_enum_mismatch',
          message: `投影字段 "${pointer}" 绑定来源的枚举值与输出契约 enum 不一致（缺少 ${missing.map((v) => JSON.stringify(v)).join(', ')}），请重新同步输出字段`,
          nodeId: WORKFLOW_OUTPUT_NODE_ID,
        });
      }
    }
  }

  checkRequiredFieldsProduced(input.schema, '', input.shapeIndex, issues);

  return { issues, bindingTypes };
}
