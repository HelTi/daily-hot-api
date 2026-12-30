import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  App as AntdApp,
  Button,
  Card,
  Empty,
  Flex,
  Popconfirm,
  Progress,
  Space,
  Switch,
  Tag,
  Tooltip,
  Typography,
} from 'antd';
import {
  DeleteOutlined,
  EditOutlined,
  ExperimentOutlined,
  PlusOutlined,
  ReloadOutlined,
} from '@ant-design/icons';
import type {
  AdminMonitorCapabilitiesResponse,
  MonitorRuleSummary,
  MonitorRuleTemplate,
} from '@contracts';
import {
  deleteMonitorRule,
  describeAdminError,
  listMonitorRules,
  toggleMonitorRule,
} from '../../api/admin';
import { ErrorState, LoadingState } from '../../components/Feedback';
import { navigate } from '../../router';
import {
  computeQuotaPercent,
  formatQuietHoursSummary,
  formatSourcesSummary,
  hasUnfilteredHotItemsRisk,
  MONITOR_DELIVERY_MODE_LABELS,
} from './monitorHelpers';
import { monitorEditPath } from './navigation';

interface MonitorRulesPageProps {
  capabilities: AdminMonitorCapabilitiesResponse | null;
  onCreateNew: () => void;
  onSelectTemplate: (template: MonitorRuleTemplate) => void;
}

