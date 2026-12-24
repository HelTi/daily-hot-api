import { HttpException } from '@nestjs/common';
import { WorkflowAiOutputError } from '../../workflows/execution/ai-workflow.client';
import { AdminWorkflowsService } from './admin-workflows.service';

function buildWorkflow() {
  return {
    _id: 'wf-1',
    editRevision: 3,
    editorRevision: 0,
    layoutRevision: 0,
    editorDraft: null,
    draftHash: 'draft-hash',
    draftSpec: { nodes: [], output: {} },
    dailyLimits: { searchCalls: 20, articleReads: 40, modelCalls: 10 },
  };
}

function createService(
  overrides: {
    config?: Record<string, unknown>;
    workflows?: Record<string, unknown>;
    quotaLedger?: Record<string, unknown>;
    aiClient?: Record<string, unknown>;
    officialSourcesRepo?: Record<string, unknown>;
  } = {},
) {
  const config = {
    manageEnabled: true,
    openaiConfigured: true,
    officialSources: {},
    ...overrides.config,
  };
  const workflows = {
    findById: jest.fn().mockResolvedValue(buildWorkflow()),
    listAdmin: jest.fn().mockResolvedValue([]),
    updateSettings: jest.fn(),
    ...overrides.workflows,
  };
  const quotaLedger = {
    createRunBudget: jest.fn(),
    ...overrides.quotaLedger,
  };
  const aiClient = {
    compileDraft: jest.fn(),
    assistNodeParams: jest.fn(),
    ...overrides.aiClient,
  };
  const service = new AdminWorkflowsService(
    config as never,
    workflows as never,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
    aiClient as never,
    quotaLedger as never,
    { getAllSources: () => [] } as never,
    {} as never,
    {} as never,
    overrides.officialSourcesRepo as never,
  );
  return { service, config, workflows, quotaLedger, aiClient };
}

async function expectHttpError(
  run: () => Promise<unknown>,
  status: number,
  code: string,
): Promise<void> {
  try {
    await run();
    throw new Error('预计抛出 HttpException');
  } catch (error) {
    expect(error).toBeInstanceOf(HttpException);
    const httpError = error as HttpException;
    expect(httpError.getStatus()).toBe(status);
    expect((httpError.getResponse() as { code?: string }).code).toBe(code);
  }
}

