import { useCallback, useEffect, useState } from 'react';
import {
  App as AntdApp,
  Button,
  Card,
  Col,
  Flex,
  Form,
  Input,
  InputNumber,
  Progress,
  Row,
  Select,
  Space,
  Statistic,
  Switch,
  Tag,
  Typography,
} from 'antd';
import { ReloadOutlined, SaveOutlined } from '@ant-design/icons';
import type {
  AdminMonitorOverviewResponse,
  MonitorGlobalSettings,
} from '@contracts';
import {
  describeAdminError,
  getMonitorOverview,
  getMonitorSettings,
  saveMonitorSettings,
} from '../../api/admin';
import { ErrorState, LoadingState } from '../../components/Feedback';
import { useLeaveGuard } from '../../hooks/useLeaveGuard';
import { computeQuotaPercent } from './monitorHelpers';

const TIMEZONE_OPTIONS = [
  'Asia/Shanghai',
  'Asia/Tokyo',
  'Asia/Singapore',
  'UTC',
  'America/New_York',
  'America/Los_Angeles',
  'Europe/London',
].map((value) => ({ label: value, value }));

export function SettingsTab() {
  const { message } = AntdApp.useApp();
  const { setGuard } = useLeaveGuard();
  const [overview, setOverview] = useState<AdminMonitorOverviewResponse | null>(
    null,
  );
  const [settings, setSettings] = useState<MonitorGlobalSettings | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [dirty, setDirty] = useState(false);

  useEffect(() => {
    setGuard(() => dirty);
    return () => setGuard(null);
  }, [dirty, setGuard]);

  const loadAll = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [ov, st] = await Promise.all([
        getMonitorOverview(),
        getMonitorSettings(),
      ]);
      setOverview(ov);
      setSettings(st);
      setDirty(false);
    } catch (err) {
      setError(describeAdminError(err));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const updateSettings = (
    updater: (prev: MonitorGlobalSettings) => MonitorGlobalSettings,
  ) => {
    setDirty(true);
    setSettings((prev) => (prev ? updater(prev) : prev));
  };

  const handleSave = async () => {
    if (!settings) return;
    setSaving(true);
    try {
      const updated = await saveMonitorSettings({
        baseRevision: settings.revision,
        quietHours: settings.quietHours,
        dailyEvalLimit: settings.dailyEvalLimit,
        dailySearchLimit: settings.dailySearchLimit,
        dailyPushLimit: settings.dailyPushLimit,
      });
      setSettings(updated);
      setDirty(false);
      message.success('全局监控设置已保存');
      void getMonitorOverview()
        .then(setOverview)
        .catch(() => undefined);
    } catch (err) {
      message.error(`保存失败：${describeAdminError(err)}`);
    } finally {
      setSaving(false);
    }
  };

  if (loading && !overview) return <LoadingState text="正在加载监控概览…" />;
  if (error && !overview) {
    return (
      <ErrorState
        title="加载监控概览失败"
        message={error}
        onRetry={() => void loadAll()}
      />
    );
  }

  return (
    <Flex vertical gap={16}>
      {overview && (
        <Card size="small" title="今日监控漏斗">
          <Flex
            justify="space-between"
            align="center"
            wrap
            gap={8}
            style={{ marginBottom: 14 }}
          >
            <Space size={8} wrap>
              <Tag color={overview.active ? 'success' : 'warning'}>
                {overview.active ? '后台监听运行中' : '未运行'}
              </Tag>
              <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                {overview.dateKey} · {overview.timezone}
              </Typography.Text>
            </Space>
            <Button
              size="small"
              icon={<ReloadOutlined />}
              onClick={() => void loadAll()}
            >
              刷新
            </Button>
          </Flex>

          <Row gutter={[16, 16]}>
            <Col xs={12} sm={8} md={4}>
              <Statistic title="收到新条目" value={overview.funnel.ingested} />
            </Col>
            <Col xs={12} sm={8} md={4}>
              <Statistic title="粗筛通过" value={overview.funnel.prefiltered} />
            </Col>
            <Col xs={12} sm={8} md={4}>
              <Statistic
                title="AI 评估"
                value={overview.funnel.evaluated}
                suffix={`/ ${overview.limits.dailyEvalLimit}`}
              />
            </Col>
            <Col xs={12} sm={8} md={4}>
              <Statistic title="命中事件" value={overview.funnel.matched} />
            </Col>
            <Col xs={12} sm={8} md={4}>
              <Statistic
                title="联网补充"
                value={overview.funnel.searched}
                suffix={`/ ${overview.limits.dailySearchLimit}`}
              />
            </Col>
            <Col xs={12} sm={8} md={4}>
              <Statistic
                title="推送批次"
                value={overview.funnel.dispatched}
                suffix={`/ ${overview.limits.dailyPushLimit}`}
              />
            </Col>
          </Row>

          <Flex gap={24} wrap style={{ marginTop: 16 }}>
            <div style={{ flex: 1, minWidth: 200 }}>
              <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                全局 AI 评估额度
              </Typography.Text>
              <Progress
                percent={computeQuotaPercent(
                  overview.funnel.evaluated,
                  overview.limits.dailyEvalLimit,
                )}
                size="small"
              />
            </div>
            <div style={{ flex: 1, minWidth: 200 }}>
              <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                全局联网搜索额度
              </Typography.Text>
              <Progress
                percent={computeQuotaPercent(
                  overview.funnel.searched,
                  overview.limits.dailySearchLimit,
                )}
                size="small"
              />
            </div>
            <div style={{ flex: 1, minWidth: 200 }}>
              <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                队列积压：待评估 {overview.queue.pending} · 评估中{' '}
                {overview.queue.evaluating} · 今日失败{' '}
                {overview.queue.failedToday}
              </Typography.Text>
            </div>
          </Flex>
        </Card>
      )}

      {settings && (
        <Card
          size="small"
          title="全局静音与配额"
          extra={
            <Button
              type="primary"
              size="small"
              icon={<SaveOutlined />}
              loading={saving}
              onClick={() => void handleSave()}
            >
              保存设置
            </Button>
          }
        >
          <Form layout="vertical">
            <Form.Item label="全局默认静音时段（支持跨零点，如 23:00–07:30）">
              <Flex gap={12} wrap align="center">
                <Switch
                  checked={settings.quietHours.enabled}
                  checkedChildren="开启"
                  unCheckedChildren="关闭"
                  onChange={(checked) =>
                    updateSettings((prev) => ({
                      ...prev,
                      quietHours: {
                        ...prev.quietHours,
                        enabled: checked,
                      },
                    }))
                  }
                />
                <Input
                  style={{ width: 96 }}
                  value={settings.quietHours.start}
                  placeholder="23:00"
                  onChange={(e) =>
                    updateSettings((prev) => ({
                      ...prev,
                      quietHours: {
                        ...prev.quietHours,
                        start: e.target.value,
                      },
                    }))
                  }
                />
                <span>至</span>
                <Input
                  style={{ width: 96 }}
                  value={settings.quietHours.end}
                  placeholder="07:30"
                  onChange={(e) =>
                    updateSettings((prev) => ({
                      ...prev,
                      quietHours: {
                        ...prev.quietHours,
                        end: e.target.value,
                      },
                    }))
                  }
                />
                <Select
                  style={{ width: 170 }}
                  options={TIMEZONE_OPTIONS}
                  value={settings.quietHours.timezone}
                  onChange={(val) =>
                    updateSettings((prev) => ({
                      ...prev,
                      quietHours: {
                        ...prev.quietHours,
                        timezone: val,
                      },
                    }))
                  }
                />
              </Flex>
            </Form.Item>

            <Flex gap={24} wrap>
              <Form.Item label="全局每日最大 AI 评估条数">
                <InputNumber
                  min={1}
                  max={50000}
                  value={settings.dailyEvalLimit}
                  onChange={(val) =>
                    updateSettings((prev) => ({
                      ...prev,
                      dailyEvalLimit: Number(val ?? 300),
                    }))
                  }
                />
              </Form.Item>
              <Form.Item label="全局每日最大联网搜索次数">
                <InputNumber
                  min={1}
                  max={5000}
                  value={settings.dailySearchLimit}
                  onChange={(val) =>
                    updateSettings((prev) => ({
                      ...prev,
                      dailySearchLimit: Number(val ?? 60),
                    }))
                  }
                />
              </Form.Item>
              <Form.Item label="全局每日最大推送批次数">
                <InputNumber
                  min={1}
                  max={5000}
                  value={settings.dailyPushLimit}
                  onChange={(val) =>
                    updateSettings((prev) => ({
                      ...prev,
                      dailyPushLimit: Number(val ?? 50),
                    }))
                  }
                />
              </Form.Item>
            </Flex>
          </Form>
        </Card>
      )}
    </Flex>
  );
}
