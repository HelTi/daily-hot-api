import { z } from 'zod';
import type {
  WorkflowCompiledHashes,
  WorkflowDeliveryMode,
  WorkflowNodeKind,
  WorkflowNodeSpec,
  WorkflowPortType,
  WorkflowSpecV1,
  WorkflowValidationIssue,
} from '../workflow.types';
import { computeWorkflowHashes } from './canonical-hash';
import {
  type ContractBindingTypes,
  buildContractBindingTypes,
  validateContractConsistency,
} from './contract-consistency';
import {
  EVIDENCE_META_FIELDS,
  WORKFLOW_HARD_LIMITS,
  WORKFLOW_MAX_NODES,
  WORKFLOW_NODE_ID_PATTERN,
  WORKFLOW_OUTPUT_NODE_ID,
} from './limits';
import {
  collectExtractScalarFieldMap,
  getNodeDefinition,
  isKnownNodeKind,
} from './node-registry';
import {
  type ShapeBindingIndex,
  projectOutput,
  validateShapeBindings,
} from './projector';
import { validateReaderView } from './reader-view';
import { compileRestrictedSchema } from './schema-validator';

const windowBasisSchema = z.enum(['publishedAt', 'observedAt']);

/**
 * 必查输入只能指向有“可用/不可用”语义的采集节点。若允许指向
 * `evidence.select` 等处理节点，上游采集全部失败时它仍被视为可用，
 * 栏目会把“没查清”发成“正常零命中”空刊。
 */
const ACQUISITION_NODE_KINDS = new Set<WorkflowNodeKind>([
  'web.search',
  'official.read',
  'hot.list',
  'history.read',
]);

const fixedWindowSchema = z
  .object({
    mode: z.literal('fixed').optional(),
    hours: z.number().int().min(1).max(168),
    basis: windowBasisSchema,
  })
  .strict();

const previousSlotWindowSchema = z
  .object({
    mode: z.literal('previous_slot'),
    initialHours: z.number().int().min(1).max(168),
    maxHours: z.number().int().min(1).max(336),
    basis: windowBasisSchema,
  })
  .strict()
  .refine((val) => val.maxHours >= val.initialHours, {
    message: 'maxHours 不能小于 initialHours',
    path: ['maxHours'],
  });

const windowSchema = z.union([fixedWindowSchema, previousSlotWindowSchema]);

const coverageSchema = z
  .object({
    requiredInputs: z
      .array(z.string().trim().min(1))
      .min(1)
      .max(WORKFLOW_MAX_NODES)
      .refine((items) => new Set(items).size === items.length, {
        message: 'requiredInputs 不能包含重复节点 ID',
      }),
    onEmpty: z.enum(['publish', 'retain_previous']),
    onIncomplete: z.enum(['publish_verified', 'retain_previous']),
  })
  .strict();

const limitsSchema = z
  .object({
    searchCalls: z.number().int().min(0).max(WORKFLOW_HARD_LIMITS.searchCalls),
    articleReads: z
      .number()
      .int()
      .min(0)
      .max(WORKFLOW_HARD_LIMITS.articleReads),
    modelCalls: z.number().int().min(0).max(WORKFLOW_HARD_LIMITS.modelCalls),
    maxEvidence: z
      .number()
      .int()
      .min(1)
      .max(WORKFLOW_HARD_LIMITS.maxEvidence)
      .optional(),
    deadlineMs: z
      .number()
      .int()
      .min(1_000)
      .max(WORKFLOW_HARD_LIMITS.deadlineMs),
  })
  .strict();

const rawNodeSchema = z
  .object({
    id: z
      .string()
      .regex(
        WORKFLOW_NODE_ID_PATTERN,
        '节点 ID 须以字母开头，仅含字母/数字/_/-',
      ),
    kind: z.string().min(1),
    version: z.number().int().min(1).optional(),
    inputs: z.array(z.string().min(1)),
    params: z.record(z.string(), z.unknown()),
  })
  .strict();

