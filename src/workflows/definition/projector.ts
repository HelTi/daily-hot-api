import type {
  WorkflowEvidenceItem,
  WorkflowExtractedRow,
  WorkflowShapeNode,
  WorkflowValidationIssue,
} from '../workflow.types';
import {
  EVIDENCE_META_FIELDS,
  FORBIDDEN_PROPERTY_NAMES,
  WORKFLOW_MAX_DEPTH,
  WORKFLOW_MAX_EXTRACT_DEPTH,
  WORKFLOW_MAX_FIELDS,
  isSafePropertyName,
} from './limits';

export type ShapeNodeKindTag =
  'object' | 'each' | 'groupBy' | 'field' | 'count';

export interface ShapeBindingIndex {
  // 每个输出模板路径的节点类型，数组项用 * 表示，例如 /updates -> each、/updates/<item> -> object。
  nodeKinds: Record<string, ShapeNodeKindTag>;
  // 每个标量字段输出路径对应的源字段绑定，例如 /updates/<item>/sourceUrl -> evidence.canonicalUrl。
  fieldBindings: Record<string, string>;
  // 每个 groupBy 输出路径对应的分组字段绑定，例如 /groups -> evidence.source。
  groupByBindings: Record<string, string>;
}

interface ShapeScope {
  inEach: boolean;
  inFirst: boolean;
  inGroup: boolean;
}

interface ShapeWalkState {
  fieldCount: number;
  nodeKinds: Record<string, ShapeNodeKindTag>;
  fieldBindings: Record<string, string>;
  groupByBindings: Record<string, string>;
}