describe('AdminWorkflowsService 请求体校验与错误映射', () => {
  it('未配置模型时在扣额度前拒绝自然语言编译（422）', async () => {
    const { service, quotaLedger } = createService({
      config: { openaiConfigured: false },
    });

    await expectHttpError(
      () =>
        service.compileNaturalLanguage('wf-1', {
          instruction: '生成每日早报',
          baseRevision: 3,
        }),
      422,
      'workflow_model_unconfigured',
    );
    expect(quotaLedger.createRunBudget).not.toHaveBeenCalled();
  });

  it('空 instruction 返回 400 而不是消耗模型额度', async () => {
    const { service } = createService();
    await expectHttpError(
      () =>
        service.compileNaturalLanguage('wf-1', {
          instruction: '   ',
          baseRevision: 3,
        }),
      400,
      'invalid_request',
    );
  });

  it('编译失败时归还额度并映射为 422（不再 500）', async () => {
    const release = jest.fn().mockResolvedValue(undefined);
    const { service, quotaLedger, aiClient } = createService({
      quotaLedger: {
        createRunBudget: jest.fn().mockReturnValue({
          searchCalls: 0,
          articleReads: 0,
          modelCalls: 0,
          reserve: jest.fn().mockResolvedValue({ allowed: true, release }),
        }),
      },
      aiClient: {
        compileDraft: jest
          .fn()
          .mockRejectedValue(
            new WorkflowAiOutputError('ai_invalid_json', '模型输出非法', true),
          ),
      },
    });
    expect(quotaLedger.createRunBudget).toBeDefined();
    expect(aiClient.compileDraft).toBeDefined();

    await expectHttpError(
      () =>
        service.compileNaturalLanguage('wf-1', {
          instruction: '生成每日早报',
          baseRevision: 3,
        }),
      422,
      'workflow_compile_failed',
    );
    expect(release).toHaveBeenCalledTimes(1);
  });

  it('编译遇到非预期错误映射为 503 并归还额度', async () => {
    const release = jest.fn().mockResolvedValue(undefined);
    const { service } = createService({
      quotaLedger: {
        createRunBudget: jest.fn().mockReturnValue({
          searchCalls: 0,
          articleReads: 0,
          modelCalls: 0,
          reserve: jest.fn().mockResolvedValue({ allowed: true, release }),
        }),
      },
      aiClient: {
        compileDraft: jest.fn().mockRejectedValue(new Error('socket hang up')),
      },
    });

    await expectHttpError(
      () =>
        service.compileNaturalLanguage('wf-1', {
          instruction: '生成每日早报',
          baseRevision: 3,
        }),
      503,
      'workflow_ai_unavailable',
    );
    expect(release).toHaveBeenCalledTimes(1);
  });

  it('contractMajor 必须是 1–99 的整数（422）', async () => {
    const { service } = createService();
    for (const contractMajor of [0, 100, 1.5]) {
      await expectHttpError(
        () =>
          service.publishVersion(
            'wf-1',
            {
              baseRevision: 1,
              draftHash: 'hash',
              contractMajor,
            },
            'admin',
          ),
        422,
        'workflow_invalid_contract_major',
      );
    }
  });

  it('dailyLimits 为 null 时返回 400，不写入破坏栏目读取的数据', async () => {
    const { service, workflows } = createService();
    await expectHttpError(
      () =>
        service.updateSettings(
          'wf-1',
          { baseRevision: 3, dailyLimits: null as never },
          'admin',
        ),
      400,
      'invalid_request',
    );
    expect(workflows.updateSettings).not.toHaveBeenCalled();
  });

  it('排期预览的非法 window 返回 400 而不是 500', () => {
    const { service } = createService();
    expect(() =>
      service.previewSchedule({
        plan: { frequency: 'daily', time: '09:00' },
        timezone: 'Asia/Shanghai',
        window: {
          mode: 'previous_slot',
          initialHours: 24,
          maxHours: 96,
        } as never,
      }),
    ).toThrow(HttpException);
    try {
      service.previewSchedule({
        plan: { frequency: 'daily', time: '09:00' },
        timezone: 'Asia/Shanghai',
        window: {
          mode: 'previous_slot',
          initialHours: 24,
          maxHours: 96,
        } as never,
      });
    } catch (error) {
      expect((error as HttpException).getStatus()).toBe(400);
    }
  });

  describe('官网白名单策略管理', () => {
    it('合并环境变量与后台白名单，并统计 official.read 与 web.search.followUp 的栏目引用', async () => {
      const refreshOfficialSources = jest.fn().mockResolvedValue(undefined);
      const officialSourcesRepo = {
        findAll: jest.fn().mockResolvedValue([
          {
            _id: 'tool-official',
            prefixes: ['https://cursor.com/changelog'],
            description: 'Cursor 更新日志',
            createdAt: new Date('2026-01-01T00:00:00.000Z'),
            updatedAt: new Date('2026-01-02T00:00:00.000Z'),
            updatedBy: 'admin',
          },
          {
            _id: 'managed-only',
            prefixes: ['https://docs.anthropic.com/en/release-notes'],
            description: 'Anthropic',
            createdAt: new Date('2026-01-01T00:00:00.000Z'),
            updatedAt: new Date('2026-01-02T00:00:00.000Z'),
            updatedBy: 'admin',
          },
        ]),
      };
      const { service } = createService({
        config: {
          officialSources: {
            'tool-official': ['https://cursor.com/changelog'],
            'managed-only': ['https://docs.anthropic.com/en/release-notes'],
            'env-only': ['https://env.example.org/'],
          },
          getEnvOfficialSources: () => ({
            'tool-official': ['https://old.example.org/'],
            'env-only': ['https://env.example.org/'],
          }),
          refreshOfficialSources,
        },
        workflows: {
          listAdmin: jest.fn().mockResolvedValue([
            {
              _id: 'wf-a',
              slug: 'ai-tools',
              name: 'AI 工具动态',
              archivedAt: null,
              draftSpec: {
                nodes: [
                  {
                    id: 'official',
                    kind: 'official.read',
                    params: { sourcePolicy: 'tool-official' },
                  },
                ],
              },
              editorDraft: null,
            },
            {
              _id: 'wf-b',
              slug: 'search-follow',
              name: '搜索补搜栏目',
              archivedAt: new Date('2026-01-03T00:00:00.000Z'),
              draftSpec: { nodes: [] },
              editorDraft: {
                nodes: [
                  {
                    id: 'search',
                    kind: 'web.search',
                    params: {
                      followUp: {
                        enabled: true,
                        sourcePolicy: 'managed-only',
                      },
                    },
                  },
                ],
              },
            },
          ]),
        },
        officialSourcesRepo,
      });

      const res = await service.listOfficialSources();
      expect(refreshOfficialSources).toHaveBeenCalled();
      expect(res.items.map((i) => [i.policy, i.origin])).toEqual([
        ['env-only', 'env'],
        ['managed-only', 'managed'],
        ['tool-official', 'override'],
      ]);
      expect(res.items[2].envPrefixes).toEqual(['https://old.example.org/']);
      expect(res.items[2].referencedWorkflows).toEqual([
        {
          workflowId: 'wf-a',
          slug: 'ai-tools',
          name: 'AI 工具动态',
          archived: false,
        },
      ]);
      expect(res.items[1].referencedWorkflows).toEqual([
        {
          workflowId: 'wf-b',
          slug: 'search-follow',
          name: '搜索补搜栏目',
          archived: true,
        },
      ]);
    });

    it('upsertOfficialSource 校验策略名与 HTTPS/IP/query 边界并在成功后刷新配置', async () => {
      const refreshOfficialSources = jest.fn().mockResolvedValue(undefined);
      const upsertPolicy = jest.fn().mockResolvedValue({
        _id: 'tool-official',
        prefixes: ['https://cursor.com/changelog'],
        description: 'Cursor',
        createdAt: new Date(),
        updatedAt: new Date(),
        updatedBy: 'admin',
      });
      const officialSourcesRepo = {
        findAll: jest.fn().mockResolvedValue([
          {
            _id: 'tool-official',
            prefixes: ['https://cursor.com/changelog'],
            description: 'Cursor',
            createdAt: new Date(),
            updatedAt: new Date(),
            updatedBy: 'admin',
          },
        ]),
        findByPolicy: jest.fn().mockResolvedValue(null),
        countAll: jest.fn().mockResolvedValue(0),
        upsertPolicy,
      };
      const { service } = createService({
        config: {
          getEnvOfficialSources: () => ({}),
          refreshOfficialSources,
        },
        officialSourcesRepo,
      });

      await expectHttpError(
        () =>
          service.upsertOfficialSource(
            '__proto__',
            { prefixes: ['https://cursor.com/changelog'] },
            'admin',
          ),
        400,
        'invalid_request',
      );
      await expectHttpError(
        () =>
          service.upsertOfficialSource(
            'tool-official',
            { prefixes: ['http://cursor.com/changelog'] },
            'admin',
          ),
        400,
        'invalid_request',
      );
      await expectHttpError(
        () =>
          service.upsertOfficialSource(
            'tool-official',
            { prefixes: ['https://127.0.0.1/changelog'] },
            'admin',
          ),
        400,
        'invalid_request',
      );
      await expectHttpError(
        () =>
          service.upsertOfficialSource(
            'tool-official',
            { prefixes: ['https://cursor.com/changelog?foo=1'] },
            'admin',
          ),
        400,
        'invalid_request',
      );
      expect(upsertPolicy).not.toHaveBeenCalled();

      const res = await service.upsertOfficialSource(
        'tool-official',
        {
          prefixes: [
            'https://cursor.com/changelog',
            'https://cursor.com/changelog',
          ],
          description: '  Cursor  ',
        },
        'admin',
      );
      expect(upsertPolicy).toHaveBeenCalledWith(
        expect.objectContaining({
          policy: 'tool-official',
          prefixes: ['https://cursor.com/changelog'],
          description: 'Cursor',
          updatedBy: 'admin',
        }),
      );
      expect(refreshOfficialSources).toHaveBeenCalled();
      expect(res.items[0].policy).toBe('tool-official');
    });

    it('deleteOfficialSource 删除后台策略、拒绝纯环境变量策略并返回 404 于未知策略', async () => {
      const refreshOfficialSources = jest.fn().mockResolvedValue(undefined);
      const deleteByPolicy = jest
        .fn()
        .mockResolvedValueOnce(true)
        .mockResolvedValueOnce(false)
        .mockResolvedValueOnce(false);
      const officialSourcesRepo = {
        findAll: jest.fn().mockResolvedValue([]),
        deleteByPolicy,
      };
      const { service } = createService({
        config: {
          getEnvOfficialSources: () => ({
            'env-only': ['https://env.example.org/'],
          }),
          refreshOfficialSources,
        },
        officialSourcesRepo,
      });

      await service.deleteOfficialSource('managed');
      expect(refreshOfficialSources).toHaveBeenCalled();

      await expectHttpError(
        () => service.deleteOfficialSource('env-only'),
        400,
        'official_source_env_readonly',
      );
      await expectHttpError(
        () => service.deleteOfficialSource('unknown'),
        404,
        'not_found',
      );
    });
  });

  describe('assistNodeParams 节点级 AI 修饰校验与额度保护', () => {
    it('拒绝不支持的节点类型、空需求或同时关闭 fields 与 instruction（400）', async () => {
      const { service, quotaLedger } = createService();

      await expectHttpError(
        () =>
          service.assistNodeParams('wf-1', {
            nodeKind: 'hot.list' as never,
            prompt: '生成热榜',
            currentParams: {},
          }),
        400,
        'invalid_request',
      );

      await expectHttpError(
        () =>
          service.assistNodeParams('wf-1', {
            nodeKind: 'ai.extract',
            prompt: '   ',
            currentParams: {},
          }),
        400,
        'invalid_request',
      );

      await expectHttpError(
        () =>
          service.assistNodeParams('wf-1', {
            nodeKind: 'ai.extract',
            prompt: '生成字段',
            currentParams: {},
            targets: { fields: false, instruction: false },
          }),
        400,
        'invalid_request',
      );
      expect(quotaLedger.createRunBudget).not.toHaveBeenCalled();
    });

    it('未配置模型时直接返回 422 且不扣额度，调用失败时归还额度', async () => {
      const { service: unconfiguredSvc, quotaLedger: unconfiguredQuota } =
        createService({
          config: { openaiConfigured: false },
        });
      await expectHttpError(
        () =>
          unconfiguredSvc.assistNodeParams('wf-1', {
            nodeKind: 'web.search',
            prompt: '检索四大指数',
            currentParams: { queries: [], providers: ['tavily'] },
          }),
        422,
        'workflow_model_unconfigured',
      );
      expect(unconfiguredQuota.createRunBudget).not.toHaveBeenCalled();

      const release = jest.fn().mockResolvedValue(undefined);
      const { service } = createService({
        quotaLedger: {
          createRunBudget: jest.fn().mockReturnValue({
            searchCalls: 0,
            articleReads: 0,
            modelCalls: 0,
            reserve: jest.fn().mockResolvedValue({ allowed: true, release }),
          }),
        },
        aiClient: {
          assistNodeParams: jest
            .fn()
            .mockRejectedValue(new Error('upstream timeout')),
        },
      });

      await expectHttpError(
        () =>
          service.assistNodeParams('wf-1', {
            nodeKind: 'ai.extract',
            prompt: '字段返回：上证指数、深证成指',
            currentParams: { fields: { a: 'string' }, instruction: '提取' },
          }),
        503,
        'workflow_ai_unavailable',
      );
      expect(release).toHaveBeenCalledTimes(1);
    });
  });
});
