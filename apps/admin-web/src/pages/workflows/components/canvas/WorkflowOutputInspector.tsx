import { useEffect, useId, useMemo, useState } from 'react';
import {
  DeleteOutlined,
  ExclamationCircleOutlined,
  ExportOutlined,
  PlusOutlined,
  SyncOutlined,
} from '@ant-design/icons';
import {
  Alert,
  Button,
  Collapse,
  Divider,
  Input,
  Radio,
  Select,
  Space,
  Switch,
  Tag,
  Typography,
} from 'antd';
import type {
  WorkflowDeliveryMode,
  WorkflowEditorDraft,
  WorkflowEditorLayout,
  WorkflowJsonSchema,
  WorkflowJsonSchemaScalarType,
  WorkflowNodeCapabilityInfo,
  WorkflowReaderView,
  WorkflowShapeNode,
  WorkflowValidationIssue,
} from '@contracts';
import {
  type EditableOutputBindingRow,
  type EditableOutputStructureMode,
  applyOutputBindingChanges,
  detectExtractOutputSyncDrift,
  inspectEditableOutputBindings,
  parseEnumValuesForType,
  resolveAvailableUpstreamFields,
  switchOutputStructureMode,
  syncExtractFieldsToOutput,
} from '../../utils/workflowFieldResolver';
import {
  WORKFLOW_OUTPUT_NODE_ID,
  cloneJsonValue,
  pruneEditorLayout,
  sanitizeDisplayName,
} from '../../utils/workflowGraphAdapter';
import { WorkflowFieldPicker } from './WorkflowFieldPicker';

const SAFE_KEY_PATTERN = /^[a-zA-Z_][a-zA-Z0-9_-]{0,63}$/;

export interface WorkflowOutputInspectorProps {
  draft: WorkflowEditorDraft;
  layout: WorkflowEditorLayout | null;
  capabilities: readonly WorkflowNodeCapabilityInfo[];
  issues: readonly WorkflowValidationIssue[];
  onApplyDraftAndLayout: (
    nextDraft: WorkflowEditorDraft,
    nextLayout: WorkflowEditorLayout,
    opts?: { recordHistory?: boolean; mergeKey?: string },
  ) => void;
}

