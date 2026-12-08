import { useId, useMemo, useState } from 'react';
import {
  ArrowDownOutlined,
  ArrowUpOutlined,
  DeleteOutlined,
  ExclamationCircleOutlined,
  LockOutlined,
  PlusOutlined,
  SyncOutlined,
} from '@ant-design/icons';
import {
  Alert,
  Badge,
  Button,
  Divider,
  Empty,
  Input,
  InputNumber,
  Select,
  Space,
  Switch,
  Tag,
  Typography,
} from 'antd';
import type {
  AdminWorkflowCapabilitiesResponse,
  WorkflowEditorDraft,
  WorkflowEditorLayout,
  WorkflowEditorNodeSpec,
  WorkflowExtractFieldType,
  WorkflowNodeCapabilityInfo,
  WorkflowParamDescriptor,
  WorkflowValidationIssue,
} from '@contracts';
import {
  detectExtractOutputSyncDrift,
  inspectEditableOutputBindings,
  normalizeUiExtractFields,
  parseEnumValuesForType,
  serializeUiExtractFields,
  syncExtractFieldsToOutput,
} from '../../utils/workflowFieldResolver';
import {
  cloneJsonValue,
  pruneEditorLayout,
  sanitizeDisplayName,
} from '../../utils/workflowGraphAdapter';
import { reorderNodeInputs } from '../../utils/workflowGraphOperations';
import { WORKFLOW_UI_HARD_LIMITS } from '../../utils/workflowLabels';
import { WorkflowFieldPicker } from './WorkflowFieldPicker';
import { WorkflowKindIcon } from './WorkflowKindIcon';
import { WORKFLOW_PORT_LABELS } from './workflowCanvasHelpers';

const FIELD_KEY_PATTERN = /^[a-zA-Z_][a-zA-Z0-9_-]{0,63}$/;

export interface WorkflowNodeInspectorProps {
  nodeId: string;
  draft: WorkflowEditorDraft;
  layout: WorkflowEditorLayout | null;
  capabilities: readonly WorkflowNodeCapabilityInfo[];
  hotSourceCatalog: AdminWorkflowCapabilitiesResponse['hotSourceCatalog'];
  officialPolicies: AdminWorkflowCapabilitiesResponse['officialPolicies'];
  providers: AdminWorkflowCapabilitiesResponse['providers'];
  issues: readonly WorkflowValidationIssue[];
  onApplyDraftAndLayout: (
    nextDraft: WorkflowEditorDraft,
    nextLayout: WorkflowEditorLayout,
    opts?: { recordHistory?: boolean; mergeKey?: string },
  ) => void;
  onDeleteNode: (nodeId: string) => void;
  onOpenOfficialSources?: () => void;
}

function asStringArray(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value.filter((item): item is string => typeof item === 'string');
}

function linesToArray(text: string): string[] {
  return text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);
}