const listReaderViewSchema = z
  .object({
    layout: z.literal('list'),
    items: z.string(),
    title: z.string().min(1),
    summary: z.string().min(1).optional(),
    publishedAt: z.string().min(1).optional(),
    sourceUrl: z.string().min(1),
    sourceName: z.string().min(1).optional(),
  })
  .strict();

const groupedReaderViewSchema = z
  .object({
    layout: z.literal('grouped'),
    groups: z.string(),
    groupTitle: z.string().min(1),
    items: z.string().min(1),
    title: z.string().min(1),
    summary: z.string().min(1).optional(),
    publishedAt: z.string().min(1).optional(),
    sourceUrl: z.string().min(1),
    sourceName: z.string().min(1).optional(),
  })
  .strict();

const readerViewSchema = z.discriminatedUnion('layout', [
  listReaderViewSchema,
  groupedReaderViewSchema,
]);

const fieldSemanticSchema = z
  .object({
    label: z.string().trim().min(1).max(64).optional(),
    unit: z.string().trim().min(1).max(32).optional(),
    timeMeaning: z.string().trim().min(1).max(64).optional(),
    aggregation: z.string().trim().min(1).max(64).optional(),
  })
  .strict();

const workflowSpecRootSchema = z
  .object({
    formatVersion: z.literal(1),
    window: windowSchema,
    coverage: coverageSchema,
    limits: limitsSchema,
    nodes: z.array(rawNodeSchema).min(1).max(WORKFLOW_MAX_NODES),
    output: z
      .object({
        rows: z.string().min(1),
        deliveryMode: z.enum(['reader_and_api', 'api_only']).optional(),
        readerView: readerViewSchema.nullable().optional(),
        shape: z.unknown(),
        schema: z.unknown(),
        fieldSemantics: z.record(z.string(), fieldSemanticSchema).optional(),
      })
      .strict(),
  })
  .strict();

export interface CompileWorkflowOptions {
  /** 显式指定交付方式时覆盖 spec.output.deliveryMode。 */
  deliveryMode?: WorkflowDeliveryMode;
}

export interface CompiledWorkflowSpec {
  spec: WorkflowSpecV1;
  /** Kahn 算法拓扑排序后的可执行节点顺序（仅含从源到 output.rows 的有效可达节点）。 */
  executionOrder: string[];
  /** 全图节点拓扑序。 */
  topologicalOrder: string[];
  /** 每个节点解析后的输出端口类型。 */
  nodeOutputPorts: Record<string, WorkflowPortType>;
  /** 到达 output.rows 的所有上游 ai.extract 声明的行字段集合。 */
  declaredRowFields: string[];
  shapeIndex: ShapeBindingIndex;
  hashes: WorkflowCompiledHashes;
  validatePayload: (payload: unknown) => WorkflowValidationIssue[];
}

export type CompileWorkflowResult =
  | { ok: true; compiled: CompiledWorkflowSpec }
  | { ok: false; issues: WorkflowValidationIssue[] };

