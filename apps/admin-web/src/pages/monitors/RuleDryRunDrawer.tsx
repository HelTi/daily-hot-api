import { useMemo, useState } from 'react';
import {
  Alert,
  Button,
  Card,
  Checkbox,
  Collapse,
  Drawer,
  Empty,
  Flex,
  InputNumber,
  Segmented,
  Space,
  Tag,
  Tooltip,
  Typography,
} from 'antd';
import { ExperimentOutlined } from '@ant-design/icons';
import type { AdminMonitorDryRunResponse } from '@contracts';
import { MONITOR_CONFIDENCE_LABELS } from './monitorHelpers';

type DryRunFilter = 'all' | 'matched' | 'unmatched';

interface RuleDryRunDrawerProps {
  open: boolean;
  onClose: () => void;
  conditionText: string;
  sampleLimit: number;
  onSampleLimitChange: (limit: number) => void;
  includeWebSearch: boolean;
  onIncludeWebSearchChange: (checked: boolean) => void;
  running: boolean;
  result: AdminMonitorDryRunResponse | null;
  onRun: () => void;
}

export function RuleDryRunDrawer({
  open,
  onClose,
  conditionText,
  sampleLimit,
  onSampleLimitChange,
  includeWebSearch,
  onIncludeWebSearchChange,
  running,
  result,
  onRun,
}: RuleDryRunDrawerProps) {
  const [filter, setFilter] = useState<DryRunFilter>('all');

  const filteredItems = useMemo(() => {
    if (!result) return [];
    if (filter === 'matched') {
      return result.items.filter(
        (row) => row.prefilterPassed && row.evaluation?.matched,
      );
    }
    if (filter === 'unmatched') {
      return result.items.filter(
        (row) => !row.prefilterPassed || !row.evaluation?.matched,
      );
    }
    return result.items;
  }, [result, filter]);

  const unmatchedCount = result ? result.sampleCount - result.matchedCount : 0;

  return (
    <Drawer
      title="历史数据试跑（只读）"
      open={open}
      size="large"
      onClose={onClose}
      destroyOnHidden={false}
    >
      <Flex vertical gap={16}>
        <Alert
          type="info"
          showIcon
          title="拉取库内真实历史帖子 / 热榜验证当前草稿，不会落库、也不会发送通知。"
          description={
            conditionText.trim() ? (
              <Tooltip title={conditionText}>
                <Typography.Text
                  type="secondary"
                  ellipsis
                  style={{ display: 'block', fontSize: 12 }}
                >
                  当前判定条件：{conditionText}
                </Typography.Text>
              </Tooltip>
            ) : (
              <Typography.Text type="warning" style={{ fontSize: 12 }}>
                尚未填写 AI 触发条件，关掉抽屉补全后再试跑。
              </Typography.Text>
            )
          }
        />

        <Flex justify="space-between" align="center" wrap gap={12}>
          <Space wrap size={12}>
            <Space size={6}>
              <Typography.Text type="secondary" style={{ fontSize: 13 }}>
                样本数
              </Typography.Text>
              <InputNumber
                size="small"
                min={1}
                max={30}
                value={sampleLimit}
                onChange={(val) => onSampleLimitChange(Number(val ?? 20))}
                style={{ width: 68 }}
              />
            </Space>
            <Checkbox
              checked={includeWebSearch}
              onChange={(e) => onIncludeWebSearchChange(e.target.checked)}
            >
              试跑联网背景 & 预览邮件
            </Checkbox>
          </Space>
          <Button
            type="primary"
            icon={<ExperimentOutlined />}
            loading={running}
            onClick={onRun}
          >
            {result ? '重新试跑' : '开始试跑'}
          </Button>
        </Flex>

        {!result ? (
          <Card size="small">
            <Empty
              description={
                running
                  ? '正在抽样执行粗筛与 AI 判定，请稍候…'
                  : '点击「开始试跑」，验证触发条件是否精准并预览邮件效果'
              }
            />
          </Card>
        ) : (
          <Flex vertical gap={12}>
            <Flex justify="space-between" align="center" wrap gap={8}>
              <Flex gap={6} wrap>
                <Tag style={{ margin: 0 }}>样本：{result.sampleCount} 条</Tag>
                <Tag color="blue" style={{ margin: 0 }}>
                  粗筛通过：{result.prefilterPassedCount} 条
                </Tag>
                <Tag color="green" style={{ margin: 0 }}>
                  命中：{result.matchedCount} 条
                </Tag>
                {result.usedModel && (
                  <Tag style={{ margin: 0 }}>模型：{result.usedModel}</Tag>
                )}
              </Flex>
              <Segmented
                size="small"
                value={filter}
                onChange={(val) => setFilter(val as DryRunFilter)}
                options={[
                  { label: `全部 (${result.sampleCount})`, value: 'all' },
                  { label: `命中 (${result.matchedCount})`, value: 'matched' },
                  {
                    label: `未命中/跳过 (${unmatchedCount})`,
                    value: 'unmatched',
                  },
                ]}
              />
            </Flex>

            {result.warnings.map((w) => (
              <Alert key={w} type="warning" showIcon title={w} />
            ))}

            {result.emailPreviewHtml && (
              <Collapse
                size="small"
                defaultActiveKey={['preview']}
                items={[
                  {
                    key: 'preview',
                    label: `邮件效果预览：${result.emailPreviewSubject ?? ''}`,
                    children: (
                      <iframe
                        title="monitor-dry-run-email-preview"
                        sandbox=""
                        srcDoc={result.emailPreviewHtml}
                        style={{
                          width: '100%',
                          height: 440,
                          border: '1px solid #f0f0f0',
                          borderRadius: 6,
                          background: '#fff',
                        }}
                      />
                    ),
                  },
                ]}
              />
            )}

            {filteredItems.length === 0 ? (
              <Card size="small">
                <Empty description="当前筛选下无条目" />
              </Card>
            ) : (
              <Flex vertical gap={8}>
                {filteredItems.map((row) => (
                  <Card
                    key={`${row.item.sourceType}:${row.item.itemId}`}
                    size="small"
                  >
                    <Flex vertical gap={4}>
                      <Flex gap={6} wrap align="center">
                        <Tag style={{ margin: 0 }}>
                          {row.item.sourceType === 'x_post'
                            ? 'X 帖子'
                            : '热榜/快讯'}
                        </Tag>
                        <Typography.Text strong>
                          {row.item.sourceLabel}
                        </Typography.Text>
                        {!row.prefilterPassed ? (
                          <Tag style={{ margin: 0 }}>
                            粗筛跳过：{row.prefilterSkipReason}
                          </Tag>
                        ) : row.evaluation?.matched ? (
                          <Tag color="success" style={{ margin: 0 }}>
                            命中 ·{' '}
                            {
                              MONITOR_CONFIDENCE_LABELS[
                                row.evaluation.confidence
                              ].label
                            }
                          </Tag>
                        ) : row.evaluation ? (
                          <Tag color="default" style={{ margin: 0 }}>
                            未命中
                          </Tag>
                        ) : (
                          <Tag color="warning" style={{ margin: 0 }}>
                            未调用 AI
                          </Tag>
                        )}
                      </Flex>
                      <Typography.Text style={{ fontSize: 13 }}>
                        {row.item.text || row.item.title}
                      </Typography.Text>
                      {row.item.quote?.text && (
                        <Typography.Text
                          type="secondary"
                          style={{ fontSize: 12 }}
                        >
                          引用 @{row.item.quote.authorUsername}：
                          {row.item.quote.text}
                        </Typography.Text>
                      )}
                      {row.evaluation && (
                        <Typography.Text
                          type="secondary"
                          style={{ fontSize: 12 }}
                        >
                          AI 理由：{row.evaluation.reason}
                        </Typography.Text>
                      )}
                    </Flex>
                  </Card>
                ))}
              </Flex>
            )}
          </Flex>
        )}
      </Flex>
    </Drawer>
  );
}
