import { useCallback, useEffect, useState } from 'react';
import {
  Alert,
  App as AntdApp,
  Button,
  Card,
  Descriptions,
  Drawer,
  Empty,
  Flex,
  Input,
  Segmented,
  Select,
  Space,
  Table,
  Tag,
  Typography,
} from 'antd';
import {
  DislikeOutlined,
  LikeOutlined,
  ReloadOutlined,
  SendOutlined,
} from '@ant-design/icons';
import type {
  MonitorDispatchDetail,
  MonitorDispatchItem,
  MonitorFeedback,
  MonitorHitDetail,
  MonitorHitItem,
  MonitorRuleSummary,
} from '@contracts';
import {
  describeAdminError,
  getMonitorDispatch,
  getMonitorHit,
  listMonitorDispatches,
  listMonitorHits,
  listMonitorRules,
  resendMonitorDispatch,
  resendMonitorHit,
  updateMonitorHitFeedback,
} from '../../api/admin';
import { formatDateTime } from '../../utils/format';
import {
  MONITOR_CONFIDENCE_LABELS,
  MONITOR_DELIVERY_STATUS_META,
  MONITOR_DISPATCH_KIND_LABELS,
  MONITOR_DISPATCH_STATUS_META,
  MONITOR_URGENCY_LABELS,
} from './monitorHelpers';

type ViewMode = 'hits' | 'dispatches';

const SEARCH_DEBOUNCE_MS = 350;