function escapePointer(segment: string): string {
  return segment.replace(/~/g, '~0').replace(/\//g, '~1');
}

function joinPointer(base: string, segment: string): string {
  return `${base}/${escapePointer(segment)}`;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function validateFieldReference(
  refPath: string,
  specPath: string,
  declaredRowFields: ReadonlySet<string>,
  scope: ShapeScope,
  allowRowOrEvidenceWithoutEach: boolean,
  issues: WorkflowValidationIssue[],
): void {
  if (typeof refPath !== 'string' || refPath.trim() === '') {
    issues.push({
      path: specPath,
      code: 'shape_invalid_field_ref',
      message: '字段绑定路径不能为空',
    });
    return;
  }

  const parts = refPath.split('.');
  if (parts.length < 2) {
    issues.push({
      path: specPath,
      code: 'shape_invalid_field_ref',
      message: `不支持的字段路径 "${refPath}"，需为 row.<字段>、evidence.<元数据> 或 group.key`,
    });
    return;
  }

  const root = parts[0];
  if (root === 'group') {
    if (parts.length !== 2 || !scope.inGroup || parts[1] !== 'key') {
      issues.push({
        path: specPath,
        code: 'shape_invalid_group_ref',
        message: '仅可在 groupBy 分组内绑定 group.key',
      });
    }
    return;
  }

  if (root === 'row') {
    if (parts.length > WORKFLOW_MAX_EXTRACT_DEPTH + 1) {
      issues.push({
        path: specPath,
        code: 'shape_invalid_field_ref',
        message: `行字段路径 "${refPath}" 嵌套层数超出上限（最多 ${WORKFLOW_MAX_EXTRACT_DEPTH} 层）`,
      });
      return;
    }
    if (!scope.inEach && !scope.inFirst && !allowRowOrEvidenceWithoutEach) {
      issues.push({
        path: specPath,
        code: 'shape_row_outside_each',
        message: `行字段 "${refPath}" 只能在 each 列表或 first 单对象投影上下文中绑定`,
      });
      return;
    }
    const memberPath = parts.slice(1).join('.');
    if (!declaredRowFields.has(memberPath)) {
      issues.push({
        path: specPath,
        code: 'shape_undeclared_row_field',
        message: `未声明的提取字段 "${refPath}"`,
      });
    }
    return;
  }

  if (root === 'evidence') {
    if (parts.length !== 2) {
      issues.push({
        path: specPath,
        code: 'shape_invalid_field_ref',
        message: `不支持的字段路径 "${refPath}"，需为 row.<字段>、evidence.<元数据> 或 group.key`,
      });
      return;
    }
    const member = parts[1];
    if (!scope.inEach && !scope.inFirst && !allowRowOrEvidenceWithoutEach) {
      issues.push({
        path: specPath,
        code: 'shape_evidence_outside_each',
        message: `证据字段 "${refPath}" 只能在 each 列表或 first 单对象投影上下文中绑定`,
      });
      return;
    }
    if (!EVIDENCE_META_FIELDS.has(member)) {
      issues.push({
        path: specPath,
        code: 'shape_unknown_evidence_field',
        message: `不支持的证据元数据字段 "${refPath}"`,
      });
    }
    return;
  }

  issues.push({
    path: specPath,
    code: 'shape_invalid_field_ref',
    message: `不支持的字段根命名空间 "${root}"`,
  });
}

function walkShape(
  node: unknown,
  specPath: string,
  outputPath: string,
  depth: number,
  scope: ShapeScope,
  declaredRowFields: ReadonlySet<string>,
  state: ShapeWalkState,
  issues: WorkflowValidationIssue[],
): void {
  if (depth > WORKFLOW_MAX_DEPTH) {
    issues.push({
      path: specPath,
      code: 'shape_depth_exceeded',
      message: `输出投影嵌套深度超过上限（最多 ${WORKFLOW_MAX_DEPTH} 层）`,
    });
    return;
  }

  if (!isPlainObject(node)) {
    issues.push({
      path: specPath,
      code: 'shape_invalid_node',
      message: '投影节点必须是对象',
    });
    return;
  }

  const keys = Object.keys(node);
  if (keys.length !== 1) {
    issues.push({
      path: specPath,
      code: 'shape_invalid_operator',
      message:
        '每个投影节点只能包含一个操作键（object / each / first / field / count / groupBy）',
    });
    return;
  }

  const op = keys[0];

  if (op === 'object') {
    const props = node.object;
    if (!isPlainObject(props) || Object.keys(props).length === 0) {
      issues.push({
        path: `${specPath}/object`,
        code: 'shape_empty_object',
        message: 'object 投影必须至少包含一个输出属性',
      });
      return;
    }
    state.nodeKinds[outputPath] = 'object';
    const propEntries = Object.entries(props);
    state.fieldCount += propEntries.length;
    if (state.fieldCount > WORKFLOW_MAX_FIELDS) {
      issues.push({
        path: `${specPath}/object`,
        code: 'shape_field_limit_exceeded',
        message: `输出投影字段总数超过上限（最多 ${WORKFLOW_MAX_FIELDS} 个）`,
      });
    }
    for (const [propName, childShape] of propEntries) {
      if (
        FORBIDDEN_PROPERTY_NAMES.has(propName) ||
        !isSafePropertyName(propName)
      ) {
        issues.push({
          path: joinPointer(`${specPath}/object`, propName),
          code: 'shape_invalid_property_name',
          message: `非法或受保留的输出属性名 "${propName}"`,
        });
        continue;
      }
      walkShape(
        childShape,
        joinPointer(`${specPath}/object`, propName),
        joinPointer(outputPath, propName),
        depth + 1,
        scope,
        declaredRowFields,
        state,
        issues,
      );
    }
    return;
  }

  if (op === 'each') {
    if (scope.inEach || scope.inFirst) {
      issues.push({
        path: `${specPath}/each`,
        code: 'shape_nested_each',
        message: '不支持在 each 或 first 内部再次嵌套 each',
      });
      return;
    }
    state.nodeKinds[outputPath] = 'each';
    walkShape(
      node.each,
      `${specPath}/each`,
      joinPointer(outputPath, '*'),
      depth + 1,
      { ...scope, inEach: true },
      declaredRowFields,
      state,
      issues,
    );
    return;
  }

  if (op === 'first') {
    if (scope.inEach || scope.inFirst) {
      issues.push({
        path: `${specPath}/first`,
        code: 'shape_nested_first',
        message: '不支持在 each 或 first 内部再次嵌套 first',
      });
      return;
    }
    walkShape(
      node.first,
      `${specPath}/first`,
      outputPath,
      depth + 1,
      { ...scope, inFirst: true },
      declaredRowFields,
      state,
      issues,
    );
    return;
  }

  if (op === 'groupBy') {
    if (scope.inEach || scope.inFirst || scope.inGroup) {
      issues.push({
        path: `${specPath}/groupBy`,
        code: 'shape_nested_group_by',
        message: '不支持在 each、first 或 groupBy 内部再次嵌套 groupBy',
      });
      return;
    }
    const groupConfig = node.groupBy;
    if (!isPlainObject(groupConfig)) {
      issues.push({
        path: `${specPath}/groupBy`,
        code: 'shape_invalid_group_by',
        message: 'groupBy 参数必须包含 by 与 item',
      });
      return;
    }
    const extraKeys = Object.keys(groupConfig).filter(
      (k) => k !== 'by' && k !== 'item',
    );
    if (extraKeys.length > 0) {
      issues.push({
        path: `${specPath}/groupBy`,
        code: 'shape_invalid_group_by',
        message: `groupBy 不支持额外参数: ${extraKeys.join(', ')}`,
      });
    }
    validateFieldReference(
      groupConfig.by as string,
      `${specPath}/groupBy/by`,
      declaredRowFields,
      scope,
      true,
      issues,
    );
    state.nodeKinds[outputPath] = 'groupBy';
    if (typeof groupConfig.by === 'string' && groupConfig.by.trim() !== '') {
      state.groupByBindings[outputPath] = groupConfig.by;
    }
    walkShape(
      groupConfig.item,
      `${specPath}/groupBy/item`,
      joinPointer(outputPath, '*'),
      depth + 1,
      { inEach: false, inFirst: false, inGroup: true },
      declaredRowFields,
      state,
      issues,
    );
    return;
  }

  if (op === 'field') {
    const refPath = node.field;
    validateFieldReference(
      refPath as string,
      `${specPath}/field`,
      declaredRowFields,
      scope,
      false,
      issues,
    );
    state.nodeKinds[outputPath] = 'field';
    if (typeof refPath === 'string') {
      state.fieldBindings[outputPath] = refPath;
    }
    return;
  }

  if (op === 'count') {
    if (node.count !== true) {
      issues.push({
        path: `${specPath}/count`,
        code: 'shape_invalid_count',
        message: 'count 投影必须写成 {"count": true}',
      });
      return;
    }
    if (scope.inEach || scope.inFirst) {
      issues.push({
        path: `${specPath}/count`,
        code: 'shape_count_inside_each',
        message: 'count 只能作用于行集或分组，不能在单行 each / first 内部使用',
      });
      return;
    }
    state.nodeKinds[outputPath] = 'count';
    return;
  }

  issues.push({
    path: joinPointer(specPath, op),
    code: 'shape_unknown_operator',
    message: `不支持的投影操作 "${op}"`,
  });
}

export function validateShapeBindings(
  shape: unknown,
  declaredRowFields: ReadonlySet<string>,
): { issues: WorkflowValidationIssue[]; index: ShapeBindingIndex } {
  const issues: WorkflowValidationIssue[] = [];
  const state: ShapeWalkState = {
    fieldCount: 0,
    nodeKinds: {},
    fieldBindings: {},
    groupByBindings: {},
  };

  walkShape(
    shape,
    '/output/shape',
    '',
    1,
    { inEach: false, inFirst: false, inGroup: false },
    declaredRowFields,
    state,
    issues,
  );

  return {
    issues,
    index: {
      nodeKinds: state.nodeKinds,
      fieldBindings: state.fieldBindings,
      groupByBindings: state.groupByBindings,
    },
  };
}

export interface ProjectionResult {
  payload: unknown;
  /** 输出 JSON Pointer -> 关联的证据 ref 列表（去重保序）。 */
  provenance: Record<string, string[]>;
}

interface EvalContext {
  rows: readonly WorkflowExtractedRow[];
  evidenceByRef: Readonly<Record<string, WorkflowEvidenceItem>>;
  currentRow?: WorkflowExtractedRow;
  groupKey?: string | number | boolean | null;
}

function uniqueRefs(refs: Iterable<string>): string[] {
  const result: string[] = [];
  const seen = new Set<string>();
  for (const ref of refs) {
    if (ref && !seen.has(ref)) {
      seen.add(ref);
      result.push(ref);
    }
  }
  return result;
}

function collectRowsRefs(rows: readonly WorkflowExtractedRow[]): string[] {
  const refs: string[] = [];
  for (const row of rows) {
    if (row.primaryRef) refs.push(row.primaryRef);
    for (const ref of row.refs) refs.push(ref);
  }
  return uniqueRefs(refs);
}

function readFieldValue(
  refPath: string,
  row: WorkflowExtractedRow,
  evidenceByRef: Readonly<Record<string, WorkflowEvidenceItem>>,
  groupKey?: string | number | boolean | null,
): { value: unknown; refs: string[] } {
  const parts = refPath.split('.');
  const root = parts[0];
  if (root === 'group' && parts.length === 2 && parts[1] === 'key') {
    return { value: groupKey ?? null, refs: [] };
  }
  if (root === 'row' && parts.length >= 2) {
    let current: unknown = row.fields;
    for (let idx = 1; idx < parts.length; idx += 1) {
      const seg = parts[idx];
      if (
        !current ||
        typeof current !== 'object' ||
        Array.isArray(current) ||
        !Object.prototype.hasOwnProperty.call(current, seg)
      ) {
        current = null;
        break;
      }
      current = (current as Record<string, unknown>)[seg];
    }
    return {
      value: current === undefined ? null : current,
      refs: uniqueRefs([row.primaryRef, ...row.refs]),
    };
  }
  if (root === 'evidence' && parts.length === 2) {
    const member = parts[1];
    const evidence = Object.prototype.hasOwnProperty.call(
      evidenceByRef,
      row.primaryRef,
    )
      ? evidenceByRef[row.primaryRef]
      : undefined;
    const raw =
      evidence && Object.prototype.hasOwnProperty.call(evidence, member)
        ? (evidence as unknown as Record<string, unknown>)[member]
        : null;
    return {
      value: raw === undefined ? null : raw,
      refs: row.primaryRef ? [row.primaryRef] : [],
    };
  }
  return { value: null, refs: [] };
}

function evaluateShape(
  node: WorkflowShapeNode,
  pointer: string,
  ctx: EvalContext,
  provenance: Record<string, string[]>,
): unknown {
  if ('object' in node) {
    const out: Record<string, unknown> = {};
    for (const [key, child] of Object.entries(node.object)) {
      if (FORBIDDEN_PROPERTY_NAMES.has(key)) continue;
      out[key] = evaluateShape(
        child,
        joinPointer(pointer, key),
        ctx,
        provenance,
      );
    }
    return out;
  }

  if ('each' in node) {
    return ctx.rows.map((row, index) =>
      evaluateShape(
        node.each,
        joinPointer(pointer, String(index)),
        { ...ctx, currentRow: row },
        provenance,
      ),
    );
  }

  if ('first' in node) {
    return evaluateShape(
      node.first,
      pointer,
      { ...ctx, currentRow: ctx.rows[0] },
      provenance,
    );
  }

  if ('groupBy' in node) {
    const groups = new Map<
      string,
      { key: string | number | boolean | null; rows: WorkflowExtractedRow[] }
    >();
    for (const row of ctx.rows) {
      const { value } = readFieldValue(
        node.groupBy.by,
        row,
        ctx.evidenceByRef,
        ctx.groupKey,
      );
      const scalarKey =
        typeof value === 'string' ||
        typeof value === 'number' ||
        typeof value === 'boolean'
          ? value
          : null;
      const mapKey = `${typeof scalarKey}:${String(scalarKey)}`;
      const existing = groups.get(mapKey);
      if (existing) {
        existing.rows.push(row);
      } else {
        groups.set(mapKey, { key: scalarKey, rows: [row] });
      }
    }

    const result: unknown[] = [];
    let index = 0;
    for (const group of groups.values()) {
      result.push(
        evaluateShape(
          node.groupBy.item,
          joinPointer(pointer, String(index)),
          {
            rows: group.rows,
            evidenceByRef: ctx.evidenceByRef,
            groupKey: group.key,
          },
          provenance,
        ),
      );
      index += 1;
    }
    return result;
  }

  if ('count' in node) {
    const refs = collectRowsRefs(ctx.rows);
    if (refs.length > 0) {
      provenance[pointer || '/'] = refs;
    }
    return ctx.rows.length;
  }

  if ('field' in node) {
    if (node.field === 'group.key') {
      const refs = collectRowsRefs(ctx.rows);
      if (refs.length > 0) {
        provenance[pointer || '/'] = refs;
      }
      return ctx.groupKey ?? null;
    }
    if (!ctx.currentRow) {
      return null;
    }
    const { value, refs } = readFieldValue(
      node.field,
      ctx.currentRow,
      ctx.evidenceByRef,
      ctx.groupKey,
    );
    if (refs.length > 0) {
      provenance[pointer || '/'] = refs;
    }
    return value;
  }

  return null;
}

/**
 * 将纯证据列表转换为无提取字段的行集，支持不经 `ai.extract` 的热榜/分组直投。
 */
export function evidenceItemsToRows(items: readonly WorkflowEvidenceItem[]): {
  rows: WorkflowExtractedRow[];
  evidenceByRef: Record<string, WorkflowEvidenceItem>;
} {
  const evidenceByRef: Record<string, WorkflowEvidenceItem> = {};
  const rows: WorkflowExtractedRow[] = items.map((item) => {
    evidenceByRef[item.ref] = item;
    return {
      primaryRef: item.ref,
      refs: [item.ref],
      fields: {},
    };
  });
  return { rows, evidenceByRef };
}

export function projectOutput(
  shape: WorkflowShapeNode,
  rows: readonly WorkflowExtractedRow[],
  evidenceByRef: Readonly<Record<string, WorkflowEvidenceItem>>,
): ProjectionResult {
  const provenance: Record<string, string[]> = {};
  const payload = evaluateShape(shape, '', { rows, evidenceByRef }, provenance);
  return { payload, provenance };
}
