import { WorkflowsConfigService } from './workflows.config';

function makeConfigService(values: Record<string, unknown>) {
  return {
    getOrThrow: (key: string) => values[key],
  };
}

describe('WorkflowsConfigService official sources merge & refresh', () => {
  it('merges env baseline and DB managed official sources, with DB overriding same-named policy', async () => {
    const dbRecords = [
      {
        _id: 'tool-official',
        prefixes: ['https://cursor.com/changelog'],
        description: 'Cursor 更新',
        createdAt: new Date('2026-01-01T00:00:00.000Z'),
        updatedAt: new Date('2026-01-02T00:00:00.000Z'),
        updatedBy: 'admin',
      },
      {
        _id: 'custom-policy',
        prefixes: ['https://docs.anthropic.com/en/release-notes'],
        description: 'Anthropic',
        createdAt: new Date('2026-01-01T00:00:00.000Z'),
        updatedAt: new Date('2026-01-02T00:00:00.000Z'),
        updatedBy: 'admin',
      },
    ];
    const repo = {
      findAll: jest.fn(() => Promise.resolve(dbRecords)),
    };

    const config = new WorkflowsConfigService(
      makeConfigService({
        WORKFLOWS_ENABLED: true,
        ADMIN_MODE: 'manage',
        WORKFLOWS_OFFICIAL_SOURCES: JSON.stringify({
          'tool-official': ['https://old.example.com/notes/'],
          'env-only': ['https://env.example.org/'],
        }),
      }) as never,
      { isReady: () => true } as never,
      repo as never,
    );

    await config.refreshOfficialSources();

    expect(config.officialSources).toEqual({
      'tool-official': ['https://cursor.com/changelog'],
      'env-only': ['https://env.example.org/'],
      'custom-policy': ['https://docs.anthropic.com/en/release-notes'],
    });
    expect(config.getOfficialPrefixes('tool-official')).toEqual([
      'https://cursor.com/changelog',
    ]);
    expect(config.getOfficialPrefixes('env-only')).toEqual([
      'https://env.example.org/',
    ]);
    expect(config.getEnvOfficialSources()).toEqual({
      'tool-official': ['https://old.example.com/notes/'],
      'env-only': ['https://env.example.org/'],
    });

    // 模拟后台删除覆盖记录后，回落到 .env 基线
    dbRecords.shift();
    await config.refreshOfficialSources();
    expect(config.getOfficialPrefixes('tool-official')).toEqual([
      'https://old.example.com/notes/',
    ]);
  });

  it('skips querying DB when ADMIN_MODE=off and preserves cache on DB failure', async () => {
    const repo = {
      findAll: jest
        .fn()
        .mockResolvedValueOnce([
          {
            _id: 'managed',
            prefixes: ['https://example.org/news'],
            description: '',
            createdAt: new Date(),
            updatedAt: new Date(),
            updatedBy: 'admin',
          },
        ])
        .mockRejectedValueOnce(new Error('mongo down')),
    };

    const offConfig = new WorkflowsConfigService(
      makeConfigService({
        WORKFLOWS_ENABLED: true,
        ADMIN_MODE: 'off',
        WORKFLOWS_OFFICIAL_SOURCES: '{}',
      }) as never,
      { isReady: () => true } as never,
      repo as never,
    );
    offConfig.onModuleInit();
    await offConfig.refreshOfficialSources();
    expect(repo.findAll).not.toHaveBeenCalled();

    const activeConfig = new WorkflowsConfigService(
      makeConfigService({
        WORKFLOWS_ENABLED: true,
        ADMIN_MODE: 'read',
        WORKFLOWS_OFFICIAL_SOURCES: '{}',
      }) as never,
      { isReady: () => true } as never,
      repo as never,
    );
    await activeConfig.refreshOfficialSources();
    expect(activeConfig.getOfficialPrefixes('managed')).toEqual([
      'https://example.org/news',
    ]);

    // DB 故障时保留既有缓存
    await activeConfig.refreshOfficialSources();
    expect(activeConfig.getOfficialPrefixes('managed')).toEqual([
      'https://example.org/news',
    ]);
  });

  it('prefers runtime OPENAI_API_KEY override for openaiConfigured and captureModelSnapshot', () => {
    const runtimeSettings = {
      isReady: jest.fn(() => true),
      getCurrentOverrides: jest.fn(() => ({
        OPENAI_API_KEY: 'sk-runtime-override',
      })),
      get: jest.fn((key: string) => {
        if (key === 'OPENAI_API_KEY') return 'sk-runtime-override';
        if (key === 'OPENAI_API_BASE_URL') return '';
        if (key === 'AI_MODEL') return 'deepseek-v4-flash';
        return undefined;
      }),
      resolveOpenAiBaseUrl: jest.fn(() => 'https://api.deepseek.com/v1'),
    };
    const config = new WorkflowsConfigService(
      makeConfigService({
        WORKFLOWS_ENABLED: true,
        ADMIN_MODE: 'manage',
        WORKFLOWS_OFFICIAL_SOURCES: '{}',
        OPENAI_API_KEY: '',
        AI_TIMEOUT_MS: 60000,
      }) as never,
      runtimeSettings as never,
      { findAll: jest.fn() } as never,
    );

    expect(config.openaiConfigured).toBe(true);
    expect(config.captureModelSnapshot()).toEqual({
      apiKey: 'sk-runtime-override',
      baseUrl: 'https://api.deepseek.com/v1',
      model: 'deepseek-v4-flash',
      timeoutMs: 60000,
    });

    runtimeSettings.isReady.mockReturnValue(false);
    expect(config.openaiConfigured).toBe(false);
  });
});
