import { useMemo, useState } from 'react';
import {
  CaretDownOutlined,
  CaretRightOutlined,
  DeleteOutlined,
  FolderOutlined,
  PlusOutlined,
} from '@ant-design/icons';
import { Button, Input, Select, Space, Switch, Tag, Typography } from 'antd';
import type {
  WorkflowEditorDraft,
  WorkflowEditorLayout,
  WorkflowJsonSchemaScalarType,
  WorkflowNodeCapabilityInfo,
} from '@contracts';
import {
  type EditableOutputBindingRow,
  type WorkflowUpstreamFieldOption,
  parseEnumValuesForType,
  validateWorkflowFieldKey,
} from '../../utils/workflowFieldResolver';
import { WORKFLOW_OUTPUT_NODE_ID } from '../../utils/workflowGraphAdapter';
import { WORKFLOW_UI_HARD_LIMITS } from '../../utils/workflowLabels';
import { WorkflowFieldPicker } from './WorkflowFieldPicker';

type OutputFieldSchemaChoice = WorkflowJsonSchemaScalarType | 'object';

function getOutputTypeOptions(allowObject: boolean) {
  const base: Array<{ value: OutputFieldSchemaChoice; label: string }> = [
    { value: 'string', label: '文本' },
    { value: 'number', label: '数值' },
    { value: 'integer', label: '整数' },
    { value: 'boolean', label: '布尔' },
  ];
  if (allowObject) {
    base.push({ value: 'object', label: '对象' });
  }
  return base;
}

export interface WorkflowOutputFieldTreeEditorProps {
  draft: WorkflowEditorDraft;
  layout: WorkflowEditorLayout;
  capabilities: readonly WorkflowNodeCapabilityInfo[];
  availableUpstreamOptions: readonly WorkflowUpstreamFieldOption[];
  rows: readonly EditableOutputBindingRow[];
  depth?: number;
  parentPath?: string;
  allowEmptyLevel?: boolean;
  onChange: (
    nextRows: readonly EditableOutputBindingRow[],
    mergeKey?: string,
  ) => void;
}

