import type {
  WorkflowCoverageSpec,
  WorkflowDeliveryMode,
  WorkflowEditorDraft,
  WorkflowEditorLayout,
  WorkflowEditorNodeLayout,
  WorkflowEditorNodeSpec,
  WorkflowFieldSemanticSpec,
  WorkflowLimitsSpec,
  WorkflowOutputSpec,
  WorkflowWindowSpec,
} from '../workflow.types';
import { sha256Canonical } from './canonical-hash';
import {
  FORBIDDEN_PROPERTY_NAMES,
  WORKFLOW_HARD_LIMITS,
  WORKFLOW_LAYOUT_COORD_MAX,
  WORKFLOW_LAYOUT_COORD_MIN,
  WORKFLOW_LAYOUT_DISPLAY_NAME_MAX_LENGTH,
  WORKFLOW_LAYOUT_ZOOM_MAX,
  WORKFLOW_LAYOUT_ZOOM_MIN,
  WORKFLOW_MAX_EDITOR_DRAFT_BYTES,
  WORKFLOW_MAX_EDITOR_LAYOUT_BYTES,
  WORKFLOW_MAX_EXTRACT_DEPTH,
  WORKFLOW_MAX_NODES,
  WORKFLOW_MAX_SCHEMA_BYTES,
  WORKFLOW_NODE_ID_PATTERN,
  WORKFLOW_OUTPUT_NODE_ID,
} from './limits';
import {
  getAllowedNodeParamKeys,
  getNodeDefinition,
  isKnownNodeKind,
} from './node-registry';

export interface EditorStructureFieldError {
  field: string;
  message: string;
}

export type ValidateEditorDraftResult =
  | { ok: true; draft: WorkflowEditorDraft }
  | {
      ok: false;
      reason: 'payload_too_large';
      message: string;
      maxBytes: number;
      actualBytes: number;
    }
  | {
      ok: false;
      reason: 'invalid_structure';
      message: string;
      fieldErrors: EditorStructureFieldError[];
    };

export type ValidateEditorLayoutResult =
  | { ok: true; layout: WorkflowEditorLayout }
  | {
      ok: false;
      reason: 'payload_too_large';
      message: string;
      maxBytes: number;
      actualBytes: number;
    }
  | {
      ok: false;
      reason: 'invalid_structure';
      message: string;
      fieldErrors: EditorStructureFieldError[];
    };

const ROOT_DRAFT_KEYS = new Set([
  'formatVersion',
  'window',
  'coverage',
  'limits',
  'nodes',
  'output',
]);
const FIXED_WINDOW_KEYS = new Set(['mode', 'hours', 'basis']);
const PREVIOUS_SLOT_WINDOW_KEYS = new Set([
  'mode',
  'initialHours',
  'maxHours',
  'basis',
]);
const COVERAGE_KEYS = new Set(['requiredInputs', 'onEmpty', 'onIncomplete']);
const LIMITS_KEYS = new Set([
  'searchCalls',
  'articleReads',
  'modelCalls',
  'maxEvidence',
  'deadlineMs',
]);
const NODE_KEYS = new Set(['id', 'kind', 'version', 'inputs', 'params']);
const FOLLOW_UP_KEYS = new Set(['enabled', 'sourcePolicy', 'maxQueries']);
const EXTRACT_FIELD_CONFIG_KEYS = new Set([
  'type',
  'description',
  'nullable',
  'enum',
  'properties',
]);
const OUTPUT_KEYS = new Set([
  'rows',
  'deliveryMode',
  'readerView',
  'shape',
  'schema',
  'fieldSemantics',
]);
const FIELD_SEMANTIC_KEYS = new Set([
  'label',
  'unit',
  'timeMeaning',
  'aggregation',
]);
const LAYOUT_ROOT_KEYS = new Set(['formatVersion', 'nodes', 'viewport']);
const LAYOUT_NODE_KEYS = new Set(['x', 'y', 'displayName']);
const LAYOUT_VIEWPORT_KEYS = new Set(['x', 'y', 'zoom']);

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isFiniteIntInRange(
  value: unknown,
  min: number,
  max: number,
): value is number {
  return (
    typeof value === 'number' &&
    Number.isInteger(value) &&
    Number.isFinite(value) &&
    value >= min &&
    value <= max
  );
}

function isFiniteNumberInRange(
  value: unknown,
  min: number,
  max: number,
): value is number {
  return (
    typeof value === 'number' &&
    Number.isFinite(value) &&
    value >= min &&
    value <= max
  );
}

