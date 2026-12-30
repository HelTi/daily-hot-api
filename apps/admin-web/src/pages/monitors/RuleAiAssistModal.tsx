import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Alert,
  Button,
  Descriptions,
  Flex,
  Input,
  Modal,
  Space,
  Spin,
  Tag,
  Typography,
} from 'antd';
import { BulbOutlined, RobotOutlined } from '@ant-design/icons';
import type {
  AdminMonitorAiAssistResponse,
  MonitorRuleConfig,
} from '@contracts';
import { assistMonitorRuleDraft, describeAdminError } from '../../api/admin';
import {
  buildMonitorRuleNarrative,
  formatSourcesSummary,
} from './monitorHelpers';

export const MONITOR_AI_ASSIST_EXAMPLES: readonly string[] = [
  '盯财联社、金十和华尔街见闻，只要有央行降准降息或关税政策突发就尽快推邮箱',
  '帮我追踪 AI 大模型重磅发布、开源突破和定价调整，忽略教程和周报',
  '盯重点 X 账号的实质性产品或融资动态，过滤玩梗吐槽和日常互动，每 15 分钟合并发我',
];

interface RuleAiAssistModalProps {
  open: boolean;
  initialPrompt: string;
  autoSubmitToken: number;
  aiConfigured: boolean;
  aiModel?: string;
  hasDirtyDraft: boolean;
  hotTitleMap: Map<string, string>;
  xAccountLabelMap: Map<string, string>;
  onClose: () => void;
  onApply: (config: MonitorRuleConfig) => void;
}

