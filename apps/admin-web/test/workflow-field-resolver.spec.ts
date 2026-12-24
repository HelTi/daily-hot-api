import type { WorkflowEditorDraft } from '@contracts';
import {
  BUILTIN_WORKFLOW_TEMPLATES,
  HOT_LIST_GROUPED_COUNT_SPEC,
  compileWorkflowSpec,
  getWorkflowTemplate,
  listNodeCapabilities,
} from 'src/workflows/definition';
import {
  applyOutputBindingChanges,
  collectInstantDraftIssues,
  collectReachableUpstreamNodes,
  detectExtractOutputSyncDrift,
  inferExtractFieldsFromSampleJson,
  inspectEditableOutputBindings,
  normalizeUiExtractFields,
  parseEnumValuesForType,
  resolveAvailableUpstreamFields,
  serializeUiExtractFields,
  switchOutputStructureMode,
  syncExtractFieldsToOutput,
  syncSearchCallsBudget,
  validateFieldReference,
  validateWorkflowFieldKey,
} from '../src/pages/workflows/utils/workflowFieldResolver';
import {
  WORKFLOW_OUTPUT_NODE_ID,
  computeAutoLayout,
  toWorkflowEditorDraft,
} from '../src/pages/workflows/utils/workflowGraphAdapter';
import {
  deleteNodeFromDraft,
  disconnectEdgeInDraft,
} from '../src/pages/workflows/utils/workflowGraphOperations';

