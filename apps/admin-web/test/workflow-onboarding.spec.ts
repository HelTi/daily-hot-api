import type { AdminWorkflowPreviewItem } from '@contracts';
import { deriveDraftOnboardingState } from '../src/pages/workflows/utils/workflowOnboarding';

function makePreview(
  overrides: Partial<AdminWorkflowPreviewItem> = {},
): AdminWorkflowPreviewItem {
  return {
    previewId: 'prev-1',
    workflowId: 'wf-1',
    draftHash: 'hash-1',
    inputMode: 'live',
    state: 'success',
    snapshotId: 'snap-1',
    sourceSnapshotId: null,
    snapshotExpiresAt: '2026-12-09T00:00:00.000Z',
    windowStart: '2026-12-07T00:00:00.000Z',
    asOf: '2026-12-08T00:00:00.000Z',
    payload: { NasdaqIndex: 19850.25 },
    readerPreview: null,
    readerPreviewUnavailableReason: null,
    provenance: { '/NasdaqIndex': ['E1'] },
    evidenceMap: null,
    diagnostics: [],
    usedModel: 'deepseek-chat',
    usage: {
      searchCalls: 1,
      articleReads: 0,
      modelCalls: 1,
      promptTokens: 100,
      completionTokens: 50,
    },
    diff: null,
    errorCode: null,
    errorMessage: null,
    createdAt: '2026-12-08T00:00:00.000Z',
    finishedAt: '2026-12-08T00:00:05.000Z',
    ...overrides,
  };
}

describe('deriveDraftOnboardingState', () => {
  const baseServer = {
    visible: false,
    everPublished: false,
    archivedAt: null,
    draftHash: 'hash-1',
    versions: [],
  };

  test('starts at step 0 with fix_issues when validation issues exist', () => {
    const state = deriveDraftOnboardingState({
      server: baseServer,
      isDraftDirty: false,
      hasPendingEditorDraft: false,
      latestPreview: null,
      validationIssueCount: 2,
    });

    expect(state.shouldShow).toBe(true);
    expect(state.currentIndex).toBe(0);
    expect(state.primaryAction).toBe('fix_issues');
    expect(state.steps[0].description).toContain('2 项配置待修复');
  });

  test('prompts run_preview at step 0 before first matching preview succeeds', () => {
    const state = deriveDraftOnboardingState({
      server: baseServer,
      isDraftDirty: true,
      hasPendingEditorDraft: false,
      latestPreview: makePreview(),
      validationIssueCount: 0,
    });

    expect(state.shouldShow).toBe(true);
    expect(state.currentIndex).toBe(0);
    expect(state.primaryAction).toBe('run_preview');
    expect(state.steps[0].status).toBe('process');
  });

  test('advances to step 1 (save_version) once matching preview passes without versions', () => {
    const state = deriveDraftOnboardingState({
      server: baseServer,
      isDraftDirty: false,
      hasPendingEditorDraft: false,
      latestPreview: makePreview({ draftHash: 'hash-1', state: 'success' }),
      validationIssueCount: 0,
    });

    expect(state.shouldShow).toBe(true);
    expect(state.currentIndex).toBe(1);
    expect(state.primaryAction).toBe('save_version');
    expect(state.steps[0].status).toBe('finish');
    expect(state.steps[1].status).toBe('process');
  });

  test('advances to step 2 (publish_public) when matching version already saved', () => {
    const state = deriveDraftOnboardingState({
      server: {
        ...baseServer,
        versions: [
          {
            releaseId: 'rel-1',
            releaseNo: 1,
            parentReleaseId: null,
            restoredFromReleaseId: null,
            contractMajor: 1,
            draftHash: 'hash-1',
            schemaHash: 'schema-1',
            semanticsHash: 'sem-1',
            acquisitionHash: 'acq-1',
            nodeDependencies: [],
            sourceDependencies: [],
            createdAt: '2026-12-08T00:05:00.000Z',
            createdBy: 'admin',
          },
        ],
      },
      isDraftDirty: false,
      hasPendingEditorDraft: false,
      latestPreview: makePreview({ draftHash: 'hash-1', state: 'success' }),
      validationIssueCount: 0,
    });

    expect(state.shouldShow).toBe(true);
    expect(state.currentIndex).toBe(2);
    expect(state.primaryAction).toBe('publish_public');
    expect(state.matchingVersion?.releaseNo).toBe(1);
    expect(state.steps[1].status).toBe('finish');
    expect(state.steps[2].status).toBe('process');
  });

  test('hides onboarding bar for visible, previously published, or archived workflows', () => {
    expect(
      deriveDraftOnboardingState({
        server: { ...baseServer, visible: true, everPublished: true },
        isDraftDirty: false,
        hasPendingEditorDraft: false,
        latestPreview: null,
        validationIssueCount: 0,
      }).shouldShow,
    ).toBe(false);

    expect(
      deriveDraftOnboardingState({
        server: { ...baseServer, everPublished: true },
        isDraftDirty: false,
        hasPendingEditorDraft: false,
        latestPreview: null,
        validationIssueCount: 0,
      }).shouldShow,
    ).toBe(false);

    expect(
      deriveDraftOnboardingState({
        server: { ...baseServer, archivedAt: '2026-12-08T00:00:00.000Z' },
        isDraftDirty: false,
        hasPendingEditorDraft: false,
        latestPreview: null,
        validationIssueCount: 0,
      }).shouldShow,
    ).toBe(false);
  });
});
