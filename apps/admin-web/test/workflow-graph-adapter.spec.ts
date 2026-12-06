import type {
  WorkflowEditorDraft,
  WorkflowEditorLayout,
  WorkflowSpecV1,
  WorkflowValidationIssue,
} from '@contracts';
import {
  BUILTIN_WORKFLOW_TEMPLATES,
  HOT_LIST_GROUPED_COUNT_SPEC,
  SEARCH_DISCOVERY_SPEC,
  computeWorkflowHashes,
  listNodeCapabilities,
} from 'src/workflows/definition';
import {
  WORKFLOW_OUTPUT_NODE_ID,
  computeAutoLayout,
  draftToGraph,
  graphToDraftAndLayout,
  makeWorkflowEdgeId,
  reconcileWorkflowCanvasNodes,
  toWorkflowEditorDraft,
} from '../src/pages/workflows/utils/workflowGraphAdapter';

describe('workflowGraphAdapter', () => {
  const capabilities = listNodeCapabilities();

  it('keeps measurements and live drag coordinates when the canvas model changes', () => {
    const { nodes } = draftToGraph(
      toWorkflowEditorDraft(SEARCH_DISCOVERY_SPEC),
      null,
      capabilities,
    );
    const [source, receiver, added] = nodes;
    const measured = { width: 240, height: 132 };
    const position = { x: 125, y: 53 };
    const current = [
      { ...source, measured, position, dragging: true },
      { ...receiver, measured },
    ];
    const movedReceiver = { ...receiver, position: { x: 600, y: 35 } };
    const next = reconcileWorkflowCanvasNodes(
      [{ ...source, selected: true }, movedReceiver, added],
      current,
    );

    expect(next[0]).toMatchObject({
      measured,
      position,
      dragging: true,
      selected: true,
    });
    expect(next[1]).toMatchObject({
      measured,
      position: movedReceiver.position,
    });
    expect(next[2]).toBe(added);

    const [rewired] = reconcileWorkflowCanvasNodes(
      [{ ...receiver, id: source.id }],
      current,
    );
    expect(rewired.measured).toBeUndefined();
  });

  it.each([
    ...BUILTIN_WORKFLOW_TEMPLATES.map((tpl) => ({
      name: `template:${tpl.id}`,
      spec: tpl.spec,
    })),
    {
      name: 'variant:hot-list-grouped-count',
      spec: HOT_LIST_GROUPED_COUNT_SPEC,
    },
  ])(
    'losslessly round-trips $name without changing draftHash or array order',
    ({ spec }) => {
      const baseDraft = toWorkflowEditorDraft(spec);
      const originalHashes = computeWorkflowHashes(spec);

      const { nodes, edges, layout, autoLayoutFilled } = draftToGraph(
        baseDraft,
        null,
        capabilities,
      );

      expect(autoLayoutFilled).toBe(true);
      expect(nodes.map((n) => n.id)).toEqual([
        ...spec.nodes.map((n) => n.id),
        WORKFLOW_OUTPUT_NODE_ID,
      ]);

      // 注入 React Flow 运行时瞬态字段，验证导出时全部剥离
      const dirtyCanvasNodes = nodes.map((node) => ({
        ...node,
        selected: true,
        dragging: true,
        measured: { width: 260, height: 110 },
      }));
      const dirtyCanvasEdges = edges.map((edge) => ({
        ...edge,
        selected: true,
        animated: true,
      }));

      const exported = graphToDraftAndLayout(
        dirtyCanvasNodes,
        dirtyCanvasEdges,
        baseDraft,
        layout,
        { x: 120.5, y: -40.25, zoom: 1.25 },
      );

      expect(exported.draft).toEqual(baseDraft);
      const rebuiltHashes = computeWorkflowHashes(
        exported.draft as WorkflowSpecV1,
      );
      expect(rebuiltHashes).toEqual(originalHashes);
      expect(Object.keys(exported.layout.nodes)).toEqual([
        ...spec.nodes.map((n) => n.id),
        WORKFLOW_OUTPUT_NODE_ID,
      ]);
      expect(exported.layout.viewport).toEqual({
        x: 120.5,
        y: -40.25,
        zoom: 1.25,
      });
    },
  );

  it('auto-layout only fills missing coordinates when onlyMissing=true and never reorders evidence.select.inputs', () => {
    const multiSourceDraft: WorkflowEditorDraft = {
      formatVersion: 1,
      window: { hours: 24, basis: 'observedAt' },
      coverage: {
        requiredInputs: ['history', 'hot'],
        onEmpty: 'publish',
        onIncomplete: 'retain_previous',
      },
      limits: {
        searchCalls: 0,
        articleReads: 0,
        modelCalls: 0,
        deadlineMs: 60_000,
      },
      nodes: [
        {
          id: 'hot',
          kind: 'hot.list',
          inputs: [],
          params: { sources: ['cls'], topPerSource: 5, sampling: 'window' },
        },
        {
          id: 'history',
          kind: 'history.read',
          inputs: [],
          params: { sources: ['cls'], topPerSource: 5, timeField: 'createdAt' },
        },
        {
          id: 'selected',
          kind: 'evidence.select',
          inputs: ['history', 'hot'],
          params: { dedupeBy: 'canonicalUrl', maxItems: 20 },
        },
      ],
      output: {
        ...toWorkflowEditorDraft(BUILTIN_WORKFLOW_TEMPLATES[3].spec).output,
        rows: 'selected',
      },
    };

    const partialLayout: WorkflowEditorLayout = {
      formatVersion: 1,
      nodes: {
        hot: { x: 42, y: 84, displayName: '自定义热榜' },
        selected: { x: 420, y: 120 },
      },
    };

    const filled = computeAutoLayout(multiSourceDraft, partialLayout, {
      onlyMissing: true,
    });

    expect(filled.nodes.hot).toEqual({
      x: 42,
      y: 84,
      displayName: '自定义热榜',
    });
    expect(filled.nodes.selected).toEqual({ x: 420, y: 120 });
    expect(Number.isFinite(filled.nodes.history.x)).toBe(true);
    expect(Number.isFinite(filled.nodes[WORKFLOW_OUTPUT_NODE_ID].x)).toBe(true);

    // 显式全量整理（onlyMissing=false）保留 displayName，不改变 nodes 与 inputs 顺序
    const reordered = computeAutoLayout(multiSourceDraft, filled, {
      onlyMissing: false,
    });
    expect(reordered.nodes.hot.displayName).toBe('自定义热榜');
    expect(multiSourceDraft.nodes[2].inputs).toEqual(['history', 'hot']);

    const { nodes, edges } = draftToGraph(
      multiSourceDraft,
      reordered,
      capabilities,
    );
    const exported = graphToDraftAndLayout(
      nodes,
      edges,
      multiSourceDraft,
      reordered,
    );
    expect(exported.draft.nodes[2].inputs).toEqual(['history', 'hot']);
    expect(exported.layout.nodes.hot.displayName).toBe('自定义热榜');
  });

  it('handles output.rows=null, validation issue mapping, and readonly unknown/legacy nodes losslessly', () => {
    const legacyDraft: WorkflowEditorDraft = {
      ...toWorkflowEditorDraft(BUILTIN_WORKFLOW_TEMPLATES[0].spec),
      nodes: [
        {
          id: 'legacy_node',
          kind: 'custom.legacy_extractor',
          version: 9,
          inputs: [],
          params: { secretCustomFlag: true, threshold: 0.75 },
        },
        {
          id: 'selected',
          kind: 'evidence.select',
          inputs: [],
          params: { dedupeBy: 'canonicalUrl', maxItems: 10 },
        },
      ],
    };
    legacyDraft.output.rows = null;

    const issues: WorkflowValidationIssue[] = [
      {
        path: '/nodes/0/kind',
        code: 'node_unknown_kind',
        message: '未登记节点类型',
        nodeId: 'legacy_node',
      },
      {
        path: '/output/rows',
        code: 'output_rows_missing',
        message: '请连接输出源',
        nodeId: WORKFLOW_OUTPUT_NODE_ID,
      },
    ];

    const { nodes, edges } = draftToGraph(legacyDraft, null, capabilities, {
      issues,
    });

    const legacyCanvasNode = nodes.find((n) => n.id === 'legacy_node');
    expect(legacyCanvasNode?.type).toBe('workflowNode');
    if (legacyCanvasNode?.type === 'workflowNode') {
      expect(legacyCanvasNode.data.isUnknownOrLegacy).toBe(true);
      expect(legacyCanvasNode.data.issues).toHaveLength(1);
    }

    const outputNode = nodes.find((n) => n.id === WORKFLOW_OUTPUT_NODE_ID);
    expect(outputNode?.type).toBe('outputNode');
    if (outputNode?.type === 'outputNode') {
      expect(outputNode.data.rows).toBeNull();
      expect(outputNode.data.issues).toHaveLength(1);
    }

    expect(edges).toHaveLength(0);
    expect(makeWorkflowEdgeId('a', 'b')).toBe('a->b');

    const exported = graphToDraftAndLayout(nodes, edges, legacyDraft, null);
    expect(exported.draft.output.rows).toBeNull();
    expect(exported.draft.nodes[0]).toEqual(legacyDraft.nodes[0]);
  });
});
