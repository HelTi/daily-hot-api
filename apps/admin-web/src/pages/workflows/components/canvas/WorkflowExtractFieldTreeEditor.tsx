import { useMemo, useState, type ReactNode } from 'react';
import {
  CaretDownOutlined,
  CaretRightOutlined,
  CodeOutlined,
  DeleteOutlined,
  FolderOutlined,
  PlusOutlined,
  ThunderboltOutlined,
} from '@ant-design/icons';
import {
  Alert,
  Button,
  Input,
  Modal,
  Radio,
  Select,
  Space,
  Switch,
  Tag,
  Tooltip,
  Typography,
} from 'antd';
import type { WorkflowExtractFieldType } from '@contracts';
import {
  type NormalizedUiExtractField,
  countUiExtractFields,
  inferExtractFieldsFromSampleJson,
  parseEnumValuesForType,
  validateWorkflowFieldKey,
} from '../../utils/workflowFieldResolver';
import { WORKFLOW_UI_HARD_LIMITS } from '../../utils/workflowLabels';

const SAMPLE_JSON_PLACEHOLDER = `{
  "shanghai_composite": {
    "code": "000001.SH",
    "name": "上证指数",
    "latest": 3385.12,
    "change": 12.34,
    "change_pct": 0.37,
    "timestamp": "2026-12-24T15:00:00+08:00"
  }
}`;

const FIELD_TYPE_LABELS: Record<WorkflowExtractFieldType, string> = {
  string: '文本',
  number: '数值',
  integer: '整数',
  boolean: '布尔',
  object: '对象',
};

