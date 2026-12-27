import { useEffect, useState } from 'react';
import {
  App as AntdApp,
  Button,
  Card,
  Flex,
  Result,
  Space,
  Tabs,
  Typography,
} from 'antd';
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
import { HitsTab } from './HitsTab';
import {
  monitorRouteMatch,
  MONITORS_NEW_PATH,
  MONITORS_PATH,
} from './navigation';
import { RuleEditorPage } from './RuleEditorPage';
import { RulesTab } from './RulesTab';
import { SettingsTab } from './SettingsTab';

type MonitorTabKey = 'rules' | 'hits' | 'settings';

function parseMonitorTab(raw: string | null): MonitorTabKey {
  if (raw === 'hits' || raw === 'settings') return raw;
  return 'rules';
}

interface MonitorsPageProps {
  enabled: boolean;
}

export function MonitorsPage({ enabled }: MonitorsPageProps) {
  const { message } = AntdApp.useApp();
  const { refreshSession } = useSession();
  const path = useRoute();
  const location = useRouteLocation();
  const match = monitorRouteMatch(path);

  const [capabilities, setCapabilities] =
    useState<AdminMonitorCapabilitiesResponse | null>(null);
  const [selectedTemplate, setSelectedTemplate] =
    useState<MonitorRuleTemplate | null>(null);
  const [enabling, setEnabling] = useState(false);

  const activeTab = parseMonitorTab(routeQuery(location).get('tab'));

  useEffect(() => {
    if (!enabled) return;
    void getMonitorCapabilities()
      .then(setCapabilities)
      .catch(() => undefined);
  }, [enabled]);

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

  if (match?.view === 'new') {
    return (
      <RuleEditorPage
        initialTemplate={selectedTemplate}
        capabilities={capabilities}
      />
    );
  }

  if (match?.view === 'edit') {
    const autoDryRun = routeQuery(location).get('dryRun') === '1';
    return (
      <RuleEditorPage
        ruleId={match.id}
        capabilities={capabilities}
        autoDryRun={autoDryRun}
      />
    );
  }

  const handleTabChange = (key: string) => {
    const next = parseMonitorTab(key);
    navigate(next === 'rules' ? MONITORS_PATH : `${MONITORS_PATH}?tab=${next}`);
  };

  return (
    <Flex vertical gap={12} style={{ minWidth: 0 }}>
      <div>
        <Typography.Title level={4} style={{ marginBottom: 4 }}>
          智能监控
        </Typography.Title>
        <Typography.Text type="secondary">
          统一监听 X
          帖子与热榜/快讯增量，命中后自动联网补充背景并按规则合并邮件推送。
        </Typography.Text>
      </div>

      <Tabs
        activeKey={activeTab}
        onChange={handleTabChange}
        items={[
          {
            key: 'rules',
            label: '监控规则',
            children: (
              <RulesTab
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
            ),
          },
          {
            key: 'hits',
            label: '命中与推送',
            children: <HitsTab />,
          },
          {
            key: 'settings',
            label: '全局设置与概览',
            children: <SettingsTab />,
          },
        ]}
      />
    </Flex>
  );
}
