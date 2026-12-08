import type {
  AdminWorkflowDetail,
  AdminWorkflowPreviewItem,
  AdminWorkflowVersionItem,
} from '@contracts';

export type DraftOnboardingStepKey =
  'configure_preview' | 'save_version' | 'publish_public';

export interface DraftOnboardingStep {
  key: DraftOnboardingStepKey;
  title: string;
  description: string;
  status: 'finish' | 'process' | 'wait';
}

export interface DraftOnboardingState {
  shouldShow: boolean;
  currentIndex: 0 | 1 | 2;
  steps: [DraftOnboardingStep, DraftOnboardingStep, DraftOnboardingStep];
  primaryAction:
    'fix_issues' | 'run_preview' | 'save_version' | 'publish_public';
  matchingVersion: AdminWorkflowVersionItem | null;
}

export interface DeriveDraftOnboardingInput {
  server: Pick<
    AdminWorkflowDetail,
    'visible' | 'everPublished' | 'archivedAt' | 'draftHash' | 'versions'
  >;
  isDraftDirty: boolean;
  hasPendingEditorDraft: boolean;
  latestPreview: AdminWorkflowPreviewItem | null;
  validationIssueCount: number;
}

/**
 * 为“尚未上线的新建草稿”推导精简的 3 步首次上线引导状态：
 * ① 配置并试跑 -> ② 保存版本 -> ③ 上线公开。
 * 已上线、曾上线或已归档的栏目不显示该引导条。
 */
export function deriveDraftOnboardingState(
  input: DeriveDraftOnboardingInput,
): DraftOnboardingState {
  const {
    server,
    isDraftDirty,
    hasPendingEditorDraft,
    latestPreview,
    validationIssueCount,
  } = input;

  const shouldShow =
    !server.visible && !server.everPublished && !server.archivedAt;

  const cleanSavedDraft = !isDraftDirty && !hasPendingEditorDraft;
  const hasFreshPreviewSuccess =
    cleanSavedDraft &&
    validationIssueCount === 0 &&
    latestPreview?.state === 'success' &&
    latestPreview.draftHash === server.draftHash &&
    latestPreview.payload !== null;

  const matchingVersion = cleanSavedDraft
    ? (server.versions.find((v) => v.draftHash === server.draftHash) ?? null)
    : null;

  const step1Done = hasFreshPreviewSuccess;
  const step2Done = Boolean(matchingVersion);
  const currentIndex: 0 | 1 | 2 = !step1Done ? 0 : !step2Done ? 1 : 2;

  const primaryAction: DraftOnboardingState['primaryAction'] =
    currentIndex === 0
      ? validationIssueCount > 0
        ? 'fix_issues'
        : 'run_preview'
      : currentIndex === 1
        ? 'save_version'
        : 'publish_public';

  let step1Desc: string;
  if (validationIssueCount > 0) {
    step1Desc = `还有 ${validationIssueCount} 项配置待修复`;
  } else if (isDraftDirty || hasPendingEditorDraft) {
    step1Desc = '画布有未保存改动，保存后试跑';
  } else if (latestPreview?.state === 'failed') {
    step1Desc = '上次试跑未通过，调整后重跑';
  } else if (hasFreshPreviewSuccess) {
    step1Desc = '已拿到有效试跑结果';
  } else {
    step1Desc = '先跑通一次真实试跑验证结果';
  }

  const step2Desc = matchingVersion
    ? `已固化版本 #${matchingVersion.releaseNo}`
    : step1Done
      ? '锁定当前配置为不可变版本'
      : '试跑通过后保存执行版本';

  const step3Desc =
    currentIndex === 2
      ? hasFreshPreviewSuccess
        ? '可直接使用本次试跑结果上线首期'
        : '点击一键上线即可生成公开地址'
      : '生成公开 JSON API 与阅读页入口';

  const steps: DraftOnboardingState['steps'] = [
    {
      key: 'configure_preview',
      title: '① 配置并试跑',
      description: step1Desc,
      status: step1Done ? 'finish' : 'process',
    },
    {
      key: 'save_version',
      title: '② 保存版本',
      description: step2Desc,
      status: step2Done ? 'finish' : currentIndex === 1 ? 'process' : 'wait',
    },
    {
      key: 'publish_public',
      title: '③ 上线公开',
      description: step3Desc,
      status: currentIndex === 2 ? 'process' : 'wait',
    },
  ];

  return {
    shouldShow,
    currentIndex,
    steps,
    primaryAction,
    matchingVersion,
  };
}
