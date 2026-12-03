import { useEffect, useMemo, useState } from 'react';
import {
  DeleteOutlined,
  ExclamationCircleOutlined,
  ExportOutlined,
  PlusOutlined,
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
  applyOutputBindingChanges,
  inspectEditableOutputBindings,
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

  const commitBindingRows = (nextRows: readonly EditableOutputBindingRow[]) => {
    if (!editableBindings) return;
    const nextDraft = applyOutputBindingChanges(
      draft,
      editableBindings.listKey,
      nextRows,
    );
    onApplyDraftAndLayout(nextDraft, currentLayout);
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
    const nextRows: EditableOutputBindingRow[] = [
      ...editableBindings.rows,
      {
        outputKey: clean,
        sourceRef: `row.${clean}`,
        schemaType: 'string',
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
    <div className="wf-inspector-panel" aria-label="简报输出属性面板">
      <div className="wf-inspector-head">
        <Space size={8} align="center">
          <ExportOutlined style={{ color: '#0f766e' }} />
          <div>
            <Typography.Text strong>
              {displayName || '简报输出终点'}
            </Typography.Text>
            <div className="wf-inspector-submeta">
              <Tag color="cyan" bordered={false}>
                {WORKFLOW_OUTPUT_NODE_ID}
              </Tag>
              <Typography.Text type="secondary" style={{ fontSize: 11 }}>
                最终公开 JSON 与阅读页
              </Typography.Text>
            </div>
          </div>
        </Space>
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
          <Typography.Text strong className="wf-inspector-label">
            画布显示名称
          </Typography.Text>
          <Input
            size="small"
            style={{ marginTop: 4 }}
            maxLength={64}
            placeholder="简报输出"
            value={displayName}
            onChange={(event) => updateOutputDisplayName(event.target.value)}
          />
        </div>

        <div>
          <Typography.Text strong className="wf-inspector-label">
            交付模式
          </Typography.Text>
          <div style={{ marginTop: 4 }}>
            <Radio.Group
              size="small"
              value={deliveryMode}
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
              <Radio.Button value="reader_and_api">阅读页 + API</Radio.Button>
              <Radio.Button value="api_only">仅 API JSON</Radio.Button>
            </Radio.Group>
          </div>
        </div>

        <Divider style={{ margin: '4px 0' }} />

        <div>
          <Typography.Text strong className="wf-inspector-label">
            公开输出字段与上游来源映射
          </Typography.Text>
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
                    <Space size={6}>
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
                      next[idx] = { ...row, sourceRef: nextRef ?? '' };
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
                        next[idx] = {
                          ...row,
                          schemaType,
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
                        commitBindingRows(next);
                      }}
                    />
                  </Space>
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

        {deliveryMode === 'reader_and_api' ? (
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