function getFieldTypeOptions(allowObject: boolean) {
  const base: Array<{ value: WorkflowExtractFieldType; label: string }> = [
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

function renderSampleTreePreview(
  fields: Record<string, NormalizedUiExtractField>,
  depth = 0,
): ReactNode[] {
  const nodes: ReactNode[] = [];
  for (const [key, spec] of Object.entries(fields)) {
    nodes.push(
      <div
        key={`${depth}-${key}`}
        className="wf-sample-preview-row"
        style={{ paddingLeft: depth * 16 }}
      >
        <Typography.Text code style={{ fontSize: 12 }}>
          {key}
        </Typography.Text>
        <Tag
          color={spec.type === 'object' ? 'geekblue' : 'default'}
          style={{ marginInlineEnd: 0, fontSize: 11 }}
        >
          {FIELD_TYPE_LABELS[spec.type]}
          {spec.nullable ? ' · 可空' : ''}
        </Tag>
      </div>,
    );
    if (spec.type === 'object' && spec.properties) {
      nodes.push(...renderSampleTreePreview(spec.properties, depth + 1));
    }
  }
  return nodes;
}

interface FieldLevelEditorProps {
  fields: Record<string, NormalizedUiExtractField>;
  depth: number;
  parentPath: string;
  disabled?: boolean;
  allowEmptyLevel?: boolean;
  mergeKeyPrefix: string;
  onChange: (
    nextFields: Record<string, NormalizedUiExtractField>,
    mergeKey?: string,
  ) => void;
}

function FieldLevelEditor({
  fields,
  depth,
  parentPath,
  disabled,
  allowEmptyLevel = false,
  mergeKeyPrefix,
  onChange,
}: FieldLevelEditorProps) {
  const [newKey, setNewKey] = useState('');
  const [newType, setNewType] = useState<WorkflowExtractFieldType>('string');
  const [newDesc, setNewDesc] = useState('');
  const [newNullable, setNewNullable] = useState(false);
  const [newEnum, setNewEnum] = useState<string[]>([]);
  const [collapsedMap, setCollapsedMap] = useState<Record<string, boolean>>({});

  const entries = Object.entries(fields);
  const existingKeys = useMemo(() => Object.keys(fields), [fields]);
  const canCreateObject = depth < WORKFLOW_UI_HARD_LIMITS.maxExtractDepth;
  const typeOptions = useMemo(
    () => getFieldTypeOptions(canCreateObject),
    [canCreateObject],
  );

  const keyError = validateWorkflowFieldKey(newKey, existingKeys);
  const canAdd = !disabled && Boolean(newKey.trim()) && !keyError;

  const handleAdd = () => {
    const clean = newKey.trim();
    if (!clean || validateWorkflowFieldKey(clean, existingKeys)) return;
    if (newType === 'object') {
      onChange({
        ...fields,
        [clean]: {
          type: 'object',
          description: newDesc.trim(),
          nullable: false,
          properties: {},
        },
      });
    } else {
      const parsedEnum =
        newType !== 'boolean'
          ? parseEnumValuesForType(newEnum, newType).values
          : [];
      onChange({
        ...fields,
        [clean]: {
          type: newType,
          description: newDesc.trim(),
          nullable: newNullable,
          ...(parsedEnum.length > 0 ? { enum: parsedEnum } : {}),
        },
      });
    }
    setNewKey('');
    setNewDesc('');
    setNewNullable(false);
    setNewEnum([]);
  };

  return (
    <div className="wf-ai-fields-list">
      {entries.map(([key, spec]) => {
        const fullPath = parentPath ? `${parentPath}.${key}` : key;
        const isObject = spec.type === 'object';
        const childCount = isObject
          ? Object.keys(spec.properties ?? {}).length
          : 0;
        const collapsed = Boolean(collapsedMap[key]);

        if (isObject) {
          return (
            <div key={key} className="wf-field-tree-object-card">
              <div className="wf-ai-field-top">
                <Space size={4} style={{ flex: 1, minWidth: 0 }}>
                  <Button
                    size="small"
                    type="text"
                    style={{ width: 20, height: 20, padding: 0 }}
                    aria-label={
                      collapsed ? `展开对象 ${key}` : `折叠对象 ${key}`
                    }
                    icon={
                      collapsed ? <CaretRightOutlined /> : <CaretDownOutlined />
                    }
                    onClick={() =>
                      setCollapsedMap((prev) => ({
                        ...prev,
                        [key]: !prev[key],
                      }))
                    }
                  />
                  <FolderOutlined style={{ color: '#2563eb', fontSize: 13 }} />
                  <Typography.Text
                    code
                    strong
                    style={{ minWidth: 0 }}
                    ellipsis={{ tooltip: fullPath }}
                  >
                    {key}
                  </Typography.Text>
                  <Tag
                    color={childCount > 0 ? 'geekblue' : 'warning'}
                    style={{ marginInlineEnd: 0, fontSize: 11 }}
                  >
                    {childCount > 0 ? `${childCount} 个子字段` : '待添子字段'}
                  </Tag>
                </Space>

                <Space size={4}>
                  <Select
                    size="small"
                    disabled={disabled}
                    style={{ width: 78 }}
                    value={spec.type}
                    options={typeOptions}
                    onChange={(nextType: WorkflowExtractFieldType) => {
                      if (nextType === 'object') return;
                      onChange({
                        ...fields,
                        [key]: {
                          type: nextType,
                          description: spec.description,
                          nullable: false,
                        },
                      });
                    }}
                  />
                  <Button
                    size="small"
                    type="text"
                    danger
                    icon={<DeleteOutlined />}
                    disabled={
                      disabled || (!allowEmptyLevel && entries.length <= 1)
                    }
                    aria-label={`删除对象字段 ${fullPath}`}
                    onClick={() => {
                      const rest = { ...fields };
                      delete rest[key];
                      onChange(rest);
                    }}
                  />
                </Space>
              </div>

              <Input
                size="small"
                disabled={disabled}
                maxLength={400}
                placeholder="可选：对象分组说明（如：上证指数实时行情对象）"
                value={spec.description}
                onChange={(event) =>
                  onChange(
                    {
                      ...fields,
                      [key]: { ...spec, description: event.target.value },
                    },
                    `${mergeKeyPrefix}:desc:${fullPath}`,
                  )
                }
              />

              {!collapsed ? (
                <div className="wf-field-tree-children">
                  <FieldLevelEditor
                    fields={spec.properties ?? {}}
                    depth={depth + 1}
                    parentPath={fullPath}
                    disabled={disabled}
                    allowEmptyLevel
                    mergeKeyPrefix={mergeKeyPrefix}
                    onChange={(nextChildProps, childMergeKey) =>
                      onChange(
                        {
                          ...fields,
                          [key]: {
                            ...spec,
                            properties: nextChildProps,
                          },
                        },
                        childMergeKey,
                      )
                    }
                  />
                </div>
              ) : null}
            </div>
          );
        }

        return (
          <div key={key} className="wf-ai-field-card">
            <div className="wf-ai-field-top">
              <Typography.Text
                code
                style={{ flex: 1, minWidth: 0 }}
                ellipsis={{ tooltip: fullPath }}
              >
                {key}
              </Typography.Text>
              <Space size={4}>
                <Select
                  size="small"
                  disabled={disabled}
                  style={{ width: 78 }}
                  value={spec.type}
                  options={typeOptions}
                  onChange={(nextType: WorkflowExtractFieldType) => {
                    if (nextType === 'object') {
                      onChange({
                        ...fields,
                        [key]: {
                          type: 'object',
                          description: spec.description,
                          nullable: false,
                          properties: {},
                        },
                      });
                      return;
                    }
                    const nextEnum =
                      nextType !== 'boolean' && spec.enum?.length
                        ? parseEnumValuesForType(spec.enum, nextType).values
                        : [];
                    onChange({
                      ...fields,
                      [key]: {
                        ...spec,
                        type: nextType,
                        ...(nextEnum.length > 0
                          ? { enum: nextEnum }
                          : { enum: undefined }),
                      },
                    });
                  }}
                />
                <Switch
                  size="small"
                  disabled={disabled}
                  checkedChildren="可空"
                  unCheckedChildren="必填"
                  checked={spec.nullable}
                  onChange={(nullable) =>
                    onChange({
                      ...fields,
                      [key]: { ...spec, nullable },
                    })
                  }
                />
                <Button
                  size="small"
                  type="text"
                  danger
                  icon={<DeleteOutlined />}
                  disabled={
                    disabled || (!allowEmptyLevel && entries.length <= 1)
                  }
                  aria-label={`删除提取字段 ${fullPath}`}
                  onClick={() => {
                    const rest = { ...fields };
                    delete rest[key];
                    onChange(rest);
                  }}
                />
              </Space>
            </div>
            <Input
              size="small"
              disabled={disabled}
              maxLength={400}
              placeholder="字段提取描述（如：最新收盘点位，纯数字）"
              value={spec.description}
              onChange={(event) =>
                onChange(
                  {
                    ...fields,
                    [key]: { ...spec, description: event.target.value },
                  },
                  `${mergeKeyPrefix}:desc:${fullPath}`,
                )
              }
            />
            {spec.type !== 'boolean' ? (
              <Select
                mode="tags"
                size="small"
                disabled={disabled}
                style={{ width: '100%' }}
                tokenSeparators={[',', '，']}
                open={false}
                suffixIcon={null}
                placeholder={
                  spec.type === 'string'
                    ? '可选：限定枚举值（输入后回车，如 open, closed）'
                    : '可选：限定数值枚举（输入数字后回车，如 1, 2, 3）'
                }
                value={(spec.enum ?? []).map(String)}
                onChange={(rawTokens: string[]) => {
                  const parsed = parseEnumValuesForType(rawTokens, spec.type);
                  onChange({
                    ...fields,
                    [key]: {
                      ...spec,
                      ...(parsed.values.length > 0
                        ? { enum: parsed.values }
                        : { enum: undefined }),
                    },
                  });
                }}
              />
            ) : null}
          </div>
        );
      })}

      <div className="wf-field-tree-add-box">
        <Space.Compact size="small" style={{ width: '100%' }}>
          <Input
            disabled={disabled}
            status={keyError ? 'error' : undefined}
            placeholder={
              parentPath
                ? `在 ${parentPath} 内新增子字段，如 latest`
                : '新字段名，如 shanghai_composite'
            }
            value={newKey}
            onChange={(event) => setNewKey(event.target.value)}
            onPressEnter={handleAdd}
          />
          <Select
            disabled={disabled}
            style={{ width: 78 }}
            value={newType}
            options={typeOptions}
            onChange={(t: WorkflowExtractFieldType) => {
              setNewType(t);
              if (t === 'boolean' || t === 'object') setNewEnum([]);
              if (t === 'object') setNewNullable(false);
            }}
          />
          <Button
            type="primary"
            ghost
            icon={<PlusOutlined />}
            disabled={!canAdd}
            onClick={handleAdd}
          >
            {parentPath ? '添子字段' : '添加'}
          </Button>
        </Space.Compact>

        {keyError ? (
          <Typography.Text type="danger" className="wf-field-key-error">
            {keyError}
          </Typography.Text>
        ) : null}

        <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
          <Input
            size="small"
            disabled={disabled}
            style={{ flex: 1 }}
            maxLength={400}
            placeholder={
              newType === 'object'
                ? '可选：对象说明（添加后可在下方继续添加子字段）'
                : '可选：新字段提取描述（按此口径提取返回）'
            }
            value={newDesc}
            onChange={(event) => setNewDesc(event.target.value)}
            onPressEnter={handleAdd}
          />
          {newType !== 'object' ? (
            <Switch
              size="small"
              disabled={disabled}
              checkedChildren="可空"
              unCheckedChildren="必填"
              checked={newNullable}
              onChange={setNewNullable}
            />
          ) : null}
        </div>

        {newType !== 'boolean' && newType !== 'object' ? (
          <Select
            mode="tags"
            size="small"
            disabled={disabled}
            style={{ width: '100%' }}
            tokenSeparators={[',', '，']}
            open={false}
            suffixIcon={null}
            placeholder={
              newType === 'string'
                ? '可选：限定枚举值（输入后回车，如 open, closed）'
                : '可选：限定数值枚举（输入数字后回车，如 1, 2, 3）'
            }
            value={newEnum}
            onChange={(rawTokens: string[]) => {
              const parsed = parseEnumValuesForType(rawTokens, newType);
              setNewEnum(parsed.values.map(String));
            }}
          />
        ) : null}
      </div>
    </div>
  );
}

export interface WorkflowExtractFieldTreeEditorProps {
  fields: Record<string, NormalizedUiExtractField>;
  disabled?: boolean;
  mergeKeyPrefix?: string;
  onChange: (
    nextFields: Record<string, NormalizedUiExtractField>,
    mergeKey?: string,
  ) => void;
  /** 可选：导入 JSON 样例后一键同步到输出终点。 */
  onImportAndSync?: (
    nextFields: Record<string, NormalizedUiExtractField>,
  ) => void;
  /** 可选：打开节点级 AI 生成 / 修饰弹窗。 */
  onOpenAiAssist?: () => void;
  aiAssistDisabled?: boolean;
  aiAssistTooltip?: string;
}

export function WorkflowExtractFieldTreeEditor({
  fields,
  disabled,
  mergeKeyPrefix = 'extract',
  onChange,
  onImportAndSync,
  onOpenAiAssist,
  aiAssistDisabled,
  aiAssistTooltip,
}: WorkflowExtractFieldTreeEditorProps) {
  const [importOpen, setImportOpen] = useState(false);
  const [sampleText, setSampleText] = useState('');
  const [importMode, setImportMode] = useState<'replace' | 'merge'>('replace');

  const totalFieldCount = useMemo(() => countUiExtractFields(fields), [fields]);
  const parsedSample = useMemo(
    () =>
      sampleText.trim() ? inferExtractFieldsFromSampleJson(sampleText) : null,
    [sampleText],
  );

  const buildImportedFields = (): Record<
    string,
    NormalizedUiExtractField
  > | null => {
    if (!parsedSample || !parsedSample.ok) return null;
    if (importMode === 'merge') {
      return {
        ...fields,
        ...parsedSample.fields,
      };
    }
    return parsedSample.fields;
  };

  const handleConfirmImport = (alsoSync: boolean) => {
    const nextFields = buildImportedFields();
    if (!nextFields) return;
    if (alsoSync && onImportAndSync) {
      onImportAndSync(nextFields);
    } else {
      onChange(nextFields);
    }
    setImportOpen(false);
    setSampleText('');
  };

  return (
    <div>
      <div className="wf-field-tree-header">
        <Typography.Text type="secondary" style={{ fontSize: 11 }}>
          共 {totalFieldCount} / {WORKFLOW_UI_HARD_LIMITS.maxFields}{' '}
          个字段（支持最多 {WORKFLOW_UI_HARD_LIMITS.maxExtractDepth}{' '}
          层嵌套对象）
        </Typography.Text>
        <Space size={8} wrap>
          {onOpenAiAssist ? (
            <Tooltip title={aiAssistTooltip}>
              <Button
                size="small"
                type="link"
                disabled={disabled || aiAssistDisabled}
                icon={<ThunderboltOutlined />}
                style={{ padding: 0, height: 'auto', fontSize: 12 }}
                onClick={onOpenAiAssist}
              >
                AI 生成 / 修饰
              </Button>
            </Tooltip>
          ) : null}
          <Button
            size="small"
            type="link"
            disabled={disabled}
            icon={<CodeOutlined />}
            style={{ padding: 0, height: 'auto', fontSize: 12 }}
            onClick={() => setImportOpen(true)}
          >
            从 JSON 样例导入
          </Button>
        </Space>
      </div>

      <FieldLevelEditor
        fields={fields}
        depth={1}
        parentPath=""
        disabled={disabled}
        mergeKeyPrefix={mergeKeyPrefix}
        onChange={onChange}
      />

      <Modal
        title="从 JSON 样例导入字段结构"
        open={importOpen}
        width={600}
        onCancel={() => setImportOpen(false)}
        footer={
          <Space>
            <Button onClick={() => setImportOpen(false)}>取消</Button>
            <Button
              disabled={!parsedSample?.ok}
              onClick={() => handleConfirmImport(false)}
            >
              仅导入提取字段
            </Button>
            {onImportAndSync ? (
              <Button
                type="primary"
                disabled={!parsedSample?.ok}
                onClick={() => handleConfirmImport(true)}
              >
                导入并同步至输出终点
              </Button>
            ) : null}
          </Space>
        }
      >
        <Space direction="vertical" size={12} style={{ width: '100%' }}>
          <Typography.Text type="secondary" style={{ fontSize: 12 }}>
            粘贴你期望接口返回的 JSON 样例（支持多层嵌套对象，最多{' '}
            {WORKFLOW_UI_HARD_LIMITS.maxExtractDepth}{' '}
            层），系统将自动推导字段名称与数据类型。
          </Typography.Text>

          <Input.TextArea
            rows={10}
            style={{ fontFamily: 'monospace', fontSize: 12 }}
            placeholder={SAMPLE_JSON_PLACEHOLDER}
            value={sampleText}
            onChange={(event) => setSampleText(event.target.value)}
          />

          <Radio.Group
            size="small"
            value={importMode}
            onChange={(event) =>
              setImportMode(event.target.value as 'replace' | 'merge')
            }
          >
            <Radio value="replace">替换当前所有提取字段</Radio>
            <Radio value="merge">合并到现有提取字段（同名覆盖）</Radio>
          </Radio.Group>

          {parsedSample && !parsedSample.ok ? (
            <Alert type="error" showIcon message={parsedSample.error} />
          ) : null}

          {parsedSample && parsedSample.ok ? (
            <div className="wf-sample-preview-box">
              <Typography.Text
                strong
                style={{ fontSize: 12, display: 'block', marginBottom: 6 }}
              >
                预览推导结果（共 {parsedSample.fieldCount} 个字段）
              </Typography.Text>
              {parsedSample.warnings.length > 0 ? (
                <Alert
                  type="warning"
                  showIcon
                  style={{ marginBottom: 8 }}
                  message={parsedSample.warnings.join('；')}
                />
              ) : null}
              <div className="wf-sample-preview-tree">
                {renderSampleTreePreview(parsedSample.fields)}
              </div>
            </div>
          ) : null}
        </Space>
      </Modal>
    </div>
  );
}