export function measureJsonBytes(value: unknown): number {
  const serialized = JSON.stringify(value);
  return serialized ? Buffer.byteLength(serialized, 'utf8') : 0;
}

/** 递归检测对象中是否包含原型污染保留属性键（需用 getOwnPropertyNames 捕获 `__proto__`）。 */
export function findUnsafePropertyPath(
  value: unknown,
  prefix = '',
): string | null {
  if (value === null || typeof value !== 'object') {
    return null;
  }
  if (Array.isArray(value)) {
    for (let i = 0; i < value.length; i += 1) {
      const hit = findUnsafePropertyPath(value[i], `${prefix}/${i}`);
      if (hit) return hit;
    }
    return null;
  }
  const ownKeys = Object.getOwnPropertyNames(value);
  const record = value as Record<string, unknown>;
  for (const key of ownKeys) {
    const nextPath = `${prefix}/${key}`;
    if (FORBIDDEN_PROPERTY_NAMES.has(key)) {
      return nextPath;
    }
    const hit = findUnsafePropertyPath(record[key], nextPath);
    if (hit) return hit;
  }
  return null;
}

export function pruneEditorLayout(
  layout: WorkflowEditorLayout | null | undefined,
  allowedNodeIds: ReadonlySet<string>,
): WorkflowEditorLayout | null {
  if (!layout) return null;
  const prunedNodes: Record<string, WorkflowEditorNodeLayout> = {};
  for (const [nodeId, pos] of Object.entries(layout.nodes)) {
    if (allowedNodeIds.has(nodeId)) {
      prunedNodes[nodeId] = { ...pos };
    }
  }
  return {
    formatVersion: 1,
    nodes: prunedNodes,
    ...(layout.viewport ? { viewport: { ...layout.viewport } } : {}),
  };
}

function validateDraftExtractFieldsMap(
  rawFields: unknown,
  basePath: string,
  depth: number,
  errors: EditorStructureFieldError[],
): void {
  if (depth > WORKFLOW_MAX_EXTRACT_DEPTH) {
    errors.push({
      field: basePath,
      message: `提取字段嵌套深度不能超过 ${WORKFLOW_MAX_EXTRACT_DEPTH} 层`,
    });
    return;
  }
  if (!isPlainRecord(rawFields)) {
    errors.push({
      field: basePath,
      message: 'fields / properties 必须是对象',
    });
    return;
  }
  for (const [fieldKey, fieldVal] of Object.entries(rawFields)) {
    const fieldPath = `${basePath}/${fieldKey}`;
    if (isPlainRecord(fieldVal)) {
      checkAllowedKeys(fieldVal, EXTRACT_FIELD_CONFIG_KEYS, fieldPath, errors);
      if (fieldVal.enum !== undefined && !Array.isArray(fieldVal.enum)) {
        errors.push({
          field: `${fieldPath}/enum`,
          message: 'enum 必须是数组',
        });
      }
      if (fieldVal.properties !== undefined) {
        validateDraftExtractFieldsMap(
          fieldVal.properties,
          `${fieldPath}/properties`,
          depth + 1,
          errors,
        );
      }
    } else if (typeof fieldVal !== 'string') {
      errors.push({
        field: fieldPath,
        message: '提取字段声明须为类型字符串或字段配置对象',
      });
    }
  }
}

function checkAllowedKeys(
  obj: Record<string, unknown>,
  allowed: ReadonlySet<string>,
  basePath: string,
  errors: EditorStructureFieldError[],
): void {
  for (const key of Object.keys(obj)) {
    if (!allowed.has(key)) {
      errors.push({
        field: `${basePath}/${key}`,
        message: `不支持的属性 "${key}"`,
      });
    }
  }
}

