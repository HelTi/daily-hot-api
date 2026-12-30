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
  getSettings,
  saveMonitorSettings,
  updateSettings,
} from '../../api/admin';
import { ErrorState, LoadingState } from '../../components/Feedback';
import { useLeaveGuard } from '../../hooks/useLeaveGuard';
import { useSession } from '../../hooks/useSession';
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

export function MonitorSettingsPage() {
  const { message, modal } = AntdApp.useApp();
  const { setGuard } = useLeaveGuard();
  const { refreshSession } = useSession();
  const [overview, setOverview] = useState<AdminMonitorOverviewResponse | null>(
    null,
  );
  const [settings, setSettings] = useState<MonitorGlobalSettings | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [toggling, setToggling] = useState(false);
  const [dirty, setDirty] = useState(false);

  const handleDisableModule = () => {
    modal.confirm({
      title: '关闭智能监控',
      content:
        '关闭后将立即停止后台监听、AI 评估与推送，已有规则与历史记录不会被删除，可随时重新开启。',
      okText: '确认关闭',
      cancelText: '取消',
      okButtonProps: { danger: true },
      onOk: async () => {
        setToggling(true);
        try {
          const current = await getSettings();
          await updateSettings({
            baseRevision: current.revision,
            set: { MONITORS_ENABLED: false },
            reset: [],
          });
          await refreshSession();
          message.success('智能监控已关闭');
        } catch (err) {
          message.error(`操作失败：${describeAdminError(err)}`);
        } finally {
          setToggling(false);
        }
      },
    });
  };

  useEffect(() => {
    setGuard(() => dirty);
    return () => setGuard(null);
  }, [dirty, setGuard]);

  useEffect(() => {
    if (!dirty) return;
    const onBeforeUnload = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = '';
    };
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => window.removeEventListener('beforeunload', onBeforeUnload);
  }, [dirty]);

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

  const patchSettings = (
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
    <Flex vertical gap={16} style={{ minWidth: 0 }}>
      <Flex justify="space-between" align="center" wrap gap={12}>
        <div>
          <Flex align="center" gap={8} wrap>
            <Typography.Title level={4} style={{ margin: 0 }}>
              全局设置与概览
            </Typography.Title>
            {dirty && <Tag color="warning">有未保存修改</Tag>}
          </Flex>
          <Typography.Text
            type="secondary"
            style={{ display: 'inline-block', marginTop: 4 }}
          >
            管理智能监控总开关、查看今日漏斗看板并配置全局静音与日配额。
          </Typography.Text>
        </div>
        <Button icon={<ReloadOutlined />} onClick={() => void loadAll()}>
          刷新
        </Button>
      </Flex>

      <Card
        size="small"
        title="智能监控总开关"
        extra={
          <Switch
            checked
            loading={toggling}
            checkedChildren="已启用"
            unCheckedChildren="已关闭"
            onChange={(checked) => {
              if (!checked) handleDisableModule();
            }}
          />
        }
      >
        <Typography.Text type="secondary" style={{ fontSize: 13 }}>
          开关保存在系统运行时配置中（即时生效，无需修改 .env
          或重启服务）；关闭后不会删除已有规则与历史命中记录。
        </Typography.Text>
      </Card>

      {overview && (
        <Card size="small" title="今日监控漏斗">
          <Flex align="center" wrap gap={8} style={{ marginBottom: 14 }}>
            <Space size={8} wrap>
              <Tag color={overview.active ? 'success' : 'warning'}>
                {overview.active ? '后台监听运行中' : '未运行'}
              </Tag>
              <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                {overview.dateKey} · {overview.timezone}
              </Typography.Text>
            </Space>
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
                    patchSettings((prev) => ({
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
                    patchSettings((prev) => ({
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
                    patchSettings((prev) => ({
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
                    patchSettings((prev) => ({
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
                    patchSettings((prev) => ({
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
                    patchSettings((prev) => ({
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
                    patchSettings((prev) => ({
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
