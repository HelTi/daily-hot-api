import { createHash } from 'crypto';
import type { WorkflowJsonSchema, WorkflowSpecV1 } from '../workflow.types';
import { getNodeDefinition } from './node-registry';

const ACQUISITION_NODE_KINDS = new Set([
  'web.search',
  'official.read',
  'hot.list',
  'history.read',
  'evidence.select',
]);

/**
 * 规范化值以便生成稳定哈希：
 * - 对象键按字典序排序；
 * - 过滤掉值为 `undefined` 的对象属性；
 * - 保留数组元素的原有顺序。
 */
export function canonicalizeValue(value: unknown): unknown {
  if (value === null || typeof value !== 'object') {
    return value;
  }
  if (Array.isArray(value)) {
    return value.map((item) => canonicalizeValue(item));
  }
  const source = value as Record<string, unknown>;
  const sortedKeys = Object.keys(source).sort();
  const result: Record<string, unknown> = {};
  for (const key of sortedKeys) {
    const child = source[key];
    if (child !== undefined) {
      result[key] = canonicalizeValue(child);
    }
  }
  return result;
}

export function sha256Canonical(value: unknown): string {
  const serialized = JSON.stringify(canonicalizeValue(value));
  return createHash('sha256').update(serialized).digest('hex');
}

/** 剥离纯说明文字（title / description），只保留影响契约校验的结构与约束。 */
export function stripSchemaAnnotations(schema: WorkflowJsonSchema): unknown {
  const result: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(schema)) {
    if (key === 'title' || key === 'description' || value === undefined) {
      continue;
    }
    if (key === 'properties' && value && typeof value === 'object') {
      const props: Record<string, unknown> = {};
      for (const [propKey, propSchema] of Object.entries(
        value as Record<string, WorkflowJsonSchema>,
      )) {
        props[propKey] = stripSchemaAnnotations(propSchema);
      }
      result.properties = props;
      continue;
    }
    if (key === 'items' && value && typeof value === 'object') {
      result.items = stripSchemaAnnotations(value as WorkflowJsonSchema);
      continue;
    }
    if (key === 'required' && Array.isArray(value)) {
      result.required = [...value].sort();
      continue;
    }
    if (key === 'type' && Array.isArray(value)) {
      result.type = [...value].sort();
      continue;
    }
    result[key] = value;
  }
  return result;
}

/** 提取参与主版本语义判断的机器字段声明（剥离纯展示 label）。 */
function extractMachineSemantics(spec: WorkflowSpecV1): unknown {
  const normalizedFieldSemantics: Record<string, Record<string, string>> = {};
  if (spec.output.fieldSemantics) {
    for (const [fieldPath, semantic] of Object.entries(
      spec.output.fieldSemantics,
    )) {
      const entry: Record<string, string> = {};
      if (semantic.unit !== undefined) entry.unit = semantic.unit;
      if (semantic.timeMeaning !== undefined) {
        entry.timeMeaning = semantic.timeMeaning;
      }
      if (semantic.aggregation !== undefined) {
        entry.aggregation = semantic.aggregation;
      }
      if (Object.keys(entry).length > 0) {
        normalizedFieldSemantics[fieldPath] = entry;
      }
    }
  }

  return {
    windowBasis: spec.window.basis,
    onEmpty: spec.coverage.onEmpty,
    onIncomplete: spec.coverage.onIncomplete,
    fieldSemantics: normalizedFieldSemantics,
  };
}

/** 提取采集配置快照，用于判断历史证据快照是否仍可安全回放。 */
function extractAcquisitionConfig(spec: WorkflowSpecV1): unknown {
  const acquisitionNodes = spec.nodes
    .filter((node) => ACQUISITION_NODE_KINDS.has(node.kind))
    .map((node) => ({
      id: node.id,
      kind: node.kind,
      version: node.version ?? getNodeDefinition(node.kind).version,
      inputs: [...node.inputs],
      params: node.params,
    }));

  return {
    window: spec.window,
    requiredInputs: [...spec.coverage.requiredInputs],
    nodes: acquisitionNodes,
  };
}

export function computeWorkflowHashes(spec: WorkflowSpecV1) {
  return {
    draftHash: sha256Canonical(spec),
    schemaHash: sha256Canonical(stripSchemaAnnotations(spec.output.schema)),
    semanticsHash: sha256Canonical(extractMachineSemantics(spec)),
    acquisitionHash: sha256Canonical(extractAcquisitionConfig(spec)),
  };
}
