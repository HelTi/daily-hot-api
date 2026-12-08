import {
  ExclamationCircleOutlined,
  PlayCircleOutlined,
  RocketOutlined,
  SaveOutlined,
} from '@ant-design/icons';
import { Button, Flex, Space, Steps, Tag, Typography } from 'antd';
import type { DraftOnboardingState } from '../utils/workflowOnboarding';

export interface WorkflowDraftOnboardingBarProps {
  state: DraftOnboardingState;
  validationIssueCount: number;
  isDraftDirty: boolean;
  previewRunning: boolean;
  savingVersion: boolean;
  publishing: boolean;
  onOpenValidation: () => void;
  onRunPreview: () => void;
  onSaveVersion: () => void;
  onOpenPublishWizard: () => void;
  onDismiss: () => void;
}

export function WorkflowDraftOnboardingBar({
  state,
  validationIssueCount,
  isDraftDirty,
  previewRunning,
  savingVersion,
  publishing,
  onOpenValidation,
  onRunPreview,
  onSaveVersion,
  onOpenPublishWizard,
  onDismiss,
}: WorkflowDraftOnboardingBarProps) {
  if (!state.shouldShow) return null;

  return (
    <section className="wf-onboarding-bar" aria-label="首次上线三步引导">
      <Flex
        justify="space-between"
        align="center"
        gap={12}
        wrap
        style={{ marginBottom: 8 }}
      >
        <Space size={8} wrap>
          <Tag color="blue" style={{ marginInlineEnd: 0 }}>
            首次上线 3 步引导
          </Tag>
          <Typography.Text type="secondary" style={{ fontSize: 12 }}>
            当前栏目尚未对外公开，只需按下方 3
            步完成调试即可上线；日常改词可用「实时试跑 / 快照重跑」验证。
          </Typography.Text>
        </Space>
        <Space size={8} wrap>
          {state.primaryAction === 'fix_issues' && (
            <Button
              size="small"
              danger
              icon={<ExclamationCircleOutlined />}
              onClick={onOpenValidation}
            >
              查看 {validationIssueCount} 项待修复
            </Button>
          )}
          {state.primaryAction === 'run_preview' && (
            <Button
              size="small"
              type="primary"
              icon={<PlayCircleOutlined />}
              loading={previewRunning}
              onClick={onRunPreview}
            >
              {isDraftDirty ? '保存并试跑' : '立即试跑'}
            </Button>
          )}
          {state.primaryAction === 'save_version' && (
            <Space size={6}>
              <Button
                size="small"
                type="primary"
                icon={<SaveOutlined />}
                loading={savingVersion}
                onClick={onSaveVersion}
              >
                保存执行版本
              </Button>
              <Button size="small" type="link" onClick={onOpenPublishWizard}>
                直接一键上线
              </Button>
            </Space>
          )}
          {state.primaryAction === 'publish_public' && (
            <Button
              size="small"
              type="primary"
              icon={<RocketOutlined />}
              loading={publishing}
              onClick={onOpenPublishWizard}
            >
              一键上线公开
            </Button>
          )}
          <Button size="small" type="text" onClick={onDismiss}>
            收起
          </Button>
        </Space>
      </Flex>

      <Steps
        size="small"
        current={state.currentIndex}
        items={state.steps.map((step) => ({
          title: step.title,
          description: step.description,
          status: step.status,
        }))}
      />
    </section>
  );
}