export function WorkflowOutputInspector({
  draft,
  layout,
  capabilities,
  issues,
  onApplyDraftAndLayout,
}: WorkflowOutputInspectorProps) {
  const displayNameId = useId();
  const [newOutputKey, setNewOutputKey] = useState('');
  const [rawShapeText, setRawShapeText] = useState('');
  const [rawSchemaText, setRawSchemaText] = useState('');
  const [jsonError, setJsonError] = useState<string | null>(null);

  useEffect(() => {
    setRawShapeText(JSON.stringify(draft.output.shape, null, 2));
    setRawSchemaText(JSON.stringify(draft.output.schema, null, 2));
    setJsonError(null);
  }, [draft.output.schema, draft.output.shape]);

  const currentLayout = pruneEditorLayout(draft, layout);
  const displayName =
    currentLayout.nodes[WORKFLOW_OUTPUT_NODE_ID]?.displayName ?? '';

  const outputIssues = useMemo(
    () =>
      issues.filter(
        (issue) =>
          issue.nodeId === WORKFLOW_OUTPUT_NODE_ID ||
          issue.path === '/output' ||
          issue.path.startsWith('/output/'),
      ),
    [issues],
  );

  const upstreamLabel = useMemo(() => {
    if (!draft.output.rows) return null;
    const node = draft.nodes.find((item) => item.id === draft.output.rows);
    const custom = currentLayout.nodes[draft.output.rows]?.displayName;
    const cap = node
      ? capabilities.find((c) => c.kind === node.kind)?.label
      : undefined;
    return custom || cap || draft.output.rows;
  }, [capabilities, currentLayout.nodes, draft.nodes, draft.output.rows]);

  const editableBindings = useMemo(
    () => inspectEditableOutputBindings(draft),
    [draft],
  );

  const availableUpstreamOptions = useMemo(
    () =>
      resolveAvailableUpstreamFields(
        draft,
        currentLayout,
        capabilities,
        WORKFLOW_OUTPUT_NODE_ID,
      ),
    [capabilities, currentLayout, draft],
  );

  const hasAiExtractNode = useMemo(
    () => draft.nodes.some((n) => n.kind === 'ai.extract'),
    [draft.nodes],
  );

  const updateOutputDisplayName = (rawName: string) => {
    const trimmed = sanitizeDisplayName(rawName);
    const prevEntry = currentLayout.nodes[WORKFLOW_OUTPUT_NODE_ID] ?? {
      x: 0,
      y: 0,
    };
    const nextLayout: WorkflowEditorLayout = {
      ...currentLayout,
      nodes: {
        ...currentLayout.nodes,
        [WORKFLOW_OUTPUT_NODE_ID]: {
          x: prevEntry.x,
          y: prevEntry.y,
          ...(trimmed ? { displayName: trimmed } : {}),
        },
      },
    };
    onApplyDraftAndLayout(draft, nextLayout, {
      mergeKey: 'layout:displayName:__output__',
    });
  };

  const updateOutputFields = (
    updater: (
      output: WorkflowEditorDraft['output'],
    ) => WorkflowEditorDraft['output'],
    mergeKey?: string,
  ) => {
    const nextDraft = cloneJsonValue(draft);
    nextDraft.output = updater(nextDraft.output);
    onApplyDraftAndLayout(nextDraft, currentLayout, {
      ...(mergeKey ? { mergeKey } : {}),
    });
  };

  const commitBindingRows = (
    nextRows: readonly EditableOutputBindingRow[],
    mergeKey?: string,
  ) => {
    if (!editableBindings) return;
    const nextDraft = applyOutputBindingChanges(
      draft,
      editableBindings.listKey,
      nextRows,
      undefined,
      { mode: editableBindings.mode },
    );
    onApplyDraftAndLayout(nextDraft, currentLayout, {
      ...(mergeKey ? { mergeKey } : {}),
    });
  };

  const handleAddBindingRow = () => {
    if (!editableBindings) return;
    const clean = newOutputKey.trim();
    if (
      !SAFE_KEY_PATTERN.test(clean) ||
      editableBindings.rows.some((r) => r.outputKey === clean)
    ) {
      return;
    }
    const matchedUpstream = availableUpstreamOptions.find(
      (opt) => opt.ref === `row.${clean}`,
    );
    const matchedScalarType: WorkflowJsonSchemaScalarType =
      matchedUpstream &&
      matchedUpstream.valueType !== 'uri' &&
      matchedUpstream.valueType !== 'date-time'
        ? matchedUpstream.valueType
        : 'string';
    const nextRows: EditableOutputBindingRow[] = [
      ...editableBindings.rows,
      {
        outputKey: clean,
        sourceRef: `row.${clean}`,
        schemaType: matchedScalarType,
        ...(matchedUpstream?.nullable ? { nullable: true } : {}),
        ...(matchedUpstream?.enum?.length
          ? { enum: [...matchedUpstream.enum] }
          : {}),
        ...(matchedUpstream?.description
          ? { description: matchedUpstream.description }
          : {}),
        required: true,
        semantic: { label: clean },
      },
    ];
    setNewOutputKey('');
    commitBindingRows(nextRows);
  };

  const deliveryMode: WorkflowDeliveryMode =
    draft.output.deliveryMode ?? 'reader_and_api';
  const readerView = draft.output.readerView ?? null;
  const syncDrift = detectExtractOutputSyncDrift(draft);

  const ensureReaderView = (): WorkflowReaderView =>
    readerView ?? {
      layout: 'list',
      items: editableBindings?.listKey ? `/${editableBindings.listKey}` : '',
      title: editableBindings?.rows[0]?.outputKey ?? 'title',
      sourceUrl: 'sourceUrl',
    };

  const updateReaderView = (
    updater: (prev: WorkflowReaderView) => WorkflowReaderView,
    mergeKey?: string,
  ) => {
    updateOutputFields(
      (out) => ({
        ...out,
        readerView: updater(ensureReaderView()),
      }),
      mergeKey,
    );
  };

  const applyRawJson = () => {
    try {
      const parsedShape = JSON.parse(rawShapeText) as WorkflowShapeNode;
      const parsedSchema = JSON.parse(rawSchemaText) as WorkflowJsonSchema;
      if (
        typeof parsedShape !== 'object' ||
        parsedShape === null ||
        Array.isArray(parsedShape) ||
        typeof parsedSchema !== 'object' ||
        parsedSchema === null ||
        Array.isArray(parsedSchema)
      ) {
        setJsonError('shape 与 schema 必须为 JSON 对象');
        return;
      }
      setJsonError(null);
      updateOutputFields((out) => ({
        ...out,
        shape: parsedShape,
        schema: parsedSchema,
      }));
    } catch (error) {
      setJsonError(error instanceof Error ? error.message : 'JSON 解析失败');
    }
  };

  return (
    <div className="wf-inspector-panel">
      <div className="wf-inspector-head">
        <span className="wf-inspector-icon is-output">
          <ExportOutlined />
        </span>
        <div className="wf-inspector-identity">
          <h3 className="wf-inspector-name">{displayName || '简报输出终点'}</h3>
          <div className="wf-inspector-submeta">
            <Typography.Text code style={{ fontSize: 11 }}>
              {WORKFLOW_OUTPUT_NODE_ID}
            </Typography.Text>
          </div>
        </div>
      </div>

      {outputIssues.length > 0 ? (
        <Alert
          type="error"
          showIcon
          icon={<ExclamationCircleOutlined />}
          style={{ marginTop: 10 }}
          message={`${outputIssues.length} 项输出配置待修复`}
          description={
            <ul className="wf-inspector-issue-list">
              {outputIssues.map((issue, idx) => (
                <li key={`${issue.code}-${idx}`}>{issue.message}</li>
              ))}
            </ul>
          }
        />
      ) : null}

      <div style={{ marginTop: 10 }}>
        <Typography.Text strong className="wf-inspector-label">
          当前输出源节点
        </Typography.Text>
        <div style={{ marginTop: 4 }}>
          {upstreamLabel ? (
            <Tag color="green">来自「{upstreamLabel}」</Tag>
          ) : (
            <Tag color="warning">未连接（请在画布上连线至输出终点）</Tag>
          )}
        </div>
      </div>

      <Divider style={{ margin: '12px 0' }} />

      <Space direction="vertical" size={12} style={{ width: '100%' }}>
        <div>
          <label htmlFor={displayNameId} className="wf-inspector-label">
            画布显示名称
          </label>
          <Input
            id={displayNameId}
            size="small"
            style={{ marginTop: 4 }}
            maxLength={64}
            placeholder="简报输出"
            value={displayName}
            onChange={(event) => updateOutputDisplayName(event.target.value)}
          />
        </div>

        {editableBindings ? (
          <div>
            <Typography.Text strong className="wf-inspector-label">
              输出 JSON 结构
            </Typography.Text>
            <div style={{ marginTop: 4 }}>
              <Radio.Group
                size="small"
                value={editableBindings.mode}
                onChange={(event) => {
                  const targetMode = event.target
                    .value as EditableOutputStructureMode;
                  onApplyDraftAndLayout(
                    switchOutputStructureMode(draft, targetMode),
                    currentLayout,
                  );
                }}
              >
                <Radio.Button value="list">列表数组（items[]）</Radio.Button>
                <Radio.Button value="single_object">
                  单对象平铺（&#123;...&#125;）
                </Radio.Button>
              </Radio.Group>
            </div>
            {editableBindings.mode === 'single_object' ? (
              <Typography.Text
                type="secondary"
                style={{ display: 'block', fontSize: 11, marginTop: 4 }}
              >
                直接返回顶层单对象 JSON（如 &#123; &quot;NasdaqIndex&quot;:
                19850.25 &#125;），无结果时默认沿用上一期。
              </Typography.Text>
            ) : null}
          </div>
        ) : null}

        <div>
          <Typography.Text strong className="wf-inspector-label">
            交付模式
          </Typography.Text>
          <div style={{ marginTop: 4 }}>
            <Radio.Group
              size="small"
              value={
                editableBindings?.mode === 'single_object'
                  ? 'api_only'
                  : deliveryMode
              }
              onChange={(event) => {
                const mode = event.target.value as WorkflowDeliveryMode;
                updateOutputFields((out) => ({
                  ...out,
                  deliveryMode: mode,
                  readerView:
                    mode === 'api_only'
                      ? (out.readerView ?? null)
                      : (out.readerView ?? ensureReaderView()),
                }));
              }}
            >
              <Radio.Button
                value="reader_and_api"
                disabled={editableBindings?.mode === 'single_object'}
              >
                阅读页 + API
              </Radio.Button>
              <Radio.Button value="api_only">仅 API JSON</Radio.Button>
            </Radio.Group>
          </div>
        </div>

        <Divider style={{ margin: '4px 0' }} />

        <div>
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 8,
            }}
          >
            <Typography.Text strong className="wf-inspector-label">
              公开输出字段与上游来源映射
            </Typography.Text>
            {editableBindings && hasAiExtractNode ? (
              <Space size={4}>
                {syncDrift?.hasDrift ? (
                  <Tag color="warning" style={{ marginInlineEnd: 0 }}>
                    未同步
                  </Tag>
                ) : null}
                <Button
                  type={syncDrift?.hasDrift ? 'primary' : 'link'}
                  size="small"
                  icon={<SyncOutlined />}
                  style={
                    syncDrift?.hasDrift
                      ? undefined
                      : { padding: 0, height: 'auto' }
                  }
                  onClick={() =>
                    onApplyDraftAndLayout(
                      syncExtractFieldsToOutput(draft),
                      currentLayout,
                    )
                  }
                >
                  从 AI 提取同步
                </Button>
              </Space>
            ) : null}
          </div>
          {editableBindings ? (
            <Space
              direction="vertical"
              size={8}
              style={{ width: '100%', marginTop: 6 }}
            >
              {editableBindings.rows.map((row, idx) => (
                <div key={row.outputKey} className="wf-output-binding-card">
                  <div className="wf-output-binding-top">
                    <Typography.Text code>{row.outputKey}</Typography.Text>
                    <Space size={4}>
                      <Switch
                        size="small"
                        checkedChildren="可空"
                        unCheckedChildren="非空"
                        checked={Boolean(row.nullable)}
                        onChange={(nullable) => {
                          const next = [...editableBindings.rows];
                          next[idx] = { ...row, nullable };
                          commitBindingRows(next);
                        }}
                      />
                      <Switch
                        size="small"
                        checkedChildren="必填"
                        unCheckedChildren="可选"
                        checked={row.required}
                        onChange={(required) => {
                          const next = [...editableBindings.rows];
                          next[idx] = { ...row, required };
                          commitBindingRows(next);
                        }}
                      />
                      <Button
                        size="small"
                        type="text"
                        danger
                        icon={<DeleteOutlined />}
                        disabled={editableBindings.rows.length <= 1}
                        aria-label={`移除输出字段 ${row.outputKey}`}
                        onClick={() => {
                          const next = editableBindings.rows.filter(
                            (_, i) => i !== idx,
                          );
                          commitBindingRows(next);
                        }}
                      />
                    </Space>
                  </div>

                  <WorkflowFieldPicker
                    draft={draft}
                    layout={currentLayout}
                    capabilities={capabilities}
                    targetNodeId={WORKFLOW_OUTPUT_NODE_ID}
                    value={row.sourceRef}
                    expectedType={
                      row.format ??
                      (row.schemaType as
                        'string' | 'number' | 'integer' | 'boolean')
                    }
                    onChange={(nextRef) => {
                      const next = [...editableBindings.rows];
                      const matched = availableUpstreamOptions.find(
                        (opt) => opt.ref === nextRef,
                      );
                      const nextScalarType: WorkflowJsonSchemaScalarType =
                        matched &&
                        matched.valueType !== 'uri' &&
                        matched.valueType !== 'date-time'
                          ? matched.valueType
                          : row.schemaType;
                      next[idx] = {
                        ...row,
                        sourceRef: nextRef ?? '',
                        schemaType: nextScalarType,
                        nullable: matched?.nullable ? true : row.nullable,
                        enum: matched?.enum ? [...matched.enum] : row.enum,
                        description:
                          row.description || matched?.description || undefined,
                      };
                      commitBindingRows(next);
                    }}
                  />

                  <Space size={6} style={{ width: '100%', marginTop: 6 }}>
                    <Select
                      size="small"
                      style={{ width: 88 }}
                      value={row.schemaType}
                      options={[
                        { value: 'string', label: '文本' },
                        { value: 'number', label: '数值' },
                        { value: 'integer', label: '整数' },
                        { value: 'boolean', label: '布尔' },
                      ]}
                      onChange={(schemaType: WorkflowJsonSchemaScalarType) => {
                        const next = [...editableBindings.rows];
                        const nextEnum =
                          schemaType !== 'boolean' &&
                          schemaType !== 'null' &&
                          row.enum?.length
                            ? parseEnumValuesForType(row.enum, schemaType)
                                .values
                            : [];
                        next[idx] = {
                          ...row,
                          schemaType,
                          enum: nextEnum.length > 0 ? nextEnum : undefined,
                          format:
                            schemaType === 'string' ? row.format : undefined,
                        };
                        commitBindingRows(next);
                      }}
                    />
                    {row.schemaType === 'string' ? (
                      <Select
                        size="small"
                        style={{ width: 96 }}
                        value={row.format ?? 'plain'}
                        options={[
                          { value: 'plain', label: '普通文本' },
                          { value: 'uri', label: '网址 URI' },
                          { value: 'date-time', label: '时间 ISO' },
                        ]}
                        onChange={(fmt) => {
                          const next = [...editableBindings.rows];
                          next[idx] = {
                            ...row,
                            format:
                              fmt === 'plain'
                                ? undefined
                                : (fmt as 'uri' | 'date-time'),
                          };
                          commitBindingRows(next);
                        }}
                      />
                    ) : null}
                    <Input
                      size="small"
                      placeholder="中文语义标签"
                      value={row.semantic?.label ?? ''}
                      onChange={(event) => {
                        const next = [...editableBindings.rows];
                        next[idx] = {
                          ...row,
                          semantic: {
                            ...row.semantic,
                            label: event.target.value,
                          },
                        };
                        commitBindingRows(
                          next,
                          `output:semantic:label:${row.outputKey}`,
                        );
                      }}
                    />
                  </Space>
                  <Input
                    size="small"
                    style={{ marginTop: 6 }}
                    placeholder="可选：契约字段说明（schema.description）"
                    value={row.description ?? ''}
                    onChange={(event) => {
                      const next = [...editableBindings.rows];
                      next[idx] = {
                        ...row,
                        description: event.target.value || undefined,
                      };
                      commitBindingRows(
                        next,
                        `output:schema:desc:${row.outputKey}`,
                      );
                    }}
                  />
                  {row.schemaType !== 'boolean' && row.schemaType !== 'null' ? (
                    <Select
                      mode="tags"
                      size="small"
                      style={{ width: '100%', marginTop: 6 }}
                      tokenSeparators={[',', '，']}
                      open={false}
                      suffixIcon={null}
                      placeholder="可选：契约允许枚举值（回车确认，留空不限制）"
                      value={(row.enum ?? []).map(String)}
                      onChange={(rawTokens: string[]) => {
                        const next = [...editableBindings.rows];
                        const targetScalar = row.schemaType as
                          'string' | 'number' | 'integer';
                        const parsed = parseEnumValuesForType(
                          rawTokens,
                          targetScalar,
                        );
                        next[idx] = {
                          ...row,
                          enum:
                            parsed.values.length > 0
                              ? parsed.values
                              : undefined,
                        };
                        commitBindingRows(next);
                      }}
                    />
                  ) : null}
                </div>
              ))}

              <Space.Compact size="small" style={{ width: '100%' }}>
                <Input
                  placeholder="新增输出字段名，如 headline"
                  value={newOutputKey}
                  onChange={(event) => setNewOutputKey(event.target.value)}
                  onPressEnter={handleAddBindingRow}
                />
                <Button
                  icon={<PlusOutlined />}
                  disabled={
                    !SAFE_KEY_PATTERN.test(newOutputKey.trim()) ||
                    editableBindings.rows.some(
                      (r) => r.outputKey === newOutputKey.trim(),
                    )
                  }
                  onClick={handleAddBindingRow}
                >
                  添加字段
                </Button>
              </Space.Compact>
            </Space>
          ) : (
            <Alert
              type="info"
              showIcon
              style={{ marginTop: 6 }}
              message="当前使用高级分组 / 聚合输出结构"
              description="请在下方展开高级 JSON 视图查看或调整 shape 与 schema。"
            />
          )}
        </div>

        {deliveryMode === 'reader_and_api' &&
        editableBindings?.mode !== 'single_object' ? (
          <>
            <Divider style={{ margin: '4px 0' }} />
            <div>
              <Typography.Text strong className="wf-inspector-label">
                阅读页卡片字段映射
              </Typography.Text>
              <Space
                direction="vertical"
                size={8}
                style={{ width: '100%', marginTop: 6 }}
              >
                <Input
                  size="small"
                  addonBefore="数组指针"
                  placeholder="/items 或留空表示根数组"
                  value={readerView?.items ?? ''}
                  onChange={(event) =>
                    updateReaderView(
                      (prev) => ({ ...prev, items: event.target.value }),
                      'output:readerView:items',
                    )
                  }
                />
                <Input
                  size="small"
                  addonBefore="卡片标题"
                  value={readerView?.title ?? ''}
                  onChange={(event) =>
                    updateReaderView(
                      (prev) => ({ ...prev, title: event.target.value }),
                      'output:readerView:title',
                    )
                  }
                />
                <Input
                  size="small"
                  addonBefore="卡片摘要"
                  placeholder="可选"
                  value={readerView?.summary ?? ''}
                  onChange={(event) =>
                    updateReaderView(
                      (prev) => ({
                        ...prev,
                        summary: event.target.value || undefined,
                      }),
                      'output:readerView:summary',
                    )
                  }
                />
                <Input
                  size="small"
                  addonBefore="出处链接"
                  value={readerView?.sourceUrl ?? ''}
                  onChange={(event) =>
                    updateReaderView(
                      (prev) => ({ ...prev, sourceUrl: event.target.value }),
                      'output:readerView:sourceUrl',
                    )
                  }
                />
                <Input
                  size="small"
                  addonBefore="发布时间"
                  placeholder="可选"
                  value={readerView?.publishedAt ?? ''}
                  onChange={(event) =>
                    updateReaderView(
                      (prev) => ({
                        ...prev,
                        publishedAt: event.target.value || undefined,
                      }),
                      'output:readerView:publishedAt',
                    )
                  }
                />
                <Input
                  size="small"
                  addonBefore="来源名称"
                  placeholder="可选"
                  value={readerView?.sourceName ?? ''}
                  onChange={(event) =>
                    updateReaderView(
                      (prev) => ({
                        ...prev,
                        sourceName: event.target.value || undefined,
                      }),
                      'output:readerView:sourceName',
                    )
                  }
                />
              </Space>
            </div>
          </>
        ) : null}

        <Collapse
          size="small"
          items={[
            {
              key: 'advanced-json',
              label: '高级：shape / schema JSON 定义',
              children: (
                <Space direction="vertical" size={8} style={{ width: '100%' }}>
                  {jsonError ? (
                    <Alert type="error" message={jsonError} showIcon />
                  ) : null}
                  <div>
                    <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                      output.shape
                    </Typography.Text>
                    <Input.TextArea
                      rows={6}
                      value={rawShapeText}
                      style={{
                        fontFamily: 'monospace',
                        fontSize: 11,
                        marginTop: 4,
                      }}
                      onChange={(event) => setRawShapeText(event.target.value)}
                    />
                  </div>
                  <div>
                    <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                      output.schema
                    </Typography.Text>
                    <Input.TextArea
                      rows={8}
                      value={rawSchemaText}
                      style={{
                        fontFamily: 'monospace',
                        fontSize: 11,
                        marginTop: 4,
                      }}
                      onChange={(event) => setRawSchemaText(event.target.value)}
                    />
                  </div>
                  <Button size="small" type="primary" onClick={applyRawJson}>
                    应用 JSON 修改
                  </Button>
                </Space>
              ),
            },
          ]}
        />
      </Space>
    </div>
  );
}
