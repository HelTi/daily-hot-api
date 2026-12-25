import { useCallback, useEffect, useState } from 'react';
import {
  Alert,
  Button,
  Card,
  Collapse,
  Descriptions,
  Drawer,
  Empty,
  Flex,
  List,
  Space,
  Spin,
  Table,
  Tag,
  Typography,
} from 'antd';
import type { TableColumnsType } from 'antd';
import { ReloadOutlined, SyncOutlined } from '@ant-design/icons';
import type {
  CustomTaskDeliveryChannel,
  CustomTaskPortfolioHistoryPoint,
  CustomTaskRunDetail,
  CustomTaskRunItem,
  CustomTaskSummary,
} from '@contracts';
import {
  describeAdminError,
  getCustomTaskPortfolioHistory,
  getCustomTaskRunDetail,
  listCustomTaskRuns,
} from '../../api/admin';
import { formatDateTime, formatDuration } from '../../utils/format';
import { MarkdownContent } from './MarkdownContent';
import { PortfolioHistoryChart } from './PortfolioHistoryChart';
import {
  DELIVERY_CHANNEL_LABELS,
  QUOTE_PROVIDER_LABELS,
  formatCurrencyYuan,
  formatSignedPercent,
  isSafeHttpUrl,
} from './customTaskHelpers';

export interface CustomTaskRunsDrawerProps {
  task: CustomTaskSummary | null;
  initialRunId?: string | null;
  serverTimezone?: string;
  onClose: () => void;
}

const TRIGGER_LABELS: Record<CustomTaskRunItem['trigger'], string> = {
  cron: '自动调度',
  manual: '立即执行',
  preview: '试跑预览',
};

