import { Button, Card, Divider, Flex, Switch, Tag, Typography } from 'antd';
import {
  CheckCircleFilled,
  ExclamationCircleFilled,
  ExperimentOutlined,
  MinusCircleOutlined,
  SaveOutlined,
} from '@ant-design/icons';
import type {
  AdminMonitorCapabilitiesResponse,
  MonitorRuleConfig,
} from '@contracts';
import {
  buildMonitorChecklist,
  buildMonitorRuleNarrative,
} from './monitorHelpers';

interface RuleSummarySidebarProps {
  config: MonitorRuleConfig;
  capabilities: AdminMonitorCapabilitiesResponse | null;
  hotTitleMap: Map<string, string>;
  xAccountLabelMap: Map<string, string>;
  isEdit: boolean;
  dirty: boolean;
  saving: boolean;
  dryRunning: boolean;
  onToggleEnabled: (enabled: boolean) => void;
  onSave: () => void;
  onOpenDryRun: () => void;
  onJumpToSection: (sectionId: string) => void;
}

export function RuleSummarySidebar({
  config,
  capabilities,
  hotTitleMap,
  xAccountLabelMap,
  isEdit,
  dirty,
  saving,
  dryRunning,
  onToggleEnabled,
  onSave,
  onOpenDryRun,
  onJumpToSection,
}: RuleSummarySidebarProps) {
  const narrative = buildMonitorRuleNarrative(
    config,
    hotTitleMap,
    xAccountLabelMap,
  );
  const checklist = buildMonitorChecklist(config, capabilities);
  const missingCount = checklist.filter(
    (item) => item.status === 'missing',
  ).length;

  const pipelineSteps = [
    {
      label: '盯哪里',
      value: narrative.sourceText,
      muted: !narrative.sourceReady,
    },
    { label: '粗筛', value: narrative.filterText, muted: false },
    {
      label: '精判',
      value: narrative.aiText,
      muted: !narrative.aiReady,
    },
    { label: '背景', value: narrative.searchText, muted: false },
    { label: '通知', value: narrative.deliveryText, muted: false },
  ];

  return (
    <Card
      size="small"
      className="monitor-summary-card"
      title={
        <Flex align="center" justify="space-between" gap={8}>
          <span>规则实时预览</span>
          {dirty && (
            <Tag color="warning" style={{ margin: 0 }}>
              未保存
            </Tag>
          )}
        </Flex>
      }
    >
      <Flex vertical gap={14}>
        <Flex vertical gap={8}>
          {pipelineSteps.map((step) => (
            <div key={step.label} className="monitor-summary-step">
              <span className="monitor-summary-step-label">{step.label}</span>
              <Typography.Text
                type={step.muted ? 'warning' : undefined}
                style={{ fontSize: 13, lineHeight: 1.5 }}
              >
                {step.value}
              </Typography.Text>
            </div>
          ))}
        </Flex>

        <Divider style={{ margin: 0 }} />

        <Flex vertical gap={6}>
          <Flex justify="space-between" align="center">
            <Typography.Text strong style={{ fontSize: 13 }}>
              配置体检
            </Typography.Text>
            {missingCount === 0 ? (
              <Tag color="success" style={{ margin: 0 }}>
                可保存
              </Tag>
            ) : (
              <Tag color="default" style={{ margin: 0 }}>
                待补全 {missingCount} 项
              </Tag>
            )}
          </Flex>
          {checklist.map((item) => {
            const interactive = item.status !== 'done';
            return (
              <button
                key={item.key}
                type="button"
                className={`monitor-checklist-item${interactive ? ' is-actionable' : ''}`}
                onClick={() => onJumpToSection(item.sectionId)}
              >
                {item.status === 'done' ? (
                  <CheckCircleFilled
                    className="monitor-checklist-icon is-done"
                    aria-hidden
                  />
                ) : item.status === 'warning' ? (
                  <ExclamationCircleFilled
                    className="monitor-checklist-icon is-warning"
                    aria-hidden
                  />
                ) : (
                  <MinusCircleOutlined
                    className="monitor-checklist-icon is-missing"
                    aria-hidden
                  />
                )}
                <span className="monitor-checklist-content">
                  <span className="monitor-checklist-label">{item.label}</span>
                  <span className="monitor-checklist-detail">
                    {item.detail}
                  </span>
                </span>
              </button>
            );
          })}
        </Flex>

        <Divider style={{ margin: 0 }} />

        <Flex vertical gap={10}>
          <Flex justify="space-between" align="center">
            <Typography.Text style={{ fontSize: 13 }}>
              {isEdit ? '规则启用状态' : '保存后立即启用'}
            </Typography.Text>
            <Switch
              size="small"
              checked={config.enabled}
              checkedChildren="启用"
              unCheckedChildren="停用"
              onChange={onToggleEnabled}
            />
          </Flex>
          <Button
            type="primary"
            block
            icon={<SaveOutlined />}
            loading={saving}
            onClick={onSave}
          >
            {isEdit ? '保存修改' : '保存规则'}
          </Button>
          <Button
            block
            icon={<ExperimentOutlined />}
            loading={dryRunning}
            onClick={onOpenDryRun}
          >
            用历史数据试跑
          </Button>
        </Flex>
      </Flex>
    </Card>
  );
}
