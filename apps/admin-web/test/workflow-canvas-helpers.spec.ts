import type { WorkflowEditorDraft, WorkflowValidationIssue } from '@contracts';
import {
  BUILTIN_WORKFLOW_TEMPLATES,
  listNodeCapabilities,
} from 'src/workflows/definition';
import {
  getNodeAddDisabledReason,
  getNodeValidationSeverity,
  getWorkflowEdgeTransfer,
  groupCapabilitiesByCategory,
  resolveWorkflowPaletteInteractionMode,
  shouldIgnoreCanvasShortcut,
  summarizeWorkflowNodeParams,
} from '../src/pages/workflows/components/canvas/workflowCanvasHelpers';
import { toWorkflowEditorDraft } from '../src/pages/workflows/utils/workflowGraphAdapter';
import { addNodeToDraft } from '../src/pages/workflows/utils/workflowGraphOperations';

describe('workflowCanvasHelpers', () => {
  const capabilities = listNodeCapabilities();

  it('shows transfers only when a downstream step receives data', () => {
    const upstream = { status: 'ok', outputCount: 5 } as const;
    const downstream = { status: 'running', inputCount: 5 } as const;

    expect(getWorkflowEdgeTransfer(upstream, downstream, false)).toBe('active');
    expect(
      getWorkflowEdgeTransfer(
        upstream,
        { ...downstream, status: 'empty' },
        false,
      ),
    ).toBe('delivered');
    expect(
      getWorkflowEdgeTransfer(
        { ...upstream, outputCount: 0 },
        downstream,
        false,
      ),
    ).toBeUndefined();
    expect(
      getWorkflowEdgeTransfer(
        upstream,
        { status: 'pending', inputCount: null },
        false,
      ),
    ).toBeUndefined();
    expect(
      getWorkflowEdgeTransfer(
        upstream,
        { ...downstream, status: 'failed' },
        false,
      ),
    ).toBeUndefined();
  });

  it('shows the snapshot handoff when a replay step consumes the saved data', () => {
    const skipped = { status: 'skipped', outputCount: null } as const;
    const downstream = { status: 'running', inputCount: 5 } as const;

    expect(getWorkflowEdgeTransfer(skipped, downstream, true)).toBe('active');
    expect(getWorkflowEdgeTransfer(skipped, downstream, false)).toBeUndefined();
    expect(
      getWorkflowEdgeTransfer(
        skipped,
        { status: 'skipped', inputCount: null },
        true,
      ),
    ).toBeUndefined();
  });

  it('groups capabilities into source, process, and ai in stable order', () => {
    const groups = groupCapabilitiesByCategory(capabilities);
    expect(groups.map((g) => g.category)).toEqual(['source', 'process', 'ai']);
    expect(groups[0].items.map((i) => i.kind)).toEqual(
      expect.arrayContaining(['web.search', 'hot.list', 'history.read']),
    );
    expect(groups[1].items.map((i) => i.kind)).toEqual(
      expect.arrayContaining([
        'official.read',
        'evidence.select',
        'rows.select',
      ]),
    );
    expect(groups[2].items.map((i) => i.kind)).toEqual(['ai.extract']);
  });

  it('summarizes all 7 known node kinds and readonly unknown nodes concisely in Chinese', () => {
    const hotTitleMap = new Map([
      ['cls', '财联社'],
      ['36kr', '36氪'],
    ]);

    expect(
      summarizeWorkflowNodeParams({
        id: 'search',
        kind: 'web.search',
        inputs: [],
        params: {
          queries: ['AI 开发工具 发布'],
          providers: ['tavily', 'deepseek'],
          followUp: { enabled: true },
        },
      }),
    ).toContain('官网补搜');

    expect(
      summarizeWorkflowNodeParams({
        id: 'official',
        kind: 'official.read',
        inputs: ['search'],
        params: {
          sourcePolicy: 'tool-official',
          maxCandidates: 8,
          requirePublishedAt: true,
        },
      }),
    ).toContain('策略 tool-official');

    expect(
      summarizeWorkflowNodeParams(
        {
          id: 'hot',
          kind: 'hot.list',
          inputs: [],
          params: {
            sources: ['cls', '36kr'],
            topPerSource: 10,
            sampling: 'window',
          },
        },
        hotTitleMap,
      ),
    ).toContain('财联社、36氪');

    expect(
      summarizeWorkflowNodeParams(
        {
          id: 'history',
          kind: 'history.read',
          inputs: [],
          params: { sources: ['cls'], topPerSource: 5, timeField: 'timestamp' },
        },
        hotTitleMap,
      ),
    ).toContain('按上榜时刻');

    expect(
      summarizeWorkflowNodeParams({
        id: 'selected',
        kind: 'evidence.select',
        inputs: ['hot', 'history'],
        params: { dedupeBy: 'canonicalUrl', maxItems: 20 },
      }),
    ).toContain('2 路输入');

    expect(
      summarizeWorkflowNodeParams({
        id: 'rows',
        kind: 'ai.extract',
        inputs: ['selected'],
        params: {
          fields: { headline: 'string', summary: 'string' },
          maxRows: 8,
        },
      }),
    ).toContain('提取 2 个字段 · 最多 8 条');

    expect(
      summarizeWorkflowNodeParams({
        id: 'final',
        kind: 'rows.select',
        inputs: ['rows'],
        params: {
          orderBy: 'evidence.observedAt',
          take: 8,
          distinctBy: 'row.headline',
        },
      }),
    ).toContain('取前 8 条');

    expect(
      summarizeWorkflowNodeParams({
        id: 'legacy',
        kind: 'custom.old_plugin',
        version: 3,
        inputs: [],
        params: { a: 1, b: 2 },
      }),
    ).toContain('只读保留 2 项配置');
  });

  it('computes validation severity and node capacity disabled reasons accurately', () => {
    const okSummary = getNodeValidationSeverity([]);
    expect(okSummary).toEqual({
      severity: 'ok',
      count: 0,
      firstMessage: null,
    });

    const issues: WorkflowValidationIssue[] = [
      { path: '/nodes/0', code: 'err', message: '缺少提取字段' },
      { path: '/nodes/0/inputs', code: 'err2', message: '缺少上游输入' },
    ];
    expect(getNodeValidationSeverity(issues)).toEqual({
      severity: 'error',
      count: 2,
      firstMessage: '缺少提取字段',
    });

    // hot-ai-brief 已含 1 个 ai.extract，因此不能再添加第二个
    const hotAi: WorkflowEditorDraft = toWorkflowEditorDraft(
      BUILTIN_WORKFLOW_TEMPLATES[0].spec,
    );
    expect(
      getNodeAddDisabledReason(hotAi, 'ai.extract', capabilities),
    ).toContain('最多只允许 1 个');
    expect(
      getNodeAddDisabledReason(hotAi, 'hot.list', capabilities),
    ).toBeNull();

    let saturated = hotAi;
    while (saturated.nodes.length < 16) {
      const added = addNodeToDraft(saturated, null, 'hot.list', capabilities);
      if (!added.ok) break;
      saturated = added.draft;
    }
    expect(
      getNodeAddDisabledReason(saturated, 'hot.list', capabilities),
    ).toContain('最多包含 16 个');
  });

  it('ignores canvas shortcuts when focus is inside form controls or contenteditable elements', () => {
    expect(shouldIgnoreCanvasShortcut(null)).toBe(false);
    expect(shouldIgnoreCanvasShortcut({ tagName: 'DIV' })).toBe(false);
    expect(shouldIgnoreCanvasShortcut({ tagName: 'input' })).toBe(true);
    expect(shouldIgnoreCanvasShortcut({ tagName: 'TEXTAREA' })).toBe(true);
    expect(shouldIgnoreCanvasShortcut({ tagName: 'SELECT' })).toBe(true);
    expect(shouldIgnoreCanvasShortcut({ isContentEditable: true })).toBe(true);
    expect(
      shouldIgnoreCanvasShortcut({
        tagName: 'SPAN',
        closest: (selector: string) =>
          selector.includes('.ant-select') ? {} : null,
      }),
    ).toBe(true);
  });

  it('uses drag-only palette on desktop canvas and click-add mode in list or compact drawer', () => {
    expect(
      resolveWorkflowPaletteInteractionMode({
        viewMode: 'canvas',
        isCompactViewport: false,
      }),
    ).toBe('drag');
    expect(
      resolveWorkflowPaletteInteractionMode({
        viewMode: 'list',
        isCompactViewport: false,
      }),
    ).toBe('click');
    expect(
      resolveWorkflowPaletteInteractionMode({
        viewMode: 'canvas',
        isCompactViewport: true,
      }),
    ).toBe('click');
    expect(
      resolveWorkflowPaletteInteractionMode({
        viewMode: 'canvas',
        isCompactViewport: false,
        inDrawer: true,
      }),
    ).toBe('click');
  });
});
