import type { WorkflowEditorDraft } from '@contracts';
import {
  BUILTIN_WORKFLOW_TEMPLATES,
  listNodeCapabilities,
} from 'src/workflows/definition';
import {
  WORKFLOW_OUTPUT_NODE_ID,
  computeAutoLayout,
  toWorkflowEditorDraft,
} from '../src/pages/workflows/utils/workflowGraphAdapter';
import {
  addNodeToDraft,
  canConnectNodes,
  connectEdgeInDraft,
  deleteNodeFromDraft,
  disconnectEdgeInDraft,
  generateStableNodeId,
  insertNodeOnEdge,
  listCompatibleNodeKindsForAppend,
  listCompatibleNodeKindsForEdgeInsert,
  listConnectableExistingTargetNodes,
  mergeLayoutForCompiledSpec,
  reorderNodeInputs,
} from '../src/pages/workflows/utils/workflowGraphOperations';

describe('workflowGraphOperations', () => {
  const capabilities = listNodeCapabilities();

  it('generates stable unique IDs compliant with WORKFLOW_NODE_ID_PATTERN', () => {
    const id1 = generateStableNodeId('web.search', []);
    const id2 = generateStableNodeId('web.search', [id1]);
    const id3 = generateStableNodeId('ai.extract', ['rows', 'rows_2']);
    const reservedSafe = generateStableNodeId('__output__', []);

    expect(id1).toBe('search');
    expect(id2).toBe('search_2');
    expect(id3).toBe('rows_3');
    expect(reservedSafe).not.toBe(WORKFLOW_OUTPUT_NODE_ID);
    expect(/^[a-zA-Z][a-zA-Z0-9_-]{0,47}$/.test(reservedSafe)).toBe(true);
  });

  it('blocks self-loop, duplicate edge, port mismatch, source node inputs, maxInputs, and cycles via Kahn check', () => {
    const hotAi = toWorkflowEditorDraft(BUILTIN_WORKFLOW_TEMPLATES[0].spec);
    // hot -> selected -> rows -> final -> __output__
    expect(canConnectNodes(hotAi, 'hot', 'hot', capabilities)).toMatchObject({
      ok: false,
      code: 'self_loop',
    });

    expect(
      canConnectNodes(hotAi, 'hot', 'selected', capabilities),
    ).toMatchObject({ ok: false, code: 'duplicate_edge' });

    expect(
      canConnectNodes(hotAi, WORKFLOW_OUTPUT_NODE_ID, 'rows', capabilities),
    ).toMatchObject({ ok: false, code: 'output_cannot_be_source' });

    // hot.list 无输入端口
    expect(
      canConnectNodes(hotAi, 'selected', 'hot', capabilities),
    ).toMatchObject({ ok: false, code: 'source_node_no_inputs' });

    // ai.extract 仅接收 evidence，不能接收 rows
    expect(canConnectNodes(hotAi, 'final', 'rows', capabilities)).toMatchObject(
      { ok: false, code: 'port_mismatch' },
    );

    // rows 已有 1 个输入，超过 maxInputs=1
    const hot2 = addNodeToDraft(hotAi, null, 'hot.list', capabilities);
    expect(hot2.ok).toBe(true);
    if (!hot2.ok) return;
    expect(
      canConnectNodes(hot2.draft, hot2.addedNodeId, 'rows', capabilities),
    ).toMatchObject({ ok: false, code: 'max_inputs_exceeded' });

    // __output__ 已有 1 个入边，默认拒绝重复连向输出
    expect(
      canConnectNodes(hotAi, 'selected', WORKFLOW_OUTPUT_NODE_ID, capabilities),
    ).toMatchObject({ ok: false, code: 'max_inputs_exceeded' });

    // 构造多跳环形检测：selected(evidence) <-> official(evidence)
    const cyclicDraft: WorkflowEditorDraft = {
      ...hotAi,
      nodes: [
        {
          id: 'hot',
          kind: 'hot.list',
          inputs: [],
          params: { sources: ['cls'], topPerSource: 5, sampling: 'window' },
        },
        {
          id: 'official',
          kind: 'official.read',
          inputs: ['hot'],
          params: {
            sourcePolicy: 'tool-official',
            requirePublishedAt: true,
            maxCandidates: 5,
          },
        },
        {
          id: 'selected',
          kind: 'evidence.select',
          inputs: ['official'],
          params: { dedupeBy: 'canonicalUrl', maxItems: 10 },
        },
      ],
      output: { ...hotAi.output, rows: 'selected' },
    };

    expect(
      canConnectNodes(cyclicDraft, 'selected', 'official', capabilities),
    ).toMatchObject({ ok: false, code: 'cycle_detected' });
  });

  it('inserts node N atomically on A -> B while preserving sibling input order in evidence.select', () => {
    const baseDraft: WorkflowEditorDraft = {
      ...toWorkflowEditorDraft(BUILTIN_WORKFLOW_TEMPLATES[3].spec),
      nodes: [
        {
          id: 'search',
          kind: 'web.search',
          inputs: [],
          params: { queries: ['q'], providers: ['tavily'] },
        },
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
          inputs: ['hot', 'search', 'history'],
          params: { dedupeBy: 'canonicalUrl', maxItems: 20 },
        },
      ],
    };
    baseDraft.output.rows = 'selected';
    const layout = computeAutoLayout(baseDraft, null);

    const inserted = insertNodeOnEdge(
      baseDraft,
      layout,
      { source: 'search', target: 'selected' },
      'official.read',
      capabilities,
    );

    expect(inserted.ok).toBe(true);
    if (!inserted.ok) return;

    const selectedNode = inserted.draft.nodes.find((n) => n.id === 'selected');
    expect(selectedNode?.inputs).toEqual([
      'hot',
      inserted.insertedNodeId,
      'history',
    ]);
    const officialNode = inserted.draft.nodes.find(
      (n) => n.id === inserted.insertedNodeId,
    );
    expect(officialNode?.inputs).toEqual(['search']);
    expect(inserted.layout.nodes[inserted.insertedNodeId]).toBeDefined();

    // 支持在输出边 selected -> __output__ 上插入 ai.extract
    const insertedOnOutput = insertNodeOnEdge(
      inserted.draft,
      inserted.layout,
      { source: 'selected', target: WORKFLOW_OUTPUT_NODE_ID },
      'ai.extract',
      capabilities,
    );
    expect(insertedOnOutput.ok).toBe(true);
    if (!insertedOnOutput.ok) return;
    expect(insertedOnOutput.draft.output.rows).toBe(
      insertedOnOutput.insertedNodeId,
    );

    // 已有 1 个 ai.extract 时，拒绝再在边上插入第二个 ai.extract（整步原子回绝）
    const rejectedSecondAi = insertNodeOnEdge(
      insertedOnOutput.draft,
      insertedOnOutput.layout,
      { source: 'hot', target: 'selected' },
      'ai.extract',
      capabilities,
    );
    expect(rejectedSecondAi).toMatchObject({
      ok: false,
      code: 'multiple_ai_extract',
    });

    // 已有 16 个节点时拒绝边上插入与新增
    let saturatedDraft = insertedOnOutput.draft;
    let saturatedLayout = insertedOnOutput.layout;
    while (saturatedDraft.nodes.length < 16) {
      const addRes = addNodeToDraft(
        saturatedDraft,
        saturatedLayout,
        'hot.list',
        capabilities,
      );
      expect(addRes.ok).toBe(true);
      if (!addRes.ok) return;
      saturatedDraft = addRes.draft;
      saturatedLayout = addRes.layout;
    }

    expect(
      addNodeToDraft(saturatedDraft, saturatedLayout, 'hot.list', capabilities),
    ).toMatchObject({ ok: false, code: 'max_nodes_exceeded' });

    expect(
      insertNodeOnEdge(
        saturatedDraft,
        saturatedLayout,
        { source: 'hot', target: 'selected' },
        'evidence.select',
        capabilities,
      ),
    ).toMatchObject({ ok: false, code: 'max_nodes_exceeded' });
  });

  it('deletes node, cleans edges and output.rows, yet preserves broken coverage/shape refs for explicit repair', () => {
    const officialDraft = toWorkflowEditorDraft(
      BUILTIN_WORKFLOW_TEMPLATES[2].spec,
    );
    const layout = computeAutoLayout(officialDraft, null);

    // 删除必查来源节点 'official'
    const delOfficial = deleteNodeFromDraft(officialDraft, layout, 'official');
    expect(delOfficial.ok).toBe(true);
    if (!delOfficial.ok) return;

    expect(delOfficial.draft.nodes.map((n) => n.id)).not.toContain('official');
    expect(
      delOfficial.draft.nodes.find((n) => n.id === 'selected')?.inputs,
    ).toEqual([]);
    // 绝不静默删改 coverage.requiredInputs
    expect(delOfficial.draft.coverage.requiredInputs).toContain('official');
    expect(delOfficial.impact.brokenRequiredInputs).toEqual(['official']);
    expect(delOfficial.impact.removedEdges).toEqual([
      'search->official',
      'official->selected',
    ]);
    expect(delOfficial.layout.nodes.official).toBeUndefined();

    // 删除 ai.extract ('rows') 与输出节点 ('final')，检验 brokenOutputFieldBindings 与 clearedOutputRows
    const delAi = deleteNodeFromDraft(
      delOfficial.draft,
      delOfficial.layout,
      'rows',
    );
    expect(delAi.ok).toBe(true);
    if (!delAi.ok) return;
    expect(delAi.impact.brokenOutputFieldBindings).toEqual(
      expect.arrayContaining(['row.product', 'row.change']),
    );
    expect(delAi.draft.output.shape).toEqual(officialDraft.output.shape);

    const delFinal = deleteNodeFromDraft(delAi.draft, delAi.layout, 'final');
    expect(delFinal.ok).toBe(true);
    if (!delFinal.ok) return;
    expect(delFinal.impact.clearedOutputRows).toBe(true);
    expect(delFinal.draft.output.rows).toBeNull();
  });

  it('filters candidate nodes for append & edge-insert and supports reorderNodeInputs & compiled layout merge', () => {
    const draft = toWorkflowEditorDraft(BUILTIN_WORKFLOW_TEMPLATES[0].spec);
    const initialLayout = computeAutoLayout(draft, null);

    // hot-ai-brief 已有 1 个 ai.extract，因此从 'selected' 拖出时不能再选 ai.extract
    const appendFromSelected = listCompatibleNodeKindsForAppend(
      draft,
      'selected',
      capabilities,
    ).map((c) => c.kind);
    expect(appendFromSelected).not.toContain('ai.extract');
    expect(appendFromSelected).toContain('official.read');
    expect(appendFromSelected).toContain('rows.select');

    // 从 'rows' (outputPort='rows') 拖出时只能接接受 rows 的节点
    const appendFromRows = listCompatibleNodeKindsForAppend(
      draft,
      'rows',
      capabilities,
    ).map((c) => c.kind);
    expect(appendFromRows).toEqual(['rows.select']);

    // 在 hot -> selected 之间插入时候选节点必须同时兼容 evidence->evidence 且受全局单 AI 约束
    const insertCandidates = listCompatibleNodeKindsForEdgeInsert(
      draft,
      { source: 'hot', target: 'selected' },
      capabilities,
    ).map((c) => c.kind);
    expect(insertCandidates).toContain('official.read');
    expect(insertCandidates).toContain('evidence.select');
    expect(insertCandidates).not.toContain('ai.extract');
    expect(insertCandidates).not.toContain('rows.select');

    // reorderNodeInputs
    const multiDraft = toWorkflowEditorDraft(
      BUILTIN_WORKFLOW_TEMPLATES[3].spec,
    );
    const reordered = reorderNodeInputs(multiDraft, null, 'selected', [
      'history',
      'hot',
    ]);
    expect(reordered.ok).toBe(true);
    if (reordered.ok) {
      expect(
        reordered.draft.nodes.find((n) => n.id === 'selected')?.inputs,
      ).toEqual(['history', 'hot']);
    }
    expect(
      reorderNodeInputs(multiDraft, null, 'selected', ['hot']),
    ).toMatchObject({ ok: false, code: 'invalid_input_reorder' });

    // connect & disconnect output
    const disconnected = disconnectEdgeInDraft(
      draft,
      initialLayout,
      'final',
      WORKFLOW_OUTPUT_NODE_ID,
    );
    expect(disconnected.ok).toBe(true);
    if (!disconnected.ok) return;
    const reconnected = connectEdgeInDraft(
      disconnected.draft,
      disconnected.layout,
      'final',
      WORKFLOW_OUTPUT_NODE_ID,
      capabilities,
    );
    expect(reconnected.ok).toBe(true);

    // mergeLayoutForCompiledSpec preserves known node coordinates & displayName and places new nodes
    const movedLayout = {
      ...initialLayout,
      nodes: {
        ...initialLayout.nodes,
        hot: { x: 111, y: 222, displayName: '重要热榜' },
      },
    };
    const withExtra = addNodeToDraft(
      draft,
      movedLayout,
      'hot.list',
      capabilities,
    );
    expect(withExtra.ok).toBe(true);
    if (!withExtra.ok) return;
    const merged = mergeLayoutForCompiledSpec(withExtra.draft, movedLayout);
    expect(merged.nodes.hot).toEqual({
      x: 111,
      y: 222,
      displayName: '重要热榜',
    });
    expect(Number.isFinite(merged.nodes[withExtra.addedNodeId].x)).toBe(true);
  });

  it('lists connectable existing target nodes while excluding full, source-only, self, and duplicate targets', () => {
    const baseDraft = toWorkflowEditorDraft(BUILTIN_WORKFLOW_TEMPLATES[0].spec);
    const added = addNodeToDraft(baseDraft, null, 'web.search', capabilities);
    expect(added.ok).toBe(true);
    if (!added.ok) return;

    // 新加入的 web.search 可以连到未满输入的 evidence.select，但不能连到 source-only（hot.list/history.read）或已满的 ai.extract/rows.select
    const searchTargets = listConnectableExistingTargetNodes(
      added.draft,
      added.addedNodeId,
      capabilities,
    );
    expect(searchTargets.map((n) => n.id)).toEqual(['selected']);

    // 原先已经连到 selected 的 hot 节点，不能重复再连到 selected
    const hotTargets = listConnectableExistingTargetNodes(
      added.draft,
      'hot',
      capabilities,
    );
    expect(hotTargets).toEqual([]);
  });
});
