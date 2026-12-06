import type { WorkflowSpecV1 } from '@contracts';

/**
 * 工作流定义「应用前」的最小结构校验。
 *
 * 高级 JSON 视图允许管理员直接粘贴整份定义；如果只做 `JSON.parse` 就写入草稿，
 * 缺失 `nodes` / `output` 等必填结构会在下一次渲染时抛异常，导致整页白屏。
 * 这里只校验渲染链路一定会解引用的字段，语义校验仍交给服务端 compile/validate。
 */
export type WorkflowSpecValidationResult =
  { ok: true; spec: WorkflowSpecV1 } | { ok: false; message: string };

function fail(message: string): WorkflowSpecValidationResult {
  return { ok: false, message };
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isStringArray(value: unknown): value is string[] {
  return (
    Array.isArray(value) && value.every((item) => typeof item === 'string')
  );
}

/** 把校验失败时收到的任意值转成可读的短文本。 */
function describeValue(value: unknown): string {
  if (typeof value === 'string') return value;
  if (typeof value === 'number' || typeof value === 'boolean') {
    return String(value);
  }
  return JSON.stringify(value) ?? '未知值';
}

/** 校验已解析的 JSON 值是否是渲染安全的工作流定义结构。 */
export function validateWorkflowSpecShape(
  value: unknown,
): WorkflowSpecValidationResult {
  if (!isPlainObject(value)) {
    return fail('工作流定义顶层必须是 JSON 对象');
  }
  if (value.formatVersion !== 1) {
    return fail('formatVersion 缺失或非法，必须为 1');
  }

  const window = value.window;
  if (!isPlainObject(window)) {
    return fail('window 必须是对象');
  }
  if (window.mode === 'previous_slot') {
    if (!Number.isFinite(window.initialHours)) {
      return fail('window.initialHours 必须是数字');
    }
    if (!Number.isFinite(window.maxHours)) {
      return fail('window.maxHours 必须是数字');
    }
  } else if (window.mode === 'fixed' || window.mode === undefined) {
    if (!Number.isFinite(window.hours)) {
      return fail('window.hours 必须是数字');
    }
  } else {
    return fail(
      `window.mode 仅支持 fixed 或 previous_slot（收到 ${describeValue(window.mode)}）`,
    );
  }
  if (typeof window.basis !== 'string' || window.basis.length === 0) {
    return fail('window.basis 必须是非空字符串');
  }

  const coverage = value.coverage;
  if (!isPlainObject(coverage)) {
    return fail('coverage 必须是对象');
  }
  if (!isStringArray(coverage.requiredInputs)) {
    return fail('coverage.requiredInputs 必须是字符串数组');
  }
  if (typeof coverage.onEmpty !== 'string' || coverage.onEmpty.length === 0) {
    return fail('coverage.onEmpty 必须是非空字符串');
  }
  if (
    typeof coverage.onIncomplete !== 'string' ||
    coverage.onIncomplete.length === 0
  ) {
    return fail('coverage.onIncomplete 必须是非空字符串');
  }

  const limits = value.limits;
  if (!isPlainObject(limits)) {
    return fail('limits 必须是对象');
  }
  for (const key of ['searchCalls', 'articleReads', 'modelCalls'] as const) {
    if (!Number.isFinite(limits[key])) {
      return fail(`limits.${key} 必须是数字`);
    }
  }
  if (
    limits.maxEvidence !== undefined &&
    !Number.isFinite(limits.maxEvidence)
  ) {
    return fail('limits.maxEvidence 必须是数字');
  }
  if (limits.deadlineMs !== undefined && !Number.isFinite(limits.deadlineMs)) {
    return fail('limits.deadlineMs 必须是数字');
  }

  const nodes = value.nodes;
  if (!Array.isArray(nodes) || nodes.length === 0) {
    return fail('nodes 必须是非空数组');
  }
  for (let index = 0; index < nodes.length; index += 1) {
    const node = nodes[index] as unknown;
    const path = `nodes[${index}]`;
    if (!isPlainObject(node)) {
      return fail(`${path} 必须是对象`);
    }
    if (typeof node.id !== 'string' || node.id.length === 0) {
      return fail(`${path}.id 必须是非空字符串`);
    }
    if (typeof node.kind !== 'string' || node.kind.length === 0) {
      return fail(`${path}.kind 必须是非空字符串`);
    }
    if (!isStringArray(node.inputs)) {
      return fail(`${path}.inputs 必须是字符串数组`);
    }
    if (!isPlainObject(node.params)) {
      return fail(`${path}.params 必须是对象`);
    }
    if (node.version !== undefined && !Number.isInteger(node.version)) {
      return fail(`${path}.version 必须是整数`);
    }
  }

  const output = value.output;
  if (!isPlainObject(output)) {
    return fail('output 必须是对象');
  }
  if (
    output.rows !== undefined &&
    output.rows !== null &&
    typeof output.rows !== 'string'
  ) {
    return fail('output.rows 必须是字符串或 null');
  }
  if (!isPlainObject(output.shape)) {
    return fail('output.shape 必须是对象');
  }
  if (!isPlainObject(output.schema)) {
    return fail('output.schema 必须是对象');
  }
  if (
    output.deliveryMode !== undefined &&
    output.deliveryMode !== 'reader_and_api' &&
    output.deliveryMode !== 'api_only'
  ) {
    return fail('output.deliveryMode 仅支持 reader_and_api 或 api_only');
  }
  if (
    output.readerView !== undefined &&
    output.readerView !== null &&
    !isPlainObject(output.readerView)
  ) {
    return fail('output.readerView 必须是对象或 null');
  }
  if (
    output.fieldSemantics !== undefined &&
    !isPlainObject(output.fieldSemantics)
  ) {
    return fail('output.fieldSemantics 必须是对象');
  }

  return { ok: true, spec: value as unknown as WorkflowSpecV1 };
}

/** 解析高级 JSON 文本并做结构校验；失败时返回可直接展示的具体原因。 */
export function validateRawWorkflowSpec(
  rawText: string,
): WorkflowSpecValidationResult {
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawText) as unknown;
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    return fail(`JSON 解析失败：${reason}`);
  }
  return validateWorkflowSpecShape(parsed);
}