export function validateEditorDraftStructure(
  rawDraft: unknown,
  options?: { existingNodes?: readonly WorkflowEditorNodeSpec[] },
): ValidateEditorDraftResult {
  if (!isPlainRecord(rawDraft)) {
    return {
      ok: false,
      reason: 'invalid_structure',
      message: '编辑草稿必须是一个 JSON 对象',
      fieldErrors: [{ field: '/', message: '编辑草稿必须是一个 JSON 对象' }],
    };
  }

  const unsafePath = findUnsafePropertyPath(rawDraft);
  if (unsafePath) {
    return {
      ok: false,
      reason: 'invalid_structure',
      message: '编辑草稿包含禁止使用的属性名',
      fieldErrors: [{ field: unsafePath, message: '包含禁止使用的保留属性名' }],
    };
  }

  const actualBytes = measureJsonBytes(rawDraft);
  if (actualBytes > WORKFLOW_MAX_EDITOR_DRAFT_BYTES) {
    return {
      ok: false,
      reason: 'payload_too_large',
      message: `编辑草稿大小 (${actualBytes} 字节) 超出上限 (${WORKFLOW_MAX_EDITOR_DRAFT_BYTES} 字节)`,
      maxBytes: WORKFLOW_MAX_EDITOR_DRAFT_BYTES,
      actualBytes,
    };
  }

  const errors: EditorStructureFieldError[] = [];
  checkAllowedKeys(rawDraft, ROOT_DRAFT_KEYS, '', errors);

  if (rawDraft.formatVersion !== 1) {
    errors.push({
      field: '/formatVersion',
      message: 'formatVersion 必须为 1',
    });
  }

  // 1. window
  let validatedWindow: WorkflowWindowSpec | null = null;
  if (!isPlainRecord(rawDraft.window)) {
    errors.push({ field: '/window', message: 'window 必须是对象' });
  } else {
    const win = rawDraft.window;
    const basis = win.basis;
    if (basis !== 'publishedAt' && basis !== 'observedAt') {
      errors.push({
        field: '/window/basis',
        message: 'basis 必须为 publishedAt 或 observedAt',
      });
    }
    if (win.mode === 'previous_slot') {
      checkAllowedKeys(win, PREVIOUS_SLOT_WINDOW_KEYS, '/window', errors);
      if (!isFiniteIntInRange(win.initialHours, 1, 168)) {
        errors.push({
          field: '/window/initialHours',
          message: 'initialHours 须为 1..168 的整数',
        });
      }
      if (!isFiniteIntInRange(win.maxHours, 1, 336)) {
        errors.push({
          field: '/window/maxHours',
          message: 'maxHours 须为 1..336 的整数',
        });
      } else if (
        typeof win.initialHours === 'number' &&
        win.maxHours < win.initialHours
      ) {
        errors.push({
          field: '/window/maxHours',
          message: 'maxHours 不能小于 initialHours',
        });
      }
      if (
        (basis === 'publishedAt' || basis === 'observedAt') &&
        isFiniteIntInRange(win.initialHours, 1, 168) &&
        isFiniteIntInRange(win.maxHours, 1, 336) &&
        win.maxHours >= win.initialHours
      ) {
        validatedWindow = {
          mode: 'previous_slot',
          initialHours: win.initialHours,
          maxHours: win.maxHours,
          basis,
        };
      }
    } else {
      checkAllowedKeys(win, FIXED_WINDOW_KEYS, '/window', errors);
      if (win.mode !== undefined && win.mode !== 'fixed') {
        errors.push({
          field: '/window/mode',
          message: 'mode 必须为 fixed 或 previous_slot',
        });
      }
      if (!isFiniteIntInRange(win.hours, 1, 168)) {
        errors.push({
          field: '/window/hours',
          message: 'hours 须为 1..168 的整数',
        });
      }
      if (
        (basis === 'publishedAt' || basis === 'observedAt') &&
        isFiniteIntInRange(win.hours, 1, 168)
      ) {
        validatedWindow = {
          ...(win.mode === 'fixed' ? { mode: 'fixed' } : {}),
          hours: win.hours,
          basis,
        };
      }
    }
  }

  // 2. coverage（允许 requiredInputs 为空数组 []）
  let validatedCoverage: WorkflowCoverageSpec | null = null;
  if (!isPlainRecord(rawDraft.coverage)) {
    errors.push({ field: '/coverage', message: 'coverage 必须是对象' });
  } else {
    const cov = rawDraft.coverage;
    checkAllowedKeys(cov, COVERAGE_KEYS, '/coverage', errors);
    const reqInputs: string[] = [];
    if (!Array.isArray(cov.requiredInputs)) {
      errors.push({
        field: '/coverage/requiredInputs',
        message: 'requiredInputs 必须是字符串数组',
      });
    } else {
      if (cov.requiredInputs.length > WORKFLOW_MAX_NODES) {
        errors.push({
          field: '/coverage/requiredInputs',
          message: `requiredInputs 数量不能超过 ${WORKFLOW_MAX_NODES}`,
        });
      }
      const seen = new Set<string>();
      for (let i = 0; i < cov.requiredInputs.length; i += 1) {
        const item = cov.requiredInputs[i];
        if (typeof item !== 'string' || !item.trim()) {
          errors.push({
            field: `/coverage/requiredInputs/${i}`,
            message: '必查输入节点 ID 必须是非空字符串',
          });
          continue;
        }
        const trimmed = item.trim();
        if (seen.has(trimmed)) {
          errors.push({
            field: `/coverage/requiredInputs/${i}`,
            message: `requiredInputs 不能包含重复节点 ID "${trimmed}"`,
          });
          continue;
        }
        seen.add(trimmed);
        reqInputs.push(trimmed);
      }
    }
    if (cov.onEmpty !== 'publish' && cov.onEmpty !== 'retain_previous') {
      errors.push({
        field: '/coverage/onEmpty',
        message: 'onEmpty 必须为 publish 或 retain_previous',
      });
    }
    if (
      cov.onIncomplete !== 'publish_verified' &&
      cov.onIncomplete !== 'retain_previous'
    ) {
      errors.push({
        field: '/coverage/onIncomplete',
        message: 'onIncomplete 必须为 publish_verified 或 retain_previous',
      });
    }
    if (
      (cov.onEmpty === 'publish' || cov.onEmpty === 'retain_previous') &&
      (cov.onIncomplete === 'publish_verified' ||
        cov.onIncomplete === 'retain_previous')
    ) {
      validatedCoverage = {
        requiredInputs: reqInputs,
        onEmpty: cov.onEmpty,
        onIncomplete: cov.onIncomplete,
      };
    }
  }

  // 3. limits
  let validatedLimits: WorkflowLimitsSpec | null = null;
  if (!isPlainRecord(rawDraft.limits)) {
    errors.push({ field: '/limits', message: 'limits 必须是对象' });
  } else {
    const lim = rawDraft.limits;
    checkAllowedKeys(lim, LIMITS_KEYS, '/limits', errors);
    if (
      !isFiniteIntInRange(lim.searchCalls, 0, WORKFLOW_HARD_LIMITS.searchCalls)
    ) {
      errors.push({
        field: '/limits/searchCalls',
        message: `searchCalls 须为 0..${WORKFLOW_HARD_LIMITS.searchCalls} 的整数`,
      });
    }
    if (
      !isFiniteIntInRange(
        lim.articleReads,
        0,
        WORKFLOW_HARD_LIMITS.articleReads,
      )
    ) {
      errors.push({
        field: '/limits/articleReads',
        message: `articleReads 须为 0..${WORKFLOW_HARD_LIMITS.articleReads} 的整数`,
      });
    }
    if (
      !isFiniteIntInRange(lim.modelCalls, 0, WORKFLOW_HARD_LIMITS.modelCalls)
    ) {
      errors.push({
        field: '/limits/modelCalls',
        message: `modelCalls 须为 0..${WORKFLOW_HARD_LIMITS.modelCalls} 的整数`,
      });
    }
    if (
      lim.maxEvidence !== undefined &&
      !isFiniteIntInRange(lim.maxEvidence, 1, WORKFLOW_HARD_LIMITS.maxEvidence)
    ) {
      errors.push({
        field: '/limits/maxEvidence',
        message: `maxEvidence 须为 1..${WORKFLOW_HARD_LIMITS.maxEvidence} 的整数`,
      });
    }
    if (
      !isFiniteIntInRange(
        lim.deadlineMs,
        1_000,
        WORKFLOW_HARD_LIMITS.deadlineMs,
      )
    ) {
      errors.push({
        field: '/limits/deadlineMs',
        message: `deadlineMs 须为 1000..${WORKFLOW_HARD_LIMITS.deadlineMs} 的整数`,
      });
    }
    if (
      isFiniteIntInRange(
        lim.searchCalls,
        0,
        WORKFLOW_HARD_LIMITS.searchCalls,
      ) &&
      isFiniteIntInRange(
        lim.articleReads,
        0,
        WORKFLOW_HARD_LIMITS.articleReads,
      ) &&
      isFiniteIntInRange(lim.modelCalls, 0, WORKFLOW_HARD_LIMITS.modelCalls) &&
      isFiniteIntInRange(
        lim.deadlineMs,
        1_000,
        WORKFLOW_HARD_LIMITS.deadlineMs,
      ) &&
      (lim.maxEvidence === undefined ||
        isFiniteIntInRange(
          lim.maxEvidence,
          1,
          WORKFLOW_HARD_LIMITS.maxEvidence,
        ))
    ) {
      validatedLimits = {
        searchCalls: lim.searchCalls,
        articleReads: lim.articleReads,
        modelCalls: lim.modelCalls,
        ...(lim.maxEvidence !== undefined
          ? { maxEvidence: lim.maxEvidence }
          : {}),
        deadlineMs: lim.deadlineMs,
      };
    }
  }

  // 4. nodes（允许零节点，新增/修改节点强制参数白名单，库内遗留未知/旧版本节点仅允许原样只读透传）
  const validatedNodes: WorkflowEditorNodeSpec[] = [];
  const existingById = new Map<string, WorkflowEditorNodeSpec>(
    (options?.existingNodes ?? []).map((n) => [n.id, n]),
  );

  if (!Array.isArray(rawDraft.nodes)) {
    errors.push({ field: '/nodes', message: 'nodes 必须是数组' });
  } else {
    if (rawDraft.nodes.length > WORKFLOW_MAX_NODES) {
      errors.push({
        field: '/nodes',
        message: `业务节点数量不能超过 ${WORKFLOW_MAX_NODES}`,
      });
    }
    const seenNodeIds = new Set<string>();
    for (let i = 0; i < rawDraft.nodes.length; i += 1) {
      const rawNode = rawDraft.nodes[i];
      if (!isPlainRecord(rawNode)) {
        errors.push({ field: `/nodes/${i}`, message: '节点必须是对象' });
        continue;
      }
      checkAllowedKeys(rawNode, NODE_KEYS, `/nodes/${i}`, errors);

      const nodeId = rawNode.id;
      if (
        typeof nodeId !== 'string' ||
        !WORKFLOW_NODE_ID_PATTERN.test(nodeId) ||
        nodeId === WORKFLOW_OUTPUT_NODE_ID
      ) {
        errors.push({
          field: `/nodes/${i}/id`,
          message: '节点 ID 须以字母开头，仅含字母/数字/_/-，且不能使用保留 ID',
        });
      } else if (seenNodeIds.has(nodeId)) {
        errors.push({
          field: `/nodes/${i}/id`,
          message: `节点 ID "${nodeId}" 重复`,
        });
      } else {
        seenNodeIds.add(nodeId);
      }

      if (typeof rawNode.kind !== 'string' || !rawNode.kind.trim()) {
        errors.push({
          field: `/nodes/${i}/kind`,
          message: '节点 kind 必须是非空字符串',
        });
      }

      if (
        rawNode.version !== undefined &&
        !isFiniteIntInRange(rawNode.version, 1, 1_000)
      ) {
        errors.push({
          field: `/nodes/${i}/version`,
          message: '节点 version 必须是正整数',
        });
      }

      const inputs: string[] = [];
      if (!Array.isArray(rawNode.inputs)) {
        errors.push({
          field: `/nodes/${i}/inputs`,
          message: 'inputs 必须是字符串数组',
        });
      } else {
        if (rawNode.inputs.length > WORKFLOW_MAX_NODES) {
          errors.push({
            field: `/nodes/${i}/inputs`,
            message: `节点输入数量不能超过 ${WORKFLOW_MAX_NODES}`,
          });
        }
        for (let j = 0; j < rawNode.inputs.length; j += 1) {
          const dep = rawNode.inputs[j];
          if (typeof dep !== 'string' || !dep) {
            errors.push({
              field: `/nodes/${i}/inputs/${j}`,
              message: '输入依赖必须是非空节点 ID',
            });
          } else {
            inputs.push(dep);
          }
        }
      }

      if (!isPlainRecord(rawNode.params)) {
        errors.push({
          field: `/nodes/${i}/params`,
          message: '节点 params 必须是对象',
        });
      }

      if (
        typeof nodeId === 'string' &&
        typeof rawNode.kind === 'string' &&
        isPlainRecord(rawNode.params)
      ) {
        const version =
          typeof rawNode.version === 'number' ? rawNode.version : undefined;
        const candidateNode: WorkflowEditorNodeSpec = {
          id: nodeId,
          kind: rawNode.kind,
          ...(version !== undefined ? { version } : {}),
          inputs,
          params: rawNode.params,
        };

        const isKnownCurrentNode =
          isKnownNodeKind(rawNode.kind) &&
          (version === undefined ||
            version === getNodeDefinition(rawNode.kind).version);

        if (isKnownCurrentNode && isKnownNodeKind(rawNode.kind)) {
          const allowedParamKeys = getAllowedNodeParamKeys(rawNode.kind);
          checkAllowedKeys(
            rawNode.params,
            allowedParamKeys,
            `/nodes/${i}/params`,
            errors,
          );
          if (
            rawNode.kind === 'web.search' &&
            rawNode.params.followUp !== undefined
          ) {
            if (!isPlainRecord(rawNode.params.followUp)) {
              errors.push({
                field: `/nodes/${i}/params/followUp`,
                message: 'followUp 必须是对象',
              });
            } else {
              checkAllowedKeys(
                rawNode.params.followUp,
                FOLLOW_UP_KEYS,
                `/nodes/${i}/params/followUp`,
                errors,
              );
            }
          }
          if (
            rawNode.kind === 'ai.extract' &&
            rawNode.params.fields !== undefined
          ) {
            validateDraftExtractFieldsMap(
              rawNode.params.fields,
              `/nodes/${i}/params/fields`,
              1,
              errors,
            );
          }
        } else {
          // 未知种类或不同版本：仅允许与库内已有节点逐字一致地原样只读透传
          const existingNode = existingById.get(nodeId);
          if (
            !existingNode ||
            sha256Canonical(candidateNode) !== sha256Canonical(existingNode)
          ) {
            errors.push({
              field: `/nodes/${i}/kind`,
              message: `不支持新增或修改未登记/不匹配版本的节点 "${rawNode.kind}"`,
            });
          }
        }

        validatedNodes.push(candidateNode);
      }
    }
  }

  // 5. output（允许 rows 为 null，但检查 schema 字节上限与对象形状）
  let validatedOutput: WorkflowEditorDraft['output'] | null = null;
  if (!isPlainRecord(rawDraft.output)) {
    errors.push({ field: '/output', message: 'output 必须是对象' });
  } else {
    const out = rawDraft.output;
    checkAllowedKeys(out, OUTPUT_KEYS, '/output', errors);

    if (
      out.rows !== null &&
      (typeof out.rows !== 'string' || !out.rows.trim())
    ) {
      errors.push({
        field: '/output/rows',
        message: 'output.rows 必须为 null 或非空节点 ID',
      });
    }

    if (
      out.deliveryMode !== undefined &&
      out.deliveryMode !== 'reader_and_api' &&
      out.deliveryMode !== 'api_only'
    ) {
      errors.push({
        field: '/output/deliveryMode',
        message: 'deliveryMode 必须为 reader_and_api 或 api_only',
      });
    }

    if (
      out.readerView !== undefined &&
      out.readerView !== null &&
      !isPlainRecord(out.readerView)
    ) {
      errors.push({
        field: '/output/readerView',
        message: 'readerView 必须为 null 或对象',
      });
    }

    if (!isPlainRecord(out.shape)) {
      errors.push({ field: '/output/shape', message: 'shape 必须是对象' });
    }

    if (!isPlainRecord(out.schema)) {
      errors.push({ field: '/output/schema', message: 'schema 必须是对象' });
    } else {
      const schemaBytes = measureJsonBytes(out.schema);
      if (schemaBytes > WORKFLOW_MAX_SCHEMA_BYTES) {
        return {
          ok: false,
          reason: 'payload_too_large',
          message: `输出 Schema 大小 (${schemaBytes} 字节) 超出上限 (${WORKFLOW_MAX_SCHEMA_BYTES} 字节)`,
          maxBytes: WORKFLOW_MAX_SCHEMA_BYTES,
          actualBytes: schemaBytes,
        };
      }
    }

    if (out.fieldSemantics !== undefined) {
      if (!isPlainRecord(out.fieldSemantics)) {
        errors.push({
          field: '/output/fieldSemantics',
          message: 'fieldSemantics 必须是对象',
        });
      } else {
        for (const [k, sem] of Object.entries(out.fieldSemantics)) {
          if (!isPlainRecord(sem)) {
            errors.push({
              field: `/output/fieldSemantics/${k}`,
              message: '字段语义声明必须是对象',
            });
            continue;
          }
          checkAllowedKeys(
            sem,
            FIELD_SEMANTIC_KEYS,
            `/output/fieldSemantics/${k}`,
            errors,
          );
        }
      }
    }

    if (
      (out.rows === null ||
        (typeof out.rows === 'string' && out.rows.trim().length > 0)) &&
      isPlainRecord(out.shape) &&
      isPlainRecord(out.schema)
    ) {
      validatedOutput = {
        rows: out.rows === null ? null : out.rows.trim(),
        ...(out.deliveryMode !== undefined
          ? { deliveryMode: out.deliveryMode as WorkflowDeliveryMode }
          : {}),
        ...(out.readerView !== undefined
          ? {
              readerView: out.readerView as WorkflowOutputSpec['readerView'],
            }
          : {}),
        shape: out.shape as unknown as WorkflowOutputSpec['shape'],
        schema: out.schema as unknown as WorkflowOutputSpec['schema'],
        ...(out.fieldSemantics !== undefined
          ? {
              fieldSemantics: out.fieldSemantics as Record<
                string,
                WorkflowFieldSemanticSpec
              >,
            }
          : {}),
      };
    }
  }

  if (
    errors.length > 0 ||
    !validatedWindow ||
    !validatedCoverage ||
    !validatedLimits ||
    !validatedOutput
  ) {
    return {
      ok: false,
      reason: 'invalid_structure',
      message: errors[0]?.message ?? '编辑草稿结构不合法',
      fieldErrors: errors,
    };
  }

  return {
    ok: true,
    draft: {
      formatVersion: 1,
      window: validatedWindow,
      coverage: validatedCoverage,
      limits: validatedLimits,
      nodes: validatedNodes,
      output: validatedOutput,
    },
  };
}

