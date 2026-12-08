import type { ReactNode } from 'react';
import { SafetyCertificateOutlined } from '@ant-design/icons';
import { Alert, Button, Drawer, Flex, Tabs } from 'antd';
import type {
  AdminWorkflowDetail,
  AdminWorkflowPreviewItem,
  WorkflowEditorDraft,
  WorkflowEditorLayout,
  WorkflowNodeCapabilityInfo,
  WorkflowSpecV1,
} from '@contracts';
import type { WorkflowEditorIssue } from '../../utils/workflowFieldResolver';
import { WorkflowPreviewPanel } from './WorkflowPreviewPanel';
import { WorkflowValidationPanel } from './WorkflowValidationPanel';

export type WorkflowDebugTab = 'validation' | 'preview';

interface WorkflowDebugDrawerProps {
  open: boolean;
  activeTab: WorkflowDebugTab;
  onChangeTab: (tab: WorkflowDebugTab) => void;
  onClose: () => void;
  workflowId: string;
  server: AdminWorkflowDetail;
  draft: WorkflowEditorDraft;
  layout: WorkflowEditorLayout | null;
  capabilities: readonly WorkflowNodeCapabilityInfo[];
  hotSourceTitleMap: ReadonlyMap<string, string>;
  issues: readonly WorkflowEditorIssue[];
  validating: boolean;
  validationError: string | null;
  onValidateNow: () => void;
  preview: AdminWorkflowPreviewItem | null;
  isPreviewStale: boolean;
  previewRunning: boolean;
  animateNodeStatuses: boolean;
  previewError: string | null;
  previewActions?: ReactNode;
  /** 轮询自动重试耗尽后，用同一个 previewId 继续获取结果。 */
  onRetryPreview?: () => void;
  onLocateIssue: (target: { nodeId?: string; edgeId?: string }) => void;
  onTriggerLivePreview?: () => void;
  canReplaySnapshot?: boolean;
  snapshotExpired?: boolean;
  onTriggerReplayPreview?: () => void;
  previewRunMode?: 'live' | 'replay' | null;
  onApplyCompiledSuggestion: (spec: WorkflowSpecV1) => void;
  onApplyScheduleSuggestion: (
    plan: Record<string, unknown>,
    timezone: string,
  ) => void;
}

export function WorkflowDebugDrawer({
  open,
  activeTab,
  onChangeTab,
  onClose,
  workflowId,
  server,
  draft,
  layout,
  capabilities,
  hotSourceTitleMap,
  issues,
  validating,
  validationError,
  onValidateNow,
  preview,
  isPreviewStale,
  previewRunning,
  animateNodeStatuses,
  previewError,
  previewActions,
  onRetryPreview,
  onLocateIssue,
  onTriggerLivePreview,
  canReplaySnapshot,
  snapshotExpired,
  onTriggerReplayPreview,
  previewRunMode,
  onApplyCompiledSuggestion,
  onApplyScheduleSuggestion,
}: WorkflowDebugDrawerProps) {
  return (
    <Drawer
      title="校验与调试"
      size="min(660px, 100vw)"
      open={open}
      onClose={onClose}
      closable={{ placement: 'end', 'aria-label': '关闭校验与调试' }}
      classNames={{ body: 'wf-debug-body' }}
    >
      <Tabs
        activeKey={activeTab}
        onChange={(key) => onChangeTab(key as WorkflowDebugTab)}
        items={[
          {
            key: 'validation',
            label: `校验问题（${issues.length}）`,
            children: (
              <Flex vertical gap={12}>
                <Flex justify="end">
                  <Button
                    size="small"
                    icon={<SafetyCertificateOutlined />}
                    loading={validating}
                    onClick={onValidateNow}
                  >
                    立即校验
                  </Button>
                </Flex>
                {validationError && (
                  <Alert type="error" showIcon message={validationError} />
                )}
                <WorkflowValidationPanel
                  draft={draft}
                  layout={layout}
                  capabilities={capabilities}
                  issues={issues}
                  onLocateIssue={onLocateIssue}
                />
              </Flex>
            ),
          },
          {
            key: 'preview',
            label: '试跑与 AI 辅助',
            children: (
              <Flex vertical gap={12}>
                {previewError && (
                  <Alert
                    type="error"
                    showIcon
                    message="试跑请求未成功"
                    description={previewError}
                    action={
                      onRetryPreview ? (
                        <Button size="small" onClick={onRetryPreview}>
                          重试获取
                        </Button>
                      ) : undefined
                    }
                  />
                )}
                {previewActions}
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
                  animateNodeStatuses={animateNodeStatuses}
                  onTriggerLivePreview={onTriggerLivePreview}
                  canReplaySnapshot={canReplaySnapshot}
                  snapshotExpired={snapshotExpired}
                  onTriggerReplayPreview={onTriggerReplayPreview}
                  previewRunMode={previewRunMode}
                  onApplyCompiledSuggestion={onApplyCompiledSuggestion}
                  onApplyScheduleSuggestion={onApplyScheduleSuggestion}
                  onLocateNode={(nodeId) => onLocateIssue({ nodeId })}
                />
              </Flex>
            ),
          },
        ]}
      />
    </Drawer>
  );
}
