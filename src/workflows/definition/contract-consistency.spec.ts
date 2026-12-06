import {
  BUILTIN_WORKFLOW_TEMPLATES,
  OFFICIAL_ANNOUNCEMENTS_SPEC,
  SEARCH_DISCOVERY_SPEC,
  compileWorkflowSpec,
  type WorkflowSpecV1,
  type WorkflowValidationIssue,
} from './index';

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
});