describe('workflowFieldResolver', () => {
  const capabilities = listNodeCapabilities();

  it('resolves upstream row.* and evidence.* fields with custom node displayName across templates', () => {
    const hotAiDraft = toWorkflowEditorDraft(
      BUILTIN_WORKFLOW_TEMPLATES[0].spec,
    );
    const baseLayout = computeAutoLayout(hotAiDraft, null);
    const customLayout = {
      ...baseLayout,
      nodes: {
        ...baseLayout.nodes,
        rows: { ...baseLayout.nodes.rows, displayName: '重要动态提取' },
      },
    };

    const outputFields = resolveAvailableUpstreamFields(
      hotAiDraft,
      customLayout,
      capabilities,
      WORKFLOW_OUTPUT_NODE_ID,
    );

    const headlineOpt = outputFields.find((f) => f.ref === 'row.headline');
    expect(headlineOpt).toBeDefined();
    expect(headlineOpt?.displayLabel).toBe('重要动态提取 → headline（文本）');
    expect(outputFields.some((f) => f.ref === 'evidence.canonicalUrl')).toBe(
      true,
    );

    // 零 AI 模板只提供 evidence.* 元数据字段，不产生 row.* 字段
    const digestDraft = toWorkflowEditorDraft(
      BUILTIN_WORKFLOW_TEMPLATES[3].spec,
    );
    const digestOutputFields = resolveAvailableUpstreamFields(
      digestDraft,
      null,
      capabilities,
      WORKFLOW_OUTPUT_NODE_ID,
    );
    expect(digestOutputFields.some((f) => f.group === 'row')).toBe(false);
    expect(
      digestOutputFields.some((f) => f.ref === 'evidence.canonicalUrl'),
    ).toBe(true);
    expect(
      collectReachableUpstreamNodes(digestDraft, 'selected').map((n) => n.id),
    ).toEqual(expect.arrayContaining(['hot', 'history']));
  });

  it('immediately flags broken field references when upstream disconnects, AI node is deleted, or field is renamed/retyped', () => {
    const officialDraft = toWorkflowEditorDraft(
      BUILTIN_WORKFLOW_TEMPLATES[2].spec,
    );
    const layout = computeAutoLayout(officialDraft, null);

    // 1. 断开 final -> __output__ 后，__output__ 上游字段为空且 shape 引用立即失效
    const disconnected = disconnectEdgeInDraft(
      officialDraft,
      layout,
      'final',
      WORKFLOW_OUTPUT_NODE_ID,
    );
    expect(disconnected.ok).toBe(true);
    if (!disconnected.ok) return;

    const availAfterDisconnect = resolveAvailableUpstreamFields(
      disconnected.draft,
      disconnected.layout,
      capabilities,
      WORKFLOW_OUTPUT_NODE_ID,
    );
    expect(availAfterDisconnect).toEqual([]);
    expect(
      validateFieldReference('row.product', availAfterDisconnect),
    ).toMatchObject({ valid: false, reason: 'missing_upstream' });

    const issuesAfterDisconnect = collectInstantDraftIssues(
      disconnected.draft,
      disconnected.layout,
      capabilities,
    );
    expect(
      issuesAfterDisconnect.some((i) => i.code === 'output_rows_missing'),
    ).toBe(true);
    expect(
      issuesAfterDisconnect.some(
        (i) => i.code === 'broken_output_field_binding',
      ),
    ).toBe(true);

    // 2. 删除 ai.extract 节点后，rows.select 的 orderBy/distinctBy 与 output.shape 立即报错
    const delAi = deleteNodeFromDraft(officialDraft, layout, 'rows');
    expect(delAi.ok).toBe(true);
    if (!delAi.ok) return;

    const issuesAfterDeleteAi = collectInstantDraftIssues(
      delAi.draft,
      delAi.layout,
      capabilities,
    );
    expect(
      issuesAfterDeleteAi.some(
        (i) => i.nodeId === 'final' && i.code === 'invalid_field_reference',
      ),
    ).toBe(true);

    // 3. 修改 AI 提取字段名与类型：product -> brand (number)
    const renamedDraft: WorkflowEditorDraft = {
      ...officialDraft,
      nodes: officialDraft.nodes.map((node) =>
        node.id === 'rows'
          ? {
              ...node,
              params: {
                ...node.params,
                fields: { brand: 'number', change: 'string' },
              },
            }
          : node,
      ),
    };
    const renamedOutputFields = resolveAvailableUpstreamFields(
      renamedDraft,
      layout,
      capabilities,
      WORKFLOW_OUTPUT_NODE_ID,
    );

    // 旧引用 row.product 失效
    expect(
      validateFieldReference('row.product', renamedOutputFields),
    ).toMatchObject({ valid: false, reason: 'field_not_found' });

    // 类型不兼容检测：期待 URI 或日期时传入文本/数值字段
    expect(
      validateFieldReference('row.brand', renamedOutputFields, {
        expectedType: 'uri',
      }),
    ).toMatchObject({ valid: false, reason: 'type_mismatch' });
    expect(
      validateFieldReference('evidence.canonicalUrl', renamedOutputFields, {
        expectedType: 'uri',
      }),
    ).toMatchObject({ valid: true });
  });

  it('inspects and updates standard wrapper/bare-array output bindings while deferring grouped shapes to advanced JSON', () => {
    // 包装数组：hot-ai-brief (/items/*)
    const hotAiDraft = toWorkflowEditorDraft(
      BUILTIN_WORKFLOW_TEMPLATES[0].spec,
    );
    const inspectedWrapper = inspectEditableOutputBindings(hotAiDraft);
    expect(inspectedWrapper).not.toBeNull();
    expect(inspectedWrapper?.listKey).toBe('items');
    expect(inspectedWrapper?.rows.map((r) => r.outputKey)).toEqual([
      'headline',
      'summary',
      'sourceName',
      'observedAt',
      'sourceUrl',
    ]);

    const updated = applyOutputBindingChanges(
      hotAiDraft,
      inspectedWrapper!.listKey,
      [
        ...inspectedWrapper!.rows,
        {
          outputKey: 'sourceTag',
          sourceRef: 'evidence.source',
          schemaType: 'string',
          required: true,
          semantic: { label: '平台编码' },
        },
      ],
    );
    expect(updated.output.schema.properties?.items?.items?.required).toContain(
      'sourceTag',
    );
    expect(updated.output.fieldSemantics?.['/items/*/sourceTag']).toEqual({
      label: '平台编码',
    });

    // 裸数组：hot-list-digest
    const bareDraft = toWorkflowEditorDraft(BUILTIN_WORKFLOW_TEMPLATES[3].spec);
    const inspectedBare = inspectEditableOutputBindings(bareDraft);
    expect(inspectedBare?.listKey).toBeNull();

    // 分组计数：返回 null 交由高级 JSON 视图
    const groupedDraft = toWorkflowEditorDraft(HOT_LIST_GROUPED_COUNT_SPEC);
    expect(inspectEditableOutputBindings(groupedDraft)).toBeNull();
  });

  it('syncs custom ai.extract fields with descriptions & nullability into single-object flat output that passes compileWorkflowSpec', () => {
    const searchDraft = toWorkflowEditorDraft(
      BUILTIN_WORKFLOW_TEMPLATES[1].spec,
    );
    // 在 ai.extract 节点定义自定义字段（含描述与可空）
    const customizedDraft: WorkflowEditorDraft = {
      ...searchDraft,
      nodes: searchDraft.nodes.map((node) =>
        node.kind === 'ai.extract'
          ? {
              ...node,
              params: {
                ...node.params,
                fields: {
                  NasdaqIndex: {
                    type: 'number',
                    description: '纳斯达克综合指数最新收盘点位，纯数字',
                  },
                  ChangePercent: {
                    type: 'number',
                    description: '当日涨跌幅百分比',
                    nullable: true,
                  },
                  TradeDate: {
                    type: 'string',
                    description: '收盘日期 YYYY-MM-DD',
                  },
                },
              },
            }
          : node,
      ),
    };

    const syncedSingle = syncExtractFieldsToOutput(customizedDraft, {
      targetMode: 'single_object',
    });

    const inspected = inspectEditableOutputBindings(syncedSingle);
    expect(inspected?.mode).toBe('single_object');
    expect(inspected?.rows.map((r) => r.outputKey)).toEqual([
      'NasdaqIndex',
      'ChangePercent',
      'TradeDate',
    ]);
    expect(syncedSingle.output.deliveryMode).toBe('api_only');
    expect(syncedSingle.output.readerView).toBeNull();
    expect(syncedSingle.coverage.onEmpty).toBe('retain_previous');
    expect(
      Object.keys(syncedSingle.output.fieldSemantics ?? {}).sort(),
    ).toEqual(['/ChangePercent', '/NasdaqIndex', '/TradeDate']);
    const rowsSelect = syncedSingle.nodes.find((n) => n.kind === 'rows.select');
    expect(rowsSelect?.params.distinctBy).toBeUndefined();
    expect(rowsSelect?.params.take).toBe(1);
    expect(syncedSingle.output.schema.properties?.NasdaqIndex).toEqual({
      type: 'number',
      description: '纳斯达克综合指数最新收盘点位，纯数字',
    });
    expect(syncedSingle.output.schema.properties?.ChangePercent).toEqual({
      type: ['number', 'null'],
      description: '当日涨跌幅百分比',
    });

    // 转换后的完整草稿必须直接通过后端静态编译器
    const compiled = compileWorkflowSpec({
      ...syncedSingle,
      output: {
        ...syncedSingle.output,
        rows: syncedSingle.output.rows!,
      },
    });
    expect(compiled.ok).toBe(true);

    // 切回列表模式同样合法
    const backToList = switchOutputStructureMode(syncedSingle, 'list');
    expect(inspectEditableOutputBindings(backToList)?.mode).toBe('list');
    expect(
      compileWorkflowSpec({
        ...backToList,
        output: {
          ...backToList.output,
          rows: backToList.output.rows!,
        },
      }).ok,
    ).toBe(true);
  });

  it('inspects the built-in search-metric-object template as single_object mode with descriptions and nullable metadata', () => {
    const tpl = getWorkflowTemplate('search-metric-object');
    expect(tpl).toBeDefined();
    if (!tpl) return;

    const draft = toWorkflowEditorDraft(tpl.spec);
    const inspected = inspectEditableOutputBindings(draft);
    expect(inspected?.mode).toBe('single_object');
    expect(inspected?.rows).toHaveLength(3);
    expect(inspected?.rows.map((r) => r.outputKey)).toEqual([
      'NasdaqIndex',
      'TradeDate',
      'ChangePercent',
    ]);
    expect(inspected?.rows[0]).toMatchObject({
      outputKey: 'NasdaqIndex',
      schemaType: 'number',
      description: '纳斯达克综合指数最新收盘点位，纯数字（不含千分位逗号）',
    });
    expect(inspected?.rows[2]).toMatchObject({
      outputKey: 'ChangePercent',
      schemaType: 'number',
      nullable: true,
    });
  });

  it('parses, serializes, syncs, and inspects field enums including nullable null membership', () => {
    expect(
      parseEnumValuesForType([' open ', 'closed', 'open', ''], 'string'),
    ).toEqual({
      values: ['open', 'closed'],
      invalidItems: [],
    });
    expect(parseEnumValuesForType(['1', '2.5', '3', 'abc'], 'integer')).toEqual(
      {
        values: [1, 3],
        invalidItems: ['2.5', 'abc'],
      },
    );
    expect(parseEnumValuesForType(['true', 'false'], 'boolean')).toEqual({
      values: [],
      invalidItems: ['true', 'false'],
    });

    const serialized = serializeUiExtractFields({
      MarketStatus: {
        type: 'string',
        description: '交易状态',
        nullable: false,
        enum: ['open', 'closed'],
      },
      TrendCode: {
        type: 'integer',
        description: '',
        nullable: true,
        enum: [-1, 0, 1],
      },
    });
    expect(serialized).toEqual({
      MarketStatus: {
        type: 'string',
        description: '交易状态',
        enum: ['open', 'closed'],
      },
      TrendCode: {
        type: 'integer',
        nullable: true,
        enum: [-1, 0, 1],
      },
    });
    expect(normalizeUiExtractFields(serialized).MarketStatus.enum).toEqual([
      'open',
      'closed',
    ]);

    const tpl = getWorkflowTemplate('search-metric-object')!;
    const draft = toWorkflowEditorDraft(tpl.spec);
    draft.nodes = draft.nodes.map((node) =>
      node.kind === 'ai.extract'
        ? {
            ...node,
            params: {
              ...node.params,
              fields: serialized,
            },
          }
        : node,
    );

    // 未同步前应能精确检测新增与已删除字段偏差
    const beforeSync = detectExtractOutputSyncDrift(draft);
    expect(beforeSync?.hasDrift).toBe(true);
    expect(beforeSync?.missingInOutput).toEqual(['MarketStatus', 'TrendCode']);
    expect(beforeSync?.removedFromExtract).toEqual([
      'NasdaqIndex',
      'TradeDate',
      'ChangePercent',
    ]);

    const synced = syncExtractFieldsToOutput(draft, {
      targetMode: 'single_object',
    });
    expect(synced.output.schema.properties?.MarketStatus).toEqual({
      type: 'string',
      description: '交易状态',
      enum: ['open', 'closed'],
    });
    expect(synced.output.schema.properties?.TrendCode).toEqual({
      type: ['integer', 'null'],
      enum: [-1, 0, 1, null],
    });
    expect(inspectEditableOutputBindings(synced)?.rows).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          outputKey: 'MarketStatus',
          enum: ['open', 'closed'],
        }),
        expect.objectContaining({
          outputKey: 'TrendCode',
          nullable: true,
          enum: [-1, 0, 1],
        }),
      ]),
    );
    expect(detectExtractOutputSyncDrift(synced)?.hasDrift).toBe(false);

    // 仅在 ai.extract 中修改 enum 时也应提示未同步
    const edited = {
      ...synced,
      nodes: synced.nodes.map((node) =>
        node.kind === 'ai.extract'
          ? {
              ...node,
              params: {
                ...node.params,
                fields: {
                  ...serialized,
                  MarketStatus: {
                    type: 'string',
                    description: '交易状态',
                    enum: ['open', 'closed', 'pre_market'],
                  },
                },
              },
            }
          : node,
      ),
    };
    const afterEnumChange = detectExtractOutputSyncDrift(edited);
    expect(afterEnumChange?.hasDrift).toBe(true);
    expect(afterEnumChange?.mismatchedFields).toEqual(['MarketStatus']);
  });

  it('supports recursive nested object fields, JSON sample import, tree sync, drift detection, and key validation', () => {
    // 1. 字段名校验：给出明确错误提示（尤其是点号嵌套误用）
    expect(validateWorkflowFieldKey('shanghai_composite.code')).toContain(
      '点号',
    );
    expect(validateWorkflowFieldKey('123bad')).toContain('字母或下划线开头');
    expect(
      validateWorkflowFieldKey('shanghai_composite', ['shanghai_composite']),
    ).toContain('同名字段');
    expect(
      validateWorkflowFieldKey('shanghai_composite', ['other']),
    ).toBeNull();

    // 2. JSON 样例推导嵌套对象树（含多指数）
    const sampleJson = JSON.stringify({
      shanghai_composite: {
        code: '000001.SH',
        name: '上证指数',
        latest: 3385.12,
        change: 12.34,
        change_pct: 0.37,
        open: 3370.01,
        high: 3390.22,
        low: 3368.45,
        prev_close: 3372.78,
        timestamp: '2026-12-24T15:00:00+08:00',
      },
      shenzhen_component: {
        code: '399001.SZ',
        name: '深证成指',
        latest: 10650.45,
        note: null,
      },
    });
    const imported = inferExtractFieldsFromSampleJson(sampleJson);
    expect(imported.ok).toBe(true);
    if (!imported.ok) return;
    expect(imported.fieldCount).toBe(16);
    expect(imported.fields.shanghai_composite.type).toBe('object');
    expect(imported.fields.shanghai_composite.properties?.latest.type).toBe(
      'number',
    );
    expect(imported.fields.shenzhen_component.properties?.note).toMatchObject({
      type: 'string',
      nullable: true,
    });
    expect(imported.warnings).toHaveLength(1);

    // 拒绝嵌套数组样例
    const nestedArrayRes = inferExtractFieldsFromSampleJson(
      JSON.stringify({ shanghai: { tags: ['a', 'b'] } }),
    );
    expect(nestedArrayRes.ok).toBe(false);

    // 3. 写入 ai.extract → 解析上游点分路径 → 同步至单对象嵌套输出 → 编译通过
    const tpl = getWorkflowTemplate('search-metric-object')!;
    const draft = toWorkflowEditorDraft(tpl.spec);
    draft.nodes = draft.nodes.map((node) =>
      node.kind === 'ai.extract'
        ? {
            ...node,
            params: {
              ...node.params,
              fields: serializeUiExtractFields(imported.fields),
            },
          }
        : node,
    );

    const upstreamFields = resolveAvailableUpstreamFields(
      draft,
      null,
      capabilities,
      WORKFLOW_OUTPUT_NODE_ID,
    );
    expect(
      upstreamFields.some((f) => f.ref === 'row.shanghai_composite.latest'),
    ).toBe(true);
    expect(
      upstreamFields.some((f) => f.ref === 'row.shenzhen_component.note'),
    ).toBe(true);

    const synced = syncExtractFieldsToOutput(draft, {
      targetMode: 'single_object',
    });
    expect(detectExtractOutputSyncDrift(synced)?.hasDrift).toBe(false);

    // 可视化编辑器不会因嵌套对象而降级为 null
    const inspected = inspectEditableOutputBindings(synced);
    expect(inspected).not.toBeNull();
    expect(inspected?.mode).toBe('single_object');
    expect(inspected?.rows).toHaveLength(2);
    expect(inspected?.rows[0]).toMatchObject({
      outputKey: 'shanghai_composite',
      schemaType: 'object',
    });
    expect(inspected?.rows[0].children).toHaveLength(10);
    expect(inspected?.rows[0].children?.[2]).toMatchObject({
      outputKey: 'latest',
      sourceRef: 'row.shanghai_composite.latest',
      schemaType: 'number',
    });

    // 同步后的完整草稿必须直接通过后端静态编译器
    const compiled = compileWorkflowSpec({
      ...synced,
      output: {
        ...synced.output,
        rows: synced.output.rows!,
      },
    });
    expect(compiled.ok).toBe(true);

    // 切换到列表模式后依然保留嵌套对象结构并通过静态编译
    const asList = switchOutputStructureMode(synced, 'list');
    expect(inspectEditableOutputBindings(asList)?.rows[0].schemaType).toBe(
      'object',
    );
    expect(
      compileWorkflowSpec({
        ...asList,
        output: {
          ...asList.output,
          rows: asList.output.rows!,
        },
      }).ok,
    ).toBe(true);

    // 空对象字段会被即时草稿校验高亮提醒
    const withEmptyObj: WorkflowEditorDraft = {
      ...synced,
      nodes: synced.nodes.map((node) =>
        node.kind === 'ai.extract'
          ? {
              ...node,
              params: {
                ...node.params,
                fields: {
                  ...serializeUiExtractFields(imported.fields),
                  chinext: { type: 'object', properties: {} },
                },
              },
            }
          : node,
      ),
    };
    const instantIssues = collectInstantDraftIssues(
      withEmptyObj,
      null,
      capabilities,
    );
    expect(
      instantIssues.some((i) => i.code === 'empty_extract_object_field'),
    ).toBe(true);

    // 网页搜索关键词条数超过 limits.searchCalls 时即时告警，syncSearchCallsBudget 自动抬高预算并消除告警
    const overSearchBudget: WorkflowEditorDraft = {
      ...synced,
      limits: { ...synced.limits, searchCalls: 4 },
      nodes: synced.nodes.map((node) =>
        node.kind === 'web.search'
          ? {
              ...node,
              params: {
                ...node.params,
                queries: ['q1', 'q2', 'q3', 'q4', 'q5', 'q6'],
              },
            }
          : node,
      ),
    };
    const searchBudgetIssues = collectInstantDraftIssues(
      overSearchBudget,
      null,
      capabilities,
    );
    expect(
      searchBudgetIssues.some(
        (i) => i.code === 'limits_search_calls_insufficient',
      ),
    ).toBe(true);

    const autoSyncedBudget = syncSearchCallsBudget(overSearchBudget);
    expect(autoSyncedBudget.limits.searchCalls).toBe(6);
    expect(
      collectInstantDraftIssues(autoSyncedBudget, null, capabilities).some(
        (i) => i.code === 'limits_search_calls_insufficient',
      ),
    ).toBe(false);
  });
});
