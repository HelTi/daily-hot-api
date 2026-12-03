import { useMemo, useState } from 'react';
import {
  DownOutlined,
  ExclamationCircleOutlined,
  ExperimentOutlined,
  UpOutlined,
} from '@ant-design/icons';
import { Badge, Button, Space, Tabs, Typography } from 'antd';
import type {
  AdminWorkflowDetail,
  AdminWorkflowPreviewItem,
  WorkflowEditorDraft,
  WorkflowEditorLayout,
  WorkflowNodeCapabilityInfo,
  WorkflowSpecV1,
  WorkflowValidationIssue,
} from '@contracts';
import { collectInstantDraftIssues } from '../../utils/workflowFieldResolver';
import { WorkflowPreviewPanel } from './WorkflowPreviewPanel';
import { WorkflowValidationPanel } from './WorkflowValidationPanel';

export interface WorkflowDebugDockProps {
  workflowId: string;
  server: AdminWorkflowDetail | null;
  draft: WorkflowEditorDraft;
  layout: WorkflowEditorLayout | null;
  capabilities: readonly WorkflowNodeCapabilityInfo[];
  hotSourceTitleMap: ReadonlyMap<string, string>;
  serverIssues: readonly WorkflowValidationIssue[];
  preview: AdminWorkflowPreviewItem | null;
  isPreviewStale: boolean;
  previewRunning?: boolean;
  defaultCollapsed?: boolean;
  onLocateIssue: (target: { nodeId?: string; edgeId?: string }) => void;
  onTriggerLivePreview?: () => void;
  onApplyCompiledSuggestion: (spec: WorkflowSpecV1) => void;
  onApplyScheduleSuggestion?: (
    plan: Record<string, unknown>,
    timezone: string,
  ) => void;
}

export function WorkflowDebugDock({
  workflowId,
  server,
  draft,
  layout,
  capabilities,
  hotSourceTitleMap,
  serverIssues,
  preview,
  isPreviewStale,
  previewRunning = false,
  defaultCollapsed = false,
  onLocateIssue,
  onTriggerLivePreview,
  onApplyCompiledSuggestion,
  onApplyScheduleSuggestion,
}: WorkflowDebugDockProps) {
  const [collapsed, setCollapsed] = useState(defaultCollapsed);
  const [activeTab, setActiveTab] = useState<'validation' | 'preview'>(
    'validation',
  );

  const issueCount = useMemo(() => {
    const instant = collectInstantDraftIssues(draft, layout, capabilities);
    const seen = new Set<string>();
    for (const item of instant) {
      seen.add(
        `${item.code}::${item.path}::${item.nodeId ?? ''}::${item.edgeId ?? ''}`,
      );
    }
    for (const item of serverIssues) {
      seen.add(
        `${item.code}::${item.path}::${item.nodeId ?? ''}::${item.edgeId ?? ''}`,
      );
    }
    return seen.size;
  }, [capabilities, draft, layout, serverIssues]);

  return (
    <section className="wf-debug-dock" aria-label="校验与试跑调试面板">
      <div className="wf-debug-dock-header">
        <Space size={12}>
          <Typography.Text strong>校验与调试</Typography.Text>
          <Badge
            count={issueCount}
            showZero
            color={issueCount > 0 ? '#dc2626' : '#16a34a'}
          />
          {preview ? (
            <Typography.Text type="secondary" style={{ fontSize: 12 }}>
              最近试跑：{preview.state}
              {isPreviewStale ? '（对应较早版本）' : ''}
            </Typography.Text>
          ) : null}
        </Space>

        <Button
          size="small"
          type="text"
          icon={collapsed ? <UpOutlined /> : <DownOutlined />}
          onClick={() => setCollapsed((prev) => !prev)}
        >
          {collapsed ? '展开调试面板' : '收起调试面板'}
        </Button>
      </div>

      {!collapsed ? (
        <div className="wf-debug-dock-body">
          <Tabs
            size="small"
            activeKey={activeTab}
            onChange={(key) => setActiveTab(key as 'validation' | 'preview')}
            items={[
              {
                key: 'validation',
                label: (
                  <Space size={4}>
                    <ExclamationCircleOutlined />
                    <span>校验问题（{issueCount}）</span>
                  </Space>
                ),
                children: (
                  <WorkflowValidationPanel
                    draft={draft}
                    layout={layout}
                    capabilities={capabilities}
                    serverIssues={serverIssues}
                    onLocateIssue={onLocateIssue}
                  />
                ),
              },
              {
                key: 'preview',
                label: (
                  <Space size={4}>
                    <ExperimentOutlined />
                    <span>试跑调试与 AI 辅助</span>
                  </Space>
                ),
                children: (
                  <WorkflowPreviewPanel
                    workflowId={workflowId}
                    server={server}
                    draft={draft}
                    layout={layout}
                    capabilities={capabilities}
                    hotSourceTitleMap={hotSourceTitleMap}
                    preview={preview}
                    isPreviewStale={isPreviewStale}
                    previewRunning={previewRunning}
                    onTriggerLivePreview={onTriggerLivePreview}
                    onApplyCompiledSuggestion={onApplyCompiledSuggestion}
                    onApplyScheduleSuggestion={onApplyScheduleSuggestion}
                    onLocateNode={(nodeId) => onLocateIssue({ nodeId })}
                  />
                ),
              },
            ]}
          />
        </div>
      ) : null}
    </section>
  );
}