export function MonitorRulesPage({
  capabilities,
  onCreateNew,
  onSelectTemplate,
}: MonitorRulesPageProps) {
  const { message } = AntdApp.useApp();
  const [items, setItems] = useState<MonitorRuleSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  const loadRules = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await listMonitorRules();
      setItems(res.items);
    } catch (err) {
      setError(describeAdminError(err));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadRules();
  }, [loadRules]);

  const hotTitleMap = useMemo(() => {
    const map = new Map<string, string>();
    for (const source of capabilities?.hotSources ?? []) {
      map.set(source.name, source.title);
    }
    return map;
  }, [capabilities?.hotSources]);

  const xAccountLabelMap = useMemo(() => {
    const map = new Map<string, string>();
    for (const acc of capabilities?.xAccounts ?? []) {
      map.set(acc.id, `@${acc.username}`);
    }
    return map;
  }, [capabilities?.xAccounts]);

  const handleToggle = async (rule: MonitorRuleSummary, checked: boolean) => {
    setBusyId(rule.id);
    try {
      await toggleMonitorRule(rule.id, {
        baseRevision: rule.revision,
        enabled: checked,
      });
      message.success(checked ? '已启用监控规则' : '已停用监控规则');
      await loadRules();
    } catch (err) {
      message.error(`操作失败：${describeAdminError(err)}`);
    } finally {
      setBusyId(null);
    }
  };

  const handleDelete = async (rule: MonitorRuleSummary) => {
    setBusyId(rule.id);
    try {
      await deleteMonitorRule(rule.id, rule.revision);
      message.success(`已删除「${rule.name}」`);
      await loadRules();
    } catch (err) {
      message.error(`删除失败：${describeAdminError(err)}`);
    } finally {
      setBusyId(null);
    }
  };

  if (loading && items.length === 0) {
    return <LoadingState text="正在加载监控规则…" />;
  }

  if (error && items.length === 0) {
    return (
      <ErrorState
        title="加载监控规则失败"
        message={error}
        onRetry={() => void loadRules()}
      />
    );
  }

  return (
    <Flex vertical gap={16} style={{ minWidth: 0 }}>
      <Flex justify="space-between" align="center" wrap gap={12}>
        <div>
          <Typography.Title level={4} style={{ marginBottom: 4 }}>
            监控规则
          </Typography.Title>
          <Typography.Text type="secondary">
            共 {items.length} 条规则（{items.filter((r) => r.enabled).length}{' '}
            条启用中）。抓到新内容后先粗筛，再按规则批量送 AI 判定。
          </Typography.Text>
        </div>
        <Space wrap>
          <Button icon={<ReloadOutlined />} onClick={() => void loadRules()}>
            刷新
          </Button>
          <Button type="primary" icon={<PlusOutlined />} onClick={onCreateNew}>
            新建规则
          </Button>
        </Space>
      </Flex>

      {items.length === 0 ? (
        <Card>
          <Empty description="还没有监控规则，可以直接从下面的常用模板一键创建" />
          {(capabilities?.templates ?? []).length > 0 && (
            <Flex gap={12} wrap justify="center" style={{ marginTop: 20 }}>
              {(capabilities?.templates ?? []).map((tpl) => (
                <Card
                  key={tpl.key}
                  size="small"
                  hoverable
                  style={{ width: 280 }}
                  title={tpl.name}
                  extra={
                    <Button
                      type="link"
                      size="small"
                      onClick={() => onSelectTemplate(tpl)}
                    >
                      使用模板
                    </Button>
                  }
                >
                  <Typography.Paragraph
                    type="secondary"
                    style={{ marginBottom: 0, fontSize: 13 }}
                  >
                    {tpl.description}
                  </Typography.Paragraph>
                </Card>
              ))}
            </Flex>
          )}
        </Card>
      ) : (
        <Flex vertical gap={12}>
          {items.map((rule) => {
            const sourceTags = formatSourcesSummary(
              rule.sources,
              hotTitleMap,
              xAccountLabelMap,
            );
            const evalPercent = computeQuotaPercent(
              rule.today.evaluated,
              rule.delivery.dailyEvalLimit,
            );
            const pushPercent = computeQuotaPercent(
              rule.today.dispatched,
              rule.delivery.dailyPushLimit,
            );
            const unfilteredRisk = hasUnfilteredHotItemsRisk(rule);

            return (
              <Card
                key={rule.id}
                size="small"
                title={
                  <Flex align="center" gap={10} wrap>
                    <Switch
                      size="small"
                      checked={rule.enabled}
                      loading={busyId === rule.id}
                      onChange={(checked) => void handleToggle(rule, checked)}
                    />
                    <Typography.Text strong>{rule.name}</Typography.Text>
                    {unfilteredRisk && (
                      <Tooltip title="该规则启用了热榜/快讯且未填包含关键词，将依赖批量打包和每日评估上限控制成本。">
                        <Tag color="warning">无词全量热榜</Tag>
                      </Tooltip>
                    )}
                    {rule.ai.webSearch.enabled && (
                      <Tag color="blue">联网补充背景</Tag>
                    )}
                  </Flex>
                }
                extra={
                  <Space size={4}>
                    <Button
                      size="small"
                      icon={<ExperimentOutlined />}
                      onClick={() =>
                        navigate(`${monitorEditPath(rule.id)}?dryRun=1`)
                      }
                    >
                      试跑
                    </Button>
                    <Button
                      size="small"
                      icon={<EditOutlined />}
                      onClick={() => navigate(monitorEditPath(rule.id))}
                    >
                      编辑
                    </Button>
                    <Popconfirm
                      title={`确定删除监控规则「${rule.name}」？`}
                      description="已产生的历史命中与推送记录仍会保留。"
                      okText="删除"
                      cancelText="取消"
                      okButtonProps={{ danger: true }}
                      onConfirm={() => void handleDelete(rule)}
                    >
                      <Button
                        size="small"
                        danger
                        icon={<DeleteOutlined />}
                        loading={busyId === rule.id}
                      />
                    </Popconfirm>
                  </Space>
                }
              >
                <Flex vertical gap={10}>
                  {rule.description && (
                    <Typography.Text type="secondary">
                      {rule.description}
                    </Typography.Text>
                  )}

                  <Flex gap={6} wrap>
                    {sourceTags.map((tag) => (
                      <Tag key={tag} color="geekblue">
                        {tag}
                      </Tag>
                    ))}
                    <Tag>
                      {MONITOR_DELIVERY_MODE_LABELS[rule.delivery.mode]}
                    </Tag>
                    <Tag>{formatQuietHoursSummary(rule.delivery)}</Tag>
                    {rule.delivery.mode === 'batch' && (
                      <Tag>
                        {rule.delivery.batchWindowMinutes} 分钟 / 最多{' '}
                        {rule.delivery.batchMaxItems} 条
                      </Tag>
                    )}
                  </Flex>

                  <Flex gap={24} wrap align="center">
                    <div style={{ minWidth: 200 }}>
                      <Typography.Text
                        type="secondary"
                        style={{ fontSize: 12 }}
                      >
                        今日 AI 评估：{rule.today.evaluated} /{' '}
                        {rule.delivery.dailyEvalLimit}（命中{' '}
                        {rule.today.matched}）
                      </Typography.Text>
                      <Progress
                        percent={evalPercent}
                        size="small"
                        status={evalPercent >= 90 ? 'exception' : 'active'}
                        showInfo={false}
                      />
                    </div>
                    <div style={{ minWidth: 180 }}>
                      <Typography.Text
                        type="secondary"
                        style={{ fontSize: 12 }}
                      >
                        今日推送批次：{rule.today.dispatched} /{' '}
                        {rule.delivery.dailyPushLimit}
                      </Typography.Text>
                      <Progress
                        percent={pushPercent}
                        size="small"
                        strokeColor="#52c41a"
                        showInfo={false}
                      />
                    </div>
                    <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                      今日接收 {rule.today.ingested} · 粗筛通过{' '}
                      {rule.today.prefiltered} · 联网搜索 {rule.today.searched}
                    </Typography.Text>
                  </Flex>
                </Flex>
              </Card>
            );
          })}
        </Flex>
      )}
    </Flex>
  );
}
