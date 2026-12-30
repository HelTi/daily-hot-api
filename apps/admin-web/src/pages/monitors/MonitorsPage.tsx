import { useEffect, useState } from 'react';
import { App as AntdApp, Button, Card, Result, Space } from 'antd';
import type {
  AdminMonitorCapabilitiesResponse,
  MonitorRuleTemplate,
} from '@contracts';
import {
  describeAdminError,
  getMonitorCapabilities,
  getSettings,
  updateSettings,
} from '../../api/admin';
import { useSession } from '../../hooks/useSession';
import { navigate, routeQuery, useRoute, useRouteLocation } from '../../router';
import { MonitorHitsPage } from './MonitorHitsPage';
import { MonitorRulesPage } from './MonitorRulesPage';
import { MonitorSettingsPage } from './MonitorSettingsPage';
import {
  monitorRouteMatch,
  MONITORS_NEW_PATH,
  MONITORS_RULES_PATH,
} from './navigation';
import { RuleEditorPage } from './RuleEditorPage';

interface MonitorsPageProps {
  enabled: boolean;
}

export function MonitorsPage({ enabled }: MonitorsPageProps) {
  const { message } = AntdApp.useApp();
  const { refreshSession } = useSession();
  const path = useRoute();
  const location = useRouteLocation();
  const match = monitorRouteMatch(path);
  const needsCapabilities =
    match?.view === 'rules' || match?.view === 'new' || match?.view === 'edit';

  const [capabilities, setCapabilities] =
    useState<AdminMonitorCapabilitiesResponse | null>(null);
  const [selectedTemplate, setSelectedTemplate] =
    useState<MonitorRuleTemplate | null>(null);
  const [enabling, setEnabling] = useState(false);

  useEffect(() => {
    window.scrollTo({ top: 0 });
  }, [path]);

  useEffect(() => {
    if (!enabled || !needsCapabilities || capabilities !== null) return;
    void getMonitorCapabilities()
      .then(setCapabilities)
      .catch(() => undefined);
  }, [enabled, needsCapabilities, capabilities]);

  const handleEnableNow = async () => {
    setEnabling(true);
    try {
      const current = await getSettings();
      await updateSettings({
        baseRevision: current.revision,
        set: { MONITORS_ENABLED: true },
        reset: [],
      });
      await refreshSession();
      message.success('智能监控已启用');
    } catch (err) {
      message.error(`启用失败：${describeAdminError(err)}`);
    } finally {
      setEnabling(false);
    }
  };

  if (!enabled) {
    return (
      <Card>
        <Result
          status="info"
          title="智能监控尚未启用"
          subTitle="无需修改 .env 或重启服务，可直接在此一键启用，或在「配置 → 运行时配置 → 智能监控」中切换。"
          extra={
            <Space wrap>
              <Button
                type="primary"
                loading={enabling}
                onClick={() => void handleEnableNow()}
              >
                立即启用智能监控
              </Button>
              <Button onClick={() => navigate('/settings?tab=monitors')}>
                前往运行时配置
              </Button>
            </Space>
          }
        />
      </Card>
    );
  }

  if (match?.view === 'rules') {
    return (
      <MonitorRulesPage
        capabilities={capabilities}
        onCreateNew={() => {
          setSelectedTemplate(null);
          navigate(MONITORS_NEW_PATH);
        }}
        onSelectTemplate={(tpl) => {
          setSelectedTemplate(tpl);
          navigate(MONITORS_NEW_PATH);
        }}
      />
    );
  }

  if (match?.view === 'new') {
    return (
      <RuleEditorPage
        key="new"
        initialTemplate={selectedTemplate}
        capabilities={capabilities}
      />
    );
  }

  if (match?.view === 'edit') {
    const autoDryRun = routeQuery(location).get('dryRun') === '1';
    return (
      <RuleEditorPage
        key={match.id}
        ruleId={match.id}
        capabilities={capabilities}
        autoDryRun={autoDryRun}
      />
    );
  }

  if (match?.view === 'hits') {
    return <MonitorHitsPage />;
  }

  if (match?.view === 'settings') {
    return <MonitorSettingsPage />;
  }

  return (
    <Result
      status="404"
      title="页面不存在"
      extra={
        <Button type="primary" onClick={() => navigate(MONITORS_RULES_PATH)}>
          返回监控规则
        </Button>
      }
    />
  );
}
