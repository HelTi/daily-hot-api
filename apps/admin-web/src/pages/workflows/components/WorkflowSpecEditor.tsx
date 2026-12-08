import { useMemo, useState } from 'react';
import {
  Alert,
  Button,
  Card,
  Collapse,
  Flex,
  Input,
  InputNumber,
  Select,
  Space,
  Switch,
  Tag,
  Typography,
} from 'antd';
import {
  DeleteOutlined,
  PlusOutlined,
  RollbackOutlined,
  SyncOutlined,
} from '@ant-design/icons';
import type {
  AdminWorkflowCapabilitiesResponse,
  TaskSchedulePlan,
  WorkflowDeliveryMode,
  WorkflowEmptyPolicy,
  WorkflowExtractFieldType,
  WorkflowIncompletePolicy,
  WorkflowJsonSchema,
  WorkflowNodeSpec,
  WorkflowShapeNode,
  WorkflowSpecV1,
  WorkflowWindowBasis,
} from '@contracts';
import { compileWorkflowDraft, describeAdminError } from '../../../api/admin';
import {
  type EditableOutputStructureMode,
  type NormalizedUiExtractField,
  normalizeUiExtractFields,
  serializeUiExtractFields,
  switchOutputStructureMode,
} from '../utils/workflowFieldResolver';
import { toWorkflowEditorDraft } from '../utils/workflowGraphAdapter';
import {
  formatNodeKind,
  WORKFLOW_UI_HARD_LIMITS,
} from '../utils/workflowLabels';
import { validateRawWorkflowSpec } from '../utils/workflowSpecValidation';

const FIELD_NAME_RE = /^[a-zA-Z_][a-zA-Z0-9_-]{0,47}$/;

function asString(value: unknown, fallback = ''): string {
  return typeof value === 'string' ? value : fallback;
}

function linesToArray(text: string): string[] {
  return text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);
}

function arrayToLines(value: unknown): string {
  return Array.isArray(value) ? value.map((v) => String(v)).join('\n') : '';
}

interface EditableListOutputContext {
  extractNodeId: string;
  mode: EditableOutputStructureMode;
  listKey: string | null; // null 表示根数组或单对象模式
  fields: Record<string, NormalizedUiExtractField>;
  itemShapeObj: Record<string, WorkflowShapeNode>;
  arraySchema?: WorkflowJsonSchema;
  itemSchema: WorkflowJsonSchema;
}

/**
 * 识别标准列表型或单对象平铺型 AI 抽取工作流，
 * 使普通管理员无需手写 JSON Schema 即可增删改输出字段、提取描述与阅读卡片映射。
 */
function inspectEditableListOutput(
  spec: WorkflowSpecV1,
): EditableListOutputContext | null {
  const extractNode = spec.nodes.find((n) => n.kind === 'ai.extract');
  if (!extractNode) return null;
  const rawFields = extractNode.params.fields;
  if (!rawFields || typeof rawFields !== 'object' || Array.isArray(rawFields)) {
    return null;
  }
  const fields = normalizeUiExtractFields(rawFields);

  // 形态 A: { object: { [listKey]: { each: { object: ... } } } }
  if ('object' in spec.output.shape) {
    const entries = Object.entries(spec.output.shape.object);
    if (entries.length === 1) {
      const [listKey, childShape] = entries[0];
      const arrSchema = spec.output.schema.properties?.[listKey];
      if (
        childShape &&
        'each' in childShape &&
        'object' in childShape.each &&
        arrSchema?.type === 'array' &&
        arrSchema.items?.type === 'object'
      ) {
        return {
          extractNodeId: extractNode.id,
          mode: 'list',
          listKey,
          fields,
          itemShapeObj: childShape.each.object,
          arraySchema: arrSchema,
          itemSchema: arrSchema.items,
        };
      }
    }
  }

  // 形态 B: 根数组 { each: { object: ... } }
  if (
    'each' in spec.output.shape &&
    'object' in spec.output.shape.each &&
    spec.output.schema.type === 'array' &&
    spec.output.schema.items?.type === 'object'
  ) {
    return {
      extractNodeId: extractNode.id,
      mode: 'list',
      listKey: null,
      fields,
      itemShapeObj: spec.output.shape.each.object,
      arraySchema: spec.output.schema,
      itemSchema: spec.output.schema.items,
    };
  }

  // 形态 C: 顶层单对象平铺 { first: { object: ... } }
  if (
    'first' in spec.output.shape &&
    'object' in spec.output.shape.first &&
    spec.output.schema.type === 'object'
  ) {
    return {
      extractNodeId: extractNode.id,
      mode: 'single_object',
      listKey: null,
      fields,
      itemShapeObj: spec.output.shape.first.object,
      itemSchema: spec.output.schema,
    };
  }

  return null;
}

function buildScalarFieldSchema(
  fieldSpec: NormalizedUiExtractField,
  existing?: WorkflowJsonSchema,
): WorkflowJsonSchema {
  const schemaType: WorkflowJsonSchema['type'] = fieldSpec.nullable
    ? [fieldSpec.type, 'null']
    : fieldSpec.type;
  const trimmedDesc = fieldSpec.description.trim();
  if (fieldSpec.type === 'string') {
    return {
      type: schemaType,
      ...(trimmedDesc ? { description: trimmedDesc } : {}),
      minLength: existing?.minLength ?? 1,
      ...(existing?.maxLength
        ? { maxLength: existing.maxLength }
        : { maxLength: 500 }),
    };
  }
  return {
    type: schemaType,
    ...(trimmedDesc ? { description: trimmedDesc } : {}),
  };
}

