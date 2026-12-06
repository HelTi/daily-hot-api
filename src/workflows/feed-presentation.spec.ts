import type { PublicWorkflowEdition } from '../database/repositories/workflow-result.repository';
import type {
  Workflow,
  WorkflowPublicationBatch,
} from '../database/schemas/workflow.schema';
import {
  computeFeedStatus,
  FEED_GRACE_PERIOD_MS,
  formatCardPublishedAt,
  formatScheduleSummary,
  formatTimezoneLabel,
  presentReaderStatus,
} from './feed-presentation';

function makeWorkflow(overrides: Partial<Workflow> = {}): Workflow {
  return {
    _id: 'wf-1',
    slug: 'ai-tool-updates',
    name: 'AI 工具更新',
    purpose: '追踪官方更新',
    maintenanceNote: '',
    editRevision: 2,
    scheduleRevision: 1,
    draftSpec: {} as Workflow['draftSpec'],
    draftHash: 'h1',
    latestReleaseId: 'rel-1',
    activeReleaseId: 'rel-1',
    everPublished: true,
    archivedAt: null,
    scheduleEnabled: true,
    schedulePlan: { frequency: 'daily', time: '09:00' },
    cronExpression: '0 9 * * *',
    timezone: 'Asia/Shanghai',
    nextRunAt: null,
    dailyLimits: { searchCalls: 50, articleReads: 50, modelCalls: 20 },
    publication: {
      visible: true,
      cycleId: 'cycle-1',
      deliveryMode: 'reader_and_api',
      activeMajor: 1,
      batches: [],
    },
    pendingSlot: null,
    majorContracts: {},
    updatedBy: 'admin',
    ...overrides,
  };
}

function makeBatch(
  overrides: Partial<WorkflowPublicationBatch> = {},
): WorkflowPublicationBatch {
  return {
    major: 1,
    batchId: 'batch-1',
    releaseId: 'rel-1',
    openedAt: new Date('2026-11-01T00:00:00.000Z'),
    closedAt: null,
    firstIssueId: 'issue-1',
    schemaHash: 'sh-1',
    semanticsHash: 'sem-1',
    ...overrides,
  };
}

function makeEdition(
  overrides: Partial<PublicWorkflowEdition> = {},
): PublicWorkflowEdition {
  return {
    _id: 'issue-1',
    workflowId: 'wf-1',
    releaseId: 'rel-1',
    contractMajor: 1,
    cycleId: 'cycle-1',
    batchId: 'batch-1',
    windowStart: new Date('2026-11-09T01:00:00.000Z'),
    asOf: new Date('2026-11-10T01:00:00.000Z'), // 09:00 Asia/Shanghai
    issuedAt: new Date('2026-11-10T01:01:00.000Z'),
    lastCheckedAt: new Date('2026-11-10T01:01:00.000Z'),
    observedThrough: new Date('2026-11-10T01:00:30.000Z'),
    outcome: 'edition',
    coverage: 'complete',
    partialReasons: [],
    checkedSourceNames: ['OpenAI', 'Cursor'],
    validItemCount: 3,
    payload: { updates: [] },
    payloadHash: 'ph-1',
    correctsIssueId: null,
    correctionConfirmedAt: null,
    ...overrides,
  };
}