export function CustomTaskRunsDrawer({
  task,
  initialRunId,
  serverTimezone,
  onClose,
}: CustomTaskRunsDrawerProps) {
  const [runs, setRuns] = useState<CustomTaskRunItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [selectedRunId, setSelectedRunId] = useState<string | null>(null);
  const [detail, setDetail] = useState<CustomTaskRunDetail | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [historyPoints, setHistoryPoints] = useState<
    CustomTaskPortfolioHistoryPoint[]
  >([]);

  const loadRuns = useCallback(async (taskId: string, silent = false) => {
    if (!silent) setLoading(true);
    try {
      const res = await listCustomTaskRuns(taskId, 1, 20);
      setRuns(res.items);
      setError(null);
    } catch (err) {
      if (!silent) setError(describeAdminError(err));
    } finally {
      if (!silent) setLoading(false);
    }
  }, []);

  const loadHistory = useCallback(async (taskId: string) => {
    try {
      const res = await getCustomTaskPortfolioHistory(taskId);
      setHistoryPoints(res.points);
    } catch {
      setHistoryPoints([]);
    }
  }, []);

  const loadDetail = useCallback(
    async (taskId: string, runId: string, silent = false) => {
      if (!silent) setDetailLoading(true);
      try {
        const res = await getCustomTaskRunDetail(taskId, runId);
        setDetail(res);
      } catch (err) {
        if (!silent) setError(describeAdminError(err));
      } finally {
        if (!silent) setDetailLoading(false);
      }
    },
    [],
  );

  useEffect(() => {
    if (!task) {
      setRuns([]);
      setSelectedRunId(null);
      setDetail(null);
      setHistoryPoints([]);
      return;
    }
    setSelectedRunId(initialRunId ?? null);
    setDetail(null);
    void loadRuns(task.id);
    if (task.inputs.portfolio?.enabled) {
      void loadHistory(task.id);
    } else {
      setHistoryPoints([]);
    }
  }, [initialRunId, loadHistory, loadRuns, task]);

  useEffect(() => {
    if (!task || !selectedRunId) {
      setDetail(null);
      return;
    }
    void loadDetail(task.id, selectedRunId);
  }, [loadDetail, selectedRunId, task]);

  useEffect(() => {
    if (!task && !initialRunId) return;
    if (!selectedRunId && runs.length > 0) {
      setSelectedRunId(runs[0].runId);
    }
  }, [initialRunId, runs, selectedRunId, task]);

  const hasRunning =
    runs.some((r) => r.status === 'running') || detail?.status === 'running';

  useEffect(() => {
    if (!task || !hasRunning) return;
    const timer = window.setInterval(() => {
      void loadRuns(task.id, true);
      if (selectedRunId) void loadDetail(task.id, selectedRunId, true);
    }, 3000);
    return () => window.clearInterval(timer);
  }, [hasRunning, loadDetail, loadRuns, selectedRunId, task]);

  const columns: TableColumnsType<CustomTaskRunItem> = [
    {
      title: '开始时间',
      dataIndex: 'startedAt',
      render: (value: string) => formatDateTime(value, serverTimezone),
    },
    {
      title: '方式',
      dataIndex: 'trigger',
      width: 90,
      render: (trigger: CustomTaskRunItem['trigger']) => (
        <Tag color={trigger === 'preview' ? 'purple' : 'blue'}>
          {TRIGGER_LABELS[trigger]}
        </Tag>
      ),
    },
    {
      title: '状态',
      dataIndex: 'status',
      width: 90,
      render: (status: CustomTaskRunItem['status']) =>
        status === 'running' ? (
          <Tag color="processing" icon={<SyncOutlined spin />}>
            执行中
          </Tag>
        ) : status === 'success' ? (
          <Tag color="success">成功</Tag>
        ) : (
          <Tag color="error">失败</Tag>
        ),
    },
    {
      title: '报告标题',
      dataIndex: 'reportTitle',
      ellipsis: true,
      render: (title: string | undefined) => title || '—',
    },
    {
      title: '耗时',
      dataIndex: 'durationMs',
      width: 90,
      render: (ms: number | undefined) => formatDuration(ms),
    },
  ];

  return (
    <Drawer
      title={task ? `报告与执行历史 · ${task.name}` : '报告与执行历史'}
      open={task !== null}
      width={860}
      onClose={onClose}
      extra={
        task && (
          <Button
            size="small"
            icon={<ReloadOutlined />}
            loading={loading}
            onClick={() => {
              void loadRuns(task.id);
              if (selectedRunId) void loadDetail(task.id, selectedRunId);
            }}
          >
            刷新
          </Button>
        )
      }
    >
      <Flex vertical gap={16}>
        {error && <Alert type="error" showIcon title={error} />}

        {task?.inputs.portfolio?.enabled && historyPoints.length > 0 && (
          <PortfolioHistoryChart points={historyPoints} />
        )}

        <Table<CustomTaskRunItem>
          rowKey="runId"
          size="small"
          loading={loading}
          columns={columns}
          dataSource={runs}
          pagination={false}
          locale={{
            emptyText: (
              <Empty
                image={Empty.PRESENTED_IMAGE_SIMPLE}
                description="暂无执行记录，点击「试跑预览」或「立即执行」即可生成"
              />
            ),
          }}
          onRow={(record) => ({
            onClick: () => setSelectedRunId(record.runId),
            style: {
              cursor: 'pointer',
              background:
                record.runId === selectedRunId ? '#e6f4ff' : undefined,
            },
          })}
        />

        {detailLoading && !detail && (
          <Flex justify="center" style={{ padding: 24 }}>
            <Spin />
          </Flex>
        )}

        {detail && (
          <Card
            size="small"
            title={
              <Space>
                <span>{detail.reportTitle || '执行详情'}</span>
                <Tag color={detail.trigger === 'preview' ? 'purple' : 'blue'}>
                  {TRIGGER_LABELS[detail.trigger]}
                </Tag>
                {detail.status === 'running' && (
                  <Tag color="processing" icon={<SyncOutlined spin />}>
                    正在生成…
                  </Tag>
                )}
              </Space>
            }
          >
            <Flex vertical gap={14}>
              {detail.error && (
                <Alert
                  type="error"
                  showIcon
                  title="执行或推送出错"
                  description={detail.error}
                />
              )}

              <Descriptions size="small" column={2} bordered>
                <Descriptions.Item label="开始时间">
                  {formatDateTime(detail.startedAt, serverTimezone)}
                </Descriptions.Item>
                <Descriptions.Item label="耗时">
                  {formatDuration(detail.durationMs)}
                </Descriptions.Item>
                <Descriptions.Item label="使用模型">
                  {detail.usage.usedModel || '—'}
                </Descriptions.Item>
                <Descriptions.Item label="资源消耗">
                  搜索 {detail.usage.searchCalls} 次 · 模型{' '}
                  {detail.usage.modelCalls} 次
                  {detail.usage.promptTokens !== undefined
                    ? ` · Token ${detail.usage.promptTokens + (detail.usage.completionTokens ?? 0)}`
                    : ''}
                </Descriptions.Item>
                <Descriptions.Item label="多渠道推送" span={2}>
                  {!detail.sendDelivery ? (
                    <Tag>试跑预览（未发送推送）</Tag>
                  ) : detail.deliveryResults.length === 0 ? (
                    '—'
                  ) : (
                    detail.deliveryResults.map((res, idx) => {
                      const label =
                        DELIVERY_CHANNEL_LABELS[
                          res.channelId as CustomTaskDeliveryChannel
                        ] ?? res.channelId;
                      return (
                        <Tag
                          key={`${res.channelId}-${idx}`}
                          color={res.ok ? 'success' : 'error'}
                        >
                          {res.skipped
                            ? `${label}：无材料已跳过`
                            : res.ok
                              ? `${label}：已发送至 ${res.recipient ?? '目标'}`
                              : `${label}：发送失败（${res.error ?? '未知错误'}）`}
                        </Tag>
                      );
                    })
                  )}
                </Descriptions.Item>
              </Descriptions>

              {detail.plannedQueries.length > 0 && (
                <div>
                  <Typography.Text strong>本次搜索词：</Typography.Text>
                  <Space wrap style={{ marginTop: 4 }}>
                    {detail.plannedQueries.map((q) => (
                      <Tag key={q}>{q}</Tag>
                    ))}
                  </Space>
                </div>
              )}

              {detail.recentExcludedTitles.length > 0 && (
                <div>
                  <Typography.Text strong>
                    喂给 AI 避重参考的近期已推标题（
                    {detail.recentExcludedTitles.length} 条）：
                  </Typography.Text>
                  <Space wrap style={{ marginTop: 4 }}>
                    {detail.recentExcludedTitles.map((title) => (
                      <Tag key={title} color="gold">
                        {title}
                      </Tag>
                    ))}
                  </Space>
                </div>
              )}

              {detail.previousRunSummary && (
                <Card
                  size="small"
                  title={
                    <Space>
                      <span>参考的上期报告摘要</span>
                      <Tag color="blue">{detail.previousRunSummary.date}</Tag>
                      {detail.previousRunSummary.title && (
                        <Typography.Text
                          type="secondary"
                          style={{ fontSize: 12 }}
                        >
                          {detail.previousRunSummary.title}
                        </Typography.Text>
                      )}
                    </Space>
                  }
                >
                  <Typography.Text style={{ fontSize: 13 }}>
                    {detail.previousRunSummary.summary}
                  </Typography.Text>
                </Card>
              )}

              {detail.reportSummary && (
                <Alert
                  type="info"
                  showIcon
                  title="本期沉淀摘要（将用于下期连续跟踪）"
                  description={detail.reportSummary}
                />
              )}

              {detail.portfolioSnapshot && (
                <Card
                  size="small"
                  title={
                    <Space wrap>
                      <span>A 股持仓行情与盈亏快照</span>
                      {detail.portfolioSnapshot.providersUsed.map(
                        (provider) => (
                          <Tag key={provider} color="cyan">
                            {QUOTE_PROVIDER_LABELS[provider]}
                          </Tag>
                        ),
                      )}
                    </Space>
                  }
                >
                  <Flex vertical gap={8}>
                    {detail.portfolioSnapshot.missingCodes.length > 0 && (
                      <Alert
                        type="warning"
                        showIcon
                        title={`部分标的行情暂缺：${detail.portfolioSnapshot.missingCodes.join(', ')}`}
                      />
                    )}
                    {detail.portfolioSnapshot.disciplineAlerts &&
                      detail.portfolioSnapshot.disciplineAlerts.length > 0 && (
                        <Alert
                          type="error"
                          showIcon
                          title="触发持仓观察位纪律预警"
                          description={detail.portfolioSnapshot.disciplineAlerts
                            .map((a) => a.message)
                            .join('；')}
                        />
                      )}
                    {detail.portfolioSnapshot.benchmarks &&
                      detail.portfolioSnapshot.benchmarks.length > 0 && (
                        <Space wrap size={6}>
                          <Typography.Text
                            type="secondary"
                            style={{ fontSize: 12 }}
                          >
                            大盘基准：
                          </Typography.Text>
                          {detail.portfolioSnapshot.benchmarks.map((b) => (
                            <Tag
                              key={b.symbol}
                              color={
                                b.changePercent === undefined ||
                                b.changePercent === 0
                                  ? 'default'
                                  : b.changePercent > 0
                                    ? 'red'
                                    : 'green'
                              }
                            >
                              {b.name} {formatSignedPercent(b.changePercent)}
                            </Tag>
                          ))}
                          {detail.portfolioSnapshot.excessDayReturnVsHs300 !==
                            undefined && (
                            <Tag color="blue">
                              相对沪深300{' '}
                              {formatSignedPercent(
                                detail.portfolioSnapshot.excessDayReturnVsHs300,
                              )}
                            </Tag>
                          )}
                        </Space>
                      )}
                    <Descriptions size="small" column={2} bordered>
                      <Descriptions.Item label="股票市值">
                        {formatCurrencyYuan(
                          detail.portfolioSnapshot.totalMarketValue,
                        )}
                      </Descriptions.Item>
                      <Descriptions.Item label="账户总资产">
                        {formatCurrencyYuan(
                          detail.portfolioSnapshot.totalAssetValue,
                        )}
                      </Descriptions.Item>
                      <Descriptions.Item label="当日预估盈亏">
                        <Typography.Text
                          strong
                          style={{
                            color:
                              detail.portfolioSnapshot.totalDayPnl ===
                                undefined ||
                              detail.portfolioSnapshot.totalDayPnl === 0
                                ? undefined
                                : detail.portfolioSnapshot.totalDayPnl > 0
                                  ? '#cf1322'
                                  : '#15803d',
                          }}
                        >
                          {detail.portfolioSnapshot.totalDayPnl !== undefined
                            ? `${formatCurrencyYuan(detail.portfolioSnapshot.totalDayPnl, true)} (${formatSignedPercent(detail.portfolioSnapshot.totalDayPnlPercent)})`
                            : '—'}
                        </Typography.Text>
                      </Descriptions.Item>
                      <Descriptions.Item label="持仓累计盈亏">
                        <Typography.Text
                          strong
                          style={{
                            color:
                              detail.portfolioSnapshot.totalPnl === undefined ||
                              detail.portfolioSnapshot.totalPnl === 0
                                ? undefined
                                : detail.portfolioSnapshot.totalPnl > 0
                                  ? '#cf1322'
                                  : '#15803d',
                          }}
                        >
                          {detail.portfolioSnapshot.totalPnl !== undefined
                            ? `${formatCurrencyYuan(detail.portfolioSnapshot.totalPnl, true)} (${formatSignedPercent(detail.portfolioSnapshot.totalPnlPercent)})`
                            : '—'}
                        </Typography.Text>
                      </Descriptions.Item>
                    </Descriptions>
                    {detail.portfolioSnapshot.announcements &&
                      detail.portfolioSnapshot.announcements.length > 0 && (
                        <Collapse
                          size="small"
                          ghost
                          items={[
                            {
                              key: 'anns',
                              label: (
                                <Typography.Text
                                  strong
                                  style={{ fontSize: 12 }}
                                >
                                  直采个股公告（
                                  {
                                    detail.portfolioSnapshot.announcements
                                      .length
                                  }{' '}
                                  条，不占搜索配额）
                                </Typography.Text>
                              ),
                              children: (
                                <List
                                  size="small"
                                  dataSource={
                                    detail.portfolioSnapshot.announcements
                                  }
                                  renderItem={(ann) => (
                                    <List.Item style={{ padding: '4px 0' }}>
                                      <Space size={6} wrap>
                                        <Tag>{ann.stockName}</Tag>
                                        <Typography.Text
                                          type="secondary"
                                          style={{ fontSize: 12 }}
                                        >
                                          {ann.publishedAt}
                                        </Typography.Text>
                                        {isSafeHttpUrl(ann.url) ? (
                                          <a
                                            href={ann.url}
                                            target="_blank"
                                            rel="noopener noreferrer"
                                          >
                                            {ann.title}
                                          </a>
                                        ) : (
                                          <span>{ann.title}</span>
                                        )}
                                      </Space>
                                    </List.Item>
                                  )}
                                />
                              ),
                            },
                          ]}
                        />
                      )}
                  </Flex>
                </Card>
              )}

              {detail.reportMarkdown && (
                <div>
                  <Typography.Text strong>生成报告内容：</Typography.Text>
                  <div
                    style={{
                      marginTop: 8,
                      padding: '16px 20px',
                      background: '#ffffff',
                      border: '1px solid #e5e7eb',
                      borderRadius: 8,
                      maxHeight: 520,
                      overflow: 'auto',
                    }}
                  >
                    <MarkdownContent content={detail.reportMarkdown} />
                  </div>
                </div>
              )}

              {detail.evidenceBriefs.length > 0 && (
                <div>
                  <Typography.Text strong>
                    采集的参考材料（{detail.evidenceBriefs.length} 条）
                  </Typography.Text>
                  <List
                    size="small"
                    bordered
                    dataSource={detail.evidenceBriefs}
                    style={{ marginTop: 8, maxHeight: 240, overflow: 'auto' }}
                    renderItem={(item) => (
                      <List.Item>
                        <Flex vertical gap={2} style={{ width: '100%' }}>
                          <Space size={6} wrap>
                            <Tag>{item.source}</Tag>
                            {isSafeHttpUrl(item.url) ? (
                              <a
                                href={item.url}
                                target="_blank"
                                rel="noopener noreferrer"
                              >
                                {item.title}
                              </a>
                            ) : (
                              <Typography.Text>{item.title}</Typography.Text>
                            )}
                          </Space>
                          {item.excerpt && (
                            <Typography.Text
                              type="secondary"
                              style={{ fontSize: 12 }}
                            >
                              {item.excerpt}
                            </Typography.Text>
                          )}
                        </Flex>
                      </List.Item>
                    )}
                  />
                </div>
              )}
            </Flex>
          </Card>
        )}
      </Flex>
    </Drawer>
  );
}