export function MonitorHitsPage() {
  const { message } = AntdApp.useApp();
  const [view, setView] = useState<ViewMode>('hits');
  const [rules, setRules] = useState<MonitorRuleSummary[]>([]);

  const [ruleId, setRuleId] = useState<string | undefined>();
  const [sourceType, setSourceType] = useState<string | undefined>();
  const [deliveryStatus, setDeliveryStatus] = useState<string | undefined>();
  const [searchInput, setSearchInput] = useState('');
  const [appliedKeyword, setAppliedKeyword] = useState('');
  const [page, setPage] = useState(1);

  const [hits, setHits] = useState<MonitorHitItem[]>([]);
  const [hitsTotal, setHitsTotal] = useState(0);
  const [dispatches, setDispatches] = useState<MonitorDispatchItem[]>([]);
  const [dispatchesTotal, setDispatchesTotal] = useState(0);
  const [loading, setLoading] = useState(false);

  const [hitDetail, setHitDetail] = useState<MonitorHitDetail | null>(null);
  const [dispatchDetail, setDispatchDetail] =
    useState<MonitorDispatchDetail | null>(null);
  const [drawerLoading, setDrawerLoading] = useState(false);
  const [actionBusy, setActionBusy] = useState(false);

  useEffect(() => {
    void listMonitorRules()
      .then((res) => setRules(res.items))
      .catch(() => undefined);
  }, []);

  // 搜索框防抖：避免逐字触发后端请求
  useEffect(() => {
    const trimmed = searchInput.trim();
    if (trimmed === appliedKeyword) return;
    const timer = window.setTimeout(() => {
      setAppliedKeyword(trimmed);
      setPage(1);
    }, SEARCH_DEBOUNCE_MS);
    return () => window.clearTimeout(timer);
  }, [searchInput, appliedKeyword]);

  const loadList = useCallback(async () => {
    setLoading(true);
    try {
      if (view === 'hits') {
        const res = await listMonitorHits({
          ruleId,
          sourceType,
          deliveryStatus,
          q: appliedKeyword || undefined,
          page,
          limit: 20,
        });
        setHits(res.items);
        setHitsTotal(res.total);
      } else {
        const res = await listMonitorDispatches({
          ruleId,
          status: deliveryStatus,
          page,
          limit: 20,
        });
        setDispatches(res.items);
        setDispatchesTotal(res.total);
      }
    } catch (err) {
      message.error(`加载失败：${describeAdminError(err)}`);
    } finally {
      setLoading(false);
    }
  }, [view, ruleId, sourceType, deliveryStatus, appliedKeyword, page, message]);

  useEffect(() => {
    void loadList();
  }, [loadList]);

  const openHit = async (id: string) => {
    setDrawerLoading(true);
    setDispatchDetail(null);
    try {
      const detail = await getMonitorHit(id);
      setHitDetail(detail);
    } catch (err) {
      message.error(`加载详情失败：${describeAdminError(err)}`);
    } finally {
      setDrawerLoading(false);
    }
  };

  const openDispatch = async (id: string) => {
    setDrawerLoading(true);
    setHitDetail(null);
    try {
      const detail = await getMonitorDispatch(id);
      setDispatchDetail(detail);
    } catch (err) {
      message.error(`加载批次详情失败：${describeAdminError(err)}`);
    } finally {
      setDrawerLoading(false);
    }
  };

  const handleFeedback = async (id: string, feedback: MonitorFeedback) => {
    setActionBusy(true);
    try {
      const updated = await updateMonitorHitFeedback(id, feedback);
      setHitDetail(updated);
      message.success('已保存反馈标记');
      void loadList();
    } catch (err) {
      message.error(`操作失败：${describeAdminError(err)}`);
    } finally {
      setActionBusy(false);
    }
  };

  const handleResendHit = async (id: string) => {
    setActionBusy(true);
    try {
      const res = await resendMonitorHit(id);
      if (res.status === 'sent') {
        message.success('已重新发送');
      } else {
        message.error(`重推失败：${res.error ?? res.status}`);
      }
      await openHit(id);
      void loadList();
    } catch (err) {
      message.error(`重推失败：${describeAdminError(err)}`);
    } finally {
      setActionBusy(false);
    }
  };

  const handleResendDispatch = async (id: string) => {
    setActionBusy(true);
    try {
      const res = await resendMonitorDispatch(id);
      if (res.status === 'sent') {
        message.success('已重新发送批次');
      } else {
        message.error(`重推失败：${res.error ?? res.status}`);
      }
      void loadList();
    } catch (err) {
      message.error(`重推失败：${describeAdminError(err)}`);
    } finally {
      setActionBusy(false);
    }
  };

  const canResendDispatch = (status: MonitorDispatchItem['status']) =>
    status === 'sent' || status === 'failed';

  return (
    <Flex vertical gap={16} style={{ minWidth: 0 }}>
      <Flex justify="space-between" align="center" wrap gap={12}>
        <div>
          <Typography.Title level={4} style={{ marginBottom: 4 }}>
            命中与推送
          </Typography.Title>
          <Typography.Text type="secondary">
            查看监控规则命中的事件、联网背景摘要、反馈标记及邮件推送批次。
          </Typography.Text>
        </div>
        <Button icon={<ReloadOutlined />} onClick={() => void loadList()}>
          刷新
        </Button>
      </Flex>

      <Flex justify="space-between" align="center" wrap gap={12}>
        <Space wrap>
          <Segmented
            value={view}
            onChange={(val) => {
              setView(val as ViewMode);
              setDeliveryStatus(undefined);
              setPage(1);
            }}
            options={[
              { label: '命中事件', value: 'hits' },
              { label: '推送批次', value: 'dispatches' },
            ]}
          />
          <Select
            allowClear
            placeholder="筛选规则"
            style={{ width: 170 }}
            value={ruleId}
            options={rules.map((r) => ({ label: r.name, value: r.id }))}
            onChange={(val) => {
              setRuleId(val);
              setPage(1);
            }}
          />
          {view === 'hits' ? (
            <>
              <Select
                allowClear
                placeholder="来源类型"
                style={{ width: 116 }}
                value={sourceType}
                options={[
                  { label: 'X 帖子', value: 'x_post' },
                  { label: '热榜/快讯', value: 'hot_item' },
                ]}
                onChange={(val) => {
                  setSourceType(val);
                  setPage(1);
                }}
              />
              <Select
                allowClear
                placeholder="推送状态"
                style={{ width: 124 }}
                value={deliveryStatus}
                options={Object.entries(MONITOR_DELIVERY_STATUS_META).map(
                  ([value, meta]) => ({ label: meta.label, value }),
                )}
                onChange={(val) => {
                  setDeliveryStatus(val);
                  setPage(1);
                }}
              />
              <Input.Search
                allowClear
                placeholder="搜索标题/摘要"
                style={{ width: 190 }}
                value={searchInput}
                onChange={(e) => {
                  const val = e.target.value;
                  setSearchInput(val);
                  if (!val.trim()) {
                    setAppliedKeyword('');
                    setPage(1);
                  }
                }}
                onSearch={(val) => {
                  setAppliedKeyword(val.trim());
                  setPage(1);
                }}
              />
            </>
          ) : (
            <Select
              allowClear
              placeholder="批次状态"
              style={{ width: 130 }}
              value={deliveryStatus}
              options={Object.entries(MONITOR_DISPATCH_STATUS_META).map(
                ([value, meta]) => ({ label: meta.label, value }),
              )}
              onChange={(val) => {
                setDeliveryStatus(val);
                setPage(1);
              }}
            />
          )}
        </Space>
      </Flex>

      {view === 'hits' ? (
        <Table<MonitorHitItem>
          rowKey="id"
          size="middle"
          loading={loading}
          dataSource={hits}
          scroll={{ x: 860 }}
          locale={{ emptyText: <Empty description="暂无命中记录" /> }}
          pagination={{
            current: page,
            pageSize: 20,
            total: hitsTotal,
            onChange: setPage,
            showTotal: (t) => `共 ${t} 条`,
          }}
          columns={[
            {
              title: '时间',
              dataIndex: 'createdAt',
              width: 148,
              render: (val: string) => (
                <Typography.Text style={{ fontSize: 13 }}>
                  {formatDateTime(val)}
                </Typography.Text>
              ),
            },
            {
              title: '规则 / 来源',
              width: 210,
              render: (_, row) => (
                <Flex vertical gap={4}>
                  <Typography.Text strong ellipsis>
                    {row.ruleName}
                  </Typography.Text>
                  <Flex gap={4} wrap align="center">
                    <Tag style={{ margin: 0 }}>
                      {row.sourceType === 'x_post' ? 'X 帖子' : '热榜/快讯'}
                    </Tag>
                    <Typography.Text
                      type="secondary"
                      style={{ fontSize: 12, wordBreak: 'break-word' }}
                    >
                      {row.item.sourceLabel}
                    </Typography.Text>
                  </Flex>
                </Flex>
              ),
            },
            {
              title: 'AI 标题 / 摘要',
              ellipsis: true,
              render: (_, row) => (
                <Flex vertical gap={2} style={{ minWidth: 0 }}>
                  <Typography.Text strong ellipsis>
                    {row.evaluation.headline || row.item.title}
                  </Typography.Text>
                  <Typography.Text
                    type="secondary"
                    ellipsis
                    style={{ fontSize: 12 }}
                  >
                    {row.evaluation.summaryZh || row.item.text}
                  </Typography.Text>
                </Flex>
              ),
            },
            {
              title: '状态',
              width: 108,
              render: (_, row) => {
                const meta = MONITOR_DELIVERY_STATUS_META[row.deliveryStatus];
                return <Tag color={meta.color}>{meta.label}</Tag>;
              },
            },
            {
              title: '反馈',
              width: 72,
              render: (_, row) =>
                row.feedback === 'accurate' ? (
                  <Tag color="success">准确</Tag>
                ) : row.feedback === 'false_positive' ? (
                  <Tag color="error">误报</Tag>
                ) : (
                  <Typography.Text type="secondary">-</Typography.Text>
                ),
            },
            {
              title: '操作',
              width: 90,
              render: (_, row) => (
                <Button
                  type="link"
                  size="small"
                  style={{ paddingInline: 0 }}
                  onClick={() => void openHit(row.id)}
                >
                  查看详情
                </Button>
              ),
            },
          ]}
        />
      ) : (
        <Table<MonitorDispatchItem>
          rowKey="id"
          size="middle"
          loading={loading}
          dataSource={dispatches}
          scroll={{ x: 820 }}
          locale={{ emptyText: <Empty description="暂无推送批次" /> }}
          pagination={{
            current: page,
            pageSize: 20,
            total: dispatchesTotal,
            onChange: setPage,
            showTotal: (t) => `共 ${t} 批`,
          }}
          columns={[
            {
              title: '计划 / 发送时间',
              width: 158,
              render: (_, row) => (
                <Typography.Text style={{ fontSize: 13 }}>
                  {formatDateTime(row.sentAt ?? row.scheduledSendAt)}
                </Typography.Text>
              ),
            },
            {
              title: '规则',
              dataIndex: 'ruleName',
              width: 170,
              ellipsis: true,
            },
            {
              title: '类型',
              width: 96,
              render: (_, row) => (
                <Tag>{MONITOR_DISPATCH_KIND_LABELS[row.kind]}</Tag>
              ),
            },
            {
              title: '条数',
              dataIndex: 'hitCount',
              width: 64,
            },
            {
              title: '邮件主题',
              dataIndex: 'subject',
              ellipsis: true,
              render: (val: string) => val || '（待生成汇总邮件）',
            },
            {
              title: '状态',
              width: 112,
              render: (_, row) => {
                const meta = MONITOR_DISPATCH_STATUS_META[row.status];
                return <Tag color={meta.color}>{meta.label}</Tag>;
              },
            },
            {
              title: '操作',
              width: 120,
              render: (_, row) => (
                <Space size={8}>
                  <Button
                    type="link"
                    size="small"
                    style={{ paddingInline: 0 }}
                    onClick={() => void openDispatch(row.id)}
                  >
                    详情
                  </Button>
                  {canResendDispatch(row.status) && (
                    <Button
                      type="link"
                      size="small"
                      style={{ paddingInline: 0 }}
                      icon={<SendOutlined />}
                      loading={actionBusy}
                      onClick={() => void handleResendDispatch(row.id)}
                    >
                      重推
                    </Button>
                  )}
                </Space>
              ),
            },
          ]}
        />
      )}

      <Drawer
        title={
          hitDetail
            ? `命中详情：${hitDetail.evaluation.headline || hitDetail.item.title}`
            : dispatchDetail
              ? `推送批次：${dispatchDetail.subject || dispatchDetail.ruleName}`
              : '详情'
        }
        open={Boolean(hitDetail || dispatchDetail) || drawerLoading}
        size="large"
        onClose={() => {
          setHitDetail(null);
          setDispatchDetail(null);
        }}
        loading={drawerLoading}
      >
        {hitDetail && (
          <Flex vertical gap={16}>
            <Flex justify="space-between" align="center" wrap gap={8}>
              <Space>
                <Button
                  size="small"
                  type={
                    hitDetail.feedback === 'accurate' ? 'primary' : 'default'
                  }
                  icon={<LikeOutlined />}
                  loading={actionBusy}
                  onClick={() =>
                    void handleFeedback(
                      hitDetail.id,
                      hitDetail.feedback === 'accurate' ? null : 'accurate',
                    )
                  }
                >
                  准确
                </Button>
                <Button
                  size="small"
                  danger={hitDetail.feedback === 'false_positive'}
                  type={
                    hitDetail.feedback === 'false_positive'
                      ? 'primary'
                      : 'default'
                  }
                  icon={<DislikeOutlined />}
                  loading={actionBusy}
                  onClick={() =>
                    void handleFeedback(
                      hitDetail.id,
                      hitDetail.feedback === 'false_positive'
                        ? null
                        : 'false_positive',
                    )
                  }
                >
                  误报
                </Button>
              </Space>
              <Button
                size="small"
                icon={<SendOutlined />}
                loading={actionBusy}
                onClick={() => void handleResendHit(hitDetail.id)}
              >
                重新推送此条
              </Button>
            </Flex>

            <Descriptions size="small" column={2} bordered>
              <Descriptions.Item label="规则">
                {hitDetail.ruleName}
              </Descriptions.Item>
              <Descriptions.Item label="来源">
                {hitDetail.item.sourceLabel}
              </Descriptions.Item>
              <Descriptions.Item label="置信度 / 紧急度">
                <Space size={4} wrap>
                  <Tag
                    color={
                      MONITOR_CONFIDENCE_LABELS[hitDetail.evaluation.confidence]
                        .color
                    }
                  >
                    {
                      MONITOR_CONFIDENCE_LABELS[hitDetail.evaluation.confidence]
                        .label
                    }
                  </Tag>
                  <Tag
                    color={
                      MONITOR_URGENCY_LABELS[hitDetail.evaluation.urgency].color
                    }
                  >
                    {MONITOR_URGENCY_LABELS[hitDetail.evaluation.urgency].label}
                  </Tag>
                </Space>
              </Descriptions.Item>
              <Descriptions.Item label="状态">
                <Tag
                  color={
                    MONITOR_DELIVERY_STATUS_META[hitDetail.deliveryStatus].color
                  }
                >
                  {MONITOR_DELIVERY_STATUS_META[hitDetail.deliveryStatus].label}
                </Tag>
              </Descriptions.Item>
              <Descriptions.Item label="AI 命中理由" span={2}>
                {hitDetail.evaluation.reason}
              </Descriptions.Item>
              <Descriptions.Item label="原文内容" span={2}>
                <Typography.Paragraph
                  style={{ marginBottom: 6, whiteSpace: 'pre-wrap' }}
                >
                  {hitDetail.item.text || hitDetail.item.title}
                </Typography.Paragraph>
                {hitDetail.item.quote?.text && (
                  <Alert
                    type="info"
                    style={{ marginBottom: 6 }}
                    title={`引用 @${hitDetail.item.quote.authorUsername}`}
                    description={hitDetail.item.quote.text}
                  />
                )}
                {hitDetail.item.url && (
                  <a
                    href={hitDetail.item.url}
                    target="_blank"
                    rel="noopener noreferrer"
                  >
                    打开原文链接 →
                  </a>
                )}
              </Descriptions.Item>
            </Descriptions>

            <Card
              size="small"
              title={
                hitDetail.webSearch.provider
                  ? `联网背景与参考来源（${hitDetail.webSearch.provider}）`
                  : '联网背景与参考来源'
              }
            >
              {hitDetail.webSearch.status === 'ok' ? (
                <Flex vertical gap={8}>
                  {hitDetail.webSearch.contextBullets.length > 0 && (
                    <ul style={{ margin: 0, paddingLeft: 18 }}>
                      {hitDetail.webSearch.contextBullets.map((b, idx) => (
                        <li key={idx} style={{ marginBottom: 4 }}>
                          {b}
                        </li>
                      ))}
                    </ul>
                  )}
                  {hitDetail.webSearch.impactNote && (
                    <Typography.Text>
                      <strong>影响简评：</strong>
                      {hitDetail.webSearch.impactNote}
                    </Typography.Text>
                  )}
                  {hitDetail.webSearch.citations.length > 0 && (
                    <div>
                      <Typography.Text
                        type="secondary"
                        style={{ fontSize: 12 }}
                      >
                        参考来源：
                      </Typography.Text>
                      <ul style={{ margin: '4px 0 0', paddingLeft: 18 }}>
                        {hitDetail.webSearch.citations.map((cite) => (
                          <li key={cite.url}>
                            <a
                              href={cite.url}
                              target="_blank"
                              rel="noopener noreferrer"
                            >
                              {cite.title}
                            </a>
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}
                </Flex>
              ) : hitDetail.webSearch.status === 'degraded' ? (
                <Alert
                  type="warning"
                  showIcon
                  title="联网背景暂不可用"
                  description={hitDetail.webSearch.error ?? '搜索未返回结果'}
                />
              ) : (
                <Typography.Text type="secondary">
                  该规则未启用联网背景补充或本次已跳过。
                </Typography.Text>
              )}
            </Card>

            {hitDetail.emailPreviewHtml && (
              <Flex vertical gap={6}>
                <Typography.Text strong>邮件预览</Typography.Text>
                <iframe
                  title="monitor-hit-email-preview"
                  sandbox=""
                  srcDoc={hitDetail.emailPreviewHtml}
                  style={{
                    width: '100%',
                    height: 440,
                    border: '1px solid #f0f0f0',
                    borderRadius: 6,
                    background: '#fff',
                  }}
                />
              </Flex>
            )}
          </Flex>
        )}

        {dispatchDetail && (
          <Flex vertical gap={16}>
            {canResendDispatch(dispatchDetail.status) && (
              <Flex justify="end">
                <Button
                  size="small"
                  icon={<SendOutlined />}
                  loading={actionBusy}
                  onClick={() => void handleResendDispatch(dispatchDetail.id)}
                >
                  重新推送此批次
                </Button>
              </Flex>
            )}

            <Descriptions size="small" column={2} bordered>
              <Descriptions.Item label="规则">
                {dispatchDetail.ruleName}
              </Descriptions.Item>
              <Descriptions.Item label="类型">
                {MONITOR_DISPATCH_KIND_LABELS[dispatchDetail.kind]}
              </Descriptions.Item>
              <Descriptions.Item label="计划时间">
                {formatDateTime(dispatchDetail.scheduledSendAt)}
              </Descriptions.Item>
              <Descriptions.Item label="实际发送">
                {dispatchDetail.sentAt
                  ? formatDateTime(dispatchDetail.sentAt)
                  : '-'}
              </Descriptions.Item>
              <Descriptions.Item label="推送渠道" span={2}>
                {dispatchDetail.channels.join('、') || '-'}
                {dispatchDetail.emailTo
                  ? `（覆盖邮箱：${dispatchDetail.emailTo}）`
                  : ''}
              </Descriptions.Item>
              <Descriptions.Item label="通道回执" span={2}>
                {dispatchDetail.results.length === 0 ? (
                  '-'
                ) : (
                  <Space wrap>
                    {dispatchDetail.results.map((r) => (
                      <Tag key={r.channelId} color={r.ok ? 'success' : 'error'}>
                        {r.channelId}: {r.ok ? '成功' : (r.error ?? '失败')}
                      </Tag>
                    ))}
                  </Space>
                )}
              </Descriptions.Item>
              {dispatchDetail.error && (
                <Descriptions.Item label="错误" span={2}>
                  <Typography.Text type="danger">
                    {dispatchDetail.error}
                  </Typography.Text>
                </Descriptions.Item>
              )}
            </Descriptions>

            <Card
              size="small"
              title={`包含命中（${dispatchDetail.hits.length} 条）`}
            >
              {dispatchDetail.hits.length === 0 ? (
                <Empty description="暂无关联命中记录" />
              ) : (
                <Flex vertical gap={8}>
                  {dispatchDetail.hits.map((hit) => (
                    <Card key={hit.id} size="small">
                      <Flex vertical gap={4}>
                        <Flex gap={6} wrap align="center">
                          <Tag style={{ margin: 0 }}>
                            {hit.sourceType === 'x_post'
                              ? 'X 帖子'
                              : '热榜/快讯'}
                          </Tag>
                          <Typography.Text strong>
                            {hit.evaluation.headline || hit.item.title}
                          </Typography.Text>
                          <Tag
                            color={
                              MONITOR_CONFIDENCE_LABELS[
                                hit.evaluation.confidence
                              ].color
                            }
                          >
                            {
                              MONITOR_CONFIDENCE_LABELS[
                                hit.evaluation.confidence
                              ].label
                            }
                          </Tag>
                        </Flex>
                        <Typography.Text
                          type="secondary"
                          style={{ fontSize: 12 }}
                        >
                          {hit.item.sourceLabel} ·{' '}
                          {formatDateTime(hit.item.publishedAt)}
                        </Typography.Text>
                        <Typography.Text style={{ fontSize: 13 }}>
                          {hit.evaluation.summaryZh || hit.item.text}
                        </Typography.Text>
                      </Flex>
                    </Card>
                  ))}
                </Flex>
              )}
            </Card>

            {dispatchDetail.html ? (
              <Flex vertical gap={6}>
                <Typography.Text strong>邮件快照预览</Typography.Text>
                <iframe
                  title="monitor-dispatch-email-preview"
                  sandbox=""
                  srcDoc={dispatchDetail.html}
                  style={{
                    width: '100%',
                    height: 480,
                    border: '1px solid #f0f0f0',
                    borderRadius: 6,
                    background: '#fff',
                  }}
                />
              </Flex>
            ) : (
              dispatchDetail.status === 'collecting' && (
                <Alert
                  type="info"
                  showIcon
                  title="该批次正在收集或等待静音时段结束"
                  description="到期后将自动合并上述命中事件生成汇总邮件并发送。"
                />
              )
            )}
          </Flex>
        )}
      </Drawer>
    </Flex>
  );
}
