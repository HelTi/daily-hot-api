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
    updateSettings: jest.fn(),
    ...overrides.workflows,
  };
  const quotaLedger = {
    createRunBudget: jest.fn(),
    ...overrides.quotaLedger,
  };
  const aiClient = {
    compileDraft: jest.fn(),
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
});
