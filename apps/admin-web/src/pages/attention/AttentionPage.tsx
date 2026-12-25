import { useEffect, useMemo, useState } from 'react';
import {
  Button,
  Card,
  Empty,
  Flex,
  Result,
  Segmented,
  Skeleton,
  Space,
  Tag,
  Tooltip,
  Typography,
} from 'antd';
import { ArrowRightOutlined, ReloadOutlined } from '@ant-design/icons';
import { ErrorState } from '../../components/Feedback';
import { useDashboardSnapshot } from '../../hooks/useDashboardSnapshot';
import { navigate } from '../../router';
import { formatClockTime, formatDateTime } from '../../utils/format';
import { formatPastRelative } from '../dashboard/dashboardHelpers';
import {
  filterAttentionItems,
  formatAttentionCategory,
  summarizeAttention,
  type AttentionLevelFilter,
} from './attentionHelpers';

function AttentionSkeleton() {
  return (
    <Flex vertical gap={16} className="attention-page">
      <Flex justify="space-between" align="center" gap={12} wrap>
        <Skeleton.Input active style={{ width: 320, height: 28 }} />
        <Skeleton.Input active style={{ width: 220, height: 28 }} />
      </Flex>
      <Card className="dashboard-card">
        <Flex vertical gap={12}>
          <Skeleton active paragraph={{ rows: 2 }} title={{ width: '40%' }} />
          <Skeleton active paragraph={{ rows: 2 }} title={{ width: '45%' }} />
          <Skeleton active paragraph={{ rows: 2 }} title={{ width: '35%' }} />
        </Flex>
      </Card>
    </Flex>
  );
}