export function RuleAiAssistModal({
  open,
  initialPrompt,
  autoSubmitToken,
  aiConfigured,
  aiModel,
  hasDirtyDraft,
  hotTitleMap,
  xAccountLabelMap,
  onClose,
  onApply,
}: RuleAiAssistModalProps) {
  const [promptText, setPromptText] = useState(initialPrompt);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<AdminMonitorAiAssistResponse | null>(
    null,
  );
  const reqSeqRef = useRef(0);
  const lastAutoTokenRef = useRef(0);

  const runGenerate = useCallback(
    async (rawInput?: string) => {
      const text = (rawInput ?? promptText).trim();
      if (text.length < 4) {
        setError('请至少用 4 个字描述你想监控的内容');
        return;
      }
      if (!aiConfigured) {
        setError(
          '尚未配置 OPENAI_API_KEY，请先前往「配置 → 运行时配置 → 共用模型」完善密钥',
        );
        return;
      }

      const seq = reqSeqRef.current + 1;
      reqSeqRef.current = seq;
      setLoading(true);
      setError(null);
      try {
        const res = await assistMonitorRuleDraft({ prompt: text });
        if (reqSeqRef.current !== seq) return;
        setResult(res);
      } catch (err) {
        if (reqSeqRef.current !== seq) return;
        setError(describeAdminError(err));
      } finally {
        if (reqSeqRef.current === seq) {
          setLoading(false);
        }
      }
    },
    [aiConfigured, promptText],
  );

  useEffect(() => {
    if (!open) return;
    setPromptText(initialPrompt);
    setError(null);
    if (
      autoSubmitToken > 0 &&
      autoSubmitToken !== lastAutoTokenRef.current &&
      initialPrompt.trim().length >= 4
    ) {
      lastAutoTokenRef.current = autoSubmitToken;
      setResult(null);
      void runGenerate(initialPrompt);
    }
  }, [open, initialPrompt, autoSubmitToken, runGenerate]);

  useEffect(() => {
    if (!open) {
      reqSeqRef.current += 1;
      setLoading(false);
    }
  }, [open]);

  const previewNarrative = result
    ? buildMonitorRuleNarrative(result.config, hotTitleMap, xAccountLabelMap)
    : null;
  const previewSourceTags = result
    ? formatSourcesSummary(result.config.sources, hotTitleMap, xAccountLabelMap)
    : [];

  return (
    <Modal
      open={open}
      onCancel={onClose}
      width={720}
      destroyOnHidden={false}
      title={
        <Space size={8}>
          <RobotOutlined style={{ color: '#2563eb' }} />
          <span>AI 一句话生成监控规则草稿</span>
          {aiModel && (
            <Tag color="blue" style={{ margin: 0 }}>
              {aiModel}
            </Tag>
          )}
        </Space>
      }
      footer={
        <Flex justify="space-between" align="center" wrap gap={8}>
          <Typography.Text type="secondary" style={{ fontSize: 12 }}>
            生成的草稿仅填入表单，需你确认保存或试跑后才会生效。
          </Typography.Text>
          <Space>
            <Button onClick={onClose}>取消</Button>
            <Button
              type="primary"
              disabled={!result || loading}
              onClick={() => {
                if (result) onApply(result.config);
              }}
            >
              {hasDirtyDraft ? '覆盖并填入表单' : '填入表单'}
            </Button>
          </Space>
        </Flex>
      }
    >
      <Flex vertical gap={14}>
        <div>
          <Input.TextArea
            rows={3}
            maxLength={1000}
            showCount
            value={promptText}
            placeholder="用一句话描述你想盯什么，例如：帮我盯财联社和金十，只要有央行降准降息或关税突发就推邮箱。"
            onChange={(e) => setPromptText(e.target.value)}
            onKeyDown={(e) => {
              if ((e.metaKey || e.ctrlKey) && e.key === 'Enter' && !loading) {
                e.preventDefault();
                void runGenerate();
              }
            }}
          />
          <Flex
            justify="space-between"
            align="center"
            wrap
            gap={8}
            style={{ marginTop: 10 }}
          >
            <Flex gap={6} wrap align="center" style={{ flex: 1, minWidth: 0 }}>
              <BulbOutlined style={{ color: '#64748b', fontSize: 12 }} />
              {MONITOR_AI_ASSIST_EXAMPLES.map((example, idx) => (
                <Button
                  key={example}
                  size="small"
                  type="dashed"
                  onClick={() => setPromptText(example)}
                >
                  示例 {idx + 1}
                </Button>
              ))}
            </Flex>
            <Button
              type="primary"
              icon={<RobotOutlined />}
              loading={loading}
              onClick={() => void runGenerate()}
            >
              {result ? '重新生成' : '生成草稿'}
            </Button>
          </Flex>
        </div>

        {error && <Alert type="error" showIcon title={error} />}

        {loading && (
          <Flex
            justify="center"
            align="center"
            gap={10}
            style={{
              padding: '28px 16px',
              borderRadius: 8,
              background: '#f8fafc',
              border: '1px solid #e2e8f0',
            }}
          >
            <Spin size="small" />
            <Typography.Text type="secondary">
              正在结合当前实例可用来源、账号与通知渠道生成规则草稿…
            </Typography.Text>
          </Flex>
        )}

        {result && !loading && (
          <Flex vertical gap={12}>
            <Alert
              type="success"
              showIcon
              title={
                <Space size={8} wrap>
                  <span>已生成规则草稿</span>
                  <Tag style={{ margin: 0 }}>{result.usedModel}</Tag>
                </Space>
              }
              description={result.rationale}
            />

            {result.warnings.length > 0 && (
              <Alert
                type="warning"
                showIcon
                title="生成时已自动为你做兼容调整"
                description={
                  <ul style={{ margin: '4px 0 0', paddingLeft: 18 }}>
                    {result.warnings.map((warning) => (
                      <li key={warning}>{warning}</li>
                    ))}
                  </ul>
                }
              />
            )}

            <Descriptions size="small" column={1} bordered>
              <Descriptions.Item label="规则名称">
                <Typography.Text strong>{result.config.name}</Typography.Text>
                {result.config.description && (
                  <Typography.Text
                    type="secondary"
                    style={{ display: 'block', fontSize: 12 }}
                  >
                    {result.config.description}
                  </Typography.Text>
                )}
              </Descriptions.Item>
              <Descriptions.Item label="监控来源">
                <Flex gap={6} wrap>
                  {previewSourceTags.map((tag) => (
                    <Tag key={tag} color="geekblue" style={{ margin: 0 }}>
                      {tag}
                    </Tag>
                  ))}
                </Flex>
              </Descriptions.Item>
              <Descriptions.Item label="初筛关键词">
                <Flex vertical gap={4}>
                  <Flex gap={4} wrap align="center">
                    <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                      包含：
                    </Typography.Text>
                    {result.config.filter.includeKeywords.length > 0 ? (
                      result.config.filter.includeKeywords.map((kw) => (
                        <Tag key={kw} color="blue" style={{ margin: 0 }}>
                          {kw}
                        </Tag>
                      ))
                    ) : (
                      <Typography.Text
                        type="secondary"
                        style={{ fontSize: 12 }}
                      >
                        不限（全量送 AI）
                      </Typography.Text>
                    )}
                  </Flex>
                  {result.config.filter.excludeKeywords.length > 0 && (
                    <Flex gap={4} wrap align="center">
                      <Typography.Text
                        type="secondary"
                        style={{ fontSize: 12 }}
                      >
                        排除：
                      </Typography.Text>
                      {result.config.filter.excludeKeywords.map((kw) => (
                        <Tag key={kw} style={{ margin: 0 }}>
                          {kw}
                        </Tag>
                      ))}
                    </Flex>
                  )}
                </Flex>
              </Descriptions.Item>
              <Descriptions.Item label="AI 触发条件">
                <Typography.Paragraph
                  style={{ marginBottom: 0, whiteSpace: 'pre-wrap' }}
                >
                  {result.config.ai.condition}
                </Typography.Paragraph>
              </Descriptions.Item>
              <Descriptions.Item label="联网与推送">
                <Flex vertical gap={2}>
                  <Typography.Text style={{ fontSize: 13 }}>
                    {previewNarrative?.searchText}
                  </Typography.Text>
                  <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                    {previewNarrative?.deliveryText}
                  </Typography.Text>
                </Flex>
              </Descriptions.Item>
            </Descriptions>
          </Flex>
        )}
      </Flex>
    </Modal>
  );
}