function toJsonPointer(path: Array<string | number>): string {
  if (path.length === 0) return '/';
  return (
    '/' +
    path
      .map((seg) => String(seg).replace(/~/g, '~0').replace(/\//g, '~1'))
      .join('/')
  );
}

function zodIssuesToValidationIssues(
  zodError: z.ZodError,
  prefix: Array<string | number> = [],
  meta?: { nodeId?: string; edgeId?: string },
): WorkflowValidationIssue[] {
  return zodError.issues.map((issue) => ({
    path: toJsonPointer([...prefix, ...issue.path]),
    code: `spec_${issue.code}`,
    message: issue.message,
    ...(meta?.nodeId ? { nodeId: meta.nodeId } : {}),
    ...(meta?.edgeId ? { edgeId: meta.edgeId } : {}),
  }));
}

function validateRowsSelectFieldRef(
  refPath: string,
  specPath: string,
  nodeId: string,
  availableRowFields: ReadonlySet<string>,
  issues: WorkflowValidationIssue[],
): void {
  const dotIdx = refPath.indexOf('.');
  const root = dotIdx >= 0 ? refPath.slice(0, dotIdx) : refPath;
  const member = dotIdx >= 0 ? refPath.slice(dotIdx + 1) : '';
  if (root === 'row') {
    if (!availableRowFields.has(member)) {
      issues.push({
        path: specPath,
        code: 'node_undeclared_row_field',
        message: `rows.select 引用了上游未声明的行字段 "${refPath}"`,
        nodeId,
      });
    }
    return;
  }
  if (root === 'evidence' && !EVIDENCE_META_FIELDS.has(member)) {
    issues.push({
      path: specPath,
      code: 'node_unknown_evidence_field',
      message: `rows.select 引用了未知的证据元数据字段 "${refPath}"`,
      nodeId,
    });
  }
}

/**
 * 静态编译并校验 WorkflowSpecV1：
 * 1. Zod 严格解析根结构与平台上限；
 * 2. 校验节点 ID 唯一、节点类型与参数 Schema、版本匹配；
 * 3. Kahn 算法拓扑排序（检测环路与未知依赖）；
 * 4. 校验端口类型、输入数量与上游字段传播；
 * 5. 校验 output.rows / coverage.requiredInputs 可达性；
 * 6. 校验 output.shape 绑定与嵌套/字段上限；
 * 7. 校验并编译 Draft-07 受限 Schema（Ajv 8 Strict）；
 * 8. 当 onEmpty=publish 时用零行投影验证空结果契约；
 * 9. 校验 readerView 绑定；
 * 10. 计算 draftHash / schemaHash / semanticsHash / acquisitionHash。
 */
export function compileWorkflowSpec(
  rawSpec: unknown,
  options?: CompileWorkflowOptions,
): CompileWorkflowResult {
  const rootParsed = workflowSpecRootSchema.safeParse(rawSpec);
  if (!rootParsed.success) {
    return {
      ok: false,
      issues: zodIssuesToValidationIssues(rootParsed.error),
    };
  }

  const parsed = rootParsed.data;
  const issues: WorkflowValidationIssue[] = [];

  const nodeMap = new Map<string, WorkflowNodeSpec>();
  const nodeIndexMap = new Map<string, number>();
  const nodeOutputPorts: Record<string, WorkflowPortType> = {};
  const normalizedNodes: WorkflowNodeSpec[] = [];
  let firstAiExtractId: string | null = null;
  const multipleAiExtractIssues: WorkflowValidationIssue[] = [];

  for (let i = 0; i < parsed.nodes.length; i += 1) {
    const rawNode = parsed.nodes[i];
    if (nodeMap.has(rawNode.id)) {
      issues.push({
        path: `/nodes/${i}/id`,
        code: 'dag_duplicate_node_id',
        message: `节点 ID "${rawNode.id}" 重复`,
        nodeId: rawNode.id,
      });
      continue;
    }

    if (!isKnownNodeKind(rawNode.kind)) {
      issues.push({
        path: `/nodes/${i}/kind`,
        code: 'node_unknown_kind',
        message: `未登记的节点类型 "${rawNode.kind}"`,
        nodeId: rawNode.id,
      });
      continue;
    }

    if (rawNode.kind === 'ai.extract') {
      if (firstAiExtractId !== null) {
        multipleAiExtractIssues.push({
          path: `/nodes/${i}/kind`,
          code: 'dag_multiple_ai_extract',
          message: `一期工作流至多包含一个 ai.extract 节点（已存在 "${firstAiExtractId}"）`,
          nodeId: rawNode.id,
        });
      } else {
        firstAiExtractId = rawNode.id;
      }
    }

    const def = getNodeDefinition(rawNode.kind);
    if (rawNode.version !== undefined && rawNode.version !== def.version) {
      issues.push({
        path: `/nodes/${i}/version`,
        code: 'node_version_mismatch',
        message: `节点 "${rawNode.kind}" 当前仅支持版本 ${def.version}，收到 ${rawNode.version}`,
        nodeId: rawNode.id,
      });
    }

    const paramsResult = def.paramsSchema.safeParse(rawNode.params);
    if (!paramsResult.success) {
      issues.push(
        ...zodIssuesToValidationIssues(
          paramsResult.error,
          ['nodes', i, 'params'],
          { nodeId: rawNode.id },
        ),
      );
    }

    if (
      rawNode.inputs.length < def.minInputs ||
      rawNode.inputs.length > def.maxInputs
    ) {
      issues.push({
        path: `/nodes/${i}/inputs`,
        code: 'node_invalid_input_count',
        message: `节点 "${rawNode.id}"（${def.kind}）需要 ${def.minInputs}..${def.maxInputs} 个输入，当前为 ${rawNode.inputs.length}`,
        nodeId: rawNode.id,
      });
    }

    const seenInputs = new Set<string>();
    for (let j = 0; j < rawNode.inputs.length; j += 1) {
      const depId = rawNode.inputs[j];
      const edgeId = `${depId}->${rawNode.id}`;
      if (depId === rawNode.id) {
        issues.push({
          path: `/nodes/${i}/inputs/${j}`,
          code: 'dag_self_cycle',
          message: `节点 "${rawNode.id}" 不能依赖自身`,
          nodeId: rawNode.id,
          edgeId,
        });
      } else if (seenInputs.has(depId)) {
        issues.push({
          path: `/nodes/${i}/inputs/${j}`,
          code: 'node_duplicate_input',
          message: `节点 "${rawNode.id}" 重复引用了上游节点 "${depId}"`,
          nodeId: rawNode.id,
          edgeId,
        });
      }
      seenInputs.add(depId);
    }

    const normalizedNode: WorkflowNodeSpec = {
      id: rawNode.id,
      kind: rawNode.kind,
      ...(rawNode.version !== undefined ? { version: rawNode.version } : {}),
      inputs: [...rawNode.inputs],
      params: (paramsResult.success
        ? paramsResult.data
        : rawNode.params) as Record<string, unknown>,
    };

    nodeMap.set(normalizedNode.id, normalizedNode);
    nodeIndexMap.set(normalizedNode.id, i);
    nodeOutputPorts[normalizedNode.id] = def.outputPort;
    normalizedNodes.push(normalizedNode);
  }

  if (issues.length > 0) {
    issues.push(...multipleAiExtractIssues);
    return { ok: false, issues };
  }

  // 检查依赖存在性与端口匹配，并构建 Kahn 拓扑图
  const inDegree = new Map<string, number>();
  const dependents = new Map<string, string[]>();
  for (const node of normalizedNodes) {
    inDegree.set(node.id, 0);
    dependents.set(node.id, []);
  }

  for (const node of normalizedNodes) {
    const idx = nodeIndexMap.get(node.id) ?? 0;
    const def = getNodeDefinition(node.kind);
    for (let j = 0; j < node.inputs.length; j += 1) {
      const depId = node.inputs[j];
      const edgeId = `${depId}->${node.id}`;
      const depNode = nodeMap.get(depId);
      if (!depNode) {
        issues.push({
          path: `/nodes/${idx}/inputs/${j}`,
          code: 'dag_missing_dependency',
          message: `节点 "${node.id}" 引用了不存在的上游节点 "${depId}"`,
          nodeId: node.id,
          edgeId,
        });
        continue;
      }

      const depPort = nodeOutputPorts[depId];
      if (!def.acceptedInputPorts.includes(depPort)) {
        issues.push({
          path: `/nodes/${idx}/inputs/${j}`,
          code: 'dag_port_mismatch',
          message: `节点 "${node.id}"（${node.kind}）不接受来自 "${depId}" 的 ${depPort} 端口输出`,
          nodeId: node.id,
          edgeId,
        });
      }

      dependents.get(depId)?.push(node.id);
      inDegree.set(node.id, (inDegree.get(node.id) ?? 0) + 1);
    }
  }

  issues.push(...multipleAiExtractIssues);

  if (issues.length > 0) {
    return { ok: false, issues };
  }

  // Kahn 算法拓扑排序（按声明顺序保序）
  const queue: string[] = [];
  for (const node of normalizedNodes) {
    if ((inDegree.get(node.id) ?? 0) === 0) {
      queue.push(node.id);
    }
  }

  const topologicalOrder: string[] = [];
  while (queue.length > 0) {
    const currentId = queue.shift()!;
    topologicalOrder.push(currentId);
    for (const nextId of dependents.get(currentId) ?? []) {
      const nextDegree = (inDegree.get(nextId) ?? 0) - 1;
      inDegree.set(nextId, nextDegree);
      if (nextDegree === 0) {
        queue.push(nextId);
      }
    }
  }

  if (topologicalOrder.length !== normalizedNodes.length) {
    const cycleNodes = normalizedNodes
      .filter((node) => (inDegree.get(node.id) ?? 0) > 0)
      .map((node) => node.id);
    issues.push({
      path: '/nodes',
      code: 'dag_cycle_detected',
      message: `工作流存在环路，涉及节点: ${cycleNodes.join(', ')}`,
      ...(cycleNodes.length > 0 ? { nodeId: cycleNodes[0] } : {}),
    });
    return { ok: false, issues };
  }

  // 校验 output.rows 与可达性
  const outputRowsId = parsed.output.rows;
  if (!nodeMap.has(outputRowsId)) {
    issues.push({
      path: '/output/rows',
      code: 'output_rows_missing_node',
      message: `output.rows 指向的节点 "${outputRowsId}" 不存在`,
      nodeId: WORKFLOW_OUTPUT_NODE_ID,
    });
    return { ok: false, issues };
  }

  const reachableFromOutput = new Set<string>();
  const backStack: string[] = [outputRowsId];
  while (backStack.length > 0) {
    const curr = backStack.pop()!;
    if (reachableFromOutput.has(curr)) continue;
    reachableFromOutput.add(curr);
    const node = nodeMap.get(curr);
    if (node) {
      for (const dep of node.inputs) {
        backStack.push(dep);
      }
    }
  }

  for (let i = 0; i < parsed.coverage.requiredInputs.length; i += 1) {
    const reqId = parsed.coverage.requiredInputs[i];
    if (!nodeMap.has(reqId)) {
      issues.push({
        path: `/coverage/requiredInputs/${i}`,
        code: 'coverage_unknown_node',
        message: `必查输入 "${reqId}" 未在 nodes 中声明`,
      });
    } else if (!reachableFromOutput.has(reqId)) {
      issues.push({
        path: `/coverage/requiredInputs/${i}`,
        code: 'coverage_unreachable_node',
        message: `必查输入 "${reqId}" 无法到达最终输出节点 "${outputRowsId}"`,
        nodeId: reqId,
      });
    } else if (!ACQUISITION_NODE_KINDS.has(nodeMap.get(reqId)!.kind)) {
      issues.push({
        path: `/coverage/requiredInputs/${i}`,
        code: 'coverage_required_input_not_acquisition',
        message: `必查输入 "${reqId}" 必须指向采集节点（web.search / official.read / hot.list / history.read），处理节点无法表达“上游是否可用”`,
        nodeId: reqId,
      });
    }
  }

  for (const node of normalizedNodes) {
    if (!reachableFromOutput.has(node.id)) {
      const idx = nodeIndexMap.get(node.id) ?? 0;
      issues.push({
        path: `/nodes/${idx}/id`,
        code: 'dag_unreachable_node',
        message: `节点 "${node.id}" 未连接到最终输出 "${outputRowsId}"`,
        nodeId: node.id,
      });
    }
  }

  // 校验可达网页搜索节点的关键词总数不超过单次运行搜索预算上限
  let totalReachableSearchQueries = 0;
  let firstReachableSearchNodeId: string | undefined;
  for (const node of normalizedNodes) {
    if (node.kind !== 'web.search' || !reachableFromOutput.has(node.id)) {
      continue;
    }
    if (!firstReachableSearchNodeId) {
      firstReachableSearchNodeId = node.id;
    }
    const queries = Array.isArray(node.params.queries)
      ? node.params.queries
      : [];
    totalReachableSearchQueries += queries.length;
  }
  if (totalReachableSearchQueries > parsed.limits.searchCalls) {
    const overHardLimit =
      totalReachableSearchQueries > WORKFLOW_HARD_LIMITS.searchCalls;
    issues.push({
      path: '/limits/searchCalls',
      code: 'limits_search_calls_insufficient',
      message: overHardLimit
        ? `可达网页搜索节点共配置了 ${totalReachableSearchQueries} 条关键词，超出平台单次搜索上限（最多 ${WORKFLOW_HARD_LIMITS.searchCalls} 次）；请精简搜索关键词总数`
        : `可达网页搜索节点共配置了 ${totalReachableSearchQueries} 条关键词，超出单次运行搜索预算上限（当前 ${parsed.limits.searchCalls} 次）；请精简关键词或在「流程设置」中将搜索调用上限调至至少 ${totalReachableSearchQueries}`,
      ...(firstReachableSearchNodeId
        ? { nodeId: firstReachableSearchNodeId }
        : {}),
    });
  }

  // 按拓扑序传播行字段集合，并校验 rows.select 字段引用
  const rowFieldsByNode = new Map<string, Set<string>>();
  for (const nodeId of topologicalOrder) {
    const node = nodeMap.get(nodeId)!;
    const idx = nodeIndexMap.get(nodeId) ?? 0;
    if (node.kind === 'ai.extract') {
      const scalarPaths = Object.keys(
        collectExtractScalarFieldMap(node.params.fields),
      );
      rowFieldsByNode.set(nodeId, new Set(scalarPaths));
    } else if (node.kind === 'rows.select') {
      const upstreamFields = new Set<string>(
        rowFieldsByNode.get(node.inputs[0]) ?? [],
      );
      const orderBy = node.params.orderBy as string;
      validateRowsSelectFieldRef(
        orderBy,
        `/nodes/${idx}/params/orderBy`,
        node.id,
        upstreamFields,
        issues,
      );
      const distinctBy = node.params.distinctBy as string | undefined;
      if (distinctBy) {
        validateRowsSelectFieldRef(
          distinctBy,
          `/nodes/${idx}/params/distinctBy`,
          node.id,
          upstreamFields,
          issues,
        );
      }
      rowFieldsByNode.set(nodeId, upstreamFields);
    } else {
      rowFieldsByNode.set(nodeId, new Set());
    }
  }

  const declaredRowFieldsSet =
    rowFieldsByNode.get(outputRowsId) ?? new Set<string>();

  // 校验 output.shape
  const shapeCheck = validateShapeBindings(
    parsed.output.shape,
    declaredRowFieldsSet,
  );
  issues.push(
    ...shapeCheck.issues.map((issue) => ({
      ...issue,
      nodeId: issue.nodeId ?? WORKFLOW_OUTPUT_NODE_ID,
    })),
  );

  // 校验并编译 output.schema
  const schemaCompile = compileRestrictedSchema(
    parsed.output.schema as WorkflowSpecV1['output']['schema'],
  );
  if (!schemaCompile.ok) {
    issues.push(
      ...schemaCompile.issues.map((issue) => ({
        ...issue,
        nodeId: issue.nodeId ?? WORKFLOW_OUTPUT_NODE_ID,
      })),
    );
  }

  // 交叉校验输出投影、公开契约与节点产出字段的类型一致性。
  // 只分别校验 shape 与 schema 会放过“编译通过但运行必然 output_invalid”的定义，
  // 而这类修改会作为同主版修订被立即激活，导致下一期起每期执行失败。
  let bindingTypes: ContractBindingTypes | undefined;
  if (shapeCheck.issues.length === 0) {
    bindingTypes = buildContractBindingTypes({
      shapeIndex: shapeCheck.index,
      nodes: normalizedNodes,
      outputRowsId,
    });
    if (schemaCompile.ok) {
      const consistency = validateContractConsistency({
        shapeIndex: shapeCheck.index,
        schema: parsed.output.schema as WorkflowSpecV1['output']['schema'],
        nodes: normalizedNodes,
        outputRowsId,
      });
      bindingTypes = consistency.bindingTypes;
      issues.push(
        ...consistency.issues.map((issue) => ({
          ...issue,
          nodeId: issue.nodeId ?? WORKFLOW_OUTPUT_NODE_ID,
        })),
      );
    }
  }

  // 校验 readerView
  const effectiveDeliveryMode: WorkflowDeliveryMode =
    options?.deliveryMode ?? parsed.output.deliveryMode ?? 'reader_and_api';
  if (shapeCheck.issues.length === 0) {
    issues.push(
      ...validateReaderView(
        effectiveDeliveryMode,
        parsed.output.readerView,
        shapeCheck.index,
        bindingTypes,
      ).map((issue) => ({
        ...issue,
        nodeId: issue.nodeId ?? WORKFLOW_OUTPUT_NODE_ID,
      })),
    );
  }

  // 当允许正常空刊时，用零行投影检验输出是否满足公开 Schema
  if (
    parsed.coverage.onEmpty === 'publish' &&
    shapeCheck.issues.length === 0 &&
    schemaCompile.ok
  ) {
    const rawShapeObj = parsed.output
      .shape as WorkflowSpecV1['output']['shape'];
    const usesRootFirst =
      typeof rawShapeObj === 'object' &&
      rawShapeObj !== null &&
      'first' in rawShapeObj;
    const emptyProjected = projectOutput(rawShapeObj, [], {});
    const emptyErrors = schemaCompile.validate(emptyProjected.payload);
    if (emptyErrors.length > 0) {
      const singleObjectHint = usesRootFirst
        ? '（单对象输出在无命中时建议将空结果策略设为“沿用上一期 retain_previous”，或将字段设为允许为空）'
        : '';
      for (const err of emptyErrors) {
        issues.push({
          path: err.path === '/' ? '/output/schema' : err.path,
          code: 'empty_output_schema_mismatch',
          message: `onEmpty=publish 时的零行投影未通过契约校验：${err.message}${singleObjectHint}`,
          nodeId: WORKFLOW_OUTPUT_NODE_ID,
        });
      }
    }
  }

  if (issues.length > 0 || !schemaCompile.ok) {
    return { ok: false, issues };
  }

  const spec: WorkflowSpecV1 = {
    formatVersion: 1,
    window: parsed.window,
    coverage: parsed.coverage,
    limits: parsed.limits,
    nodes: normalizedNodes,
    output: {
      rows: parsed.output.rows,
      ...(parsed.output.deliveryMode !== undefined
        ? { deliveryMode: parsed.output.deliveryMode }
        : {}),
      ...(parsed.output.readerView !== undefined
        ? { readerView: parsed.output.readerView }
        : {}),
      shape: parsed.output.shape as WorkflowSpecV1['output']['shape'],
      schema: parsed.output.schema as WorkflowSpecV1['output']['schema'],
      ...(parsed.output.fieldSemantics !== undefined
        ? { fieldSemantics: parsed.output.fieldSemantics }
        : {}),
    },
  };

  const hashes = computeWorkflowHashes(spec);
  const executionOrder = topologicalOrder.filter((id) =>
    reachableFromOutput.has(id),
  );

  return {
    ok: true,
    compiled: {
      spec,
      executionOrder,
      topologicalOrder,
      nodeOutputPorts,
      declaredRowFields: [...declaredRowFieldsSet].sort(),
      shapeIndex: shapeCheck.index,
      hashes,
      validatePayload: schemaCompile.validate,
    },
  };
}