export function AttentionPage() {
  const {
    data,
    loading,
    refreshing,
    loadError,
    silentRefreshError,
    hasRunningTask,
    refresh,
    refreshIfStale,
  } = useDashboardSnapshot();
  const [levelFilter, setLevelFilter] = useState<AttentionLevelFilter>('all');

  useEffect(() => {
    refreshIfStale();
  }, [refreshIfStale]);

  const summary = useMemo(
    () => summarizeAttention(data?.attention ?? []),
    [data?.attention],
  );

  const filteredItems = useMemo(
    () => filterAttentionItems(data?.attention ?? [], levelFilter),
    [data?.attention, levelFilter],
  );

  if (loading && !data) {
    return <AttentionSkeleton />;
  }

  if (loadError && !data) {
    return (
      <div className="attention-page">
        <ErrorState
          title="无法加载待处理事项"
          message={loadError}
          onRetry={() => void refresh()}
        />
      </div>
    );
  }

  if (!data) return null;

  const pulseAnimating = summary.level === 'blocking' || hasRunningTask;
  const pillText =
    summary.total > 0 ? data.headline : '系统运行平稳，当前无待处理事项';

  return (
    <Flex vertical gap={16} className="attention-page">
      <Flex
        justify="space-between"
        align="center"
        gap={12}
        wrap
        className="dashboard-vital-header"
      >
        <Flex align="center" gap={12} wrap style={{ minWidth: 0 }}>
          <Typography.Title level={4} style={{ margin: 0 }}>
            待处理事项
          </Typography.Title>
          <span className="dashboard-headline-pill">
            <span
              className={`dashboard-vital-dot is-${summary.level}${pulseAnimating ? ' is-pulsing' : ''}`}
              aria-hidden="true"
            />
            <span className="dashboard-headline-text">{pillText}</span>
          </span>
        </Flex>

        <Space size={8} wrap>
          {silentRefreshError ? (
            <Tooltip title={silentRefreshError}>
              <Button
                type="link"
                size="small"
                style={{ color: '#d97706', paddingInline: 4 }}
                onClick={() => void refresh({ manual: true })}
              >
                自动刷新失败，点击重试
              </Button>
            </Tooltip>
          ) : (
            <Tooltip
              title={`服务端时区：${data.serverTimezone}（每 ${hasRunningTask ? '10 秒' : '60 秒'} 自动刷新）`}
            >
              <Typography.Text type="secondary" className="dashboard-freshness">
                更新于 {formatClockTime(data.generatedAt, data.serverTimezone)}
              </Typography.Text>
            </Tooltip>
          )}
          <Button
            icon={<ReloadOutlined />}
            loading={refreshing}
            onClick={() => void refresh({ manual: true })}
          >
            刷新
          </Button>
          <Button onClick={() => navigate('/dashboard')}>返回总览</Button>
        </Space>
      </Flex>

      {summary.total === 0 ? (
        <Card className="dashboard-card">
          <Result
            status="success"
            title="当前没有待处理事项"
            subTitle={data.headline}
            extra={
              <Button type="primary" onClick={() => navigate('/dashboard')}>
                返回总览
              </Button>
            }
          />
        </Card>
      ) : (
        <Card className="dashboard-card">
          <Flex
            justify="space-between"
            align="center"
            gap={12}
            wrap
            style={{ marginBottom: 14 }}
          >
            <Segmented
              size="small"
              value={levelFilter}
              options={[
                { label: `全部 (${summary.total})`, value: 'all' },
                { label: `阻塞 (${summary.blockingCount})`, value: 'blocking' },
                { label: `提醒 (${summary.warningCount})`, value: 'warning' },
              ]}
              onChange={(val) => setLevelFilter(val as AttentionLevelFilter)}
            />
            <Typography.Text type="secondary" style={{ fontSize: 12 }}>
              按严重程度排序，点击右侧按钮前往对应模块处理
            </Typography.Text>
          </Flex>

          {filteredItems.length === 0 ? (
            <Empty
              image={Empty.PRESENTED_IMAGE_SIMPLE}
              description={
                levelFilter === 'blocking'
                  ? '当前没有阻塞级待处理事项'
                  : '当前没有提醒级待处理事项'
              }
            >
              <Button size="small" onClick={() => setLevelFilter('all')}>
                查看全部（{summary.total}）
              </Button>
            </Empty>
          ) : (
            <div className="dashboard-attention-list">
              {filteredItems.map((item) => (
                <div
                  key={item.id}
                  className={`dashboard-attention-item is-${item.level}`}
                >
                  <div className="dashboard-attention-body">
                    <Flex align="center" gap={8} wrap>
                      <Tag
                        color={item.level === 'blocking' ? 'error' : 'warning'}
                        style={{ margin: 0 }}
                      >
                        {item.level === 'blocking' ? '阻塞' : '提醒'}
                      </Tag>
                      <Tag style={{ margin: 0 }}>
                        {formatAttentionCategory(item.category)}
                      </Tag>
                      <Typography.Text strong>{item.title}</Typography.Text>
                      {item.occurredAt && (
                        <Tooltip
                          title={formatDateTime(
                            item.occurredAt,
                            data.serverTimezone,
                          )}
                        >
                          <Typography.Text
                            type="secondary"
                            style={{ fontSize: 12 }}
                          >
                            {formatPastRelative(item.occurredAt)}
                          </Typography.Text>
                        </Tooltip>
                      )}
                    </Flex>
                    <Typography.Text
                      type="secondary"
                      style={{ fontSize: 13 }}
                      className="dashboard-attention-detail"
                    >
                      {item.detail}
                    </Typography.Text>
                  </div>
                  <Button
                    size="small"
                    type={item.level === 'blocking' ? 'primary' : 'default'}
                    ghost={item.level === 'blocking'}
                    icon={<ArrowRightOutlined />}
                    iconPlacement="end"
                    onClick={() => navigate(item.actionRoute)}
                  >
                    {item.actionLabel}
                  </Button>
                </div>
              ))}
            </div>
          )}
        </Card>
      )}
    </Flex>
  );
}
