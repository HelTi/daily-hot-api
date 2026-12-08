import {
  BUILTIN_WORKFLOW_TEMPLATES,
  HOT_LIST_DIGEST_ARRAY_SPEC,
  HOT_LIST_GROUPED_COUNT_SHAPE,
  HOT_LIST_GROUPED_COUNT_SPEC,
  OFFICIAL_ANNOUNCEMENTS_SPEC,
  OFFICIAL_EMPTY_PAYLOAD,
  OFFICIAL_SAMPLE_PAYLOAD,
  WORKFLOW_MAX_DEPTH,
  WORKFLOW_MAX_FIELDS,
  WORKFLOW_MAX_NODES,
  compileRestrictedSchema,
  compileWorkflowSpec,
  computeWorkflowHashes,
  evidenceItemsToRows,
  getNodeDefinition,
  getWorkflowTemplate,
  isValidWorkflowSlug,
  listNodeCapabilities,
  projectOutput,
  renderReaderView,
  validatePayloadAgainstSchema,
  validateRestrictedSchema,
  type WorkflowEvidenceItem,
  type WorkflowSpecV1,
} from './index';

function clone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

describe('Workflow Stage 1: executable output contracts', () => {
  describe('official announcements contract & schema validation', () => {
    it('compiles architecture example spec and validates sample & empty payloads', () => {
      const result = compileWorkflowSpec(OFFICIAL_ANNOUNCEMENTS_SPEC);
      expect(result.ok).toBe(true);
      if (!result.ok) return;

      expect(result.compiled.executionOrder).toEqual([
        'search',
        'official',
        'selected',
        'rows',
        'final',
      ]);
      expect(result.compiled.declaredRowFields).toEqual(['change', 'product']);

      expect(result.compiled.validatePayload(OFFICIAL_SAMPLE_PAYLOAD)).toEqual(
        [],
      );
      expect(result.compiled.validatePayload(OFFICIAL_EMPTY_PAYLOAD)).toEqual(
        [],
      );
    });

    it('projects official announcement rows with provenance and renders reader cards', () => {
      const tpl = getWorkflowTemplate('official-announcements');
      expect(tpl).toBeDefined();
      if (!tpl) return;

      const evidenceByRef: Record<string, WorkflowEvidenceItem> =
        Object.fromEntries(tpl.sampleEvidence.map((item) => [item.ref, item]));

      const projected = projectOutput(
        tpl.spec.output.shape,
        tpl.sampleRows,
        evidenceByRef,
      );

      expect(projected.payload).toEqual(OFFICIAL_SAMPLE_PAYLOAD);
      expect(projected.provenance).toEqual({
        '/updates/0/product': ['E1'],
        '/updates/0/change': ['E1'],
        '/updates/0/publishedAt': ['E1'],
        '/updates/0/sourceUrl': ['E1'],
      });

      const cards = renderReaderView(
        tpl.spec.output.readerView!,
        projected.payload,
      );
      expect(cards).toEqual({
        layout: 'list',
        items: [
          {
            title: '示例工具',
            summary: '新增批量导出功能',
            publishedAt: '2026-11-30T10:00:00+08:00',
            sourceUrl: 'https://releases.example.org/notes/2-1',
          },
        ],
      });
    });

    it('rejects missing URL, private debug field, excessive items, and invalid date-time with JSON Pointer', () => {
      const compiled = compileWorkflowSpec(OFFICIAL_ANNOUNCEMENTS_SPEC);
      expect(compiled.ok).toBe(true);
      if (!compiled.ok) return;

      // 缺失 sourceUrl
      const missingUrl = {
        updates: [
          {
            product: '示例工具',
            change: '新增功能',
            publishedAt: '2026-11-30T10:00:00+08:00',
          },
        ],
      };
      const missingUrlErrors = compiled.compiled.validatePayload(missingUrl);
      expect(missingUrlErrors.length).toBeGreaterThan(0);
      expect(
        missingUrlErrors.some((e) => e.path === '/updates/0/sourceUrl'),
      ).toBe(true);

      // 出现私有调试字段
      const withDebugField = {
        updates: [
          {
            ...OFFICIAL_SAMPLE_PAYLOAD.updates[0],
            rawEvidenceRef: 'E1',
          },
        ],
      };
      const debugErrors = compiled.compiled.validatePayload(withDebugField);
      expect(debugErrors.length).toBeGreaterThan(0);
      expect(
        debugErrors.some((e) => e.path === '/updates/0/rawEvidenceRef'),
      ).toBe(true);

      // 行数超限（6 > maxItems 5）
      const tooMany = {
        updates: Array.from({ length: 6 }, (_, i) => ({
          ...OFFICIAL_SAMPLE_PAYLOAD.updates[0],
          product: `工具-${i}`,
        })),
      };
      const tooManyErrors = compiled.compiled.validatePayload(tooMany);
      expect(tooManyErrors.length).toBeGreaterThan(0);
      expect(tooManyErrors.some((e) => e.path === '/updates')).toBe(true);

      // 日期格式错误
      const badDate = {
        updates: [
          {
            ...OFFICIAL_SAMPLE_PAYLOAD.updates[0],
            publishedAt: '2026/11/30 昨天',
          },
        ],
      };
      const badDateErrors = compiled.compiled.validatePayload(badDate);
      expect(badDateErrors.length).toBeGreaterThan(0);
      expect(
        badDateErrors.some((e) => e.path === '/updates/0/publishedAt'),
      ).toBe(true);
    });

    it('rejects string "5" for integer schema (strict no type coercion)', () => {
      const intSchema = {
        type: 'object' as const,
        additionalProperties: false as const,
        required: ['count'],
        properties: {
          count: { type: 'integer' as const, minimum: 0 },
        },
      };

      expect(validatePayloadAgainstSchema(intSchema, { count: 5 })).toEqual([]);
      const stringErrs = validatePayloadAgainstSchema(intSchema, {
        count: '5',
      });
      expect(stringErrs.length).toBeGreaterThan(0);
      expect(stringErrs[0].path).toBe('/count');

      const floatErrs = validatePayloadAgainstSchema(intSchema, { count: 5.5 });
      expect(floatErrs.length).toBeGreaterThan(0);
      expect(floatErrs[0].path).toBe('/count');
    });
  });

  describe('hot list digest: bare array & grouped count projections', () => {
    const sampleItems: WorkflowEvidenceItem[] = [
      {
        ref: 'E1',
        source: '甲',
        url: 'https://example.org/a/1',
        canonicalUrl: 'https://example.org/a/1',
        title: '甲-新闻1',
        observedAt: '2026-12-01T00:00:00Z',
        publishedAt: null,
      },
      {
        ref: 'E2',
        source: '甲',
        url: 'https://example.org/a/2',
        canonicalUrl: 'https://example.org/a/2',
        title: '甲-新闻2',
        observedAt: '2026-12-01T00:01:00Z',
        publishedAt: null,
      },
      {
        ref: 'E3',
        source: '乙',
        url: 'https://example.org/b/1',
        canonicalUrl: 'https://example.org/b/1',
        title: '乙-新闻1',
        observedAt: '2026-12-01T00:02:00Z',
        publishedAt: null,
      },
    ];

    it('projects bare array output and validates against schema and root-array readerView', () => {
      const compiled = compileWorkflowSpec(HOT_LIST_DIGEST_ARRAY_SPEC);
      expect(compiled.ok).toBe(true);
      if (!compiled.ok) return;

      const { rows, evidenceByRef } = evidenceItemsToRows(sampleItems);
      const projected = projectOutput(
        HOT_LIST_DIGEST_ARRAY_SPEC.output.shape,
        rows,
        evidenceByRef,
      );

      expect(projected.payload).toEqual([
        { title: '甲-新闻1', url: 'https://example.org/a/1', source: '甲' },
        { title: '甲-新闻2', url: 'https://example.org/a/2', source: '甲' },
        { title: '乙-新闻1', url: 'https://example.org/b/1', source: '乙' },
      ]);
      expect(compiled.compiled.validatePayload(projected.payload)).toEqual([]);
      expect(projected.provenance['/2/url']).toEqual(['E3']);

      const cards = renderReaderView(
        HOT_LIST_DIGEST_ARRAY_SPEC.output.readerView!,
        projected.payload,
      );
      expect(cards.layout).toBe('list');
      if (cards.layout === 'list') {
        expect(cards.items).toHaveLength(3);
        expect(cards.items[0].sourceUrl).toBe('https://example.org/a/1');
      }
    });

    it('projects grouped count preserving first-seen source order (甲=2, 乙=1, total=3)', () => {
      const compiled = compileWorkflowSpec(HOT_LIST_GROUPED_COUNT_SPEC);
      expect(compiled.ok).toBe(true);
      if (!compiled.ok) return;

      const { rows, evidenceByRef } = evidenceItemsToRows(sampleItems);
      const projected = projectOutput(
        HOT_LIST_GROUPED_COUNT_SHAPE,
        rows,
        evidenceByRef,
      );

      expect(projected.payload).toEqual({
        total: 3,
        groups: [
          { source: '甲', total: 2 },
          { source: '乙', total: 1 },
        ],
      });
      expect(compiled.compiled.validatePayload(projected.payload)).toEqual([]);
      expect(projected.provenance['/total']).toEqual(['E1', 'E2', 'E3']);
      expect(projected.provenance['/groups/0/total']).toEqual(['E1', 'E2']);
      expect(projected.provenance['/groups/1/total']).toEqual(['E3']);

      // 空行集同样满足契约
      const emptyProjected = projectOutput(
        HOT_LIST_GROUPED_COUNT_SHAPE,
        [],
        {},
      );
      expect(emptyProjected.payload).toEqual({ total: 0, groups: [] });
      expect(compiled.compiled.validatePayload(emptyProjected.payload)).toEqual(
        [],
      );
    });

    it('supports grouped readerView when groups include item arrays', () => {
      const groupedReaderSpec: WorkflowSpecV1 = {
        ...HOT_LIST_DIGEST_ARRAY_SPEC,
        output: {
          rows: 'selected',
          deliveryMode: 'reader_and_api',
          readerView: {
            layout: 'grouped',
            groups: '/groups',
            groupTitle: 'source',
            items: 'items',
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
                      source: { field: 'group.key' },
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
                  required: ['source', 'items'],
                  properties: {
                    source: { type: 'string', minLength: 1 },
                    items: {
                      type: 'array',
                      items: {
                        type: 'object',
                        additionalProperties: false,
                        required: ['title', 'url'],
                        properties: {
                          title: { type: 'string', minLength: 1 },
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
      };

      const compiled = compileWorkflowSpec(groupedReaderSpec);
      expect(compiled.ok).toBe(true);
      if (!compiled.ok) return;

      const { rows, evidenceByRef } = evidenceItemsToRows(sampleItems);
      const projected = projectOutput(
        groupedReaderSpec.output.shape,
        rows,
        evidenceByRef,
      );
      expect(compiled.compiled.validatePayload(projected.payload)).toEqual([]);

      const model = renderReaderView(
        groupedReaderSpec.output.readerView!,
        projected.payload,
      );
      expect(model).toEqual({
        layout: 'grouped',
        groups: [
          {
            title: '甲',
            items: [
              { title: '甲-新闻1', sourceUrl: 'https://example.org/a/1' },
              { title: '甲-新闻2', sourceUrl: 'https://example.org/a/2' },
            ],
          },
          {
            title: '乙',
            items: [
              { title: '乙-新闻1', sourceUrl: 'https://example.org/b/1' },
            ],
          },
        ],
      });
    });
  });

  describe('DAG compiler static checks & error paths', () => {
    it('detects duplicate node IDs', () => {
      const spec = clone(HOT_LIST_DIGEST_ARRAY_SPEC);
      spec.nodes[1].id = spec.nodes[0].id;
      const res = compileWorkflowSpec(spec);
      expect(res.ok).toBe(false);
      if (res.ok) return;
      expect(res.issues.some((i) => i.code === 'dag_duplicate_node_id')).toBe(
        true,
      );
      expect(res.issues.some((i) => i.path === '/nodes/1/id')).toBe(true);
    });

    it('detects cycles in the DAG', () => {
      const spec = clone(OFFICIAL_ANNOUNCEMENTS_SPEC);
      // 制造 official -> selected -> official 环
      spec.nodes[1].inputs = ['selected'];
      const res = compileWorkflowSpec(spec);
      expect(res.ok).toBe(false);
      if (res.ok) return;
      expect(res.issues.some((i) => i.code === 'dag_cycle_detected')).toBe(
        true,
      );
    });

    it('detects port mismatches (rows fed into evidence-only node)', () => {
      const spec = clone(OFFICIAL_ANNOUNCEMENTS_SPEC);
      // ai.extract 只接收 evidence，强行接入 rows.select 输出的 rows
      spec.nodes.push({
        id: 'badExtract',
        kind: 'ai.extract',
        inputs: ['final'],
        params: {
          fields: { title: 'string' },
          instruction: 'test',
        },
      });
      spec.output.rows = 'badExtract';
      const res = compileWorkflowSpec(spec);
      expect(res.ok).toBe(false);
      if (res.ok) return;
      expect(res.issues.some((i) => i.code === 'dag_port_mismatch')).toBe(true);
    });

    it('detects undeclared row field bindings in shape and rows.select', () => {
      const spec = clone(OFFICIAL_ANNOUNCEMENTS_SPEC);
      spec.nodes[4].params.distinctBy = 'row.nonExistent';
      (
        spec.output.shape as {
          object: {
            updates: {
              each: { object: Record<string, { field: string }> };
            };
          };
        }
      ).object.updates.each.object.product = { field: 'row.missingField' };

      const res = compileWorkflowSpec(spec);
      expect(res.ok).toBe(false);
      if (res.ok) return;
      expect(
        res.issues.some((i) => i.path === '/nodes/4/params/distinctBy'),
      ).toBe(true);
      expect(
        res.issues.some((i) => i.code === 'shape_undeclared_row_field'),
      ).toBe(true);
    });

    it('detects unreachable nodes and rejects onEmpty=publish when minItems > 0', () => {
      const spec = clone(OFFICIAL_ANNOUNCEMENTS_SPEC);
      spec.nodes.push({
        id: 'orphan',
        kind: 'hot.list',
        inputs: [],
        params: { sources: ['cls'] },
      });
      spec.output.schema.properties!.updates.minItems = 1;

      const res = compileWorkflowSpec(spec);
      expect(res.ok).toBe(false);
      if (res.ok) return;
      expect(res.issues.some((i) => i.code === 'dag_unreachable_node')).toBe(
        true,
      );
      expect(
        res.issues.some((i) => i.code === 'empty_output_schema_mismatch'),
      ).toBe(true);
    });

    it('rejects multiple ai.extract nodes and attaches nodeId / edgeId for canvas localization', () => {
      // 1. 多 ai.extract 显式报错（即使未连通到最终输出也能定位）
      const multiAiSpec = clone(OFFICIAL_ANNOUNCEMENTS_SPEC);
      multiAiSpec.nodes.push({
        id: 'extraExtract',
        kind: 'ai.extract',
        inputs: ['selected'],
        params: {
          fields: { title: 'string' },
          instruction: 'extra extract',
        },
      });
      const multiRes = compileWorkflowSpec(multiAiSpec);
      expect(multiRes.ok).toBe(false);
      if (!multiRes.ok) {
        const multiIssue = multiRes.issues.find(
          (i) => i.code === 'dag_multiple_ai_extract',
        );
        expect(multiIssue).toBeDefined();
        expect(multiIssue?.nodeId).toBe('extraExtract');
        expect(multiIssue?.path).toBe('/nodes/5/kind');
      }

      // 2. 端口不匹配同时携带 nodeId 与 edgeId
      const badPortSpec = clone(OFFICIAL_ANNOUNCEMENTS_SPEC);
      badPortSpec.nodes[1].inputs = ['final'];
      const portRes = compileWorkflowSpec(badPortSpec);
      expect(portRes.ok).toBe(false);
      if (!portRes.ok) {
        const portIssue = portRes.issues.find(
          (i) => i.code === 'dag_port_mismatch',
        );
        expect(portIssue?.nodeId).toBe('official');
        expect(portIssue?.edgeId).toBe('final->official');
      }

      // 3. 不可达节点携带 nodeId，输出契约/阅读映射错误携带 __output__
      const outputAndOrphanSpec = clone(OFFICIAL_ANNOUNCEMENTS_SPEC);
      outputAndOrphanSpec.nodes.push({
        id: 'orphanHot',
        kind: 'hot.list',
        inputs: [],
        params: { sources: ['cls'] },
      });
      outputAndOrphanSpec.output.readerView = {
        layout: 'list',
        items: '/updates',
        title: 'nonExistent',
        sourceUrl: 'sourceUrl',
      };
      const outRes = compileWorkflowSpec(outputAndOrphanSpec);
      expect(outRes.ok).toBe(false);
      if (!outRes.ok) {
        expect(
          outRes.issues.find((i) => i.code === 'dag_unreachable_node')?.nodeId,
        ).toBe('orphanHot');
        expect(
          outRes.issues.find((i) => i.path === '/output/readerView/title')
            ?.nodeId,
        ).toBe('__output__');
      }
    });
  });

  describe('readerView validation & XSS safety', () => {
    it('rejects readerView.sourceUrl bound to unverified model field and reports exact paths', () => {
      const spec = clone(OFFICIAL_ANNOUNCEMENTS_SPEC);
      spec.nodes[3].params.fields = {
        product: 'string',
        change: 'string',
        fakeUrl: 'string',
      };
      (
        spec.output.shape as {
          object: {
            updates: { each: { object: Record<string, { field: string }> } };
          };
        }
      ).object.updates.each.object.sourceUrl = { field: 'row.fakeUrl' };
      spec.output.readerView = {
        layout: 'list',
        items: '/updates',
        title: 'nonExistentTitle',
        sourceUrl: 'sourceUrl',
      };

      const res = compileWorkflowSpec(spec);
      expect(res.ok).toBe(false);
      if (res.ok) return;
      expect(
        res.issues.some(
          (i) =>
            i.path === '/output/readerView/title' &&
            i.message.includes('选择条目标题'),
        ),
      ).toBe(true);
      expect(
        res.issues.some(
          (i) =>
            i.path === '/output/readerView/sourceUrl' &&
            i.code === 'reader_view_unverified_source_url',
        ),
      ).toBe(true);
    });

    it('allows api_only without readerView, requires readerView for reader_and_api', () => {
      const apiOnly = compileWorkflowSpec(HOT_LIST_GROUPED_COUNT_SPEC, {
        deliveryMode: 'api_only',
      });
      expect(apiOnly.ok).toBe(true);

      const readerRequired = compileWorkflowSpec(HOT_LIST_GROUPED_COUNT_SPEC, {
        deliveryMode: 'reader_and_api',
      });
      expect(readerRequired.ok).toBe(false);
      if (readerRequired.ok) return;
      expect(
        readerRequired.issues.some((i) => i.code === 'reader_view_required'),
      ).toBe(true);
    });

    it('drops javascript: links when rendering reader cards', () => {
      const model = renderReaderView(
        OFFICIAL_ANNOUNCEMENTS_SPEC.output.readerView!,
        {
          updates: [
            {
              product: '安全条目',
              change: '正常链接',
              sourceUrl: 'https://releases.example.org/notes/1',
            },
            {
              product: '恶意条目',
              change: '注入协议',
              sourceUrl: 'javascript:alert(1)',
            },
          ],
        },
      );
      expect(model.layout).toBe('list');
      if (model.layout === 'list') {
        expect(model.items).toHaveLength(1);
        expect(model.items[0].title).toBe('安全条目');
      }
    });
  });

  describe('restricted Draft-07 schema bounds & whitelist', () => {
    it('rejects disallowed keywords, missing additionalProperties, unsupported format, excessive depth/fields/nodes', () => {
      const badKeywords = validateRestrictedSchema({
        type: 'object',
        additionalProperties: false,
        properties: {
          code: { type: 'string', pattern: '^[a-z]+$' },
        },
      });
      expect(
        badKeywords.some((i) => i.code === 'schema_disallowed_keyword'),
      ).toBe(true);

      const missingAdditional = validateRestrictedSchema({
        type: 'object',
        properties: { a: { type: 'string' } },
      });
      expect(
        missingAdditional.some(
          (i) => i.code === 'schema_additional_properties_required',
        ),
      ).toBe(true);

      const badFormat = validateRestrictedSchema({
        type: 'object',
        additionalProperties: false,
        properties: {
          email: { type: 'string', format: 'email' },
        },
      });
      expect(badFormat.some((i) => i.code === 'schema_disallowed_format')).toBe(
        true,
      );

      // 超过 6 层嵌套
      let nested: Record<string, unknown> = { type: 'string' };
      for (let d = 0; d < WORKFLOW_MAX_DEPTH + 1; d += 1) {
        nested = {
          type: 'object',
          additionalProperties: false,
          properties: { child: nested },
        };
      }
      const depthIssues = validateRestrictedSchema(nested);
      expect(depthIssues.some((i) => i.code === 'schema_depth_exceeded')).toBe(
        true,
      );

      // 超过 64 个字段
      const manyProps: Record<string, { type: 'string' }> = {};
      for (let i = 0; i < WORKFLOW_MAX_FIELDS + 1; i += 1) {
        manyProps[`f${i}`] = { type: 'string' };
      }
      const fieldIssues = validateRestrictedSchema({
        type: 'object',
        additionalProperties: false,
        properties: manyProps,
      });
      expect(
        fieldIssues.some((i) => i.code === 'schema_field_limit_exceeded'),
      ).toBe(true);

      // 超过 16 个节点
      const tooManyNodesSpec = clone(HOT_LIST_DIGEST_ARRAY_SPEC);
      while (tooManyNodesSpec.nodes.length <= WORKFLOW_MAX_NODES) {
        tooManyNodesSpec.nodes.push({
          id: `extra${tooManyNodesSpec.nodes.length}`,
          kind: 'hot.list',
          inputs: [],
          params: { sources: ['cls'] },
        });
      }
      const nodesRes = compileWorkflowSpec(tooManyNodesSpec);
      expect(nodesRes.ok).toBe(false);
    });

    it('supports nullable Draft-07 scalar type arrays and rejects oversized payloads', () => {
      const schema = {
        type: 'object' as const,
        additionalProperties: false as const,
        required: ['note'],
        properties: {
          note: { type: ['string', 'null'] as ['string', 'null'] },
        },
      };
      const compiled = compileRestrictedSchema(schema);
      expect(compiled.ok).toBe(true);
      if (!compiled.ok) return;

      expect(compiled.validate({ note: null })).toEqual([]);
      expect(compiled.validate({ note: 'ok' })).toEqual([]);
      expect(compiled.validate({ note: 123 }).length).toBeGreaterThan(0);

      const huge = { note: 'x'.repeat(300 * 1024) };
      const sizeErrs = compiled.validate(huge);
      expect(sizeErrs.some((i) => i.code === 'payload_size_exceeded')).toBe(
        true,
      );
    });
  });

  describe('canonical hashes (draft / schema / semantics / acquisition)', () => {
    it('separates annotations, semantics, readerView, and acquisition changes cleanly', () => {
      const base = clone(OFFICIAL_ANNOUNCEMENTS_SPEC);
      const baseHashes = computeWorkflowHashes(base);

      // 1. 仅修改 Schema description 和 fieldSemantics.label -> draftHash 变，schemaHash/semanticsHash/acquisitionHash 不变
      const withAnnotation = clone(base);
      withAnnotation.output.schema.description = '对外公告列表说明文字';
      withAnnotation.output.fieldSemantics!['/updates/*/product'].label =
        '工具名';
      const annHashes = computeWorkflowHashes(withAnnotation);
      expect(annHashes.draftHash).not.toBe(baseHashes.draftHash);
      expect(annHashes.schemaHash).toBe(baseHashes.schemaHash);
      expect(annHashes.semanticsHash).toBe(baseHashes.semanticsHash);
      expect(annHashes.acquisitionHash).toBe(baseHashes.acquisitionHash);

      // 2. 修改 readerView -> draftHash 变，schemaHash 与 semanticsHash 不变
      const withReaderChange = clone(base);
      withReaderChange.output.readerView = {
        layout: 'list',
        items: '/updates',
        title: 'change',
        sourceUrl: 'sourceUrl',
      };
      const readerHashes = computeWorkflowHashes(withReaderChange);
      expect(readerHashes.draftHash).not.toBe(baseHashes.draftHash);
      expect(readerHashes.schemaHash).toBe(baseHashes.schemaHash);
      expect(readerHashes.semanticsHash).toBe(baseHashes.semanticsHash);

      // 3. 修改机器字段单位（元 -> 万元）-> semanticsHash 必须变化，schemaHash 不变
      const withUnitChange = clone(base);
      withUnitChange.output.fieldSemantics!['/updates/*/change'] = {
        unit: '万元',
      };
      const unitHashes = computeWorkflowHashes(withUnitChange);
      expect(unitHashes.semanticsHash).not.toBe(baseHashes.semanticsHash);
      expect(unitHashes.schemaHash).toBe(baseHashes.schemaHash);

      // 4. 修改采集参数（搜索查询词顺序变化）-> acquisitionHash 必须变化（数组顺序敏感）
      const withQueryOrder = clone(base);
      withQueryOrder.nodes[0].params.queries = ['关键词B', '关键词A'];
      const withQueryOrder2 = clone(base);
      withQueryOrder2.nodes[0].params.queries = ['关键词A', '关键词B'];
      expect(computeWorkflowHashes(withQueryOrder).acquisitionHash).not.toBe(
        computeWorkflowHashes(withQueryOrder2).acquisitionHash,
      );

      // 5. 对象键顺序不同但语义相同 -> 四个哈希完全一致
      const reordered = clone(base);
      reordered.output.schema.properties = {
        updates: {
          items: reordered.output.schema.properties!.updates.items,
          maxItems: 5,
          type: 'array',
        },
      };
      expect(computeWorkflowHashes(reordered)).toEqual(baseHashes);
    });
  });

  describe('built-in templates, capabilities & slug validation', () => {
    it('all built-in templates compile offline and produce schema-valid sample payloads', () => {
      expect(BUILTIN_WORKFLOW_TEMPLATES.length).toBeGreaterThanOrEqual(2);
      for (const tpl of BUILTIN_WORKFLOW_TEMPLATES) {
        const compiled = compileWorkflowSpec(tpl.spec);
        expect(compiled.ok).toBe(true);
        if (!compiled.ok) continue;

        const evidenceByRef: Record<string, WorkflowEvidenceItem> =
          Object.fromEntries(
            tpl.sampleEvidence.map((item) => [item.ref, item]),
          );
        const projected = projectOutput(
          tpl.spec.output.shape,
          tpl.sampleRows,
          evidenceByRef,
        );
        expect(projected.payload).toEqual(tpl.samplePayload);
        expect(compiled.compiled.validatePayload(projected.payload)).toEqual(
          [],
        );

        if (tpl.emptyPayload !== undefined) {
          expect(compiled.compiled.validatePayload(tpl.emptyPayload)).toEqual(
            [],
          );
        }
      }
    });

    it('ships a search-only template that needs no official source whitelist', () => {
      const tpl = getWorkflowTemplate('search-discovery');
      expect(tpl).toBeDefined();
      if (!tpl) return;

      const nodeKinds = tpl.spec.nodes.map((node) => node.kind);
      expect(nodeKinds).toContain('web.search');
      expect(nodeKinds).not.toContain('official.read');
      expect(compileWorkflowSpec(tpl.spec).ok).toBe(true);
      // 搜索线索没有经过原文核验，阅读卡片不应把收录时间伪装成发布时间。
      expect(tpl.spec.output.readerView).not.toHaveProperty('publishedAt');
      expect(tpl.spec.output.fieldSemantics?.['/items/*/observedAt']).toEqual({
        label: '收录时间',
        timeMeaning: 'observed_at',
      });
    });

    it('ships a dedicated search-metric-object template for single-object JSON APIs', () => {
      const tpl = getWorkflowTemplate('search-metric-object');
      expect(tpl).toBeDefined();
      if (!tpl) return;

      const nodeKinds = tpl.spec.nodes.map((node) => node.kind);
      expect(nodeKinds).toContain('web.search');
      expect(nodeKinds).not.toContain('official.read');
      expect(tpl.defaultDeliveryMode).toBe('api_only');
      expect(tpl.spec.output.deliveryMode).toBe('api_only');
      expect(tpl.spec.output.readerView).toBeNull();
      expect(tpl.spec.coverage.onEmpty).toBe('retain_previous');
      expect('first' in tpl.spec.output.shape).toBe(true);

      const searchNode = tpl.spec.nodes.find((n) => n.kind === 'web.search');
      expect(searchNode?.params.timeRange).toBe('week');
      expect((searchNode?.params.queries as string[])[0]).toContain(
        '{{today}}',
      );

      const compiled = compileWorkflowSpec(tpl.spec);
      expect(compiled.ok).toBe(true);
      const projected = projectOutput(
        tpl.spec.output.shape,
        tpl.sampleRows,
        {},
      );
      expect(projected.payload).toEqual({
        NasdaqIndex: 19850.25,
        TradeDate: '2026-12-07',
        ChangePercent: 0.85,
      });
    });

    it('lists registered node capabilities and validates workflow slugs', () => {
      const capabilities = listNodeCapabilities();
      expect(capabilities.map((c) => c.kind)).toEqual([
        'web.search',
        'official.read',
        'hot.list',
        'history.read',
        'evidence.select',
        'ai.extract',
        'rows.select',
      ]);

      expect(isValidWorkflowSlug('ai-tool-updates')).toBe(true);
      expect(isValidWorkflowSlug('new')).toBe(false);
      expect(isValidWorkflowSlug('admin')).toBe(false);
      expect(isValidWorkflowSlug('AI_Tools')).toBe(false);
      expect(isValidWorkflowSlug('a')).toBe(false);
    });

    it('returns clear Chinese validation messages for missing required node parameters', () => {
      const webSearchResult = getNodeDefinition(
        'web.search',
      ).paramsSchema.safeParse({
        queries: [],
        providers: [],
      });
      expect(webSearchResult.success).toBe(false);
      if (!webSearchResult.success) {
        const messages = webSearchResult.error.issues.map((i) => i.message);
        expect(messages).toContain('请至少填写 1 条搜索关键词');
        expect(messages).toContain('请至少选择 1 个搜索供应商');
      }

      const hotListResult = getNodeDefinition(
        'hot.list',
      ).paramsSchema.safeParse({
        sources: [],
      });
      expect(hotListResult.success).toBe(false);
      if (!hotListResult.success) {
        expect(hotListResult.error.issues[0]?.message).toBe(
          '请至少选择 1 个热榜来源',
        );
      }

      const historyResult = getNodeDefinition(
        'history.read',
      ).paramsSchema.safeParse({
        sources: [],
      });
      expect(historyResult.success).toBe(false);
      if (!historyResult.success) {
        expect(historyResult.error.issues[0]?.message).toBe(
          '请至少选择 1 个历史来源',
        );
      }

      const officialResult = getNodeDefinition(
        'official.read',
      ).paramsSchema.safeParse({
        sourcePolicy: '',
        maxCandidates: 8,
      });
      expect(officialResult.success).toBe(false);
      if (!officialResult.success) {
        expect(officialResult.error.issues[0]?.message).toBe(
          '请选择允许的官方来源策略',
        );
      }

      const aiExtractResult = getNodeDefinition(
        'ai.extract',
      ).paramsSchema.safeParse({
        fields: { title: 'string' },
        instruction: '',
      });
      expect(aiExtractResult.success).toBe(false);
      if (!aiExtractResult.success) {
        expect(aiExtractResult.error.issues[0]?.message).toBe(
          '请填写 AI 提取说明',
        );
      }
    });
  });

  describe('ai.extract enum constraints & contract consistency', () => {
    it('accepts valid string, number, and integer enums and validates schema payloads with localized errors', () => {
      const base = clone(BUILTIN_WORKFLOW_TEMPLATES[4].spec); // search-metric-object
      base.nodes[2].params.fields = {
        NasdaqIndex: {
          type: 'number',
          description: '纳斯达克指数收盘点位',
        },
        MarketStatus: {
          type: 'string',
          description: '市场状态',
          enum: ['open', 'closed'],
        },
        TrendCode: {
          type: 'integer',
          nullable: true,
          enum: [-1, 0, 1],
        },
      };
      base.output.shape = {
        first: {
          object: {
            NasdaqIndex: { field: 'row.NasdaqIndex' },
            MarketStatus: { field: 'row.MarketStatus' },
            TrendCode: { field: 'row.TrendCode' },
          },
        },
      };
      base.output.schema = {
        type: 'object',
        additionalProperties: false,
        required: ['NasdaqIndex', 'MarketStatus', 'TrendCode'],
        properties: {
          NasdaqIndex: { type: 'number' },
          MarketStatus: { type: 'string', enum: ['open', 'closed'] },
          TrendCode: { type: ['integer', 'null'], enum: [-1, 0, 1, null] },
        },
      };

      const compiled = compileWorkflowSpec(base);
      expect(compiled.ok).toBe(true);
      if (!compiled.ok) return;

      expect(
        compiled.compiled.validatePayload({
          NasdaqIndex: 19850.25,
          MarketStatus: 'closed',
          TrendCode: null,
        }),
      ).toEqual([]);

      const badIssues = validatePayloadAgainstSchema(base.output.schema, {
        NasdaqIndex: 19850.25,
        MarketStatus: 'paused',
        TrendCode: 1,
      });
      expect(badIssues).toHaveLength(1);
      expect(badIssues[0].code).toBe('payload_enum');
      expect(badIssues[0].message).toContain('不在允许的枚举范围内');
    });

    it('rejects invalid ai.extract enum definitions (boolean, wrong element type, duplicates)', () => {
      const schema = getNodeDefinition('ai.extract').paramsSchema;

      expect(
        schema.safeParse({
          fields: {
            flag: { type: 'boolean', enum: ['true'] },
          },
          instruction: '提取',
        }).success,
      ).toBe(false);

      expect(
        schema.safeParse({
          fields: {
            count: { type: 'integer', enum: [1.5] },
          },
          instruction: '提取',
        }).success,
      ).toBe(false);

      expect(
        schema.safeParse({
          fields: {
            status: { type: 'string', enum: ['open', 'open'] },
          },
          instruction: '提取',
        }).success,
      ).toBe(false);
    });

    it('rejects contract mismatches when nullable or enum values drift from output.schema.enum', () => {
      const base = clone(BUILTIN_WORKFLOW_TEMPLATES[4].spec);
      base.nodes[2].params.fields = {
        MarketStatus: {
          type: 'string',
          nullable: true,
          enum: ['open', 'closed'],
        },
      };
      base.output.shape = {
        first: {
          object: {
            MarketStatus: { field: 'row.MarketStatus' },
          },
        },
      };

      // nullable field with enum missing null in output schema
      base.output.schema = {
        type: 'object',
        additionalProperties: false,
        required: ['MarketStatus'],
        properties: {
          MarketStatus: {
            type: ['string', 'null'],
            enum: ['open', 'closed'],
          },
        },
      };
      const missingNullRes = compileWorkflowSpec(base);
      expect(missingNullRes.ok).toBe(false);
      if (!missingNullRes.ok) {
        expect(missingNullRes.issues.map((i) => i.code)).toContain(
          'contract_nullable_binding',
        );
      }

      // non-nullable enum missing 'closed' in output schema
      base.nodes[2].params.fields = {
        MarketStatus: {
          type: 'string',
          enum: ['open', 'closed'],
        },
      };
      base.output.schema = {
        type: 'object',
        additionalProperties: false,
        required: ['MarketStatus'],
        properties: {
          MarketStatus: {
            type: 'string',
            enum: ['open'],
          },
        },
      };
      const enumMismatchRes = compileWorkflowSpec(base);
      expect(enumMismatchRes.ok).toBe(false);
      if (!enumMismatchRes.ok) {
        expect(enumMismatchRes.issues.map((i) => i.code)).toContain(
          'contract_enum_mismatch',
        );
      }
    });
  });
});
