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
  Tag,
  Typography,
} from 'antd';
import type {
  AdminWorkflowCapabilitiesResponse,
  WorkflowEmptyPolicy,
  WorkflowIncompletePolicy,
  WorkflowNodeSpec,
  WorkflowSpecV1,
  WorkflowWindowBasis,
} from '@contracts';
import { compileWorkflowDraft, describeAdminError } from '../../../api/admin';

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

function nodeKindLabel(kind: string): string {
  const map: Record<string, string> = {
    'official.read': '官方页面抓取',
    'hot.list': '站内实时热榜',
    'history.read': '站内热榜历史',
    'web.search': '网络搜索',
    'evidence.select': '证据筛选去重',
    'ai.extract': 'AI 结构化抽取',
    'rows.select': '结构化行筛选',
  };
  return map[kind] ?? kind;
}

export function WorkflowSpecEditor({
  workflowId,
  baseRevision,
  spec,
  capabilities,
  disabled,
  onChange,
}: {
  workflowId: string;
  baseRevision: number;
  spec: WorkflowSpecV1;
  capabilities: AdminWorkflowCapabilitiesResponse | null;
  disabled?: boolean;
  onChange: (next: WorkflowSpecV1) => void;
}) {
  const [instruction, setInstruction] = useState('');
  const [sampleJsonText, setSampleJsonText] = useState('');
  const [compiling, setCompiling] = useState(false);
  const [compileError, setCompileError] = useState<string | null>(null);
  const [compileResult, setCompileResult] = useState<{
    summary: string;
    issues: Array<{ path: string; message: string }>;
  } | null>(null);
  const [rawJsonText, setRawJsonText] = useState<string | null>(null);
  const [rawJsonError, setRawJsonError] = useState<string | null>(null);

  const policyOptions = useMemo(
    () =>
      (capabilities?.officialPolicies ?? []).map((item) => ({
        value: item.policy,
        label: `${item.policy}（${item.prefixes.length} 条白名单前缀）`,
      })),
    [capabilities],
  );
  const hotSourceOptions = useMemo(
    () =>
      (capabilities?.hotSources ?? []).map((source) => ({
        value: source,
        label: source,
      })),
    [capabilities],
  );

  const updateNodeParams = (nodeId: string, patch: Record<string, unknown>) => {
    const nodes = spec.nodes.map((node) =>
      node.id === nodeId
        ? { ...node, params: { ...node.params, ...patch } }
        : node,
    );
    onChange({ ...spec, nodes });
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
          setCompileError('示例 JSON 格式不合法，请检查后再试');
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
        onChange(res.spec);
      }
      setCompileResult({
        summary: res.summary,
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
    try {
      const parsed = JSON.parse(rawJsonText) as WorkflowSpecV1;
      onChange(parsed);
      setRawJsonError(null);
      setRawJsonText(null);
    } catch (error) {
      setRawJsonError(
        error instanceof Error
          ? `JSON 解析失败：${error.message}`
          : 'JSON 无效',
      );
    }
  };

  const windowMode =
    spec.window.mode === 'previous_slot' ? 'previous_slot' : 'fixed';

  return (
    <Flex vertical gap={16}>
      <Card
        size="small"
        title="自然语言辅助生成草稿（可选）"
        extra={
          <Tag color="blue">
            生成结果仅填入本地编辑态，需审阅并点击保存才生效
          </Tag>
        }
      >
        <Flex vertical gap={10}>
          <Input.TextArea
            rows={2}
            disabled={disabled || compiling}
            value={instruction}
            onChange={(e) => setInstruction(e.target.value)}
            placeholder="例如：每天抓取官方更新日志并按工具名分组，每组最多 5 条，输出中文要点摘要和来源链接"
          />
          <Input.TextArea
            rows={2}
            disabled={disabled || compiling}
            value={sampleJsonText}
            onChange={(e) => setSampleJsonText(e.target.value)}
            placeholder="可选：粘贴期望输出 JSON 示例（留空由系统推导）"
          />
          <Flex gap={8} align="center">
            <Button
              loading={compiling}
              disabled={disabled || !instruction.trim()}
              onClick={() => void handleCompile()}
            >
              编译生成草稿
            </Button>
          </Flex>
          {compileError && (
            <Alert type="error" showIcon message={compileError} />
          )}
          {compileResult && (
            <Alert
              type={compileResult.issues.length > 0 ? 'warning' : 'info'}
              showIcon
              message={
                compileResult.issues.length > 0
                  ? '编译完成，但存在需要修正的校验问题'
                  : '已将编译结果填入下方草稿表单（尚未保存）'
              }
              description={
                <Flex vertical gap={4}>
                  {compileResult.summary && <div>{compileResult.summary}</div>}
                  {compileResult.issues.length > 0 && (
                    <div>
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
      </Card>

      <Card size="small" title="时间窗口与出刊策略">
        <Flex gap={16} wrap>
          <Flex vertical gap={6} style={{ minWidth: 180 }}>
            <Typography.Text strong>窗口模式</Typography.Text>
            <Select
              disabled={disabled}
              value={windowMode}
              options={[
                { value: 'fixed', label: '固定回看小时数' },
                { value: 'previous_slot', label: '自上一计划槽位起' },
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
              <Flex vertical gap={6} style={{ minWidth: 140 }}>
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
              <Flex vertical gap={6} style={{ minWidth: 140 }}>
                <Typography.Text strong>最长回看上限（小时）</Typography.Text>
                <InputNumber
                  disabled={disabled}
                  min={1}
                  max={720}
                  value={spec.window.maxHours}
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
            <Flex vertical gap={6} style={{ minWidth: 140 }}>
              <Typography.Text strong>回看小时数</Typography.Text>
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

          <Flex vertical gap={6} style={{ minWidth: 180 }}>
            <Typography.Text strong>窗口时间基准</Typography.Text>
            <Select<WorkflowWindowBasis>
              disabled={disabled}
              value={spec.window.basis}
              options={[
                { value: 'publishedAt', label: '内容发布时间（publishedAt）' },
                {
                  value: 'observedAt',
                  label: '系统首次收录时间（observedAt）',
                },
              ]}
              onChange={(basis) =>
                onChange({ ...spec, window: { ...spec.window, basis } })
              }
            />
          </Flex>

          <Flex vertical gap={6} style={{ minWidth: 190 }}>
            <Typography.Text strong>0 条新内容时</Typography.Text>
            <Select<WorkflowEmptyPolicy>
              disabled={disabled}
              value={spec.coverage.onEmpty}
              options={[
                {
                  value: 'retain_previous',
                  label: '不新出刊，沿用上期（retain_previous）',
                },
                { value: 'publish', label: '发布空期（publish）' },
              ]}
              onChange={(onEmpty) =>
                onChange({ ...spec, coverage: { ...spec.coverage, onEmpty } })
              }
            />
          </Flex>

          <Flex vertical gap={6} style={{ minWidth: 190 }}>
            <Typography.Text strong>部分来源失败时</Typography.Text>
            <Select<WorkflowIncompletePolicy>
              disabled={disabled}
              value={spec.coverage.onIncomplete}
              options={[
                {
                  value: 'publish_verified',
                  label: '发布部分覆盖期次（publish_verified）',
                },
                {
                  value: 'retain_previous',
                  label: '判失败并沿用上期（retain_previous）',
                },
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
      </Card>

      <Card size="small" title={`流程节点配置（${spec.nodes.length} 个节点）`}>
        <Flex vertical gap={12}>
          {spec.nodes.map((node: WorkflowNodeSpec) => (
            <Card
              key={node.id}
              type="inner"
              size="small"
              title={
                <Space>
                  <Typography.Text strong>{node.id}</Typography.Text>
                  <Tag>{nodeKindLabel(node.kind)}</Tag>
                  {node.inputs.length > 0 && (
                    <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                      依赖：{node.inputs.join(', ')}
                    </Typography.Text>
                  )}
                </Space>
              }
            >
              {node.kind === 'official.read' && (
                <Flex gap={12} wrap>
                  <Flex vertical gap={4} style={{ flex: 1, minWidth: 240 }}>
                    <Typography.Text strong>
                      白名单策略（sourcePolicy）
                    </Typography.Text>
                    <Select
                      disabled={disabled}
                      value={asString(node.params.sourcePolicy)}
                      options={policyOptions}
                      onChange={(sourcePolicy) =>
                        updateNodeParams(node.id, { sourcePolicy })
                      }
                      placeholder="选择 WORKFLOWS_OFFICIAL_SOURCES 中配置的白名单策略"
                    />
                  </Flex>
                  <Flex vertical gap={4} style={{ width: 160 }}>
                    <Typography.Text strong>最大核验条数</Typography.Text>
                    <InputNumber
                      disabled={disabled}
                      min={1}
                      max={16}
                      value={Number(node.params.maxCandidates ?? 8)}
                      onChange={(val) => {
                        if (typeof val === 'number') {
                          updateNodeParams(node.id, { maxCandidates: val });
                        }
                      }}
                    />
                  </Flex>
                </Flex>
              )}

              {(node.kind === 'hot.list' || node.kind === 'history.read') && (
                <Flex gap={12} wrap>
                  <Flex vertical gap={4} style={{ flex: 1, minWidth: 240 }}>
                    <Typography.Text strong>站内热榜来源</Typography.Text>
                    <Select
                      mode="multiple"
                      disabled={disabled}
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
                  <Flex vertical gap={4} style={{ width: 160 }}>
                    <Typography.Text strong>每源最大条数</Typography.Text>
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
                </Flex>
              )}

              {node.kind === 'web.search' && (
                <Flex vertical gap={10}>
                  <Flex vertical gap={4}>
                    <Typography.Text strong>
                      搜索关键词（每行一条）
                    </Typography.Text>
                    <Input.TextArea
                      rows={2}
                      disabled={disabled}
                      value={arrayToLines(node.params.queries)}
                      onChange={(e) =>
                        updateNodeParams(node.id, {
                          queries: linesToArray(e.target.value),
                        })
                      }
                    />
                  </Flex>
                  <Flex gap={12} wrap>
                    <Flex vertical gap={4} style={{ minWidth: 220 }}>
                      <Typography.Text strong>搜索提供方</Typography.Text>
                      <Select
                        mode="multiple"
                        disabled={disabled}
                        value={
                          Array.isArray(node.params.providers)
                            ? node.params.providers.map(String)
                            : ['tavily']
                        }
                        options={[
                          { value: 'tavily', label: 'Tavily' },
                          { value: 'deepseek', label: 'DeepSeek Search' },
                        ]}
                        onChange={(providers) => {
                          if (providers.length > 0) {
                            updateNodeParams(node.id, { providers });
                          }
                        }}
                      />
                    </Flex>
                    <Flex vertical gap={4} style={{ width: 140 }}>
                      <Typography.Text strong>每查询结果数</Typography.Text>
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
                  </Flex>
                </Flex>
              )}

              {node.kind === 'ai.extract' && (
                <Flex vertical gap={8}>
                  <Typography.Text strong>抽取指令（中文描述）</Typography.Text>
                  <Input.TextArea
                    rows={3}
                    disabled={disabled}
                    value={asString(node.params.instruction)}
                    onChange={(e) =>
                      updateNodeParams(node.id, { instruction: e.target.value })
                    }
                  />
                </Flex>
              )}

              {node.kind !== 'official.read' &&
                node.kind !== 'hot.list' &&
                node.kind !== 'history.read' &&
                node.kind !== 'web.search' &&
                node.kind !== 'ai.extract' && (
                  <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                    当前参数：{JSON.stringify(node.params)}（可在下方高级 JSON
                    检查器中精细调整）
                  </Typography.Text>
                )}
            </Card>
          ))}
        </Flex>
      </Card>

      <Card size="small" title="单次运行预算上限">
        <Flex gap={12} wrap>
          <Flex vertical gap={4}>
            <Typography.Text strong>搜索次数</Typography.Text>
            <InputNumber
              disabled={disabled}
              min={0}
              max={100}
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
            <Typography.Text strong>网页阅读次数</Typography.Text>
            <InputNumber
              disabled={disabled}
              min={0}
              max={100}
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
            <Typography.Text strong>模型调用次数</Typography.Text>
            <InputNumber
              disabled={disabled}
              min={1}
              max={20}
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
            <Typography.Text strong>最大证据条数</Typography.Text>
            <InputNumber
              disabled={disabled}
              min={1}
              max={200}
              value={spec.limits.maxEvidence ?? 50}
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

      <Collapse
        items={[
          {
            key: 'advanced-json',
            label: '高级：完整 DAG 与 Output JSON Schema 检查器',
            children: (
              <Flex vertical gap={10}>
                <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                  可直接编辑完整 WorkflowSpecV1 JSON（包含
                  nodes、output.schema、output.shape 与
                  output.readerView），点击「应用 JSON 到表单」写入本地草稿。
                </Typography.Text>
                <Input.TextArea
                  rows={14}
                  disabled={disabled}
                  style={{ fontFamily: 'monospace', fontSize: 12 }}
                  value={rawJsonText ?? JSON.stringify(spec, null, 2)}
                  onChange={(e) => {
                    setRawJsonText(e.target.value);
                    setRawJsonError(null);
                  }}
                />
                {rawJsonError && (
                  <Alert type="error" showIcon message={rawJsonError} />
                )}
                <Flex gap={8}>
                  <Button
                    disabled={disabled || rawJsonText === null}
                    onClick={applyRawJson}
                  >
                    应用 JSON 到表单
                  </Button>
                  <Button
                    disabled={rawJsonText === null}
                    onClick={() => {
                      setRawJsonText(null);
                      setRawJsonError(null);
                    }}
                  >
                    放弃 JSON 编辑
                  </Button>
                </Flex>
              </Flex>
            ),
          },
        ]}
      />
    </Flex>
  );
}
