import { useEffect, useState } from 'react';
import { Flex, Result, Tabs, Typography } from 'antd';
import type {
  AdminMonitorCapabilitiesResponse,
  MonitorRuleTemplate,
} from '@contracts';
import { getMonitorCapabilities } from '../../api/admin';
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
  const path = useRoute();
  const location = useRouteLocation();
  const match = monitorRouteMatch(path);

  const [capabilities, setCapabilities] =
    useState<AdminMonitorCapabilitiesResponse | null>(null);
  const [selectedTemplate, setSelectedTemplate] =
    useState<MonitorRuleTemplate | null>(null);

  const activeTab = parseMonitorTab(routeQuery(location).get('tab'));

  useEffect(() => {
    if (!enabled) return;
    void getMonitorCapabilities()
      .then(setCapabilities)
      .catch(() => undefined);
  }, [enabled]);

  if (!enabled) {
    return (
      <Result
        status="info"
        title="智能监控功能未启用"
        subTitle="请在服务端环境变量中设置 MONITORS_ENABLED=true（并确保 ADMIN_MODE=manage 且已连接 MongoDB），重启服务后即可使用。"
      />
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
