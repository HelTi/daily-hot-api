import {
  OFFICIAL_ANNOUNCEMENTS_SPEC,
  WORKFLOW_MAX_EDITOR_DRAFT_BYTES,
  WORKFLOW_MAX_EDITOR_LAYOUT_BYTES,
  WORKFLOW_MAX_SCHEMA_BYTES,
  WORKFLOW_OUTPUT_NODE_ID,
  pruneEditorLayout,
  validateEditorDraftStructure,
  validateEditorLayoutStructure,
} from './index';
import type {
  WorkflowEditorDraft,
  WorkflowEditorLayout,
} from '../workflow.types';

function clone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

describe('Workflow Canvas T2: editorDraft & editorLayout structure validation', () => {
  it('allows zero nodes, disconnected inputs, null output.rows, empty requiredInputs, and missing required params', () => {
    const partialDraft: WorkflowEditorDraft = {
      formatVersion: 1,
      window: { hours: 24, basis: 'observedAt' },
      coverage: {
        requiredInputs: [],
        onEmpty: 'publish',
        onIncomplete: 'publish_verified',
      },
      limits: {
        searchCalls: 2,
        articleReads: 0,
        modelCalls: 1,
        deadlineMs: 60_000,
      },
      nodes: [
        {
          id: 'hot_1',
          kind: 'hot.list',
          inputs: [],
          params: { sources: [] },
        },
        {
          id: 'ai_1',
          kind: 'ai.extract',
          inputs: [],
          params: {},
        },
      ],
      output: {
        ...clone(OFFICIAL_ANNOUNCEMENTS_SPEC.output),
        rows: null,
      },
    };

    const emptyRes = validateEditorDraftStructure({
      ...partialDraft,
      nodes: [],
    });
    expect(emptyRes.ok).toBe(true);

    const partialRes = validateEditorDraftStructure(partialDraft);
    expect(partialRes.ok).toBe(true);
    if (partialRes.ok) {
      expect(partialRes.draft.output.rows).toBeNull();
      expect(partialRes.draft.nodes).toHaveLength(2);
    }
  });

  it('rejects oversized draft (>64KiB), schema (>32KiB), and layout (>16KiB) as payload_too_large', () => {
    const bigDraft = clone(OFFICIAL_ANNOUNCEMENTS_SPEC);
    bigDraft.nodes[3].params.instruction = 'x'.repeat(
      WORKFLOW_MAX_EDITOR_DRAFT_BYTES + 100,
    );
    const bigDraftRes = validateEditorDraftStructure(bigDraft);
    expect(bigDraftRes.ok).toBe(false);
    if (!bigDraftRes.ok) {
      expect(bigDraftRes.reason).toBe('payload_too_large');
    }

    const bigSchemaDraft = clone(OFFICIAL_ANNOUNCEMENTS_SPEC);
    bigSchemaDraft.output.schema.description = 's'.repeat(
      WORKFLOW_MAX_SCHEMA_BYTES + 100,
    );
    const bigSchemaRes = validateEditorDraftStructure(bigSchemaDraft);
    expect(bigSchemaRes.ok).toBe(false);
    if (!bigSchemaRes.ok) {
      expect(bigSchemaRes.reason).toBe('payload_too_large');
    }

    const bigLayout: WorkflowEditorLayout = {
      formatVersion: 1,
      nodes: {
        search: { x: 10, y: 20, displayName: 's'.repeat(20) },
      },
    };
    for (let i = 0; i < 600; i += 1) {
      bigLayout.nodes[`node_${i}`] = { x: i, y: i };
    }
    expect(JSON.stringify(bigLayout).length).toBeGreaterThan(
      WORKFLOW_MAX_EDITOR_LAYOUT_BYTES,
    );
    const bigLayoutRes = validateEditorLayoutStructure(bigLayout);
    expect(bigLayoutRes.ok).toBe(false);
    if (!bigLayoutRes.ok) {
      expect(bigLayoutRes.reason).toBe('payload_too_large');
    }
  });

  it('rejects prototype pollution keys, unknown node params, and non-finite/out-of-bounds layout coordinates', () => {
    const polluted = JSON.parse(
      JSON.stringify(OFFICIAL_ANNOUNCEMENTS_SPEC),
    ) as Record<string, unknown>;
    const pollutedObj = JSON.parse(
      '{"__proto__":{"polluted":true}}',
    ) as unknown;
    (polluted.nodes as Array<Record<string, unknown>>)[0].params = pollutedObj;
    const pollutedRes = validateEditorDraftStructure(polluted);
    expect(pollutedRes.ok).toBe(false);
    if (!pollutedRes.ok) {
      expect(pollutedRes.reason).toBe('invalid_structure');
    }

    const unknownParamDraft = clone(OFFICIAL_ANNOUNCEMENTS_SPEC);
    unknownParamDraft.nodes[0].params.unexpectedKey = 'evil';
    const unknownParamRes = validateEditorDraftStructure(unknownParamDraft);
    expect(unknownParamRes.ok).toBe(false);
    if (!unknownParamRes.ok) {
      expect(unknownParamRes.reason).toBe('invalid_structure');
      if (unknownParamRes.reason === 'invalid_structure') {
        expect(
          unknownParamRes.fieldErrors.some((e) =>
            e.field.includes('unexpectedKey'),
          ),
        ).toBe(true);
      }
    }

    const badLayout = validateEditorLayoutStructure({
      formatVersion: 1,
      nodes: {
        search: { x: Number.NaN, y: 200_000 },
      },
      viewport: { x: 0, y: 0, zoom: 10 },
    });
    expect(badLayout.ok).toBe(false);
    if (!badLayout.ok) {
      expect(badLayout.reason).toBe('invalid_structure');
    }
  });

  it('preserves existing unknown/legacy nodes verbatim when unchanged, and rejects injected or tampered unknown nodes', () => {
    const existingLegacyNode = {
      id: 'legacy_node',
      kind: 'future.custom',
      version: 2,
      inputs: ['search'],
      params: { customFlag: true, threshold: 42 },
    };

    const draftWithExisting = {
      ...clone(OFFICIAL_ANNOUNCEMENTS_SPEC),
      nodes: [...clone(OFFICIAL_ANNOUNCEMENTS_SPEC.nodes), existingLegacyNode],
    };

    // 无 existingNodes 时禁止凭空注入未知节点
    const injectRes = validateEditorDraftStructure(draftWithExisting);
    expect(injectRes.ok).toBe(false);

    // 与库内既有节点逐字一致时允许原样只读透传
    const preserveRes = validateEditorDraftStructure(draftWithExisting, {
      existingNodes: [existingLegacyNode],
    });
    expect(preserveRes.ok).toBe(true);

    // 篡改未知节点的任意参数时拒绝
    const tampered = clone(draftWithExisting);
    tampered.nodes[tampered.nodes.length - 1].params.threshold = 99;
    const tamperRes = validateEditorDraftStructure(tampered, {
      existingNodes: [existingLegacyNode],
    });
    expect(tamperRes.ok).toBe(false);
  });

  it('validates strict layout keys and prunes orphan node keys safely', () => {
    const allowed = new Set(['search', WORKFLOW_OUTPUT_NODE_ID]);
    const layoutInput: WorkflowEditorLayout = {
      formatVersion: 1,
      nodes: {
        search: { x: 100, y: 120, displayName: '搜索起点' },
        [WORKFLOW_OUTPUT_NODE_ID]: { x: 500, y: 120 },
        orphan: { x: 200, y: 200 },
      },
      viewport: { x: 0, y: 0, zoom: 1 },
    };

    const strictFail = validateEditorLayoutStructure(layoutInput, {
      allowedNodeIds: allowed,
      strictKeys: true,
    });
    expect(strictFail.ok).toBe(false);

    const pruned = pruneEditorLayout(layoutInput, allowed);
    expect(pruned?.nodes).toEqual({
      search: { x: 100, y: 120, displayName: '搜索起点' },
      [WORKFLOW_OUTPUT_NODE_ID]: { x: 500, y: 120 },
    });
    expect(pruned?.viewport).toEqual({ x: 0, y: 0, zoom: 1 });
  });

  it('accepts ai.extract field objects with enum arrays and rejects non-array enum values', () => {
    const validDraft = clone(OFFICIAL_ANNOUNCEMENTS_SPEC);
    validDraft.nodes[3].params.fields = {
      product: {
        type: 'string',
        description: '产品名',
        nullable: false,
        enum: ['Codex', 'Antigravity'],
      },
      change: 'string',
    };
    expect(validateEditorDraftStructure(validDraft).ok).toBe(true);

    const invalidDraft = clone(validDraft);
    (invalidDraft.nodes[3].params.fields as Record<string, unknown>).product = {
      type: 'string',
      enum: 'Codex',
    };
    const invalidRes = validateEditorDraftStructure(invalidDraft);
    expect(invalidRes.ok).toBe(false);
    if (!invalidRes.ok && invalidRes.reason === 'invalid_structure') {
      expect(invalidRes.fieldErrors[0]?.field).toBe(
        '/nodes/3/params/fields/product/enum',
      );
    }
  });
});