export function WorkflowNodeInspector({
  nodeId,
  draft,
  layout,
  capabilities,
  hotSourceCatalog,
  officialPolicies,
  providers,
  issues,
  onApplyDraftAndLayout,
  onDeleteNode,
  onOpenOfficialSources,
}: WorkflowNodeInspectorProps) {
  const displayNameId = useId();
  const [newAiFieldKey, setNewAiFieldKey] = useState('');
  const [newAiFieldType, setNewAiFieldType] =
    useState<WorkflowExtractFieldType>('string');
  const [newAiFieldDesc, setNewAiFieldDesc] = useState('');
  const [newAiFieldNullable, setNewAiFieldNullable] = useState(false);
  const [newAiFieldEnum, setNewAiFieldEnum] = useState<string[]>([]);

  const node = useMemo(
    () => draft.nodes.find((item) => item.id === nodeId) ?? null,
    [draft.nodes, nodeId],
  );

  const capMap = useMemo(
    () => new Map(capabilities.map((cap) => [cap.kind as string, cap])),
    [capabilities],
  );

  const nodeDisplayNames = useMemo(() => {
    const map = new Map<string, string>();
    for (const item of draft.nodes) {
      const cap = capMap.get(item.kind);
      const custom = layout?.nodes?.[item.id]?.displayName;
      map.set(item.id, custom || cap?.label || item.kind);
    }
    return map;
  }, [capMap, draft.nodes, layout]);

  if (!node) {
    return (
      <div className="wf-inspector-empty">
        <Empty
          image={Empty.PRESENTED_IMAGE_SIMPLE}
          description="未找到选中的节点"
        />
      </div>
    );
  }

  const capability = capMap.get(node.kind) ?? null;
  const isUnknownOrLegacy =
    !capability ||
    (node.version !== undefined && node.version !== capability.version);

  const currentLayout = pruneEditorLayout(draft, layout);
  const displayName = currentLayout.nodes[node.id]?.displayName ?? '';

  const nodeIssues = issues.filter(
    (issue) =>
      issue.nodeId === node.id || issue.path.startsWith(`/nodes/${node.id}`),
  );

  const updateDisplayName = (rawName: string) => {
    const trimmed = sanitizeDisplayName(rawName);
    const prevEntry = currentLayout.nodes[node.id] ?? { x: 0, y: 0 };
    const nextLayout: WorkflowEditorLayout = {
      ...currentLayout,
      nodes: {
        ...currentLayout.nodes,
        [node.id]: {
          x: prevEntry.x,
          y: prevEntry.y,
          ...(trimmed ? { displayName: trimmed } : {}),
        },
      },
    };
    onApplyDraftAndLayout(draft, nextLayout, {
      mergeKey: `layout:displayName:${node.id}`,
    });
  };

  const updateNodeParams = (
    updater: (prev: Record<string, unknown>) => Record<string, unknown>,
    mergeKey?: string,
  ) => {
    if (isUnknownOrLegacy) return;
    const nextDraft = cloneJsonValue(draft);
    nextDraft.nodes = nextDraft.nodes.map((item) =>
      item.id === node.id
        ? { ...item, params: updater({ ...item.params }) }
        : item,
    );
    onApplyDraftAndLayout(nextDraft, currentLayout, {
      ...(mergeKey ? { mergeKey } : {}),
    });
  };

  const handleMoveInput = (index: number, delta: -1 | 1) => {
    const nextIndex = index + delta;
    if (nextIndex < 0 || nextIndex >= node.inputs.length) return;
    const nextInputs = [...node.inputs];
    const [picked] = nextInputs.splice(index, 1);
    nextInputs.splice(nextIndex, 0, picked);
    const res = reorderNodeInputs(draft, currentLayout, node.id, nextInputs);
    if (res.ok) {
      onApplyDraftAndLayout(res.draft, res.layout);
    }
  };

  const renderGenericDescriptorControl = (desc: WorkflowParamDescriptor) => {
    const val = node.params[desc.key];
    switch (desc.control) {
      case 'boolean':
        return (
          <Switch
            size="small"
            checked={Boolean(val ?? desc.defaultValue)}
            onChange={(checked) =>
              updateNodeParams((prev) => ({ ...prev, [desc.key]: checked }))
            }
          />
        );
      case 'number':
        return (
          <InputNumber
            size="small"
            style={{ width: '100%' }}
            value={
              typeof val === 'number'
                ? val
                : typeof desc.defaultValue === 'number'
                  ? desc.defaultValue
                  : undefined
            }
            addonAfter={desc.unit}
            onChange={(num) =>
              updateNodeParams(
                (prev) => ({
                  ...prev,
                  [desc.key]: num === null ? undefined : num,
                }),
                `node:${node.id}:param:${desc.key}`,
              )
            }
          />
        );
      case 'select':
        return (
          <Select
            size="small"
            style={{ width: '100%' }}
            value={
              typeof val === 'string'
                ? val
                : typeof desc.defaultValue === 'string'
                  ? desc.defaultValue
                  : undefined
            }
            options={desc.options ?? []}
            onChange={(selected) =>
              updateNodeParams((prev) => ({ ...prev, [desc.key]: selected }))
            }
          />
        );
      case 'multi_select':
        return (
          <Select
            mode="multiple"
            size="small"
            style={{ width: '100%' }}
            value={asStringArray(val)}
            options={desc.options ?? []}
            onChange={(selected) =>
              updateNodeParams((prev) => ({ ...prev, [desc.key]: selected }))
            }
          />
        );
      case 'string_list':
        return (
          <Input.TextArea
            rows={3}
            size="small"
            value={asStringArray(val).join('\n')}
            placeholder="每行输入一项"
            onChange={(event) =>
              updateNodeParams(
                (prev) => ({
                  ...prev,
                  [desc.key]: linesToArray(event.target.value),
                }),
                `node:${node.id}:param:${desc.key}`,
              )
            }
          />
        );
      case 'textarea':
        return (
          <Input.TextArea
            rows={3}
            size="small"
            value={typeof val === 'string' ? val : ''}
            onChange={(event) =>
              updateNodeParams(
                (prev) => ({ ...prev, [desc.key]: event.target.value }),
                `node:${node.id}:param:${desc.key}`,
              )
            }
          />
        );
      default:
        return (
          <Input
            size="small"
            value={typeof val === 'string' ? val : ''}
            onChange={(event) =>
              updateNodeParams(
                (prev) => ({ ...prev, [desc.key]: event.target.value }),
                `node:${node.id}:param:${desc.key}`,
              )
            }
          />
        );
    }
  };

  const renderSpecializedBody = (currentNode: WorkflowEditorNodeSpec) => {
    switch (currentNode.kind) {
      case 'hot.list':
      case 'history.read': {
        const sources = asStringArray(currentNode.params.sources);
        const topPerSource =
          typeof currentNode.params.topPerSource === 'number'
            ? currentNode.params.topPerSource
            : 10;
        const sourceOptions = hotSourceCatalog.map((item) => ({
          value: item.name,
          label: `${item.title}（${item.name}）`,
        }));
        return (
          <Space direction="vertical" size={12} style={{ width: '100%' }}>
            <div>
              <Typography.Text strong className="wf-inspector-label">
                {currentNode.kind === 'hot.list' ? '热榜来源' : '历史来源'}
              </Typography.Text>
              <Select
                mode="multiple"
                showSearch
                size="small"
                style={{ width: '100%', marginTop: 4 }}
                placeholder="搜索平台中文名或英文标识…"
                optionFilterProp="label"
                value={sources}
                options={sourceOptions}
                onChange={(selected) =>
                  updateNodeParams((prev) => ({ ...prev, sources: selected }))
                }
              />
            </div>

            <div>
              <Typography.Text strong className="wf-inspector-label">
                每来源读取条数上限（1–30）
              </Typography.Text>
              <InputNumber
                size="small"
                min={1}
                max={30}
                style={{ width: '100%', marginTop: 4 }}
                value={topPerSource}
                addonAfter="条"
                onChange={(num) =>
                  updateNodeParams((prev) => ({
                    ...prev,
                    topPerSource: num ?? 10,
                  }))
                }
              />
            </div>

            {currentNode.kind === 'hot.list' ? (
              <div>
                <Typography.Text strong className="wf-inspector-label">
                  采样方式
                </Typography.Text>
                <Select
                  size="small"
                  style={{ width: '100%', marginTop: 4 }}
                  value={
                    typeof currentNode.params.sampling === 'string'
                      ? currentNode.params.sampling
                      : 'window'
                  }
                  options={[
                    { value: 'window', label: '按时间窗截止采样（推荐）' },
                    { value: 'live', label: '实时抓取当次榜单' },
                  ]}
                  onChange={(sampling) =>
                    updateNodeParams((prev) => ({ ...prev, sampling }))
                  }
                />
              </div>
            ) : (
              <div>
                <Typography.Text strong className="wf-inspector-label">
                  时间过滤字段
                </Typography.Text>
                <Select
                  size="small"
                  style={{ width: '100%', marginTop: 4 }}
                  value={
                    typeof currentNode.params.timeField === 'string'
                      ? currentNode.params.timeField
                      : 'createdAt'
                  }
                  options={[
                    { value: 'createdAt', label: '首次收录时间（createdAt）' },
                    { value: 'timestamp', label: '原始时间戳（timestamp）' },
                  ]}
                  onChange={(timeField) =>
                    updateNodeParams((prev) => ({ ...prev, timeField }))
                  }
                />
              </div>
            )}
          </Space>
        );
      }

      case 'official.read': {
        const selectedPolicy =
          typeof currentNode.params.sourcePolicy === 'string'
            ? currentNode.params.sourcePolicy
            : undefined;
        const policyInfo = officialPolicies.find(
          (item) => item.policy === selectedPolicy,
        );
        return (
          <Space direction="vertical" size={12} style={{ width: '100%' }}>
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
                  官网白名单策略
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
              </div>
              {officialPolicies.length === 0 ? (
                <Alert
                  type="warning"
                  showIcon
                  style={{ marginTop: 6, marginBottom: 6 }}
                  message="暂未配置任何官网白名单策略"
                  action={
                    onOpenOfficialSources ? (
                      <Button
                        size="small"
                        type="primary"
                        onClick={onOpenOfficialSources}
                      >
                        立即配置
                      </Button>
                    ) : undefined
                  }
                />
              ) : null}
              <Select
                size="small"
                style={{ width: '100%', marginTop: 4 }}
                placeholder="选择已授权官网策略"
                value={selectedPolicy || undefined}
                options={officialPolicies.map((item) => ({
                  value: item.policy,
                  label: `${item.policy}（${item.prefixes.length} 条前缀）`,
                }))}
                onChange={(sourcePolicy) =>
                  updateNodeParams((prev) => ({ ...prev, sourcePolicy }))
                }
              />
              {policyInfo ? (
                <div className="wf-policy-prefixes">
                  {policyInfo.prefixes.slice(0, 4).map((prefix) => (
                    <Tag key={prefix} style={{ marginTop: 4 }}>
                      {prefix}
                    </Tag>
                  ))}
                  {policyInfo.prefixes.length > 4 ? (
                    <Typography.Text type="secondary" style={{ fontSize: 11 }}>
                      等 {policyInfo.prefixes.length} 个授权前缀
                    </Typography.Text>
                  ) : null}
                </div>
              ) : null}
            </div>

            <div>
              <Typography.Text strong className="wf-inspector-label">
                最多核验候选文章数（1–{WORKFLOW_UI_HARD_LIMITS.articleReads}）
              </Typography.Text>
              <InputNumber
                size="small"
                min={1}
                max={WORKFLOW_UI_HARD_LIMITS.articleReads}
                style={{ width: '100%', marginTop: 4 }}
                value={
                  typeof currentNode.params.maxCandidates === 'number'
                    ? currentNode.params.maxCandidates
                    : 8
                }
                addonAfter="篇"
                onChange={(num) =>
                  updateNodeParams((prev) => ({
                    ...prev,
                    maxCandidates: num ?? 8,
                  }))
                }
              />
            </div>

            <Space
              align="center"
              style={{ justifyContent: 'space-between', width: '100%' }}
            >
              <Typography.Text strong className="wf-inspector-label">
                要求核验原文发布时间
              </Typography.Text>
              <Switch
                size="small"
                checked={currentNode.params.requirePublishedAt !== false}
                onChange={(checked) =>
                  updateNodeParams((prev) => ({
                    ...prev,
                    requirePublishedAt: checked,
                  }))
                }
              />
            </Space>
          </Space>
        );
      }

      case 'web.search': {
        const queries = asStringArray(currentNode.params.queries);
        const searchProviders = asStringArray(currentNode.params.providers);
        const followUp =
          typeof currentNode.params.followUp === 'object' &&
          currentNode.params.followUp !== null
            ? (currentNode.params.followUp as {
                enabled?: boolean;
                sourcePolicy?: string;
                maxQueries?: number;
              })
            : { enabled: false };

        const timeRange =
          typeof currentNode.params.timeRange === 'string'
            ? currentNode.params.timeRange
            : 'auto';

        const appendQueryTemplateVar = (token: string) => {
          const nextQueries =
            queries.length === 0
              ? [token]
              : [
                  ...queries.slice(0, -1),
                  `${queries[queries.length - 1]} ${token}`.trim(),
                ];
          updateNodeParams((prev) => ({
            ...prev,
            queries: nextQueries,
          }));
        };

        return (
          <Space direction="vertical" size={12} style={{ width: '100%' }}>
            <div>
              <Typography.Text strong className="wf-inspector-label">
                搜索关键词（每行一条，最多 {WORKFLOW_UI_HARD_LIMITS.searchCalls}{' '}
                条）
              </Typography.Text>
              <Input.TextArea
                rows={3}
                size="small"
                style={{ marginTop: 4 }}
                value={queries.join('\n')}
                placeholder="例如：纳斯达克综合指数 收盘点位 {{today}}"
                onChange={(event) =>
                  updateNodeParams(
                    (prev) => ({
                      ...prev,
                      queries: linesToArray(event.target.value),
                    }),
                    `node:${currentNode.id}:queries`,
                  )
                }
              />
              <Space wrap size={4} style={{ marginTop: 6 }}>
                {[
                  { token: '{{today}}', label: '今日 {{today}}' },
                  { token: '{{yesterday}}', label: '昨日 {{yesterday}}' },
                  { token: '{{year}}', label: '当年 {{year}}' },
                  { token: '{{month}}', label: '当月 {{month}}' },
                ].map((item) => (
                  <Button
                    key={item.token}
                    size="small"
                    type="dashed"
                    style={{ fontSize: 11, padding: '0 6px', height: 22 }}
                    onClick={() => appendQueryTemplateVar(item.token)}
                  >
                    + {item.label}
                  </Button>
                ))}
              </Space>
              <Typography.Text
                type="secondary"
                style={{ display: 'block', fontSize: 11, marginTop: 4 }}
              >
                日期变量按栏目时区动态替换为实际日期（另支持{' '}
                <code>{'{{windowStart}}'}</code>）。
              </Typography.Text>
            </div>

            <div>
              <Typography.Text strong className="wf-inspector-label">
                搜索供应商顺序
              </Typography.Text>
              <Select
                mode="multiple"
                size="small"
                style={{ width: '100%', marginTop: 4 }}
                value={searchProviders}
                options={[
                  {
                    value: 'tavily',
                    label: `Tavily${providers.tavilyConfigured ? '' : '（未配置密钥）'}`,
                  },
                  {
                    value: 'deepseek',
                    label: `DeepSeek Search${providers.deepseekSearchConfigured ? '' : '（未配置密钥）'}`,
                  },
                ]}
                onChange={(selected) =>
                  updateNodeParams((prev) => ({ ...prev, providers: selected }))
                }
              />
            </div>

            <div>
              <Typography.Text strong className="wf-inspector-label">
                每次检索最多返回条数（1–10）
              </Typography.Text>
              <InputNumber
                size="small"
                min={1}
                max={10}
                style={{ width: '100%', marginTop: 4 }}
                value={
                  typeof currentNode.params.maxResultsPerQuery === 'number'
                    ? currentNode.params.maxResultsPerQuery
                    : 5
                }
                onChange={(num) =>
                  updateNodeParams((prev) => ({
                    ...prev,
                    maxResultsPerQuery: num ?? 5,
                  }))
                }
              />
            </div>

            <div>
              <Typography.Text strong className="wf-inspector-label">
                搜索时效范围（timeRange）
              </Typography.Text>
              <Select
                size="small"
                style={{ width: '100%', marginTop: 4 }}
                value={timeRange}
                options={[
                  { value: 'auto', label: '跟随流程时间窗口（自动，推荐）' },
                  { value: 'day', label: '最近 1 天（day）' },
                  { value: 'week', label: '最近 1 周（week）' },
                  { value: 'month', label: '最近 1 月（month）' },
                  { value: 'year', label: '最近 1 年（year）' },
                  { value: 'none', label: '不限时间（none）' },
                ]}
                onChange={(nextRange) =>
                  updateNodeParams((prev) => ({
                    ...prev,
                    timeRange: nextRange,
                  }))
                }
              />
              <Typography.Text
                type="secondary"
                style={{ display: 'block', fontSize: 11, marginTop: 4 }}
              >
                对 Tavily 生效；DeepSeek Search 建议结合{' '}
                <code>{'{{today}}'}</code> / <code>{'{{yesterday}}'}</code>{' '}
                变量控制时效。
              </Typography.Text>
            </div>

            <Divider style={{ margin: '4px 0' }} />

            <Space
              align="center"
              style={{ justifyContent: 'space-between', width: '100%' }}
            >
              <Typography.Text strong className="wf-inspector-label">
                启用定向官网补搜（followUp）
              </Typography.Text>
              <Switch
                size="small"
                checked={followUp.enabled === true}
                onChange={(enabled) =>
                  updateNodeParams((prev) => ({
                    ...prev,
                    followUp: enabled
                      ? {
                          enabled: true,
                          ...(followUp.sourcePolicy
                            ? { sourcePolicy: followUp.sourcePolicy }
                            : {}),
                          maxQueries: followUp.maxQueries ?? 1,
                        }
                      : undefined,
                  }))
                }
              />
            </Space>

            {followUp.enabled ? (
              <Space direction="vertical" size={8} style={{ width: '100%' }}>
                <div
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: 8,
                  }}
                >
                  <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                    定向补搜白名单策略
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
                </div>
                <Select
                  size="small"
                  allowClear
                  style={{ width: '100%' }}
                  placeholder="补搜站点范围策略（可选）"
                  value={followUp.sourcePolicy || undefined}
                  options={officialPolicies.map((item) => ({
                    value: item.policy,
                    label: item.policy,
                  }))}
                  onChange={(sourcePolicy) =>
                    updateNodeParams((prev) => ({
                      ...prev,
                      followUp: {
                        ...followUp,
                        enabled: true,
                        ...(sourcePolicy ? { sourcePolicy } : {}),
                      },
                    }))
                  }
                />
                <InputNumber
                  size="small"
                  min={1}
                  max={2}
                  style={{ width: '100%' }}
                  addonBefore="补搜次数"
                  value={followUp.maxQueries ?? 1}
                  onChange={(num) =>
                    updateNodeParams((prev) => ({
                      ...prev,
                      followUp: {
                        ...followUp,
                        enabled: true,
                        maxQueries: num ?? 1,
                      },
                    }))
                  }
                />
              </Space>
            ) : null}
          </Space>
        );
      }

      case 'evidence.select': {
        return (
          <Space direction="vertical" size={12} style={{ width: '100%' }}>
            <div>
              <Typography.Text strong className="wf-inspector-label">
                上游来源合并优先级（去重时靠前优先保留）
              </Typography.Text>
              {currentNode.inputs.length === 0 ? (
                <Typography.Text
                  type="warning"
                  style={{ display: 'block', fontSize: 12, marginTop: 4 }}
                >
                  尚未连接上游数据来源节点
                </Typography.Text>
              ) : (
                <div className="wf-priority-list">
                  {currentNode.inputs.map((depId, idx) => (
                    <div key={`${depId}-${idx}`} className="wf-priority-row">
                      <span className="wf-priority-name">
                        {idx + 1}. {nodeDisplayNames.get(depId) ?? depId}（#
                        {depId}）
                      </span>
                      <Space size={2}>
                        <Button
                          size="small"
                          type="text"
                          icon={<ArrowUpOutlined />}
                          disabled={idx === 0}
                          aria-label={`上移输入 ${depId}`}
                          onClick={() => handleMoveInput(idx, -1)}
                        />
                        <Button
                          size="small"
                          type="text"
                          icon={<ArrowDownOutlined />}
                          disabled={idx === currentNode.inputs.length - 1}
                          aria-label={`下移输入 ${depId}`}
                          onClick={() => handleMoveInput(idx, 1)}
                        />
                      </Space>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div>
              <Typography.Text strong className="wf-inspector-label">
                去重依据
              </Typography.Text>
              <Select
                size="small"
                style={{ width: '100%', marginTop: 4 }}
                value={
                  typeof currentNode.params.dedupeBy === 'string'
                    ? currentNode.params.dedupeBy
                    : 'canonicalUrl'
                }
                options={[
                  {
                    value: 'canonicalUrl',
                    label: '按规范化链接（canonicalUrl）',
                  },
                  { value: 'url', label: '按原始链接（url）' },
                ]}
                onChange={(dedupeBy) =>
                  updateNodeParams((prev) => ({ ...prev, dedupeBy }))
                }
              />
            </div>

            <div>
              <Typography.Text strong className="wf-inspector-label">
                最多保留证据条数（1–{WORKFLOW_UI_HARD_LIMITS.maxEvidence}）
              </Typography.Text>
              <InputNumber
                size="small"
                min={1}
                max={WORKFLOW_UI_HARD_LIMITS.maxEvidence}
                style={{ width: '100%', marginTop: 4 }}
                value={
                  typeof currentNode.params.maxItems === 'number'
                    ? currentNode.params.maxItems
                    : 20
                }
                addonAfter="条"
                onChange={(num) =>
                  updateNodeParams((prev) => ({
                    ...prev,
                    maxItems: num ?? 20,
                  }))
                }
              />
            </div>

            <Space
              align="center"
              style={{ justifyContent: 'space-between', width: '100%' }}
            >
              <Typography.Text strong className="wf-inspector-label">
                仅保留有原文发布时间的条目
              </Typography.Text>
              <Switch
                size="small"
                checked={currentNode.params.requirePublishedAt === true}
                onChange={(checked) =>
                  updateNodeParams((prev) => ({
                    ...prev,
                    requirePublishedAt: checked,
                  }))
                }
              />
            </Space>
          </Space>
        );
      }

      case 'ai.extract': {
        const fieldsMap = normalizeUiExtractFields(currentNode.params.fields);
        const entries = Object.entries(fieldsMap);
        const currentOutputMode = inspectEditableOutputBindings(draft)?.mode;
        const syncDrift = detectExtractOutputSyncDrift(draft);
        const driftParts: string[] = [];
        if (syncDrift?.missingInOutput.length) {
          driftParts.push(
            `新增未输出：${syncDrift.missingInOutput.join('、')}`,
          );
        }
        if (syncDrift?.removedFromExtract.length) {
          driftParts.push(
            `输出存在失效引用：${syncDrift.removedFromExtract.join('、')}`,
          );
        }
        if (syncDrift?.mismatchedFields.length) {
          driftParts.push(
            `属性（类型/枚举/可空/描述）未同步：${syncDrift.mismatchedFields.join('、')}`,
          );
        }
        if (syncDrift?.staleRowsSelectRefs.length) {
          driftParts.push(
            `排序/去重引用已失效：${syncDrift.staleRowsSelectRefs.join('、')}`,
          );
        }

        const commitFieldsMap = (
          nextMap: typeof fieldsMap,
          mergeKey?: string,
        ) => {
          updateNodeParams(
            (prev) => ({
              ...prev,
              fields: serializeUiExtractFields(nextMap),
            }),
            mergeKey,
          );
        };

        const handleAddField = () => {
          const clean = newAiFieldKey.trim();
          if (!FIELD_KEY_PATTERN.test(clean) || clean in fieldsMap) return;
          const parsedEnum =
            newAiFieldType !== 'boolean'
              ? parseEnumValuesForType(newAiFieldEnum, newAiFieldType).values
              : [];
          commitFieldsMap({
            ...fieldsMap,
            [clean]: {
              type: newAiFieldType,
              description: newAiFieldDesc.trim(),
              nullable: newAiFieldNullable,
              ...(parsedEnum.length > 0 ? { enum: parsedEnum } : {}),
            },
          });
          setNewAiFieldKey('');
          setNewAiFieldDesc('');
          setNewAiFieldNullable(false);
          setNewAiFieldEnum([]);
        };

        return (
          <Space direction="vertical" size={12} style={{ width: '100%' }}>
            <div>
              <Typography.Text strong className="wf-inspector-label">
                提取字段声明（供下游输出引用为 row.&lt;字段名&gt;）
              </Typography.Text>
              <div className="wf-ai-fields-list">
                {entries.map(([key, spec]) => (
                  <div key={key} className="wf-ai-field-card">
                    <div className="wf-ai-field-top">
                      <Typography.Text
                        code
                        style={{ flex: 1, minWidth: 0 }}
                        ellipsis={{ tooltip: key }}
                      >
                        {key}
                      </Typography.Text>
                      <Space size={4}>
                        <Select
                          size="small"
                          style={{ width: 82 }}
                          value={spec.type}
                          options={[
                            { value: 'string', label: '文本' },
                            { value: 'number', label: '数值' },
                            { value: 'integer', label: '整数' },
                            { value: 'boolean', label: '布尔' },
                          ]}
                          onChange={(nextType: WorkflowExtractFieldType) => {
                            const nextEnum =
                              nextType !== 'boolean' && spec.enum?.length
                                ? parseEnumValuesForType(spec.enum, nextType)
                                    .values
                                : [];
                            commitFieldsMap({
                              ...fieldsMap,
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
                          checkedChildren="可空"
                          unCheckedChildren="必填"
                          checked={spec.nullable}
                          onChange={(nullable) =>
                            commitFieldsMap({
                              ...fieldsMap,
                              [key]: { ...spec, nullable },
                            })
                          }
                        />
                        <Button
                          size="small"
                          type="text"
                          danger
                          icon={<DeleteOutlined />}
                          disabled={entries.length <= 1}
                          aria-label={`删除提取字段 ${key}`}
                          onClick={() => {
                            const rest = { ...fieldsMap };
                            delete rest[key];
                            commitFieldsMap(rest);
                          }}
                        />
                      </Space>
                    </div>
                    <Input
                      size="small"
                      maxLength={400}
                      placeholder="字段提取描述（如：纳斯达克最新收盘点位，纯数字）"
                      value={spec.description}
                      onChange={(event) =>
                        commitFieldsMap(
                          {
                            ...fieldsMap,
                            [key]: { ...spec, description: event.target.value },
                          },
                          `node:${currentNode.id}:fieldDesc:${key}`,
                        )
                      }
                    />
                    {spec.type !== 'boolean' ? (
                      <Select
                        mode="tags"
                        size="small"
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
                          const parsed = parseEnumValuesForType(
                            rawTokens,
                            spec.type,
                          );
                          commitFieldsMap({
                            ...fieldsMap,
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
                ))}
              </div>

              <div
                className="wf-ai-field-card"
                style={{ marginTop: 8, background: '#ffffff' }}
              >
                <Space.Compact size="small" style={{ width: '100%' }}>
                  <Input
                    placeholder="新字段名，如 NasdaqIndex"
                    value={newAiFieldKey}
                    onChange={(event) => setNewAiFieldKey(event.target.value)}
                    onPressEnter={handleAddField}
                  />
                  <Select
                    style={{ width: 82 }}
                    value={newAiFieldType}
                    options={[
                      { value: 'string', label: '文本' },
                      { value: 'number', label: '数值' },
                      { value: 'integer', label: '整数' },
                      { value: 'boolean', label: '布尔' },
                    ]}
                    onChange={(t) => {
                      setNewAiFieldType(t);
                      if (t === 'boolean') setNewAiFieldEnum([]);
                    }}
                  />
                  <Button
                    type="primary"
                    ghost
                    icon={<PlusOutlined />}
                    disabled={
                      !FIELD_KEY_PATTERN.test(newAiFieldKey.trim()) ||
                      newAiFieldKey.trim() in fieldsMap
                    }
                    onClick={handleAddField}
                  >
                    添加
                  </Button>
                </Space.Compact>
                <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
                  <Input
                    size="small"
                    style={{ flex: 1 }}
                    maxLength={400}
                    placeholder="可选：新字段提取描述（按此口径提取返回）"
                    value={newAiFieldDesc}
                    onChange={(event) => setNewAiFieldDesc(event.target.value)}
                    onPressEnter={handleAddField}
                  />
                  <Switch
                    size="small"
                    checkedChildren="可空"
                    unCheckedChildren="必填"
                    checked={newAiFieldNullable}
                    onChange={setNewAiFieldNullable}
                  />
                </div>
                {newAiFieldType !== 'boolean' ? (
                  <Select
                    mode="tags"
                    size="small"
                    style={{ width: '100%' }}
                    tokenSeparators={[',', '，']}
                    open={false}
                    suffixIcon={null}
                    placeholder={
                      newAiFieldType === 'string'
                        ? '可选：限定枚举值（输入后回车，如 open, closed）'
                        : '可选：限定数值枚举（输入数字后回车，如 1, 2, 3）'
                    }
                    value={newAiFieldEnum}
                    onChange={(rawTokens: string[]) => {
                      const parsed = parseEnumValuesForType(
                        rawTokens,
                        newAiFieldType,
                      );
                      setNewAiFieldEnum(parsed.values.map(String));
                    }}
                  />
                ) : null}
              </div>

              {syncDrift?.hasDrift ? (
                <Alert
                  type="warning"
                  showIcon
                  style={{ marginTop: 8 }}
                  message="提取字段与下游输出尚未同步"
                  description={
                    <Typography.Text style={{ fontSize: 12 }}>
                      {driftParts.join('；')}
                      。请点击下方「同步」按钮一键对齐，避免画布节点连环报红。
                    </Typography.Text>
                  }
                />
              ) : null}

              <Space wrap size={6} style={{ marginTop: 8 }}>
                <Badge dot={Boolean(syncDrift?.hasDrift)}>
                  <Button
                    size="small"
                    type={syncDrift?.hasDrift ? 'primary' : 'default'}
                    icon={<SyncOutlined />}
                    onClick={() =>
                      onApplyDraftAndLayout(
                        syncExtractFieldsToOutput(draft),
                        currentLayout,
                      )
                    }
                  >
                    同步字段至输出终点
                  </Button>
                </Badge>
                <Button
                  size="small"
                  type={
                    currentOutputMode === 'single_object'
                      ? 'primary'
                      : 'default'
                  }
                  ghost={currentOutputMode === 'single_object'}
                  onClick={() =>
                    onApplyDraftAndLayout(
                      syncExtractFieldsToOutput(draft, {
                        targetMode: 'single_object',
                      }),
                      currentLayout,
                    )
                  }
                >
                  同步为单对象平铺输出
                </Button>
              </Space>
            </div>

            <div>
              <Typography.Text strong className="wf-inspector-label">
                AI 提取提示词（instruction）
              </Typography.Text>
              <Input.TextArea
                rows={4}
                size="small"
                style={{ marginTop: 4 }}
                value={
                  typeof currentNode.params.instruction === 'string'
                    ? currentNode.params.instruction
                    : ''
                }
                placeholder="说明筛选标准、中文摘要风格与去重口径…"
                onChange={(event) =>
                  updateNodeParams(
                    (prev) => ({ ...prev, instruction: event.target.value }),
                    `node:${currentNode.id}:instruction`,
                  )
                }
              />
            </div>

            <div>
              <Typography.Text strong className="wf-inspector-label">
                最多提取条数（可选，1–{WORKFLOW_UI_HARD_LIMITS.maxEvidence}）
              </Typography.Text>
              <InputNumber
                size="small"
                min={1}
                max={WORKFLOW_UI_HARD_LIMITS.maxEvidence}
                style={{ width: '100%', marginTop: 4 }}
                placeholder="默认不限制"
                value={
                  typeof currentNode.params.maxRows === 'number'
                    ? currentNode.params.maxRows
                    : undefined
                }
                onChange={(num) =>
                  updateNodeParams((prev) => ({
                    ...prev,
                    ...(num === null
                      ? { maxRows: undefined }
                      : { maxRows: num }),
                  }))
                }
              />
            </div>
          </Space>
        );
      }

      case 'rows.select': {
        return (
          <Space direction="vertical" size={12} style={{ width: '100%' }}>
            <div>
              <Typography.Text strong className="wf-inspector-label">
                排序字段（orderBy）
              </Typography.Text>
              <div style={{ marginTop: 4 }}>
                <WorkflowFieldPicker
                  draft={draft}
                  layout={currentLayout}
                  capabilities={capabilities}
                  targetNodeId={currentNode.id}
                  value={
                    typeof currentNode.params.orderBy === 'string'
                      ? currentNode.params.orderBy
                      : ''
                  }
                  placeholder="选择排序依据字段…"
                  onChange={(nextRef) =>
                    updateNodeParams((prev) => ({
                      ...prev,
                      orderBy: nextRef ?? '',
                    }))
                  }
                />
              </div>
            </div>

            <Space
              align="center"
              style={{ justifyContent: 'space-between', width: '100%' }}
            >
              <Typography.Text strong className="wf-inspector-label">
                倒序排列（最新 / 最高优先）
              </Typography.Text>
              <Switch
                size="small"
                checked={currentNode.params.descending !== false}
                onChange={(descending) =>
                  updateNodeParams((prev) => ({ ...prev, descending }))
                }
              />
            </Space>

            <div>
              <Typography.Text strong className="wf-inspector-label">
                按字段去重（可选，保留第一条）
              </Typography.Text>
              <div style={{ marginTop: 4 }}>
                <WorkflowFieldPicker
                  draft={draft}
                  layout={currentLayout}
                  capabilities={capabilities}
                  targetNodeId={currentNode.id}
                  allowClear
                  value={
                    typeof currentNode.params.distinctBy === 'string'
                      ? currentNode.params.distinctBy
                      : undefined
                  }
                  placeholder="不去重"
                  onChange={(nextRef) =>
                    updateNodeParams((prev) => {
                      const next = { ...prev };
                      if (nextRef) next.distinctBy = nextRef;
                      else delete next.distinctBy;
                      return next;
                    })
                  }
                />
              </div>
            </div>

            <div>
              <Typography.Text strong className="wf-inspector-label">
                最终保留条数（take）
              </Typography.Text>
              <InputNumber
                size="small"
                min={1}
                max={WORKFLOW_UI_HARD_LIMITS.maxEvidence}
                style={{ width: '100%', marginTop: 4 }}
                value={
                  typeof currentNode.params.take === 'number'
                    ? currentNode.params.take
                    : 5
                }
                addonAfter="条"
                onChange={(num) =>
                  updateNodeParams((prev) => ({ ...prev, take: num ?? 5 }))
                }
              />
            </div>
          </Space>
        );
      }

      default:
        return (
          <Space direction="vertical" size={8} style={{ width: '100%' }}>
            {(capability?.uiSchema ?? []).map((desc) => (
              <div key={desc.key}>
                <Typography.Text strong className="wf-inspector-label">
                  {desc.label}
                </Typography.Text>
                <div style={{ marginTop: 4 }}>
                  {renderGenericDescriptorControl(desc)}
                </div>
              </div>
            ))}
          </Space>
        );
    }
  };

  return (
    <div className="wf-inspector-panel">
      <div className="wf-inspector-head">
        <span className="wf-inspector-icon">
          <WorkflowKindIcon kind={node.kind} />
        </span>
        <div className="wf-inspector-identity">
          <h3 className="wf-inspector-name">
            {displayName || capability?.label || node.kind}
          </h3>
          <div className="wf-inspector-submeta">
            <Tag bordered={false}>{node.kind}</Tag>
            <Typography.Text code style={{ fontSize: 11 }}>
              #{node.id}
            </Typography.Text>
          </div>
        </div>
        <Button
          size="small"
          danger
          icon={<DeleteOutlined />}
          aria-label={`删除节点 ${node.id}`}
          onClick={() => onDeleteNode(node.id)}
        >
          删除
        </Button>
      </div>

      {capability?.description ? (
        <Typography.Text type="secondary" className="wf-inspector-description">
          {capability.description}
        </Typography.Text>
      ) : null}

      {capability ? (
        <div className="wf-inspector-ports">
          <span>
            输入：
            {capability.maxInputs === 0
              ? '无（数据源节点）'
              : `${capability.acceptedInputPorts.map((p) => WORKFLOW_PORT_LABELS[p]).join(' / ')}（${capability.minInputs}–${capability.maxInputs} 路）`}
          </span>
          <span>输出：{WORKFLOW_PORT_LABELS[capability.outputPort]}</span>
        </div>
      ) : null}

      {nodeIssues.length > 0 ? (
        <Alert
          type="error"
          showIcon
          icon={<ExclamationCircleOutlined />}
          style={{ marginTop: 10 }}
          message={`${nodeIssues.length} 项待修复问题`}
          description={
            <ul className="wf-inspector-issue-list">
              {nodeIssues.map((issue, idx) => (
                <li key={`${issue.code}-${idx}`}>{issue.message}</li>
              ))}
            </ul>
          }
        />
      ) : null}

      <Divider style={{ margin: '12px 0' }} />

      <div style={{ marginBottom: 12 }}>
        <label htmlFor={displayNameId} className="wf-inspector-label">
          画布显示名称
        </label>
        <Input
          id={displayNameId}
          size="small"
          style={{ marginTop: 4 }}
          maxLength={64}
          placeholder={capability?.label ?? node.kind}
          value={displayName}
          onChange={(event) => updateDisplayName(event.target.value)}
        />
      </div>

      {isUnknownOrLegacy ? (
        <Space direction="vertical" size={8} style={{ width: '100%' }}>
          <Alert
            type="warning"
            showIcon
            icon={<LockOutlined />}
            message="只读旧节点受保护"
            description="该节点为未注册类型或历史版本配置，仅支持原样保留或整节点删除，无法编辑参数。"
          />
          <pre className="wf-inspector-readonly-json">
            {JSON.stringify(node.params, null, 2)}
          </pre>
        </Space>
      ) : (
        renderSpecializedBody(node)
      )}
    </div>
  );
}