export function WorkflowOutputFieldTreeEditor({
  draft,
  layout,
  capabilities,
  availableUpstreamOptions,
  rows,
  depth = 1,
  parentPath = '',
  allowEmptyLevel = false,
  onChange,
}: WorkflowOutputFieldTreeEditorProps) {
  const [newOutputKey, setNewOutputKey] = useState('');
  const [newOutputType, setNewOutputType] =
    useState<OutputFieldSchemaChoice>('string');
  const [collapsedMap, setCollapsedMap] = useState<Record<string, boolean>>({});

  const existingKeys = useMemo(() => rows.map((r) => r.outputKey), [rows]);
  const canCreateObject = depth < WORKFLOW_UI_HARD_LIMITS.maxExtractDepth;
  const typeOptions = useMemo(
    () => getOutputTypeOptions(canCreateObject),
    [canCreateObject],
  );
  const keyError = validateWorkflowFieldKey(newOutputKey, existingKeys);
  const canAdd = Boolean(newOutputKey.trim()) && !keyError;

  const handleAddRow = () => {
    const clean = newOutputKey.trim();
    if (!clean || validateWorkflowFieldKey(clean, existingKeys)) return;

    if (newOutputType === 'object') {
      const nextRows: EditableOutputBindingRow[] = [
        ...rows,
        {
          outputKey: clean,
          sourceRef: '',
          schemaType: 'object',
          required: true,
          semantic: { label: clean },
          children: [],
        },
      ];
      setNewOutputKey('');
      onChange(nextRows);
      return;
    }

    const dottedRef = parentPath
      ? `row.${parentPath}.${clean}`
      : `row.${clean}`;
    const matchedUpstream =
      availableUpstreamOptions.find((opt) => opt.ref === dottedRef) ??
      availableUpstreamOptions.find((opt) => opt.ref === `row.${clean}`);
    const matchedScalarType: WorkflowJsonSchemaScalarType =
      matchedUpstream &&
      matchedUpstream.valueType !== 'uri' &&
      matchedUpstream.valueType !== 'date-time'
        ? matchedUpstream.valueType
        : newOutputType === 'null'
          ? 'string'
          : newOutputType;

    const nextRows: EditableOutputBindingRow[] = [
      ...rows,
      {
        outputKey: clean,
        sourceRef: matchedUpstream?.ref ?? dottedRef,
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
    onChange(nextRows);
  };

  return (
    <Space direction="vertical" size={8} style={{ width: '100%' }}>
      {rows.map((row, idx) => {
        const fullPath = parentPath
          ? `${parentPath}.${row.outputKey}`
          : row.outputKey;
        const isObject = row.schemaType === 'object';
        const childCount = isObject ? (row.children?.length ?? 0) : 0;
        const collapsed = Boolean(collapsedMap[row.outputKey]);

        if (isObject) {
          return (
            <div key={row.outputKey} className="wf-field-tree-object-card">
              <div className="wf-output-binding-top">
                <Space size={4} style={{ flex: 1, minWidth: 0 }}>
                  <Button
                    size="small"
                    type="text"
                    style={{ width: 20, height: 20, padding: 0 }}
                    aria-label={
                      collapsed
                        ? `展开输出对象 ${row.outputKey}`
                        : `折叠输出对象 ${row.outputKey}`
                    }
                    icon={
                      collapsed ? <CaretRightOutlined /> : <CaretDownOutlined />
                    }
                    onClick={() =>
                      setCollapsedMap((prev) => ({
                        ...prev,
                        [row.outputKey]: !prev[row.outputKey],
                      }))
                    }
                  />
                  <FolderOutlined style={{ color: '#2563eb', fontSize: 13 }} />
                  <Typography.Text code strong ellipsis={{ tooltip: fullPath }}>
                    {row.outputKey}
                  </Typography.Text>
                  <Tag
                    color={childCount > 0 ? 'geekblue' : 'warning'}
                    style={{ marginInlineEnd: 0, fontSize: 11 }}
                  >
                    {childCount > 0 ? `${childCount} 个子字段` : '待添子字段'}
                  </Tag>
                </Space>

                <Space size={4}>
                  <Switch
                    size="small"
                    checkedChildren="必填"
                    unCheckedChildren="可选"
                    checked={row.required}
                    onChange={(required) => {
                      const next = [...rows];
                      next[idx] = { ...row, required };
                      onChange(next);
                    }}
                  />
                  <Button
                    size="small"
                    type="text"
                    danger
                    icon={<DeleteOutlined />}
                    disabled={!allowEmptyLevel && rows.length <= 1}
                    aria-label={`移除输出对象 ${fullPath}`}
                    onClick={() => {
                      const next = rows.filter((_, i) => i !== idx);
                      onChange(next);
                    }}
                  />
                </Space>
              </div>

              <Space size={6} style={{ width: '100%' }}>
                <Select
                  size="small"
                  style={{ width: 78 }}
                  value="object"
                  options={typeOptions}
                  onChange={(nextType: OutputFieldSchemaChoice) => {
                    if (nextType === 'object') return;
                    const next = [...rows];
                    next[idx] = {
                      outputKey: row.outputKey,
                      sourceRef: `row.${fullPath}`,
                      schemaType: nextType,
                      required: row.required,
                      description: row.description,
                      semantic: row.semantic,
                    };
                    onChange(next);
                  }}
                />
                <Input
                  size="small"
                  placeholder="中文语义标签"
                  value={row.semantic?.label ?? ''}
                  onChange={(event) => {
                    const next = [...rows];
                    next[idx] = {
                      ...row,
                      semantic: {
                        ...row.semantic,
                        label: event.target.value,
                      },
                    };
                    onChange(next, `output:semantic:label:${fullPath}`);
                  }}
                />
              </Space>

              <Input
                size="small"
                placeholder="可选：对象契约说明（schema.description）"
                value={row.description ?? ''}
                onChange={(event) => {
                  const next = [...rows];
                  next[idx] = {
                    ...row,
                    description: event.target.value || undefined,
                  };
                  onChange(next, `output:schema:desc:${fullPath}`);
                }}
              />

              {!collapsed ? (
                <div className="wf-field-tree-children">
                  <WorkflowOutputFieldTreeEditor
                    draft={draft}
                    layout={layout}
                    capabilities={capabilities}
                    availableUpstreamOptions={availableUpstreamOptions}
                    rows={row.children ?? []}
                    depth={depth + 1}
                    parentPath={fullPath}
                    allowEmptyLevel
                    onChange={(nextChildren, childMergeKey) => {
                      const next = [...rows];
                      next[idx] = {
                        ...row,
                        children: [...nextChildren],
                      };
                      onChange(next, childMergeKey);
                    }}
                  />
                </div>
              ) : null}
            </div>
          );
        }

        const scalarType = row.schemaType as WorkflowJsonSchemaScalarType;
        return (
          <div key={row.outputKey} className="wf-output-binding-card">
            <div className="wf-output-binding-top">
              <Typography.Text code ellipsis={{ tooltip: fullPath }}>
                {row.outputKey}
              </Typography.Text>
              <Space size={4}>
                <Switch
                  size="small"
                  checkedChildren="可空"
                  unCheckedChildren="非空"
                  checked={Boolean(row.nullable)}
                  onChange={(nullable) => {
                    const next = [...rows];
                    next[idx] = { ...row, nullable };
                    onChange(next);
                  }}
                />
                <Switch
                  size="small"
                  checkedChildren="必填"
                  unCheckedChildren="可选"
                  checked={row.required}
                  onChange={(required) => {
                    const next = [...rows];
                    next[idx] = { ...row, required };
                    onChange(next);
                  }}
                />
                <Button
                  size="small"
                  type="text"
                  danger
                  icon={<DeleteOutlined />}
                  disabled={!allowEmptyLevel && rows.length <= 1}
                  aria-label={`移除输出字段 ${fullPath}`}
                  onClick={() => {
                    const next = rows.filter((_, i) => i !== idx);
                    onChange(next);
                  }}
                />
              </Space>
            </div>

            <WorkflowFieldPicker
              draft={draft}
              layout={layout}
              capabilities={capabilities}
              targetNodeId={WORKFLOW_OUTPUT_NODE_ID}
              value={row.sourceRef}
              expectedType={
                row.format ??
                (scalarType as 'string' | 'number' | 'integer' | 'boolean')
              }
              onChange={(nextRef) => {
                const next = [...rows];
                const matched = availableUpstreamOptions.find(
                  (opt) => opt.ref === nextRef,
                );
                const nextScalarType: WorkflowJsonSchemaScalarType =
                  matched &&
                  matched.valueType !== 'uri' &&
                  matched.valueType !== 'date-time'
                    ? matched.valueType
                    : scalarType;
                next[idx] = {
                  ...row,
                  sourceRef: nextRef ?? '',
                  schemaType: nextScalarType,
                  nullable: matched?.nullable ? true : row.nullable,
                  enum: matched?.enum ? [...matched.enum] : row.enum,
                  description:
                    row.description || matched?.description || undefined,
                };
                onChange(next);
              }}
            />

            <Space size={6} style={{ width: '100%', marginTop: 6 }}>
              <Select
                size="small"
                style={{ width: 78 }}
                value={scalarType}
                options={typeOptions}
                onChange={(nextType: OutputFieldSchemaChoice) => {
                  const next = [...rows];
                  if (nextType === 'object') {
                    next[idx] = {
                      outputKey: row.outputKey,
                      sourceRef: '',
                      schemaType: 'object',
                      required: row.required,
                      description: row.description,
                      semantic: row.semantic,
                      children: [],
                    };
                    onChange(next);
                    return;
                  }
                  const nextEnum =
                    nextType !== 'boolean' &&
                    nextType !== 'null' &&
                    row.enum?.length
                      ? parseEnumValuesForType(row.enum, nextType).values
                      : [];
                  next[idx] = {
                    ...row,
                    schemaType: nextType,
                    enum: nextEnum.length > 0 ? nextEnum : undefined,
                    format: nextType === 'string' ? row.format : undefined,
                  };
                  onChange(next);
                }}
              />
              {scalarType === 'string' ? (
                <Select
                  size="small"
                  style={{ width: 92 }}
                  value={row.format ?? 'plain'}
                  options={[
                    { value: 'plain', label: '普通文本' },
                    { value: 'uri', label: '网址 URI' },
                    { value: 'date-time', label: '时间 ISO' },
                  ]}
                  onChange={(fmt) => {
                    const next = [...rows];
                    next[idx] = {
                      ...row,
                      format:
                        fmt === 'plain'
                          ? undefined
                          : (fmt as 'uri' | 'date-time'),
                    };
                    onChange(next);
                  }}
                />
              ) : null}
              <Input
                size="small"
                placeholder="中文语义标签"
                value={row.semantic?.label ?? ''}
                onChange={(event) => {
                  const next = [...rows];
                  next[idx] = {
                    ...row,
                    semantic: {
                      ...row.semantic,
                      label: event.target.value,
                    },
                  };
                  onChange(next, `output:semantic:label:${fullPath}`);
                }}
              />
            </Space>

            <Input
              size="small"
              style={{ marginTop: 6 }}
              placeholder="可选：契约字段说明（schema.description）"
              value={row.description ?? ''}
              onChange={(event) => {
                const next = [...rows];
                next[idx] = {
                  ...row,
                  description: event.target.value || undefined,
                };
                onChange(next, `output:schema:desc:${fullPath}`);
              }}
            />

            {scalarType !== 'boolean' && scalarType !== 'null' ? (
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
                  const next = [...rows];
                  const parsed = parseEnumValuesForType(rawTokens, scalarType);
                  next[idx] = {
                    ...row,
                    enum: parsed.values.length > 0 ? parsed.values : undefined,
                  };
                  onChange(next);
                }}
              />
            ) : null}
          </div>
        );
      })}

      <div className="wf-field-tree-add-box">
        <Space.Compact size="small" style={{ width: '100%' }}>
          <Input
            status={keyError ? 'error' : undefined}
            placeholder={
              parentPath
                ? `在 ${parentPath} 内新增输出子字段，如 latest`
                : '新增输出字段或对象名，如 shanghai_composite'
            }
            value={newOutputKey}
            onChange={(event) => setNewOutputKey(event.target.value)}
            onPressEnter={handleAddRow}
          />
          <Select
            style={{ width: 78 }}
            value={newOutputType}
            options={typeOptions}
            onChange={(t: OutputFieldSchemaChoice) => setNewOutputType(t)}
          />
          <Button
            icon={<PlusOutlined />}
            disabled={!canAdd}
            onClick={handleAddRow}
          >
            {parentPath ? '添子字段' : '添加字段'}
          </Button>
        </Space.Compact>
        {keyError ? (
          <Typography.Text type="danger" className="wf-field-key-error">
            {keyError}
          </Typography.Text>
        ) : null}
      </div>
    </Space>
  );
}
