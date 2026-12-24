import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { ThunderboltOutlined } from '@ant-design/icons';
import {
  Alert,
  Button,
  Checkbox,
  Input,
  Modal,
  Space,
  Tag,
  Typography,
} from 'antd';
import type {
  AdminWorkflowAssistNodeKind,
  AdminWorkflowAssistNodeResponse,
  WorkflowExtractFieldType,
} from '@contracts';
import { assistWorkflowNode, describeAdminError } from '../../../../api/admin';
import {
  type NormalizedUiExtractField,
  countUiExtractFields,
  normalizeUiExtractFields,
} from '../../utils/workflowFieldResolver';

const EXTRACT_TYPE_LABELS: Record<WorkflowExtractFieldType, string> = {
  string: '文本',
  number: '数值',
  integer: '整数',
  boolean: '布尔',
  object: '对象',
};

const TIME_RANGE_LABELS: Record<string, string> = {
  auto: '跟随流程时间窗口（自动）',
  day: '最近 1 天（day）',
  week: '最近 1 周（week）',
  month: '最近 1 月（month）',
  year: '最近 1 年（year）',
  none: '不限时间（none）',
};

const EXTRACT_QUICK_PROMPTS = [
  '字段返回：上证指数、深证成指、创业板指、科创50',
  '给当前每个对象补充成交额（amount）字段，涨跌幅设为可空',
  '优化提取说明，强调优先取最新有效交易日数据、避免使用过期旧闻',
];

const SEARCH_QUICK_PROMPTS = [
  '每天收盘后检索上证指数、深证成指、创业板指、科创50的最新收盘点位与涨跌幅',
  '将当前关键词拆分为更聚焦的多条查询词，并补充动态日期变量',
];

function renderExtractFieldsPreview(
  fields: Record<string, NormalizedUiExtractField>,
  depth = 0,
): ReactNode[] {
  const rows: ReactNode[] = [];
  for (const [key, spec] of Object.entries(fields)) {
    rows.push(
      <div
        key={`${depth}-${key}`}
        className="wf-sample-preview-row"
        style={{ paddingLeft: depth * 16, flexWrap: 'wrap' }}
      >
        <Typography.Text code style={{ fontSize: 12 }}>
          {key}
        </Typography.Text>
        <Tag
          color={spec.type === 'object' ? 'geekblue' : 'default'}
          style={{ marginInlineEnd: 0, fontSize: 11 }}
        >
          {EXTRACT_TYPE_LABELS[spec.type]}
          {spec.nullable ? ' · 可空' : ''}
        </Tag>
        {spec.enum && spec.enum.length > 0 ? (
          <Tag color="purple" style={{ marginInlineEnd: 0, fontSize: 11 }}>
            枚举: {spec.enum.join(' / ')}
          </Tag>
        ) : null}
        {spec.description ? (
          <Typography.Text type="secondary" style={{ fontSize: 11 }}>
            {spec.description}
          </Typography.Text>
        ) : null}
      </div>,
    );
    if (spec.type === 'object' && spec.properties) {
      rows.push(...renderExtractFieldsPreview(spec.properties, depth + 1));
    }
  }
  return rows;
}

export interface WorkflowNodeAiAssistModalProps {
  open: boolean;
  workflowId: string;
  nodeKind: AdminWorkflowAssistNodeKind;
  currentParams: Record<string, unknown>;
  context?: {
    upstreamQueries?: string[];
    outputMode?: 'list' | 'single_object';
    maxSearchCalls?: number;
  };
  /** 仅 ai.extract 支持一键同步到输出终点。 */
  allowSyncToOutput?: boolean;
  onClose: () => void;
  onApply: (
    nextParams: Record<string, unknown>,
    options?: { syncToOutput?: boolean },
  ) => void;
}