describe('feed-presentation', () => {
  it('computes current status when latest edition covers expected slot', () => {
    const wf = makeWorkflow();
    const batch = makeBatch();
    const edition = makeEdition();
    const status = computeFeedStatus({
      workflow: wf,
      major: 1,
      batch,
      latestEdition: edition,
      latestCheck: {
        asOf: edition.asOf,
        lastCheckedAt: edition.issuedAt,
        outcome: 'edition',
      },
      now: new Date('2026-11-10T02:00:00.000Z'), // 10:00 Shanghai
    });

    expect(status.contentState).toBe('items');
    expect(status.coverage).toBe('complete');
    expect(status.updateState).toBe('current');
    expect(status.migratedTo).toBeNull();
    expect(status.nextExpectedAt).not.toBeNull();

    const presentation = presentReaderStatus(status);
    expect(presentation.primaryBadges.length).toBeLessThanOrEqual(2);
    expect(presentation.coverageFootnote).toBeNull();
    expect(presentation.timezoneLabel).toBe('上海时间');
  });

  it('respects 10-minute grace period: updating within 10m, delayed after 10m or on failure', () => {
    const wf = makeWorkflow();
    const batch = makeBatch();
    // 上一期是昨天 09:00 Shanghai (2026-11-09T01:00Z)，今天 09:00 slot 是 2026-11-10T01:00Z
    const oldEdition = makeEdition({
      asOf: new Date('2026-11-09T01:00:00.000Z'),
      issuedAt: new Date('2026-11-09T01:01:00.000Z'),
    });

    // 宽限期内（+5 分钟）-> updating
    const withinGrace = computeFeedStatus({
      workflow: wf,
      major: 1,
      batch,
      latestEdition: oldEdition,
      latestCheck: null,
      now: new Date('2026-11-10T01:05:00.000Z'),
    });
    expect(withinGrace.updateState).toBe('updating');

    // 宽限期内但已显式失败 -> delayed
    const failedWithinGrace = computeFeedStatus({
      workflow: wf,
      major: 1,
      batch,
      latestEdition: oldEdition,
      latestCheck: null,
      expectedSlotState: 'failed',
      now: new Date('2026-11-10T01:05:00.000Z'),
    });
    expect(failedWithinGrace.updateState).toBe('delayed');

    // 超过宽限期（+10m + 1s）-> delayed
    const pastGrace = computeFeedStatus({
      workflow: wf,
      major: 1,
      batch,
      latestEdition: oldEdition,
      latestCheck: null,
      now: new Date(
        new Date('2026-11-10T01:00:00.000Z').getTime() +
          FEED_GRACE_PERIOD_MS +
          1000,
      ),
    });
    expect(pastGrace.updateState).toBe('delayed');
  });

  it('uses the real previous hourly slot for expectedFor and delay detection (regression: 500-slot truncation)', () => {
    const wf = makeWorkflow({
      schedulePlan: { frequency: 'hours', interval: 1, minute: 0 },
      cronExpression: '0 * * * *',
    });
    const batch = makeBatch();
    // 上一期是 12:00Z（20:00 上海时间），13:00Z 档期尚未交付
    const oldEdition = makeEdition({
      asOf: new Date('2026-12-15T12:00:00.000Z'),
      issuedAt: new Date('2026-12-15T12:01:00.000Z'),
    });
    const status = computeFeedStatus({
      workflow: wf,
      major: 1,
      batch,
      latestEdition: oldEdition,
      latestCheck: null,
      now: new Date('2026-12-15T13:30:00.000Z'),
    });

    // 旧实现会把上一档算成 4–5 小时前并误判为 current
    expect(status.expectedFor).toBe('2026-12-15T13:00:00.000Z');
    expect(status.updateState).toBe('delayed');
  });

  it('does not report a healthy monthly channel as delayed (regression: monthly previous slot)', () => {
    const wf = makeWorkflow({
      schedulePlan: { frequency: 'monthly', dayOfMonth: 1, time: '09:00' },
      cronExpression: '0 9 1 * *',
    });
    const batch = makeBatch();
    // 12-01 09:00 上海时间（01:00Z）正常出刊，12-15 查询
    const edition = makeEdition({
      asOf: new Date('2026-12-01T01:00:00.000Z'),
      issuedAt: new Date('2026-12-01T01:01:00.000Z'),
    });
    const status = computeFeedStatus({
      workflow: wf,
      major: 1,
      batch,
      latestEdition: edition,
      latestCheck: {
        asOf: new Date('2026-12-01T01:00:00.000Z'),
        lastCheckedAt: new Date('2026-12-01T01:01:00.000Z'),
        outcome: 'edition',
      },
      now: new Date('2026-12-15T02:00:00.000Z'),
    });

    expect(status.expectedFor).toBe('2026-12-01T01:00:00.000Z');
    expect(status.updateState).toBe('current');
  });

  it('keeps current when no_change check covers expected slot and surfaces lastChecked info', () => {
    const wf = makeWorkflow();
    const batch = makeBatch();
    const oldEdition = makeEdition({
      asOf: new Date('2026-11-09T01:00:00.000Z'),
    });
    const status = computeFeedStatus({
      workflow: wf,
      major: 1,
      batch,
      latestEdition: oldEdition,
      latestCheck: {
        asOf: new Date('2026-11-10T01:00:00.000Z'),
        lastCheckedAt: new Date('2026-11-10T01:01:30.000Z'),
        outcome: 'no_change',
      },
      now: new Date('2026-11-10T03:00:00.000Z'),
    });

    expect(status.updateState).toBe('current');
    expect(status.checkOutcome).toBe('no_change');
    expect(status.lastCheckedFor).toBe('2026-11-10T01:00:00.000Z');
    expect(status.lastCheckedAt).toBe('2026-11-10T01:01:30.000Z');
  });

  it('enforces updateState priority frozen > paused and caps primaryBadges at 2 with partial as footnote', () => {
    const wf = makeWorkflow({
      scheduleEnabled: false,
      publication: {
        visible: true,
        cycleId: 'cycle-1',
        deliveryMode: 'reader_and_api',
        activeMajor: 2,
        batches: [],
      },
    });
    const closedBatch = makeBatch({
      closedAt: new Date('2026-11-10T00:00:00.000Z'),
    });
    const partialEmpty = makeEdition({
      validItemCount: 0,
      outcome: 'edition',
      coverage: 'partial',
      partialReasons: ['optional_source_unavailable', 'missing_published_at'],
    });

    const status = computeFeedStatus({
      workflow: wf,
      major: 1,
      batch: closedBatch,
      latestEdition: partialEmpty,
      latestCheck: null,
      now: new Date('2026-11-10T05:00:00.000Z'),
    });

    expect(status.contentState).toBe('empty');
    expect(status.updateState).toBe('frozen');
    expect(status.migratedTo).toBe('/api/feeds/ai-tool-updates/v2/latest');

    const presentation = presentReaderStatus(status);
    expect(presentation.primaryBadges.length).toBeLessThanOrEqual(2);
    expect(presentation.primaryBadges.map((b) => b.text)).toEqual([
      '本期无新增',
      '此版本已停止更新',
    ]);
    expect(presentation.coverageFootnote).toContain('部分可选来源暂不可用');
    expect(presentation.migratedToHref).toBe('/feeds/ai-tool-updates');
  });

  it('summarizes hourly plans with the real `hours` frequency enum', () => {
    expect(
      formatScheduleSummary(
        { frequency: 'hours', interval: 1, minute: 0 },
        true,
      ),
    ).toBe('每小时更新');
    expect(
      formatScheduleSummary(
        { frequency: 'hours', interval: 6, minute: 30 },
        true,
      ),
    ).toBe('每 6 小时更新');
    expect(formatScheduleSummary(null, true)).toBe('按需更新');
  });

  it('marks the current slot delayed immediately when a failed attempt exists', () => {
    const wf = makeWorkflow({
      schedulePlan: { frequency: 'hours', interval: 1, minute: 0 },
      cronExpression: '0 * * * *',
    });
    const oldEdition = makeEdition({
      asOf: new Date('2026-12-15T12:00:00.000Z'),
    });
    const status = computeFeedStatus({
      workflow: wf,
      major: 1,
      batch: makeBatch(),
      latestEdition: oldEdition,
      latestCheck: null,
      // 13:00Z 档失败，当前 13:05Z 仍在 10 分钟宽限期内
      latestFailedCheck: { asOf: new Date('2026-12-15T13:00:00.000Z') },
      now: new Date('2026-12-15T13:05:00.000Z'),
    });
    expect(status.updateState).toBe('delayed');
  });

  it('handles fixed issue view, none contentState, and timezone label fallbacks', () => {
    const wf = makeWorkflow({
      timezone: 'Europe/Berlin',
      scheduleEnabled: false,
    });
    const status = computeFeedStatus({
      workflow: wf,
      major: 1,
      batch: makeBatch(),
      latestEdition: null,
      latestCheck: null,
      now: new Date('2026-11-10T05:00:00.000Z'),
    });
    expect(status.contentState).toBe('none');
    expect(status.updateState).toBe('paused');
    expect(formatTimezoneLabel('UTC')).toBe('UTC 时间');
    expect(formatTimezoneLabel('Europe/Berlin')).toBe('Europe/Berlin');

    const nonePresentation = presentReaderStatus(status);
    expect(nonePresentation.primaryBadges).toEqual([
      { tone: 'neutral', text: '暂无可读期次' },
    ]);

    const fixedPresentation = presentReaderStatus(
      { ...status, contentState: 'items', asOf: '2026-11-10T01:00:00.000Z' },
      { isFixedIssue: true },
    );
    expect(fixedPresentation.primaryBadges).toEqual([
      { tone: 'neutral', text: '固定历史期次' },
    ]);

    expect(
      formatCardPublishedAt('2026-11-30T10:00:00+08:00', 'Asia/Shanghai'),
    ).toBe('11 月 30 日 10:00');
    expect(formatCardPublishedAt('刚刚', 'Asia/Shanghai')).toBe('刚刚');
    expect(
      formatScheduleSummary(
        { frequency: 'weekly', daysOfWeek: [1, 2, 3, 4, 5], time: '09:00' },
        true,
      ),
    ).toBe('工作日 09:00 更新');
    expect(formatScheduleSummary(null, false)).toBe('按需更新');
  });
});
