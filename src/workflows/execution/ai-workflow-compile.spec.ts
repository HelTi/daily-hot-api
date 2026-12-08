import { compileWorkflowSpec } from '../definition';
import {
  AiWorkflowClient,
  COMPILE_PROMPT_SPEC_EXAMPLE,
  type ChatCompletionAdapter,
} from './ai-workflow.client';

type CompleteJsonInput = Parameters<ChatCompletionAdapter['completeJson']>[0];

const CONFIG_STUB = {
  captureModelSnapshot: () => ({
    apiKey: 'sk-fixture',
    baseUrl: 'https://api.example.com',
    model: 'fixture-model',
    timeoutMs: 10_000,
  }),
};

describe('AiWorkflowClient.compileDraft natural-language compile prompt', () => {
  it('teaches the real nodes.params & output contract and accepts the example spec verbatim', async () => {
    // 提示词内嵌的完整 spec 示例必须能通过静态编译，否则模型照抄就会产出无法保存的草稿。
    expect(compileWorkflowSpec(COMPILE_PROMPT_SPEC_EXAMPLE)).toMatchObject({
      ok: true,
    });

    let capturedSystemPrompt = '';
    let capturedUserPrompt = '';
    const completeJson = jest.fn((input: CompleteJsonInput) => {
      capturedSystemPrompt = input.systemPrompt;
      capturedUserPrompt = input.userPrompt;
      return Promise.resolve({
        content: JSON.stringify({
          summary: '汇总最近 24 小时 AI 与芯片要闻',
          spec: COMPILE_PROMPT_SPEC_EXAMPLE,
          scheduleSuggestion: {
            plan: { frequency: 'daily', time: '21:00' },
            timezone: 'Asia/Shanghai',
          },
        }),
        promptTokens: 1200,
        completionTokens: 3400,
      });
    });
    const adapter: ChatCompletionAdapter = { completeJson };
    const client = new AiWorkflowClient(CONFIG_STUB as never).withAdapter(
      adapter,
    );

    // 超过 30 个来源代码也必须完整下发，避免模型看不到需求里的来源而自行替换。
    const hotSources = [
      ...Array.from({ length: 40 }, (_, index) => `fixture-${index}`),
      'wallstreet',
      '36kr',
    ];

    const result = await client.compileDraft({
      instruction:
        '每天晚上汇总财联社、华尔街见闻和 36 氪最近 24 小时的 AI 与芯片要闻，提炼标题、核心影响和涉及公司，最多输出 8 条。',
      allowedPolicies: [],
      hotSources,
    });

    // 按提示词示例结构输出的草稿必须一次编译通过，而不是依赖修复重试。
    expect(completeJson).toHaveBeenCalledTimes(1);
    expect(result.issues).toEqual([]);
    expect(result.spec).not.toBeNull();
    expect(result.spec?.output.rows).toBe('final');
    expect(
      result.spec?.nodes.find((node) => node.kind === 'history.read'),
    ).toBeDefined();
    expect(result.scheduleSuggestion).toEqual({
      plan: { frequency: 'daily', time: '21:00' },
      timezone: 'Asia/Shanghai',
    });

    // 回归点 1：提示词不能再教契约中不存在的 readerView.card 嵌套结构。
    expect(capturedSystemPrompt).not.toContain('card.sourceUrl');
    // 回归点 2：output 的真实结构被显式说明。
    expect(capturedSystemPrompt).toContain('"rows": "final"');
    expect(capturedSystemPrompt).toContain('"layout": "list"');
    expect(capturedSystemPrompt).toContain('"/items/*/headline"');
    expect(capturedSystemPrompt).toContain('evidence.canonicalUrl');
    // 回归点 3：coverage.onEmpty 的合法枚举已纠正（旧提示词写的是 publish_empty）。
    expect(capturedSystemPrompt).toContain(
      'onEmpty:"publish"|"retain_previous"',
    );
    expect(capturedSystemPrompt).not.toContain('publish_empty');
    // 回归点 4：节点参数契约必须随能力清单下发（此前完全缺失，模型只能猜）。
    expect(capturedUserPrompt).toContain('"kind":"history.read"');
    expect(capturedUserPrompt).toContain('sources: string[], required');
    expect(capturedUserPrompt).toContain('maxItems: number, required');
    expect(capturedUserPrompt).toContain('orderBy: string, required');
    expect(capturedUserPrompt).toContain('fields: Record<字段名');
    // 回归点 6：热榜来源代码必须全量下发（此前只传前 30 个，导致「华尔街见闻」被模型换成虎嗅）。
    expect(capturedUserPrompt).toContain('params.sources 只能从这里选择');
    expect(capturedUserPrompt).toContain('fixture-39, wallstreet, 36kr');
    // 回归点 5：提示词内嵌的就是那份已通过静态编译的完整示例。
    expect(capturedSystemPrompt).toContain(
      JSON.stringify(COMPILE_PROMPT_SPEC_EXAMPLE, null, 2),
    );
  });

  it('tolerates trailing content after the JSON object instead of burning the repair call', async () => {
    // deepseek 偶尔会在合法 JSON 后追加说明文字；此时不应判定为解析失败。
    const completeJson = jest.fn(() =>
      Promise.resolve({
        content: `${JSON.stringify({
          summary: '按需求生成每日 AI 与芯片要闻简报',
          spec: COMPILE_PROMPT_SPEC_EXAMPLE,
        })}\n\n以上为本次编译结果，可直接保存。`,
      }),
    );
    const client = new AiWorkflowClient(CONFIG_STUB as never).withAdapter({
      completeJson,
    });

    const result = await client.compileDraft({
      instruction: '汇总最近 24 小时 AI 与芯片要闻',
      allowedPolicies: [],
    });

    expect(completeJson).toHaveBeenCalledTimes(1);
    expect(result.issues).toEqual([]);
    expect(result.spec).not.toBeNull();
  });

  it('injects per-field descriptions and nullable constraints into extractRows prompt and enforces nullability', async () => {
    let capturedUserPrompt = '';
    const completeJson = jest
      .fn()
      .mockImplementationOnce((input: CompleteJsonInput) => {
        capturedUserPrompt = input.userPrompt;
        return Promise.resolve({
          content: JSON.stringify({
            rows: [
              {
                primaryRef: 'E1',
                refs: ['E1'],
                fields: {
                  NasdaqIndex: 19850.25,
                  Volume: null,
                },
              },
            ],
          }),
        });
      })
      .mockImplementationOnce(() =>
        Promise.resolve({
          content: JSON.stringify({
            rows: [
              {
                primaryRef: 'E1',
                refs: ['E1'],
                fields: {
                  NasdaqIndex: null,
                  Volume: null,
                },
              },
            ],
          }),
        }),
      );

    const client = new AiWorkflowClient(CONFIG_STUB as never).withAdapter({
      completeJson,
    });

    const evidence = [
      {
        ref: 'E1',
        source: 'tavily',
        url: 'https://finance.example.com/nasdaq',
        canonicalUrl: 'https://finance.example.com/nasdaq',
        title: '纳指周二收报 19850.25 点',
        excerpt: '纳斯达克综合指数收盘报 19850.25 点。',
        observedAt: '2026-12-08T01:00:00.000Z',
        publishedAt: null,
      },
    ];
    const fields = {
      NasdaqIndex: {
        type: 'number' as const,
        description: '纳斯达克综合指数最新收盘点位，纯数字',
      },
      Volume: {
        type: 'number' as const,
        description: '当日成交量',
        nullable: true,
      },
    };

    const okRes = await client.extractRows({
      evidence,
      fields,
      instruction: '提取纳斯达克收盘行情',
      maxRows: 1,
    });
    expect(capturedUserPrompt).toContain(
      '- NasdaqIndex [number（必填，禁止为 null）]: 纳斯达克综合指数最新收盘点位，纯数字',
    );
    expect(capturedUserPrompt).toContain(
      '- Volume [number | null（若所有材料均未提及可填 null）]: 当日成交量',
    );
    expect(okRes.rows).toEqual([
      {
        primaryRef: 'E1',
        refs: ['E1'],
        fields: { NasdaqIndex: 19850.25, Volume: null },
      },
    ]);

    // 必填字段返回 null 时必须抛可修复的 ai_invalid_field_types
    await expect(
      client.extractRows({
        evidence,
        fields,
        instruction: '提取纳斯达克收盘行情',
        maxRows: 1,
      }),
    ).rejects.toThrow('NasdaqIndex 不允许为 null');
  });

  it('injects timezone-anchored asOf and window context into extractRows prompt', async () => {
    let capturedUserPrompt = '';
    const client = new AiWorkflowClient(CONFIG_STUB as never).withAdapter({
      completeJson: jest.fn((input: CompleteJsonInput) => {
        capturedUserPrompt = input.userPrompt;
        return Promise.resolve({
          content: JSON.stringify({
            rows: [
              {
                primaryRef: 'E1',
                refs: ['E1'],
                fields: { NasdaqIndex: 19850.25 },
              },
            ],
          }),
        });
      }),
    });

    await client.extractRows({
      evidence: [
        {
          ref: 'E1',
          source: 'search:tavily',
          url: 'https://finance.example.com/nasdaq',
          canonicalUrl: 'https://finance.example.com/nasdaq',
          title: '纳指最新收盘',
          excerpt: '纳斯达克综合指数收盘报 19850.25 点。',
          observedAt: '2026-12-08T02:00:00.000Z',
          publishedAt: null,
        },
      ],
      fields: { NasdaqIndex: 'number' },
      instruction: '提取纳斯达克最新收盘点位',
      maxRows: 1,
      timeContext: {
        asOf: new Date('2026-12-08T02:15:00.000Z'),
        windowStart: new Date('2026-12-07T02:15:00.000Z'),
        timezone: 'Asia/Shanghai',
      },
    });

    expect(capturedUserPrompt).toContain(
      '当前基准时间（时区 Asia/Shanghai）：2026-12-08 10:15（今日：2026-12-08，昨日：2026-12-07）',
    );
    expect(capturedUserPrompt).toContain(
      '本次统计时间窗口：2026-12-07 10:15 至 2026-12-08 10:15',
    );
    expect(capturedUserPrompt).toContain(
      '时效要求：请严格以当前基准时间为参照',
    );
  });
});