export function validateEditorLayoutStructure(
  rawLayout: unknown,
  options?: { allowedNodeIds?: ReadonlySet<string>; strictKeys?: boolean },
): ValidateEditorLayoutResult {
  if (!isPlainRecord(rawLayout)) {
    return {
      ok: false,
      reason: 'invalid_structure',
      message: '画布布局必须是一个 JSON 对象',
      fieldErrors: [{ field: '/', message: '画布布局必须是一个 JSON 对象' }],
    };
  }

  const unsafePath = findUnsafePropertyPath(rawLayout);
  if (unsafePath) {
    return {
      ok: false,
      reason: 'invalid_structure',
      message: '画布布局包含禁止使用的属性名',
      fieldErrors: [{ field: unsafePath, message: '包含禁止使用的保留属性名' }],
    };
  }

  const actualBytes = measureJsonBytes(rawLayout);
  if (actualBytes > WORKFLOW_MAX_EDITOR_LAYOUT_BYTES) {
    return {
      ok: false,
      reason: 'payload_too_large',
      message: `画布布局大小 (${actualBytes} 字节) 超出上限 (${WORKFLOW_MAX_EDITOR_LAYOUT_BYTES} 字节)`,
      maxBytes: WORKFLOW_MAX_EDITOR_LAYOUT_BYTES,
      actualBytes,
    };
  }

  const errors: EditorStructureFieldError[] = [];
  checkAllowedKeys(rawLayout, LAYOUT_ROOT_KEYS, '', errors);

  if (rawLayout.formatVersion !== 1) {
    errors.push({
      field: '/formatVersion',
      message: 'layout.formatVersion 必须为 1',
    });
  }

  const validatedNodes: Record<string, WorkflowEditorNodeLayout> = {};
  if (!isPlainRecord(rawLayout.nodes)) {
    errors.push({ field: '/nodes', message: 'layout.nodes 必须是对象' });
  } else {
    for (const [nodeId, rawPos] of Object.entries(rawLayout.nodes)) {
      if (
        nodeId !== WORKFLOW_OUTPUT_NODE_ID &&
        !WORKFLOW_NODE_ID_PATTERN.test(nodeId)
      ) {
        errors.push({
          field: `/nodes/${nodeId}`,
          message: `非法布局节点 ID "${nodeId}"`,
        });
        continue;
      }

      if (options?.allowedNodeIds && !options.allowedNodeIds.has(nodeId)) {
        if (options.strictKeys) {
          errors.push({
            field: `/nodes/${nodeId}`,
            message: `布局引用了当前草稿中不存在的节点 "${nodeId}"`,
          });
        }
        continue;
      }

      if (!isPlainRecord(rawPos)) {
        errors.push({
          field: `/nodes/${nodeId}`,
          message: '节点坐标配置必须是对象',
        });
        continue;
      }

      checkAllowedKeys(rawPos, LAYOUT_NODE_KEYS, `/nodes/${nodeId}`, errors);

      if (
        !isFiniteNumberInRange(
          rawPos.x,
          WORKFLOW_LAYOUT_COORD_MIN,
          WORKFLOW_LAYOUT_COORD_MAX,
        )
      ) {
        errors.push({
          field: `/nodes/${nodeId}/x`,
          message: `x 坐标须为 ${WORKFLOW_LAYOUT_COORD_MIN}..${WORKFLOW_LAYOUT_COORD_MAX} 的有限数值`,
        });
      }
      if (
        !isFiniteNumberInRange(
          rawPos.y,
          WORKFLOW_LAYOUT_COORD_MIN,
          WORKFLOW_LAYOUT_COORD_MAX,
        )
      ) {
        errors.push({
          field: `/nodes/${nodeId}/y`,
          message: `y 坐标须为 ${WORKFLOW_LAYOUT_COORD_MIN}..${WORKFLOW_LAYOUT_COORD_MAX} 的有限数值`,
        });
      }
      let displayName: string | undefined;
      if (rawPos.displayName !== undefined) {
        if (typeof rawPos.displayName !== 'string') {
          errors.push({
            field: `/nodes/${nodeId}/displayName`,
            message: 'displayName 必须是字符串',
          });
        } else if (
          rawPos.displayName.trim().length >
          WORKFLOW_LAYOUT_DISPLAY_NAME_MAX_LENGTH
        ) {
          errors.push({
            field: `/nodes/${nodeId}/displayName`,
            message: `displayName 长度不能超过 ${WORKFLOW_LAYOUT_DISPLAY_NAME_MAX_LENGTH}`,
          });
        } else {
          const trimmed = rawPos.displayName.trim();
          if (trimmed.length > 0) {
            displayName = trimmed;
          }
        }
      }

      if (
        isFiniteNumberInRange(
          rawPos.x,
          WORKFLOW_LAYOUT_COORD_MIN,
          WORKFLOW_LAYOUT_COORD_MAX,
        ) &&
        isFiniteNumberInRange(
          rawPos.y,
          WORKFLOW_LAYOUT_COORD_MIN,
          WORKFLOW_LAYOUT_COORD_MAX,
        )
      ) {
        validatedNodes[nodeId] = {
          x: rawPos.x,
          y: rawPos.y,
          ...(displayName !== undefined ? { displayName } : {}),
        };
      }
    }
  }

  let validatedViewport: WorkflowEditorLayout['viewport'];
  if (rawLayout.viewport !== undefined) {
    if (!isPlainRecord(rawLayout.viewport)) {
      errors.push({
        field: '/viewport',
        message: 'viewport 必须是对象',
      });
    } else {
      const vp = rawLayout.viewport;
      checkAllowedKeys(vp, LAYOUT_VIEWPORT_KEYS, '/viewport', errors);
      if (
        !isFiniteNumberInRange(
          vp.x,
          WORKFLOW_LAYOUT_COORD_MIN,
          WORKFLOW_LAYOUT_COORD_MAX,
        )
      ) {
        errors.push({
          field: '/viewport/x',
          message: `viewport.x 须为 ${WORKFLOW_LAYOUT_COORD_MIN}..${WORKFLOW_LAYOUT_COORD_MAX} 的有限数值`,
        });
      }
      if (
        !isFiniteNumberInRange(
          vp.y,
          WORKFLOW_LAYOUT_COORD_MIN,
          WORKFLOW_LAYOUT_COORD_MAX,
        )
      ) {
        errors.push({
          field: '/viewport/y',
          message: `viewport.y 须为 ${WORKFLOW_LAYOUT_COORD_MIN}..${WORKFLOW_LAYOUT_COORD_MAX} 的有限数值`,
        });
      }
      if (
        !isFiniteNumberInRange(
          vp.zoom,
          WORKFLOW_LAYOUT_ZOOM_MIN,
          WORKFLOW_LAYOUT_ZOOM_MAX,
        )
      ) {
        errors.push({
          field: '/viewport/zoom',
          message: `viewport.zoom 须为 ${WORKFLOW_LAYOUT_ZOOM_MIN}..${WORKFLOW_LAYOUT_ZOOM_MAX} 的有限数值`,
        });
      }
      if (
        isFiniteNumberInRange(
          vp.x,
          WORKFLOW_LAYOUT_COORD_MIN,
          WORKFLOW_LAYOUT_COORD_MAX,
        ) &&
        isFiniteNumberInRange(
          vp.y,
          WORKFLOW_LAYOUT_COORD_MIN,
          WORKFLOW_LAYOUT_COORD_MAX,
        ) &&
        isFiniteNumberInRange(
          vp.zoom,
          WORKFLOW_LAYOUT_ZOOM_MIN,
          WORKFLOW_LAYOUT_ZOOM_MAX,
        )
      ) {
        validatedViewport = { x: vp.x, y: vp.y, zoom: vp.zoom };
      }
    }
  }

  if (errors.length > 0) {
    return {
      ok: false,
      reason: 'invalid_structure',
      message: errors[0]?.message ?? '画布布局结构不合法',
      fieldErrors: errors,
    };
  }

  return {
    ok: true,
    layout: {
      formatVersion: 1,
      nodes: validatedNodes,
      ...(validatedViewport ? { viewport: validatedViewport } : {}),
    },
  };
}
