import {
  BUILTIN_WORKFLOW_TEMPLATES,
  OFFICIAL_ANNOUNCEMENTS_SPEC,
  SEARCH_DISCOVERY_SPEC,
  WORKFLOW_MAX_EXTRACT_DEPTH,
  compileWorkflowSpec,
  projectOutput,
  validateEditorDraftStructure,
  type WorkflowSpecV1,
  type WorkflowValidationIssue,
} from './index';
import { parseAndVerifyExtractedRows } from '../execution/ai-workflow.client';

function clone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

function issueCodes(result: ReturnType<typeof compileWorkflowSpec>): string[] {
  return result.ok ? [] : result.issues.map((issue) => issue.code);
}

function findIssue(
  result: ReturnType<typeof compileWorkflowSpec>,
  code: string,
): WorkflowValidationIssue | undefined {
  return result.ok
    ? undefined
    : result.issues.find((issue) => issue.code === code);
}

describe('contract consistency: shape ↔ schema ↔ 节点字段类型（M7 回归）', () => {
  it('所有内置模板仍然通过编译（避免类型交叉校验误伤）', () => {
    for (const template of BUILTIN_WORKFLOW_TEMPLATES) {
      const result = compileWorkflowSpec(template.spec);
      expect({
        templateId: template.id,
        ok: result.ok,
        issues: result.ok ? [] : result.issues,
      }).toEqual({ templateId: template.id, ok: true, issues: [] });
    }
  });

  it('拒绝把字符串字段声明成数字契约（编译通过但运行必然 output_invalid）', () => {
    const spec: any = clone(OFFICIAL_ANNOUNCEMENTS_SPEC);
    spec.output.schema.properties.updates.items.properties.product = {
      type: 'number',
    };

    const result = compileWorkflowSpec(spec);
    expect(issueCodes(result)).toContain('contract_type_mismatch');
    expect(result.ok).toBe(false);
    const issue = findIssue(result, 'contract_type_mismatch');
    expect(issue).toBeDefined();
    expect(issue?.path).toBe('/output/shape/updates/*/product');
    expect(issue?.message).toContain('string');
    expect(issue?.message).toContain('number');
  });

  it('拒绝把 shape 绑定改到数字类型的 AI 字段而契约仍为字符串', () => {
    const spec: any = clone(SEARCH_DISCOVERY_SPEC);
    const extract = spec.nodes.find(
      (node: WorkflowSpecV1['nodes'][number]) => node.kind === 'ai.extract',
    );
    extract.params.fields.rank = 'number';
    (spec.output.shape as { object: Record<string, unknown> }).object = {
      items: {
        each: {
          object: {
            headline: { field: 'row.headline' },
            rank: { field: 'row.rank' },
            sourceUrl: { field: 'evidence.canonicalUrl' },
          },
        },
      },
    };
    spec.output.schema = {
      type: 'object',
      additionalProperties: false,
      required: ['items'],
      properties: {
        items: {
          type: 'array',
          items: {
            type: 'object',
            additionalProperties: false,
            required: ['headline', 'rank', 'sourceUrl'],
            properties: {
              headline: { type: 'string' },
              rank: { type: 'string' },
              sourceUrl: { type: 'string', format: 'uri' },
            },
          },
        },
      },
    };
    (spec.output as { readerView: unknown }).readerView = null;

    const result = compileWorkflowSpec(spec);
    expect(issueCodes(result)).toContain('contract_type_mismatch');
    expect(findIssue(result, 'contract_type_mismatch')?.path).toBe(
      '/output/shape/items/*/rank',
    );
  });

  it('拒绝把可能为 null 的 evidence.publishedAt 绑到非可空契约字段', () => {
    const spec: any = clone(OFFICIAL_ANNOUNCEMENTS_SPEC);
    const official = spec.nodes.find((node) => node.kind === 'official.read');
    expect(official).toBeDefined();
    (official!.params as Record<string, unknown>).requirePublishedAt = false;

    const result = compileWorkflowSpec(spec);
    expect(issueCodes(result)).toContain('contract_nullable_binding');
    const issue = findIssue(result, 'contract_nullable_binding');
    expect(issue).toBeDefined();
    expect(issue?.path).toBe('/output/shape/updates/*/publishedAt');
  });

  it('官方原文节点开启 requirePublishedAt 时允许绑定（内置模板保持可编译）', () => {
    const result = compileWorkflowSpec(OFFICIAL_ANNOUNCEMENTS_SPEC);
    expect(result.ok).toBe(true);
  });

  it('拒绝契约声明了 required 但输出投影没有生产该字段', () => {
    const spec: any = clone(OFFICIAL_ANNOUNCEMENTS_SPEC);
    spec.output.schema.properties.updates.items.required.push('summary');
    (
      spec.output.schema.properties.updates.items.properties as Record<
        string,
        unknown
      >
    ).summary = { type: 'string' };

    const result = compileWorkflowSpec(spec);
    const issue = findIssue(result, 'contract_required_field_unproduced');
    expect(issue).toBeDefined();
    expect(issue?.path).toContain('/output/shape/updates/*/summary');
  });

  it('拒绝把非字符串字段绑定为阅读卡片标题（否则读者页静默 0 卡片）', () => {
    const spec: any = clone(OFFICIAL_ANNOUNCEMENTS_SPEC);
    // 让 product 成为数字字段：契约同步改 number，排除类型不一致干扰，
    // 只验证 readerView 类型校验。
    const extract = spec.nodes.find(
      (node: WorkflowSpecV1['nodes'][number]) => node.kind === 'ai.extract',
    );
    extract.params.fields = { product: 'number', change: 'string' };
    spec.output.schema.properties.updates.items.properties.product = {
      type: 'number',
    };
    spec.output.readerView!.title = 'product';

    const result = compileWorkflowSpec(spec);
    const issue = findIssue(result, 'reader_view_invalid_title_type');
    expect(issue).toBeDefined();
    expect(issue?.path).toBe('/output/readerView/title');
  });

  it('拒绝列表阅读映射指向带通配符的嵌套路径（渲染器读不到会静默空列表）', () => {
    const nestedSpec = {
      formatVersion: 1,
      window: { hours: 24, basis: 'observedAt' },
      coverage: {
        requiredInputs: ['history'],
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
          id: 'history',
          kind: 'history.read',
          inputs: [],
          params: {
            sources: ['zhihu'],
            topPerSource: 10,
            timeField: 'createdAt',
          },
        },
      ],
      output: {
        rows: 'history',
        deliveryMode: 'reader_and_api',
        readerView: {
          layout: 'list',
          items: '/groups/*/items',
          title: 'title',
          sourceUrl: 'url',
        },
        shape: {
          object: {
            groups: {
              groupBy: {
                by: 'evidence.source',
                item: {
                  object: {
                    items: {
                      each: {
                        object: {
                          title: { field: 'evidence.title' },
                          url: { field: 'evidence.canonicalUrl' },
                        },
                      },
                    },
                  },
                },
              },
            },
          },
        },
        schema: {
          type: 'object',
          additionalProperties: false,
          required: ['groups'],
          properties: {
            groups: {
              type: 'array',
              items: {
                type: 'object',
                additionalProperties: false,
                required: ['items'],
                properties: {
                  items: {
                    type: 'array',
                    items: {
                      type: 'object',
                      additionalProperties: false,
                      required: ['title', 'url'],
                      properties: {
                        title: { type: 'string' },
                        url: { type: 'string', format: 'uri' },
                      },
                    },
                  },
                },
              },
            },
          },
        },
      },
    } as unknown as WorkflowSpecV1;

    const result = compileWorkflowSpec(nestedSpec);
    const issue = findIssue(result, 'reader_view_unsupported_items_pointer');
    expect(issue).toBeDefined();
    expect(issue?.path).toBe('/output/readerView/items');
  });

  it('拒绝把处理节点配置为必查输入（上游失败会被误判为正常零命中）', () => {
    const spec: any = clone(SEARCH_DISCOVERY_SPEC);
    spec.coverage.requiredInputs = ['selected'];

    const result = compileWorkflowSpec(spec);
    const issue = findIssue(result, 'coverage_required_input_not_acquisition');
    expect(issue).toBeDefined();
    expect(issue?.nodeId).toBe('selected');
  });

  it('分组阅读布局（grouped）在条目位于分组内部时仍然合法', () => {
    const spec: any = clone(OFFICIAL_ANNOUNCEMENTS_SPEC);
    // 官方模板本身是 list；构造一个 grouped 变体验证相对路径 items 不被通配符规则误伤。
    spec.output.readerView = {
      layout: 'grouped',
      groups: '/groups',
      groupTitle: 'source',
      items: 'items',
      title: 'product',
      sourceUrl: 'sourceUrl',
    } as never;
    spec.output.shape = {
      object: {
        groups: {
          groupBy: {
            by: 'evidence.source',
            item: {
              object: {
                source: { field: 'group.key' },
                items: {
                  each: {
                    object: {
                      product: { field: 'row.product' },
                      sourceUrl: { field: 'evidence.canonicalUrl' },
                    },
                  },
                },
              },
            },
          },
        },
      },
    } as never;
    spec.output.schema = {
      type: 'object',
      additionalProperties: false,
      required: ['groups'],
      properties: {
        groups: {
          type: 'array',
          items: {
            type: 'object',
            additionalProperties: false,
            required: ['source', 'items'],
            properties: {
              source: { type: 'string' },
              items: {
                type: 'array',
                items: {
                  type: 'object',
                  additionalProperties: false,
                  required: ['product', 'sourceUrl'],
                  properties: {
                    product: { type: 'string' },
                    sourceUrl: { type: 'string', format: 'uri' },
                  },
                },
              },
            },
          },
        },
      },
    } as never;

    const result = compileWorkflowSpec(spec);
    expect(result.ok).toBe(true);
  });

  it('支持单对象平铺（first）输出与逐字段提取描述/可空声明，且修改 description 不影响 schemaHash', () => {
    const spec: WorkflowSpecV1 = {
      ...clone(SEARCH_DISCOVERY_SPEC),
      coverage: {
        requiredInputs: ['search'],
        onEmpty: 'retain_previous',
        onIncomplete: 'publish_verified',
      },
      nodes: SEARCH_DISCOVERY_SPEC.nodes.map((node) =>
        node.kind === 'ai.extract'
          ? {
              ...node,
              params: {
                fields: {
                  NasdaqIndex: {
                    type: 'number',
                    description: '纳斯达克综合指数最新收盘点位，纯数字',
                  },
                  TradeDate: {
                    type: 'string',
                    description: '收盘交易日 YYYY-MM-DD',
                  },
                  Volume: {
                    type: 'number',
                    description: '当日成交量（未提及时填 null）',
                    nullable: true,
                  },
                },
                instruction: '从搜索结果提取纳斯达克最新收盘行情数据。',
                maxRows: 1,
              },
            }
          : node.kind === 'rows.select'
            ? {
                ...node,
                params: {
                  orderBy: 'evidence.observedAt',
                  descending: true,
                  take: 1,
                },
              }
            : node,
      ),
      output: {
        rows: 'final',
        deliveryMode: 'api_only',
        readerView: null,
        shape: {
          first: {
            object: {
              NasdaqIndex: { field: 'row.NasdaqIndex' },
              TradeDate: { field: 'row.TradeDate' },
              Volume: { field: 'row.Volume' },
            },
          },
        },
        schema: {
          type: 'object',
          additionalProperties: false,
          required: ['NasdaqIndex', 'TradeDate', 'Volume'],
          properties: {
            NasdaqIndex: {
              type: 'number',
              description: '纳斯达克综合指数最新收盘点位，纯数字',
            },
            TradeDate: {
              type: 'string',
              minLength: 1,
              maxLength: 50,
              description: '收盘交易日 YYYY-MM-DD',
            },
            Volume: {
              type: ['number', 'null'],
              description: '当日成交量（未提及时填 null）',
            },
          },
        },
        fieldSemantics: {
          '/NasdaqIndex': { label: '纳斯达克收盘指数' },
          '/TradeDate': { label: '交易日期' },
          '/Volume': { label: '成交量' },
        },
      },
    };

    const editorDraftRes = validateEditorDraftStructure(spec);
    expect(editorDraftRes.ok).toBe(true);

    const compiled = compileWorkflowSpec(spec);
    expect(compiled.ok).toBe(true);
    if (!compiled.ok) return;

    const projected = projectOutput(
      spec.output.shape,
      [
        {
          primaryRef: 'E1',
          refs: ['E1', 'E2'],
          fields: {
            NasdaqIndex: 19850.25,
            TradeDate: '2026-12-07',
            Volume: null,
          },
        },
      ],
      {},
    );
    expect(projected.payload).toEqual({
      NasdaqIndex: 19850.25,
      TradeDate: '2026-12-07',
      Volume: null,
    });
    expect(projected.provenance['/NasdaqIndex']).toEqual(['E1', 'E2']);
    expect(compiled.compiled.validatePayload(projected.payload)).toEqual([]);

    // 修改字段 description 不改变 schemaHash / semanticsHash，不强制升主版本
    const refined = clone(spec);
    (
      refined.nodes.find((n) => n.kind === 'ai.extract')!.params
        .fields as Record<string, { type: string; description: string }>
    ).NasdaqIndex.description = '纳指收盘价（保留两位小数）';
    refined.output.schema.properties!.NasdaqIndex.description =
      '纳指收盘价（保留两位小数）';
    const recompiled = compileWorkflowSpec(refined);
    expect(recompiled.ok).toBe(true);
    if (!recompiled.ok) return;
    expect(recompiled.compiled.hashes.schemaHash).toBe(
      compiled.compiled.hashes.schemaHash,
    );
    expect(recompiled.compiled.hashes.semanticsHash).toBe(
      compiled.compiled.hashes.semanticsHash,
    );

    // nullable AI 字段绑到非可空 schema 属性时在编译期拒绝
    const badNullable = clone(spec);
    badNullable.output.schema.properties!.Volume = { type: 'number' };
    expect(issueCodes(compileWorkflowSpec(badNullable))).toContain(
      'contract_nullable_binding',
    );

    // 单对象非可空字段配 onEmpty=publish 时在编译期拒绝并提示 retain_previous
    const badEmptyPolicy = clone(spec);
    badEmptyPolicy.coverage.onEmpty = 'publish';
    const emptyRes = compileWorkflowSpec(badEmptyPolicy);
    const emptyIssue = findIssue(emptyRes, 'empty_output_schema_mismatch');
    expect(emptyIssue).toBeDefined();
    expect(emptyIssue?.message).toContain('retain_previous');
  });

  it('支持多层嵌套对象字段（ai.extract → rows.select → shape → schema → AI 提取解析与投影）', () => {
    const spec: WorkflowSpecV1 = {
      formatVersion: 1,
      window: { hours: 24, basis: 'observedAt' },
      coverage: {
        requiredInputs: ['search'],
        onEmpty: 'retain_previous',
        onIncomplete: 'publish_verified',
      },
      limits: {
        searchCalls: 4,
        articleReads: 0,
        modelCalls: 2,
        maxEvidence: 15,
        deadlineMs: 120_000,
      },
      nodes: [
        {
          id: 'search',
          kind: 'web.search',
          inputs: [],
          params: {
            queries: ['上证指数 深证成指 收盘行情 {{today}}'],
            providers: ['tavily', 'deepseek'],
            maxResultsPerQuery: 5,
          },
        },
        {
          id: 'selected',
          kind: 'evidence.select',
          inputs: ['search'],
          params: {
            dedupeBy: 'canonicalUrl',
            maxItems: 10,
          },
        },
        {
          id: 'rows',
          kind: 'ai.extract',
          inputs: ['selected'],
          params: {
            fields: {
              shanghai_composite: {
                type: 'object',
                description: '上证综合指数行情',
                properties: {
                  code: { type: 'string', description: '指数代码' },
                  name: { type: 'string', description: '指数名称' },
                  latest: { type: 'number', description: '最新点位' },
                  change: { type: 'number', nullable: true },
                  change_pct: { type: 'number', nullable: true },
                  timestamp: { type: 'string' },
                },
              },
              shenzhen_component: {
                type: 'object',
                description: '深证成指行情',
                properties: {
                  code: 'string',
                  name: 'string',
                  latest: 'number',
                },
              },
            },
            instruction: '提取上证指数与深证成指当日行情，组装为单个嵌套对象。',
            maxRows: 1,
          },
        },
        {
          id: 'final',
          kind: 'rows.select',
          inputs: ['rows'],
          params: {
            orderBy: 'row.shanghai_composite.latest',
            descending: true,
            take: 1,
          },
        },
      ],
      output: {
        rows: 'final',
        deliveryMode: 'api_only',
        readerView: null,
        shape: {
          first: {
            object: {
              shanghai_composite: {
                object: {
                  code: { field: 'row.shanghai_composite.code' },
                  name: { field: 'row.shanghai_composite.name' },
                  latest: { field: 'row.shanghai_composite.latest' },
                  change: { field: 'row.shanghai_composite.change' },
                  change_pct: { field: 'row.shanghai_composite.change_pct' },
                  timestamp: { field: 'row.shanghai_composite.timestamp' },
                },
              },
              shenzhen_component: {
                object: {
                  code: { field: 'row.shenzhen_component.code' },
                  name: { field: 'row.shenzhen_component.name' },
                  latest: { field: 'row.shenzhen_component.latest' },
                },
              },
            },
          },
        },
        schema: {
          type: 'object',
          additionalProperties: false,
          required: ['shanghai_composite', 'shenzhen_component'],
          properties: {
            shanghai_composite: {
              type: 'object',
              additionalProperties: false,
              required: [
                'code',
                'name',
                'latest',
                'change',
                'change_pct',
                'timestamp',
              ],
              properties: {
                code: { type: 'string', minLength: 1 },
                name: { type: 'string', minLength: 1 },
                latest: { type: 'number' },
                change: { type: ['number', 'null'] },
                change_pct: { type: ['number', 'null'] },
                timestamp: { type: 'string', minLength: 1 },
              },
            },
            shenzhen_component: {
              type: 'object',
              additionalProperties: false,
              required: ['code', 'name', 'latest'],
              properties: {
                code: { type: 'string', minLength: 1 },
                name: { type: 'string', minLength: 1 },
                latest: { type: 'number' },
              },
            },
          },
        },
        fieldSemantics: {
          '/shanghai_composite/latest': { label: '上证最新点位' },
          '/shanghai_composite/change_pct': { label: '涨跌幅', unit: '%' },
        },
      },
    };

    expect(validateEditorDraftStructure(spec).ok).toBe(true);

    const compiled = compileWorkflowSpec(spec);
    expect(compiled.ok).toBe(true);
    if (!compiled.ok) return;

    const aiFields = spec.nodes[2].params.fields as Record<string, unknown>;
    const rawAiJson = JSON.stringify({
      rows: [
        {
          primaryRef: 'E1',
          refs: ['E1', 'E2'],
          fields: {
            shanghai_composite: {
              code: '000001.SH',
              name: '上证指数',
              latest: 3385.12,
              change: 12.34,
              change_pct: 0.37,
              timestamp: '2026-12-24T15:00:00+08:00',
            },
            shenzhen_component: {
              code: '399001.SZ',
              name: '深证成指',
              latest: 10650.45,
            },
          },
        },
      ],
    });
    const verifiedRows = parseAndVerifyExtractedRows(
      rawAiJson,
      new Set(['E1', 'E2']),
      aiFields as never,
      1,
    );
    expect(verifiedRows).toHaveLength(1);

    const projected = projectOutput(spec.output.shape, verifiedRows, {});
    expect(projected.payload).toEqual({
      shanghai_composite: {
        code: '000001.SH',
        name: '上证指数',
        latest: 3385.12,
        change: 12.34,
        change_pct: 0.37,
        timestamp: '2026-12-24T15:00:00+08:00',
      },
      shenzhen_component: {
        code: '399001.SZ',
        name: '深证成指',
        latest: 10650.45,
      },
    });
    expect(projected.provenance['/shanghai_composite/latest']).toEqual([
      'E1',
      'E2',
    ]);
    expect(compiled.compiled.validatePayload(projected.payload)).toEqual([]);

    // 1. 解析器拒绝子字段类型不匹配并精确指出点分路径
    const badAiJson = JSON.stringify({
      rows: [
        {
          primaryRef: 'E1',
          refs: ['E1'],
          fields: {
            shanghai_composite: {
              code: '000001.SH',
              name: '上证指数',
              latest: '3385.12',
              change: null,
              change_pct: null,
              timestamp: '2026-12-24T15:00:00+08:00',
            },
            shenzhen_component: {
              code: '399001.SZ',
              name: '深证成指',
              latest: 10650.45,
            },
          },
        },
      ],
    });
    expect(() =>
      parseAndVerifyExtractedRows(
        badAiJson,
        new Set(['E1']),
        aiFields as never,
      ),
    ).toThrow('rows[0].fields.shanghai_composite.latest');

    // 2. 编译期拒绝空 object.properties
    const emptyObjSpec = clone(spec);
    (
      emptyObjSpec.nodes[2].params.fields as Record<string, unknown>
    ).empty_group = {
      type: 'object',
      properties: {},
    };
    expect(compileWorkflowSpec(emptyObjSpec).ok).toBe(false);

    // 3. 编译期拒绝超过最大嵌套深度
    let deepField: Record<string, unknown> = { type: 'string' };
    for (let d = 0; d < WORKFLOW_MAX_EXTRACT_DEPTH; d += 1) {
      deepField = { type: 'object', properties: { child: deepField } };
    }
    const tooDeepSpec = clone(spec);
    (tooDeepSpec.nodes[2].params.fields as Record<string, unknown>).too_deep =
      deepField;
    expect(compileWorkflowSpec(tooDeepSpec).ok).toBe(false);

    // 4. 编译期拒绝绑定到非叶子对象路径
    const bindObjectSpec = clone(spec);
    (
      bindObjectSpec.output.shape as {
        first: { object: Record<string, unknown> };
      }
    ).first.object.shanghai_composite = { field: 'row.shanghai_composite' };
    expect(issueCodes(compileWorkflowSpec(bindObjectSpec))).toContain(
      'shape_undeclared_row_field',
    );

    // 5. 编译期拒绝子字段类型与 schema 不一致
    const mismatchSpec = clone(spec);
    mismatchSpec.output.schema.properties!.shanghai_composite.properties!.latest =
      { type: 'string' };
    expect(issueCodes(compileWorkflowSpec(mismatchSpec))).toContain(
      'contract_type_mismatch',
    );

    // 6. 编译期拒绝 web.search 关键词数超过 limits.searchCalls
    const budgetMismatch = clone(spec);
    budgetMismatch.limits.searchCalls = 4;
    budgetMismatch.nodes[0].params.queries = [
      'q1',
      'q2',
      'q3',
      'q4',
      'q5',
      'q6',
    ];
    expect(issueCodes(compileWorkflowSpec(budgetMismatch))).toContain(
      'limits_search_calls_insufficient',
    );
    budgetMismatch.limits.searchCalls = 6;
    expect(compileWorkflowSpec(budgetMismatch).ok).toBe(true);
  });
});