export function WorkflowSpecEditor({
  workflowId,
  baseRevision,
  mode,
  spec,
  capabilities,
  disabled,
  onChange,
  onApplyScheduleSuggestion,
  onOpenOfficialSources,
}: {
  workflowId: string;
  baseRevision: number;
  mode: 'form' | 'json' | null;
  spec: WorkflowSpecV1;
  capabilities: AdminWorkflowCapabilitiesResponse | null;
  disabled?: boolean;
  onChange: (next: WorkflowSpecV1) => void;
  onApplyScheduleSuggestion?: (
    plan: TaskSchedulePlan,
    timezone: string,
  ) => void;
  onOpenOfficialSources?: () => void;
}) {
  const [instruction, setInstruction] = useState('');
  const [sampleJsonText, setSampleJsonText] = useState('');
  const [compiling, setCompiling] = useState(false);
  const [compileError, setCompileError] = useState<string | null>(null);
  const [undoSpec, setUndoSpec] = useState<WorkflowSpecV1 | null>(null);
  const [compileResult, setCompileResult] = useState<{
    summary: string;
    scheduleSuggestion?: {
      plan: Record<string, unknown>;
      timezone: string;
    } | null;
    issues: Array<{ path: string; message: string }>;
  } | null>(null);

  const [newFieldKey, setNewFieldKey] = useState('');
  const [newFieldLabel, setNewFieldLabel] = useState('');
  const [newFieldDesc, setNewFieldDesc] = useState('');
  const [newFieldNullable, setNewFieldNullable] = useState(false);
  const [newFieldType, setNewFieldType] =
    useState<WorkflowExtractFieldType>('string');
  const [fieldEditError, setFieldEditError] = useState<string | null>(null);

  const [rawJsonText, setRawJsonText] = useState<string | null>(null);
  const [rawJsonError, setRawJsonError] = useState<string | null>(null);

  const policyOptions = useMemo(
    () =>
      (capabilities?.officialPolicies ?? []).map((item) => ({
        value: item.policy,
        label: `${item.policy}（${item.prefixes.length} 条授权域名）`,
        prefixes: item.prefixes,
      })),
    [capabilities],
  );

  const hotSourceOptions = useMemo(() => {
    if (capabilities?.hotSourceCatalog?.length) {
      return capabilities.hotSourceCatalog.map((item) => ({
        value: item.name,
        label: `${item.title} (${item.name})`,
      }));
    }
    return (capabilities?.hotSources ?? []).map((source) => ({
      value: source,
      label: source,
    }));
  }, [capabilities]);

  const hasBothHotAndHistory = useMemo(() => {
    const hasHot = spec.nodes.some((n) => n.kind === 'hot.list');
    const hasHist = spec.nodes.some((n) => n.kind === 'history.read');
    return hasHot && hasHist;
  }, [spec.nodes]);

  const editableOutput = useMemo(() => inspectEditableListOutput(spec), [spec]);

  const declaredExtractFields = useMemo(() => {
    const extractNode = spec.nodes.find((n) => n.kind === 'ai.extract');
    if (
      !extractNode?.params.fields ||
      typeof extractNode.params.fields !== 'object'
    ) {
      return [] as string[];
    }
    return Object.keys(extractNode.params.fields);
  }, [spec.nodes]);

  const rowOrderOptions = useMemo(() => {
    const base = [
      {
        value: 'evidence.publishedAt',
        label: '原文发布时间（evidence.publishedAt）',
      },
      {
        value: 'evidence.observedAt',
        label: '系统收录时间（evidence.observedAt）',
      },
      { value: 'evidence.title', label: '原文标题（evidence.title）' },
    ];
    for (const f of declaredExtractFields) {
      base.push({ value: `row.${f}`, label: `AI 提炼字段：${f}（row.${f}）` });
    }
    return base;
  }, [declaredExtractFields]);

  const distinctOptions = useMemo(() => {
    const base = [
      { value: '', label: '不按字段额外去重' },
      {
        value: 'evidence.canonicalUrl',
        label: '按原文链接去重（canonicalUrl）',
      },
    ];
    for (const f of declaredExtractFields) {
      base.push({
        value: `row.${f}`,
        label: `按 AI 字段「${f}」去重（每个值只保留 1 条）`,
      });
    }
    return base;
  }, [declaredExtractFields]);

  const updateNodeParams = (nodeId: string, patch: Record<string, unknown>) => {
    let nextOutput = spec.output;

    // 当调大 rows.select.take 时自动同步扩大 schema.maxItems，防止运行时触发 Ajv maxItems 报错
    const targetNode = spec.nodes.find((n) => n.id === nodeId);
    if (
      targetNode?.kind === 'rows.select' &&
      typeof patch.take === 'number' &&
      editableOutput &&
      editableOutput.mode === 'list' &&
      editableOutput.arraySchema
    ) {
      const nextTake = patch.take;
      const curMax = editableOutput.arraySchema.maxItems;
      if (typeof curMax === 'number' && curMax < nextTake) {
        if (editableOutput.listKey) {
          nextOutput = {
            ...spec.output,
            schema: {
              ...spec.output.schema,
              properties: {
                ...spec.output.schema.properties,
                [editableOutput.listKey]: {
                  ...editableOutput.arraySchema,
                  maxItems: nextTake,
                },
              },
            },
          };
        } else {
          nextOutput = {
            ...spec.output,
            schema: {
              ...editableOutput.arraySchema,
              maxItems: nextTake,
            },
          };
        }
      }
    }

    const nodes = spec.nodes.map((node) =>
      node.id === nodeId
        ? { ...node, params: { ...node.params, ...patch } }
        : node,
    );
    onChange({ ...spec, nodes, output: nextOutput });
  };

  const syncHotSourcesAcrossNodes = (sources: string[]) => {
    const nodes = spec.nodes.map((node) =>
      node.kind === 'hot.list' || node.kind === 'history.read'
        ? { ...node, params: { ...node.params, sources } }
        : node,
    );
    onChange({ ...spec, nodes });
  };

  const semanticPointerFor = (fieldKey: string): string => {
    if (!editableOutput) return `/*/${fieldKey}`;
    if (editableOutput.mode === 'single_object') {
      return `/${fieldKey}`;
    }
    return editableOutput.listKey
      ? `/${editableOutput.listKey}/*/${fieldKey}`
      : `/*/${fieldKey}`;
  };

  const buildContainerShape = (
    ctx: EditableListOutputContext,
    nextObj: Record<string, WorkflowShapeNode>,
  ): WorkflowShapeNode => {
    if (ctx.mode === 'single_object') {
      return { first: { object: nextObj } };
    }
    return ctx.listKey
      ? { object: { [ctx.listKey]: { each: { object: nextObj } } } }
      : { each: { object: nextObj } };
  };

  const buildContainerSchema = (
    ctx: EditableListOutputContext,
    nextItemSchema: WorkflowJsonSchema,
  ): WorkflowJsonSchema => {
    if (ctx.mode === 'single_object') {
      return nextItemSchema;
    }
    return ctx.listKey
      ? {
          ...spec.output.schema,
          properties: {
            ...spec.output.schema.properties,
            [ctx.listKey]: {
              ...(ctx.arraySchema ?? { type: 'array' }),
              items: nextItemSchema,
            },
          },
        }
      : {
          ...(ctx.arraySchema ?? { type: 'array' }),
          items: nextItemSchema,
        };
  };

  const handleSwitchFormOutputMode = (
    targetMode: EditableOutputStructureMode,
  ) => {
    if (!spec.output.rows) return;
    const switched = switchOutputStructureMode(
      toWorkflowEditorDraft(spec),
      targetMode,
    );
    onChange({
      ...spec,
      coverage: switched.coverage,
      output: {
        ...switched.output,
        rows: spec.output.rows,
      },
    });
  };

  const handleUpdateExtractField = (
    fieldKey: string,
    patch: {
      type?: WorkflowExtractFieldType;
      description?: string;
      nullable?: boolean;
      label?: string;
    },
  ) => {
    if (!editableOutput) return;
    const prevField = editableOutput.fields[fieldKey] ?? {
      type: 'string',
      description: '',
      nullable: false,
    };
    const nextFieldSpec: NormalizedUiExtractField = {
      type: patch.type ?? prevField.type,
      description:
        patch.description !== undefined
          ? patch.description
          : prevField.description,
      nullable:
        patch.nullable !== undefined ? patch.nullable : prevField.nullable,
    };
    const nextFields = {
      ...editableOutput.fields,
      [fieldKey]: nextFieldSpec,
    };

    const nodes = spec.nodes.map((n) =>
      n.id === editableOutput.extractNodeId
        ? {
            ...n,
            params: {
              ...n.params,
              fields: serializeUiExtractFields(nextFields),
            },
          }
        : n,
    );

    const nextItemProps: Record<string, WorkflowJsonSchema> = {
      ...(editableOutput.itemSchema.properties ?? {}),
      [fieldKey]: buildScalarFieldSchema(
        nextFieldSpec,
        editableOutput.itemSchema.properties?.[fieldKey],
      ),
    };
    const nextItemSchema: WorkflowJsonSchema = {
      ...editableOutput.itemSchema,
      additionalProperties: false,
      properties: nextItemProps,
    };

    const ptr = semanticPointerFor(fieldKey);
    const prevSem = spec.output.fieldSemantics ?? {};
    const nextSem = {
      ...prevSem,
      [ptr]: {
        ...(prevSem[ptr] ?? {}),
        ...(patch.label !== undefined ? { label: patch.label } : {}),
      },
    };

    const nextSchema = buildContainerSchema(editableOutput, nextItemSchema);

    onChange({
      ...spec,
      nodes,
      output: {
        ...spec.output,
        schema: nextSchema,
        fieldSemantics: nextSem,
      },
    });
  };

  const handleAddExtractField = () => {
    if (!editableOutput) return;
    const key = newFieldKey.trim();
    if (!FIELD_NAME_RE.test(key)) {
      setFieldEditError(
        '字段英文名需以字母或下划线开头，仅含字母、数字、_ 或 -',
      );
      return;
    }
    if (
      Object.prototype.hasOwnProperty.call(editableOutput.fields, key) ||
      Object.prototype.hasOwnProperty.call(editableOutput.itemShapeObj, key)
    ) {
      setFieldEditError(`字段「${key}」已存在`);
      return;
    }
    setFieldEditError(null);

    const addedSpec: NormalizedUiExtractField = {
      type: newFieldType,
      description: newFieldDesc.trim(),
      nullable: newFieldNullable,
    };
    const nextFields: Record<string, NormalizedUiExtractField> = {
      ...editableOutput.fields,
      [key]: addedSpec,
    };
    const nodes = spec.nodes.map((n) =>
      n.id === editableOutput.extractNodeId
        ? {
            ...n,
            params: {
              ...n.params,
              fields: serializeUiExtractFields(nextFields),
            },
          }
        : n,
    );

    const nextItemShapeObj: Record<string, WorkflowShapeNode> = {
      ...editableOutput.itemShapeObj,
      [key]: { field: `row.${key}` },
    };
    const nextShape = buildContainerShape(editableOutput, nextItemShapeObj);

    const nextRequired = [...(editableOutput.itemSchema.required ?? [])];
    if (!nextRequired.includes(key)) nextRequired.push(key);
    const nextItemSchema: WorkflowJsonSchema = {
      ...editableOutput.itemSchema,
      additionalProperties: false,
      required: nextRequired,
      properties: {
        ...(editableOutput.itemSchema.properties ?? {}),
        [key]: buildScalarFieldSchema(addedSpec),
      },
    };
    const nextSchema = buildContainerSchema(editableOutput, nextItemSchema);

    const ptr = semanticPointerFor(key);
    const nextSem = {
      ...(spec.output.fieldSemantics ?? {}),
      [ptr]: { label: newFieldLabel.trim() || key },
    };

    onChange({
      ...spec,
      nodes,
      output: {
        ...spec.output,
        shape: nextShape,
        schema: nextSchema,
        fieldSemantics: nextSem,
      },
    });
    setNewFieldKey('');
    setNewFieldLabel('');
    setNewFieldDesc('');
    setNewFieldNullable(false);
    setNewFieldType('string');
  };

  const handleRemoveExtractField = (fieldKey: string) => {
    if (!editableOutput) return;
    const remainingKeys = Object.keys(editableOutput.fields).filter(
      (k) => k !== fieldKey,
    );
    if (remainingKeys.length === 0) {
      setFieldEditError('AI 提炼节点至少需要保留 1 个字段');
      return;
    }
    setFieldEditError(null);

    const nextFields: Record<string, NormalizedUiExtractField> = {};
    for (const k of remainingKeys) {
      nextFields[k] = editableOutput.fields[k];
    }

    const nodes = spec.nodes.map((n) => {
      if (n.id === editableOutput.extractNodeId) {
        return {
          ...n,
          params: {
            ...n.params,
            fields: serializeUiExtractFields(nextFields),
          },
        };
      }
      if (n.kind === 'rows.select') {
        const nextParams = { ...n.params };
        if (nextParams.orderBy === `row.${fieldKey}`) {
          nextParams.orderBy = 'evidence.observedAt';
        }
        if (nextParams.distinctBy === `row.${fieldKey}`) {
          delete nextParams.distinctBy;
        }
        return { ...n, params: nextParams };
      }
      return n;
    });

    const nextItemShapeObj = { ...editableOutput.itemShapeObj };
    delete nextItemShapeObj[fieldKey];
    const nextShape = buildContainerShape(editableOutput, nextItemShapeObj);

    const nextProps = { ...(editableOutput.itemSchema.properties ?? {}) };
    delete nextProps[fieldKey];
    const nextItemSchema: WorkflowJsonSchema = {
      ...editableOutput.itemSchema,
      additionalProperties: false,
      required: (editableOutput.itemSchema.required ?? []).filter(
        (r) => r !== fieldKey,
      ),
      properties: nextProps,
    };
    const nextSchema = buildContainerSchema(editableOutput, nextItemSchema);

    const nextSem = { ...(spec.output.fieldSemantics ?? {}) };
    delete nextSem[semanticPointerFor(fieldKey)];

    let nextReaderView = spec.output.readerView;
    if (nextReaderView && nextReaderView.layout === 'list') {
      const fallbackField = remainingKeys[0];
      nextReaderView = {
        ...nextReaderView,
        title:
          nextReaderView.title === fieldKey
            ? fallbackField
            : nextReaderView.title,
        summary:
          nextReaderView.summary === fieldKey
            ? (remainingKeys[1] ?? undefined)
            : nextReaderView.summary,
      };
    }

    onChange({
      ...spec,
      nodes,
      output: {
        ...spec.output,
        shape: nextShape,
        schema: nextSchema,
        fieldSemantics: nextSem,
        readerView: nextReaderView,
      },
    });
  };

  const handleCompile = async () => {
    const trimmed = instruction.trim();
    if (!trimmed) return;
    setCompiling(true);
    setCompileError(null);
    setCompileResult(null);
    try {
      let sampleJson: unknown;
      if (sampleJsonText.trim()) {
        try {
          sampleJson = JSON.parse(sampleJsonText.trim()) as unknown;
        } catch {
          setCompileError('示例 JSON 格式不合法，请检查括号或引号后再试');
          setCompiling(false);
          return;
        }
      }
      const res = await compileWorkflowDraft(workflowId, {
        instruction: trimmed,
        baseRevision,
        sampleJson,
      });
      if (res.spec) {
        setUndoSpec(spec);
        onChange(res.spec);
      }
      setCompileResult({
        summary: res.summary,
        scheduleSuggestion: res.scheduleSuggestion,
        issues: res.issues,
      });
    } catch (error) {
      setCompileError(describeAdminError(error));
    } finally {
      setCompiling(false);
    }
  };

  const applyRawJson = () => {
    if (rawJsonText === null) return;
    // 先做结构校验，非法定义绝不进入 onChange(parsed)，否则渲染期会直接白屏。
    const result = validateRawWorkflowSpec(rawJsonText);
    if (!result.ok) {
      setRawJsonError(`无法应用该定义：${result.message}`);
      return;
    }
    onChange(result.spec);
    setRawJsonError(null);
    setRawJsonText(null);
  };

  const windowMode =
    spec.window.mode === 'previous_slot' ? 'previous_slot' : 'fixed';

  if (mode === null) return null;
  if (mode === 'json') {
    return (
      <Flex vertical gap={12}>
        <Flex justify="space-between" align="center" wrap gap={8}>
          <Typography.Text strong>工作流定义</Typography.Text>
          {!disabled && (
            <Flex wrap gap={8}>
              <Button
                size="small"
                disabled={rawJsonText === null}
                onClick={() => {
                  setRawJsonText(null);
                  setRawJsonError(null);
                }}
              >
                恢复草稿内容
              </Button>
              <Button
                size="small"
                type="primary"
                disabled={rawJsonText === null}
                onClick={applyRawJson}
              >
                应用到草稿
              </Button>
            </Flex>
          )}
        </Flex>
        {rawJsonError && <Alert type="error" showIcon message={rawJsonError} />}
        <Input.TextArea
          aria-label="工作流定义 JSON"
          className="wf-spec-json"
          rows={20}
          readOnly={disabled}
          spellCheck={false}
          value={rawJsonText ?? JSON.stringify(spec, null, 2)}
          onChange={(event) => {
            setRawJsonText(event.target.value);
            setRawJsonError(null);
          }}
        />
      </Flex>
    );
  }

  return (
    <Flex vertical gap={14}>
      <Collapse
        size="small"
        items={[
          {
            key: 'nl-assistant',
            label: <Typography.Text strong>AI 生成草稿配置</Typography.Text>,
            children: (
              <Flex vertical gap={10}>
                <Input.TextArea
                  rows={2}
                  disabled={disabled || compiling}
                  value={instruction}
                  onChange={(e) => setInstruction(e.target.value)}
                  placeholder="例如：每天早上汇总财联社、华尔街见闻和 36氪 最近 24 小时的 AI 与芯片要闻，提炼标题、核心影响和涉及公司，最多保留 8 条"
                />
                <Input.TextArea
                  rows={2}
                  disabled={disabled || compiling}
                  value={sampleJsonText}
                  onChange={(e) => setSampleJsonText(e.target.value)}
                  placeholder="可选：粘贴你期望的 JSON 输出结构示例（留空由系统自动推导）"
                />
                <Space wrap>
                  <Button
                    type="primary"
                    ghost
                    loading={compiling}
                    disabled={disabled || !instruction.trim()}
                    onClick={() => void handleCompile()}
                  >
                    AI 生成草稿配置
                  </Button>
                  {undoSpec && (
                    <Button
                      icon={<RollbackOutlined />}
                      onClick={() => {
                        onChange(undoSpec);
                        setUndoSpec(null);
                        setCompileResult(null);
                      }}
                    >
                      撤销回退至编译前草稿
                    </Button>
                  )}
                </Space>
                {compileError && (
                  <Alert type="error" showIcon message={compileError} />
                )}
                {compileResult && (
                  <Alert
                    type={
                      compileResult.issues.length > 0 ? 'warning' : 'success'
                    }
                    showIcon
                    message={
                      compileResult.issues.length > 0
                        ? 'AI 编译存在未通过静态校验的细节，已保留原草稿'
                        : '已将 AI 编译结果应用到草稿，可用「测试运行」验证'
                    }
                    description={
                      <Flex vertical gap={6}>
                        {compileResult.summary && (
                          <div>{compileResult.summary}</div>
                        )}
                        {compileResult.scheduleSuggestion?.plan &&
                          onApplyScheduleSuggestion && (
                            <div>
                              <Button
                                size="small"
                                type="link"
                                style={{ paddingLeft: 0 }}
                                onClick={() =>
                                  onApplyScheduleSuggestion(
                                    compileResult.scheduleSuggestion!
                                      .plan as unknown as TaskSchedulePlan,
                                    compileResult.scheduleSuggestion!
                                      .timezone || 'Asia/Shanghai',
                                  )
                                }
                              >
                                同时采纳 AI 推荐的定时排期 →
                              </Button>
                            </div>
                          )}
                        {compileResult.issues.length > 0 && (
                          <div style={{ fontSize: 12 }}>
                            <strong>校验提示：</strong>
                            {compileResult.issues
                              .map((i) => `${i.path}: ${i.message}`)
                              .join('；')}
                          </div>
                        )}
                      </Flex>
                    }
                  />
                )}
              </Flex>
            ),
          },
        ]}
      />

      <Card size="small" title="1. 数据采集与处理流程">
        <Flex vertical gap={12}>
          {spec.nodes.map((node: WorkflowNodeSpec, idx) => {
            const selectedPolicyInfo =
              node.kind === 'official.read'
                ? policyOptions.find(
                    (p) => p.value === asString(node.params.sourcePolicy),
                  )
                : undefined;

            return (
              <Card
                key={node.id}
                type="inner"
                size="small"
                title={
                  <Space wrap>
                    <Tag color="geekblue">步骤 {idx + 1}</Tag>
                    <Typography.Text strong>
                      {formatNodeKind(node.kind)}
                    </Typography.Text>
                    <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                      ({node.id})
                    </Typography.Text>
                  </Space>
                }
                extra={
                  (node.kind === 'hot.list' || node.kind === 'history.read') &&
                  hasBothHotAndHistory ? (
                    <Button
                      size="small"
                      type="link"
                      icon={<SyncOutlined />}
                      disabled={disabled}
                      onClick={() => {
                        const cur = Array.isArray(node.params.sources)
                          ? node.params.sources.map(String)
                          : [];
                        syncHotSourcesAcrossNodes(cur);
                      }}
                    >
                      同步来源至另一热榜节点
                    </Button>
                  ) : null
                }
              >
                {node.kind === 'official.read' && (
                  <Flex vertical gap={10}>
                    {policyOptions.length === 0 && (
                      <Alert
                        type="warning"
                        showIcon
                        message="尚未配置官网抓取白名单"
                        description={
                          <div style={{ fontSize: 12 }}>
                            该步骤由服务端直接抓取官网 HTML
                            核验发布时间与规范链接，与步骤 1 的搜索 Key
                            无关；出于防 SSRF 安全约束，只能访问已授权白名单内的
                            HTTPS
                            域名前缀。可直接点击右侧按钮在后台添加策略，或在服务端{' '}
                            <code>.env</code> 配置{' '}
                            <code>WORKFLOWS_OFFICIAL_SOURCES</code>
                            ；不需要核验原文发布时间时也可改用「搜索线索追踪」模板。
                          </div>
                        }
                        action={
                          onOpenOfficialSources ? (
                            <Button
                              size="small"
                              type="primary"
                              onClick={onOpenOfficialSources}
                            >
                              立即配置白名单
                            </Button>
                          ) : undefined
                        }
                      />
                    )}
                    <Flex gap={12} wrap>
                      <Flex
                        vertical
                        gap={4}
                        style={{ flex: 1, minWidth: 'min(240px, 100%)' }}
                      >
                        <Flex justify="space-between" align="center" gap={8}>
                          <Typography.Text strong>
                            授权官网白名单组
                          </Typography.Text>
                          {onOpenOfficialSources ? (
                            <Button
                              type="link"
                              size="small"
                              style={{ padding: 0, height: 'auto' }}
                              onClick={onOpenOfficialSources}
                            >
                              管理白名单
                            </Button>
                          ) : null}
                        </Flex>
                        <Select
                          disabled={disabled}
                          value={
                            asString(node.params.sourcePolicy) || undefined
                          }
                          options={policyOptions}
                          onChange={(sourcePolicy) =>
                            updateNodeParams(node.id, { sourcePolicy })
                          }
                          placeholder="选择服务端已授权的官网策略组"
                        />
                        {selectedPolicyInfo && (
                          <Typography.Text
                            type="secondary"
                            style={{ fontSize: 12 }}
                          >
                            允许前缀：{selectedPolicyInfo.prefixes.join('、')}
                          </Typography.Text>
                        )}
                      </Flex>
                      <Flex
                        vertical
                        gap={4}
                        style={{ width: 'min(150px, 100%)' }}
                      >
                        <Typography.Text strong>最多精读篇数</Typography.Text>
                        <InputNumber
                          disabled={disabled}
                          min={1}
                          max={WORKFLOW_UI_HARD_LIMITS.articleReads}
                          value={Number(node.params.maxCandidates ?? 8)}
                          onChange={(val) => {
                            if (typeof val === 'number') {
                              updateNodeParams(node.id, { maxCandidates: val });
                            }
                          }}
                        />
                      </Flex>
                      <Flex vertical gap={4}>
                        <Typography.Text strong>
                          要求原文带发布时间
                        </Typography.Text>
                        <Switch
                          disabled={disabled}
                          checked={Boolean(
                            node.params.requirePublishedAt ?? true,
                          )}
                          onChange={(checked) =>
                            updateNodeParams(node.id, {
                              requirePublishedAt: checked,
                            })
                          }
                        />
                      </Flex>
                    </Flex>
                  </Flex>
                )}

                {(node.kind === 'hot.list' || node.kind === 'history.read') && (
                  <Flex gap={12} wrap>
                    <Flex
                      vertical
                      gap={4}
                      style={{ flex: 1, minWidth: 'min(260px, 100%)' }}
                    >
                      <Typography.Text strong>
                        选择热榜平台（支持中文名或英文代码搜索）
                      </Typography.Text>
                      <Select
                        mode="multiple"
                        showSearch
                        optionFilterProp="label"
                        disabled={disabled}
                        placeholder="搜索并选择热榜来源，例如：财联社、华尔街见闻、知乎"
                        value={
                          Array.isArray(node.params.sources)
                            ? node.params.sources.map(String)
                            : []
                        }
                        options={hotSourceOptions}
                        onChange={(sources) =>
                          updateNodeParams(node.id, { sources })
                        }
                      />
                    </Flex>
                    <Flex
                      vertical
                      gap={4}
                      style={{ width: 'min(140px, 100%)' }}
                    >
                      <Typography.Text strong>每平台取前 N 条</Typography.Text>
                      <InputNumber
                        disabled={disabled}
                        min={1}
                        max={30}
                        value={Number(node.params.topPerSource ?? 10)}
                        onChange={(val) => {
                          if (typeof val === 'number') {
                            updateNodeParams(node.id, { topPerSource: val });
                          }
                        }}
                      />
                    </Flex>
                    {node.kind === 'hot.list' && (
                      <Flex
                        vertical
                        gap={4}
                        style={{ width: 'min(170px, 100%)' }}
                      >
                        <Typography.Text strong>采样模式</Typography.Text>
                        <Select
                          disabled={disabled}
                          value={asString(node.params.sampling, 'window')}
                          options={[
                            { value: 'window', label: '按时间窗过滤' },
                            { value: 'live', label: '实时在榜快照' },
                          ]}
                          onChange={(sampling) =>
                            updateNodeParams(node.id, { sampling })
                          }
                        />
                      </Flex>
                    )}
                  </Flex>
                )}

                {node.kind === 'web.search' && (
                  <Flex vertical gap={10}>
                    <Flex vertical gap={4}>
                      <Typography.Text strong>
                        搜索关键词（每行一条查询词）
                      </Typography.Text>
                      <Input.TextArea
                        aria-label="搜索关键词"
                        rows={2}
                        disabled={disabled}
                        value={arrayToLines(node.params.queries)}
                        onChange={(e) =>
                          updateNodeParams(node.id, {
                            queries: linesToArray(e.target.value),
                          })
                        }
                      />
                      <Typography.Text
                        type="secondary"
                        style={{ fontSize: 12 }}
                      >
                        支持动态日期变量：<code>{'{{today}}'}</code>、
                        <code>{'{{yesterday}}'}</code>、
                        <code>{'{{year}}'}</code>、<code>{'{{month}}'}</code>、
                        <code>{'{{windowStart}}'}</code>
                      </Typography.Text>
                    </Flex>
                    <Flex gap={12} wrap>
                      <Flex
                        vertical
                        gap={4}
                        style={{ minWidth: 'min(220px, 100%)' }}
                      >
                        <Typography.Text strong>搜索引擎</Typography.Text>
                        <Select
                          mode="multiple"
                          disabled={disabled}
                          value={
                            Array.isArray(node.params.providers)
                              ? node.params.providers.map(String)
                              : ['tavily']
                          }
                          options={[
                            { value: 'tavily', label: 'Tavily Search' },
                            { value: 'deepseek', label: 'DeepSeek Search' },
                          ]}
                          onChange={(providers) => {
                            if (providers.length > 0) {
                              updateNodeParams(node.id, { providers });
                            }
                          }}
                        />
                      </Flex>
                      <Flex
                        vertical
                        gap={4}
                        style={{ width: 'min(150px, 100%)' }}
                      >
                        <Typography.Text strong>
                          每条搜索结果上限
                        </Typography.Text>
                        <InputNumber
                          disabled={disabled}
                          min={1}
                          max={10}
                          value={Number(node.params.maxResultsPerQuery ?? 5)}
                          onChange={(val) => {
                            if (typeof val === 'number') {
                              updateNodeParams(node.id, {
                                maxResultsPerQuery: val,
                              });
                            }
                          }}
                        />
                      </Flex>
                      <Flex
                        vertical
                        gap={4}
                        style={{ minWidth: 'min(210px, 100%)' }}
                      >
                        <Typography.Text strong>搜索时效范围</Typography.Text>
                        <Select
                          disabled={disabled}
                          value={asString(node.params.timeRange, 'auto')}
                          options={[
                            {
                              value: 'auto',
                              label: '跟随流程时间窗口（自动）',
                            },
                            { value: 'day', label: '最近 1 天（day）' },
                            { value: 'week', label: '最近 1 周（week）' },
                            { value: 'month', label: '最近 1 月（month）' },
                            { value: 'year', label: '最近 1 年（year）' },
                            { value: 'none', label: '不限时间（none）' },
                          ]}
                          onChange={(timeRange) =>
                            updateNodeParams(node.id, { timeRange })
                          }
                        />
                      </Flex>
                    </Flex>
                  </Flex>
                )}

                {node.kind === 'evidence.select' && (
                  <Flex gap={14} wrap align="flex-end">
                    <Flex
                      vertical
                      gap={4}
                      style={{ width: 'min(180px, 100%)' }}
                    >
                      <Typography.Text strong>
                        最多保留候选证据数
                      </Typography.Text>
                      <InputNumber
                        disabled={disabled}
                        min={1}
                        max={WORKFLOW_UI_HARD_LIMITS.maxEvidence}
                        value={Number(node.params.maxItems ?? 20)}
                        onChange={(val) => {
                          if (typeof val === 'number') {
                            updateNodeParams(node.id, { maxItems: val });
                          }
                        }}
                      />
                    </Flex>
                    <Flex
                      vertical
                      gap={4}
                      style={{ width: 'min(220px, 100%)' }}
                    >
                      <Typography.Text strong>链接去重方式</Typography.Text>
                      <Select
                        disabled={disabled}
                        value={asString(node.params.dedupeBy, 'canonicalUrl')}
                        options={[
                          {
                            value: 'canonicalUrl',
                            label: '规范化链接去重（自动剥离追踪参数）',
                          },
                          { value: 'url', label: '原始 URL 精确去重' },
                        ]}
                        onChange={(dedupeBy) =>
                          updateNodeParams(node.id, { dedupeBy })
                        }
                      />
                    </Flex>
                  </Flex>
                )}

                {node.kind === 'ai.extract' && (
                  <Flex vertical gap={8}>
                    <Typography.Text strong>
                      AI 筛选与写作要求（直接写中文要求即可）
                    </Typography.Text>
                    <Input.TextArea
                      rows={3}
                      disabled={disabled}
                      value={asString(node.params.instruction)}
                      onChange={(e) =>
                        updateNodeParams(node.id, {
                          instruction: e.target.value,
                        })
                      }
                      placeholder="说明哪些内容值得保留、哪些应当忽略，以及每个字段的写作风格与字数要求"
                    />
                  </Flex>
                )}

                {node.kind === 'rows.select' && (
                  <Flex gap={12} wrap>
                    <Flex
                      vertical
                      gap={4}
                      style={{ width: 'min(150px, 100%)' }}
                    >
                      <Typography.Text strong>每期最多输出条数</Typography.Text>
                      <InputNumber
                        disabled={disabled}
                        min={1}
                        max={WORKFLOW_UI_HARD_LIMITS.maxEvidence}
                        value={Number(node.params.take ?? 8)}
                        onChange={(val) => {
                          if (typeof val === 'number') {
                            updateNodeParams(node.id, { take: val });
                          }
                        }}
                      />
                    </Flex>
                    <Flex
                      vertical
                      gap={4}
                      style={{ minWidth: 'min(230px, 100%)', flex: 1 }}
                    >
                      <Typography.Text strong>排序依据</Typography.Text>
                      <Select
                        disabled={disabled}
                        value={asString(
                          node.params.orderBy,
                          'evidence.observedAt',
                        )}
                        options={rowOrderOptions}
                        onChange={(orderBy) =>
                          updateNodeParams(node.id, { orderBy })
                        }
                      />
                    </Flex>
                    <Flex
                      vertical
                      gap={4}
                      style={{ width: 'min(150px, 100%)' }}
                    >
                      <Typography.Text strong>排序方向</Typography.Text>
                      <Select
                        disabled={disabled}
                        value={
                          node.params.descending === false ? 'asc' : 'desc'
                        }
                        options={[
                          { value: 'desc', label: '最新 / 最大优先' },
                          { value: 'asc', label: '最早 / 最小优先' },
                        ]}
                        onChange={(dir) =>
                          updateNodeParams(node.id, {
                            descending: dir === 'desc',
                          })
                        }
                      />
                    </Flex>
                    <Flex
                      vertical
                      gap={4}
                      style={{ minWidth: 'min(220px, 100%)', flex: 1 }}
                    >
                      <Typography.Text strong>同类内容去重</Typography.Text>
                      <Select
                        disabled={disabled}
                        value={asString(node.params.distinctBy, '')}
                        options={distinctOptions}
                        onChange={(val) => {
                          const next = { ...node.params };
                          if (!val) {
                            delete next.distinctBy;
                          } else {
                            next.distinctBy = val;
                          }
                          const nodes = spec.nodes.map((n) =>
                            n.id === node.id ? { ...n, params: next } : n,
                          );
                          onChange({ ...spec, nodes });
                        }}
                      />
                    </Flex>
                  </Flex>
                )}
              </Card>
            );
          })}
        </Flex>
      </Card>

      {editableOutput && (
        <Card size="small" title="2. 输出字段与阅读卡片版式（自动同步 Schema）">
          <Flex vertical gap={12}>
            <Typography.Text type="secondary" style={{ fontSize: 12 }}>
              下方展示每条简报由 AI
              提炼的字段；原文链接与来源名称由系统自动从核验证据回填，无需模型生成。
            </Typography.Text>

            <Flex vertical gap={8}>
              {Object.entries(editableOutput.fields).map(
                ([fieldKey, fieldSpec]) => {
                  const ptr = semanticPointerFor(fieldKey);
                  const curLabel =
                    spec.output.fieldSemantics?.[ptr]?.label ?? '';
                  return (
                    <Flex
                      key={fieldKey}
                      vertical
                      gap={6}
                      style={{
                        padding: '8px 10px',
                        background: '#fafafa',
                        borderRadius: 8,
                        border: '1px solid #f0f0f0',
                      }}
                    >
                      <Flex gap={8} align="center" wrap>
                        <Typography.Text
                          code
                          style={{ minWidth: 'min(96px, 100%)' }}
                        >
                          {fieldKey}
                        </Typography.Text>
                        <Input
                          size="small"
                          disabled={disabled}
                          style={{ width: 'min(150px, 100%)' }}
                          value={curLabel}
                          placeholder="中文显示名称"
                          onChange={(e) =>
                            handleUpdateExtractField(fieldKey, {
                              label: e.target.value,
                            })
                          }
                        />
                        <Select<WorkflowExtractFieldType>
                          size="small"
                          disabled={disabled}
                          style={{ width: 'min(130px, 100%)' }}
                          value={fieldSpec.type}
                          options={[
                            { value: 'string', label: '文本 (string)' },
                            { value: 'number', label: '数值 (number)' },
                            { value: 'integer', label: '整数 (integer)' },
                            { value: 'boolean', label: '布尔 (boolean)' },
                          ]}
                          onChange={(t) =>
                            handleUpdateExtractField(fieldKey, { type: t })
                          }
                        />
                        <Switch
                          size="small"
                          disabled={disabled}
                          checkedChildren="可空"
                          unCheckedChildren="必填"
                          checked={fieldSpec.nullable}
                          onChange={(nullable) =>
                            handleUpdateExtractField(fieldKey, { nullable })
                          }
                        />
                        <Button
                          size="small"
                          type="text"
                          danger
                          icon={<DeleteOutlined />}
                          disabled={
                            disabled ||
                            Object.keys(editableOutput.fields).length <= 1
                          }
                          onClick={() => handleRemoveExtractField(fieldKey)}
                        >
                          移除
                        </Button>
                      </Flex>
                      <Input
                        size="small"
                        disabled={disabled}
                        maxLength={400}
                        value={fieldSpec.description}
                        placeholder="字段提取描述（如：纳斯达克最新收盘点位，纯数字）"
                        onChange={(e) =>
                          handleUpdateExtractField(fieldKey, {
                            description: e.target.value,
                          })
                        }
                      />
                    </Flex>
                  );
                },
              )}
            </Flex>

            <Flex gap={8} align="center" wrap>
              <Input
                size="small"
                disabled={disabled}
                style={{ width: 'min(150px, 100%)' }}
                value={newFieldKey}
                placeholder="新字段名 (如 NasdaqIndex)"
                onChange={(e) => setNewFieldKey(e.target.value)}
              />
              <Input
                size="small"
                disabled={disabled}
                style={{ width: 'min(140px, 100%)' }}
                value={newFieldLabel}
                placeholder="中文名 (如 收盘指数)"
                onChange={(e) => setNewFieldLabel(e.target.value)}
              />
              <Input
                size="small"
                disabled={disabled}
                style={{ flex: 1, minWidth: 'min(200px, 100%)' }}
                maxLength={400}
                value={newFieldDesc}
                placeholder="可选：字段提取描述（按此描述提取返回）"
                onChange={(e) => setNewFieldDesc(e.target.value)}
              />
              <Select<WorkflowExtractFieldType>
                size="small"
                disabled={disabled}
                style={{ width: 'min(130px, 100%)' }}
                value={newFieldType}
                options={[
                  { value: 'string', label: '文本 (string)' },
                  { value: 'number', label: '数值 (number)' },
                  { value: 'integer', label: '整数 (integer)' },
                  { value: 'boolean', label: '布尔 (boolean)' },
                ]}
                onChange={setNewFieldType}
              />
              <Switch
                size="small"
                disabled={disabled}
                checkedChildren="可空"
                unCheckedChildren="必填"
                checked={newFieldNullable}
                onChange={setNewFieldNullable}
              />
              <Button
                size="small"
                icon={<PlusOutlined />}
                disabled={disabled || !newFieldKey.trim()}
                onClick={handleAddExtractField}
              >
                添加提炼字段
              </Button>
            </Flex>

            {fieldEditError && (
              <Alert type="warning" showIcon message={fieldEditError} />
            )}

            <Flex
              gap={12}
              wrap
              style={{ paddingTop: 6, borderTop: '1px solid #f0f0f0' }}
            >
              <Flex vertical gap={4} style={{ minWidth: 'min(210px, 100%)' }}>
                <Typography.Text strong>输出 JSON 结构形态</Typography.Text>
                <Select<EditableOutputStructureMode>
                  disabled={disabled}
                  value={editableOutput.mode}
                  options={[
                    { value: 'list', label: '列表数组（{ items: [...] }）' },
                    {
                      value: 'single_object',
                      label: '单对象平铺（{ Field: ... }）',
                    },
                  ]}
                  onChange={handleSwitchFormOutputMode}
                />
              </Flex>

              <Flex vertical gap={4} style={{ minWidth: 'min(200px, 100%)' }}>
                <Typography.Text strong>默认对外交付形式</Typography.Text>
                <Select<WorkflowDeliveryMode>
                  disabled={disabled || editableOutput.mode === 'single_object'}
                  value={
                    editableOutput.mode === 'single_object'
                      ? 'api_only'
                      : (spec.output.deliveryMode ?? 'reader_and_api')
                  }
                  options={[
                    { value: 'reader_and_api', label: '公开阅读页 + JSON API' },
                    { value: 'api_only', label: '仅公开 JSON API' },
                  ]}
                  onChange={(deliveryMode) =>
                    onChange({
                      ...spec,
                      output: { ...spec.output, deliveryMode },
                    })
                  }
                />
              </Flex>

              {editableOutput.mode === 'list' &&
                spec.output.readerView?.layout === 'list' && (
                  <>
                    <Flex
                      vertical
                      gap={4}
                      style={{ minWidth: 'min(160px, 100%)' }}
                    >
                      <Typography.Text strong>
                        阅读卡片主标题字段
                      </Typography.Text>
                      <Select
                        disabled={disabled}
                        value={spec.output.readerView.title}
                        options={Object.keys(editableOutput.itemShapeObj).map(
                          (k) => ({ value: k, label: k }),
                        )}
                        onChange={(title) => {
                          if (spec.output.readerView?.layout !== 'list') return;
                          onChange({
                            ...spec,
                            output: {
                              ...spec.output,
                              readerView: { ...spec.output.readerView, title },
                            },
                          });
                        }}
                      />
                    </Flex>
                    <Flex
                      vertical
                      gap={4}
                      style={{ minWidth: 'min(160px, 100%)' }}
                    >
                      <Typography.Text strong>阅读卡片摘要字段</Typography.Text>
                      <Select
                        allowClear
                        disabled={disabled}
                        placeholder="不展示摘要"
                        value={spec.output.readerView.summary}
                        options={Object.keys(editableOutput.itemShapeObj).map(
                          (k) => ({ value: k, label: k }),
                        )}
                        onChange={(summary) => {
                          if (spec.output.readerView?.layout !== 'list') return;
                          onChange({
                            ...spec,
                            output: {
                              ...spec.output,
                              readerView: {
                                ...spec.output.readerView,
                                summary: summary || undefined,
                              },
                            },
                          });
                        }}
                      />
                    </Flex>
                  </>
                )}
            </Flex>
          </Flex>
        </Card>
      )}

      <Card size="small" title="3. 时间窗口、容错策略与单次上限">
        <Flex gap={14} wrap>
          <Flex vertical gap={4} style={{ minWidth: 'min(175px, 100%)' }}>
            <Typography.Text strong>统计窗口模式</Typography.Text>
            <Select
              disabled={disabled}
              value={windowMode}
              options={[
                { value: 'fixed', label: '固定回看最近 N 小时' },
                { value: 'previous_slot', label: '自上次计划运行起衔接' },
              ]}
              onChange={(mode) => {
                if (mode === 'fixed') {
                  onChange({
                    ...spec,
                    window: {
                      mode: 'fixed',
                      hours: 24,
                      basis: spec.window.basis,
                    },
                  });
                } else {
                  onChange({
                    ...spec,
                    window: {
                      mode: 'previous_slot',
                      initialHours: 24,
                      maxHours: 168,
                      basis: spec.window.basis,
                    },
                  });
                }
              }}
            />
          </Flex>

          {spec.window.mode === 'previous_slot' ? (
            <>
              <Flex vertical gap={4} style={{ width: 'min(135px, 100%)' }}>
                <Typography.Text strong>首期回看（小时）</Typography.Text>
                <InputNumber
                  disabled={disabled}
                  min={1}
                  max={168}
                  value={spec.window.initialHours}
                  onChange={(val) => {
                    if (
                      typeof val === 'number' &&
                      spec.window.mode === 'previous_slot'
                    ) {
                      onChange({
                        ...spec,
                        window: { ...spec.window, initialHours: val },
                      });
                    }
                  }}
                />
              </Flex>
              <Flex vertical gap={4} style={{ width: 'min(150px, 100%)' }}>
                <Typography.Text strong>最长衔接上限（≤336h）</Typography.Text>
                <InputNumber
                  disabled={disabled}
                  min={1}
                  max={WORKFLOW_UI_HARD_LIMITS.maxWindowHours}
                  value={Math.min(
                    spec.window.maxHours,
                    WORKFLOW_UI_HARD_LIMITS.maxWindowHours,
                  )}
                  onChange={(val) => {
                    if (
                      typeof val === 'number' &&
                      spec.window.mode === 'previous_slot'
                    ) {
                      onChange({
                        ...spec,
                        window: { ...spec.window, maxHours: val },
                      });
                    }
                  }}
                />
              </Flex>
            </>
          ) : (
            <Flex vertical gap={4} style={{ width: 'min(135px, 100%)' }}>
              <Typography.Text strong>回看时长（小时）</Typography.Text>
              <InputNumber
                disabled={disabled}
                min={1}
                max={168}
                value={spec.window.hours}
                onChange={(val) => {
                  if (
                    typeof val === 'number' &&
                    spec.window.mode !== 'previous_slot'
                  ) {
                    onChange({
                      ...spec,
                      window: { ...spec.window, hours: val },
                    });
                  }
                }}
              />
            </Flex>
          )}

          <Flex vertical gap={4} style={{ minWidth: 'min(180px, 100%)' }}>
            <Typography.Text strong>时间判定基准</Typography.Text>
            <Select<WorkflowWindowBasis>
              disabled={disabled}
              value={spec.window.basis}
              options={[
                { value: 'observedAt', label: '系统首次收录时间（热榜推荐）' },
                { value: 'publishedAt', label: '网页原文发布时间（官网推荐）' },
              ]}
              onChange={(basis) =>
                onChange({ ...spec, window: { ...spec.window, basis } })
              }
            />
          </Flex>

          <Flex vertical gap={4} style={{ minWidth: 'min(185px, 100%)' }}>
            <Typography.Text strong>窗口内无新内容时</Typography.Text>
            <Select<WorkflowEmptyPolicy>
              disabled={disabled}
              value={spec.coverage.onEmpty}
              options={[
                { value: 'retain_previous', label: '沿用上一期，不生成空刊' },
                { value: 'publish', label: '正常发行「本期无新增」空刊' },
              ]}
              onChange={(onEmpty) =>
                onChange({ ...spec, coverage: { ...spec.coverage, onEmpty } })
              }
            />
          </Flex>

          <Flex vertical gap={4} style={{ minWidth: 'min(185px, 100%)' }}>
            <Typography.Text strong>部分来源异常时</Typography.Text>
            <Select<WorkflowIncompletePolicy>
              disabled={disabled}
              value={spec.coverage.onIncomplete}
              options={[
                {
                  value: 'publish_verified',
                  label: '优先发布已核实内容并标注',
                },
                { value: 'retain_previous', label: '严格回退并保留上一期' },
              ]}
              onChange={(onIncomplete) =>
                onChange({
                  ...spec,
                  coverage: { ...spec.coverage, onIncomplete },
                })
              }
            />
          </Flex>
        </Flex>

        <Flex
          gap={14}
          wrap
          style={{
            marginTop: 12,
            paddingTop: 12,
            borderTop: '1px solid #f0f0f0',
          }}
        >
          <Flex vertical gap={4}>
            <Typography.Text type="secondary" style={{ fontSize: 12 }}>
              单次搜索上限（0–{WORKFLOW_UI_HARD_LIMITS.searchCalls}）
            </Typography.Text>
            <InputNumber
              size="small"
              disabled={disabled}
              min={0}
              max={WORKFLOW_UI_HARD_LIMITS.searchCalls}
              value={spec.limits.searchCalls}
              onChange={(val) => {
                if (typeof val === 'number') {
                  onChange({
                    ...spec,
                    limits: { ...spec.limits, searchCalls: val },
                  });
                }
              }}
            />
          </Flex>
          <Flex vertical gap={4}>
            <Typography.Text type="secondary" style={{ fontSize: 12 }}>
              单次网页精读上限（0–{WORKFLOW_UI_HARD_LIMITS.articleReads}）
            </Typography.Text>
            <InputNumber
              size="small"
              disabled={disabled}
              min={0}
              max={WORKFLOW_UI_HARD_LIMITS.articleReads}
              value={spec.limits.articleReads}
              onChange={(val) => {
                if (typeof val === 'number') {
                  onChange({
                    ...spec,
                    limits: { ...spec.limits, articleReads: val },
                  });
                }
              }}
            />
          </Flex>
          <Flex vertical gap={4}>
            <Typography.Text type="secondary" style={{ fontSize: 12 }}>
              单次模型调用上限（0–{WORKFLOW_UI_HARD_LIMITS.modelCalls}）
            </Typography.Text>
            <InputNumber
              size="small"
              disabled={disabled}
              min={0}
              max={WORKFLOW_UI_HARD_LIMITS.modelCalls}
              value={spec.limits.modelCalls}
              onChange={(val) => {
                if (typeof val === 'number') {
                  onChange({
                    ...spec,
                    limits: { ...spec.limits, modelCalls: val },
                  });
                }
              }}
            />
          </Flex>
          <Flex vertical gap={4}>
            <Typography.Text type="secondary" style={{ fontSize: 12 }}>
              最大送入证据数（1–{WORKFLOW_UI_HARD_LIMITS.maxEvidence}）
            </Typography.Text>
            <InputNumber
              size="small"
              disabled={disabled}
              min={1}
              max={WORKFLOW_UI_HARD_LIMITS.maxEvidence}
              value={Math.min(
                spec.limits.maxEvidence ?? 20,
                WORKFLOW_UI_HARD_LIMITS.maxEvidence,
              )}
              onChange={(val) => {
                if (typeof val === 'number') {
                  onChange({
                    ...spec,
                    limits: { ...spec.limits, maxEvidence: val },
                  });
                }
              }}
            />
          </Flex>
        </Flex>
      </Card>
    </Flex>
  );
}