export function WorkflowNodeAiAssistModal({
  open,
  workflowId,
  nodeKind,
  currentParams,
  context,
  allowSyncToOutput = true,
  onClose,
  onApply,
}: WorkflowNodeAiAssistModalProps) {
  const [prompt, setPrompt] = useState('');
  const [targetFields, setTargetFields] = useState(true);
  const [targetInstruction, setTargetInstruction] = useState(true);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<AdminWorkflowAssistNodeResponse | null>(
    null,
  );
  const [appliedTargets, setAppliedTargets] = useState<{
    fields: boolean;
    instruction: boolean;
  }>({ fields: true, instruction: true });

  useEffect(() => {
    if (!open) return;
    setError(null);
    setResult(null);
    setTargetFields(true);
    setTargetInstruction(true);
  }, [open, nodeKind]);

  const isExtract = nodeKind === 'ai.extract';
  const hasSelectedTarget = !isExtract || targetFields || targetInstruction;
  const canGenerate = !loading && Boolean(prompt.trim()) && hasSelectedTarget;

  const previewFields = useMemo(() => {
    if (!isExtract || !result?.params?.fields) return null;
    return normalizeUiExtractFields(result.params.fields);
  }, [isExtract, result]);

  const previewFieldCount = useMemo(
    () => (previewFields ? countUiExtractFields(previewFields) : 0),
    [previewFields],
  );

  const previewInstruction =
    isExtract && typeof result?.params?.instruction === 'string'
      ? result.params.instruction
      : null;

  const previewQueries = useMemo(() => {
    if (isExtract || !Array.isArray(result?.params?.queries)) return [];
    return result.params.queries.filter(
      (item): item is string => typeof item === 'string',
    );
  }, [isExtract, result]);

  const previewTimeRange =
    !isExtract && typeof result?.params?.timeRange === 'string'
      ? result.params.timeRange
      : undefined;

  const handleGenerate = async () => {
    if (!canGenerate) return;
    setLoading(true);
    setError(null);
    try {
      const res = await assistWorkflowNode(workflowId, {
        nodeKind,
        prompt: prompt.trim(),
        currentParams,
        ...(isExtract
          ? {
              targets: {
                fields: targetFields,
                instruction: targetInstruction,
              },
            }
          : {}),
        ...(context ? { context } : {}),
      });
      setAppliedTargets({
        fields: targetFields,
        instruction: targetInstruction,
      });
      setResult(res);
    } catch (err) {
      setError(describeAdminError(err));
    } finally {
      setLoading(false);
    }
  };

  const handleApplyResult = (syncToOutput: boolean) => {
    if (!result?.params) return;
    onApply(result.params, { syncToOutput });
    setPrompt('');
    setResult(null);
    onClose();
  };

  const quickPrompts = isExtract ? EXTRACT_QUICK_PROMPTS : SEARCH_QUICK_PROMPTS;

  return (
    <Modal
      title={
        <Space size={6}>
          <ThunderboltOutlined style={{ color: '#2563eb' }} />
          <span>
            {isExtract
              ? 'AI 生成 / 修饰提取字段与说明'
              : 'AI 生成 / 修饰搜索关键词与时效'}
          </span>
        </Space>
      }
      open={open}
      width={660}
      onCancel={onClose}
      footer={
        <Space wrap>
          <Button onClick={onClose}>取消</Button>
          {result?.params ? (
            isExtract ? (
              <>
                <Button
                  type={
                    allowSyncToOutput && appliedTargets.fields
                      ? 'default'
                      : 'primary'
                  }
                  onClick={() => handleApplyResult(false)}
                >
                  仅应用到本节点
                </Button>
                {allowSyncToOutput && appliedTargets.fields ? (
                  <Button
                    type="primary"
                    onClick={() => handleApplyResult(true)}
                  >
                    应用并同步至输出终点
                  </Button>
                ) : null}
              </>
            ) : (
              <Button type="primary" onClick={() => handleApplyResult(false)}>
                应用到搜索节点
              </Button>
            )
          ) : null}
        </Space>
      }
    >
      <Space direction="vertical" size={12} style={{ width: '100%' }}>
        <Typography.Text type="secondary" style={{ fontSize: 12 }}>
          {isExtract
            ? '用一句话描述想要提取的字段结构或修改需求（支持多层嵌套对象与增量微调）；系统会先展示预览，确认后才会写入节点，不影响画布拓扑。'
            : '用一句话描述需要检索的主题或行情指标，AI 将拆分聚焦的搜索关键词并自动搭配日期变量与时效范围（不改动搜索引擎与白名单补搜配置）。'}
        </Typography.Text>

        <div>
          <Input.TextArea
            rows={4}
            maxLength={2000}
            showCount
            value={prompt}
            onChange={(event) => setPrompt(event.target.value)}
            placeholder={
              isExtract
                ? '例如：字段返回：上证指数、深证成指、创业板指、科创50（或：给现有每个指数增加成交额字段，涨跌幅设为可空）'
                : '例如：每天收盘后检索上证指数、深证成指、创业板指、科创50的最新收盘点位、涨跌额和涨跌幅'
            }
          />
          <Space wrap size={4} style={{ marginTop: 8 }}>
            <Typography.Text type="secondary" style={{ fontSize: 11 }}>
              快捷示例：
            </Typography.Text>
            {quickPrompts.map((sample) => (
              <Button
                key={sample}
                size="small"
                type="dashed"
                style={{ fontSize: 11, height: 'auto', padding: '2px 8px' }}
                onClick={() => setPrompt(sample)}
              >
                {sample}
              </Button>
            ))}
          </Space>
        </div>

        {isExtract ? (
          <div>
            <Space wrap size={16}>
              <Checkbox
                checked={targetFields}
                onChange={(event) => setTargetFields(event.target.checked)}
              >
                生成 / 优化提取字段声明（fields）
              </Checkbox>
              <Checkbox
                checked={targetInstruction}
                onChange={(event) => setTargetInstruction(event.target.checked)}
              >
                同步优化 AI 提取提示词（instruction）
              </Checkbox>
            </Space>
            {!hasSelectedTarget ? (
              <Typography.Text
                type="danger"
                style={{ display: 'block', fontSize: 11, marginTop: 4 }}
              >
                请至少勾选一项需要修饰的内容
              </Typography.Text>
            ) : null}
          </div>
        ) : null}

        <div>
          <Button
            type="primary"
            ghost
            icon={<ThunderboltOutlined />}
            loading={loading}
            disabled={!canGenerate}
            onClick={() => void handleGenerate()}
          >
            {result ? '重新生成预览' : '开始生成预览'}
          </Button>
        </div>

        {error ? <Alert type="error" showIcon message={error} /> : null}

        {result ? (
          <div className="wf-sample-preview-box">
            <Alert
              type={result.params ? 'success' : 'warning'}
              showIcon
              style={{ marginBottom: 10 }}
              message={result.summary}
              description={
                result.issues.length > 0 ? (
                  <ul style={{ margin: '4px 0 0', paddingLeft: 18 }}>
                    {result.issues.map((issue, idx) => (
                      <li key={`${issue.code}-${idx}`} style={{ fontSize: 12 }}>
                        <code>{issue.path}</code>：{issue.message}
                      </li>
                    ))}
                  </ul>
                ) : result.model ? (
                  <Typography.Text type="secondary" style={{ fontSize: 11 }}>
                    模型：{result.model}
                    {result.promptTokens || result.completionTokens
                      ? ` · Token：${result.promptTokens ?? 0} / ${result.completionTokens ?? 0}`
                      : ''}
                  </Typography.Text>
                ) : undefined
              }
            />

            {isExtract && result.params ? (
              <Space direction="vertical" size={10} style={{ width: '100%' }}>
                {appliedTargets.fields && previewFields ? (
                  <div>
                    <Typography.Text
                      strong
                      style={{
                        fontSize: 12,
                        display: 'block',
                        marginBottom: 6,
                      }}
                    >
                      建议提取字段树（共 {previewFieldCount} 个字段）
                    </Typography.Text>
                    <div className="wf-sample-preview-tree">
                      {renderExtractFieldsPreview(previewFields)}
                    </div>
                  </div>
                ) : null}

                {appliedTargets.instruction && previewInstruction ? (
                  <div>
                    <Typography.Text
                      strong
                      style={{
                        fontSize: 12,
                        display: 'block',
                        marginBottom: 4,
                      }}
                    >
                      建议 AI 提取提示词（instruction）
                    </Typography.Text>
                    <div className="wf-ai-assist-preview-instruction">
                      {previewInstruction}
                    </div>
                  </div>
                ) : null}
              </Space>
            ) : null}

            {!isExtract && result.params ? (
              <Space direction="vertical" size={8} style={{ width: '100%' }}>
                <div>
                  <Typography.Text
                    strong
                    style={{
                      fontSize: 12,
                      display: 'block',
                      marginBottom: 6,
                    }}
                  >
                    建议搜索关键词（共 {previewQueries.length} 条）
                  </Typography.Text>
                  <Space
                    direction="vertical"
                    size={4}
                    style={{ width: '100%' }}
                  >
                    {previewQueries.map((query, idx) => (
                      <div key={idx} className="wf-ai-assist-query-item">
                        <Tag style={{ marginInlineEnd: 0 }}>{idx + 1}</Tag>
                        <span>{query}</span>
                      </div>
                    ))}
                  </Space>
                </div>
                {previewTimeRange ? (
                  <Space size={6}>
                    <Typography.Text strong style={{ fontSize: 12 }}>
                      建议搜索时效：
                    </Typography.Text>
                    <Tag color="blue">
                      {TIME_RANGE_LABELS[previewTimeRange] ?? previewTimeRange}
                    </Tag>
                  </Space>
                ) : null}
              </Space>
            ) : null}
          </div>
        ) : null}
      </Space>
    </Modal>
  );
}
