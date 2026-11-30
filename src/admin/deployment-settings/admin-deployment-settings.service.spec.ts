import { ConfigService } from '@nestjs/config';
import { mkdtemp, readFile, rm, writeFile } from 'fs/promises';
import { tmpdir } from 'os';
import { join } from 'path';
import * as deploymentBootstrap from '../../deployment-settings/deployment-settings.bootstrap';
import {
  DEPLOYMENT_SETTINGS_FILE_ENV,
  DEPLOYMENT_SETTINGS_FILE_NAME,
  DEPLOYMENT_SETTINGS_SCHEMA_VERSION,
} from '../../deployment-settings/deployment-settings.registry';
import { AdminDeploymentSettingsService } from './admin-deployment-settings.service';
import type { DeploymentConnectionTester } from './deployment-connection.tester';

/** 部署配置管理服务：文件落在临时目录，连接测试用 mock。 */
describe('AdminDeploymentSettingsService', () => {
  let dir: string;
  let file: string;
  let tester: { testAll: jest.Mock };
  let service: AdminDeploymentSettingsService;
  const original = { ...process.env };

  const running: Record<string, unknown> = {
    MONGODB_URI: 'mongodb://app-user:s3cret-pass@db-host:27017/daily-hot-api',
    REDIS_HOST: '127.0.0.1',
    REDIS_PORT: 6379,
    REDIS_PASSWORD: '',
  };
  const config = {
    getOrThrow: (key: string) => running[key],
  } as unknown as ConfigService;

  beforeEach(async () => {
    running.REDIS_PASSWORD = '';
    dir = await mkdtemp(join(tmpdir(), 'dha-deployment-admin-'));
    file = join(dir, DEPLOYMENT_SETTINGS_FILE_NAME);
    process.env[DEPLOYMENT_SETTINGS_FILE_ENV] = file;
    tester = {
      testAll: jest.fn(() =>
        Promise.resolve({
          mongodb: { target: 'mongodb', ok: true, message: '连接成功' },
          redis: { target: 'redis', ok: true, message: '连接成功' },
        }),
      ),
    };
    service = new AdminDeploymentSettingsService(
      config,
      tester as unknown as DeploymentConnectionTester,
    );
  });

  afterEach(async () => {
    jest.restoreAllMocks();
    process.env = { ...original };
    await rm(dir, { recursive: true, force: true });
  });

  async function seed(revision: number, overrides: Record<string, unknown>) {
    await writeFile(
      file,
      JSON.stringify({
        schemaVersion: DEPLOYMENT_SETTINGS_SCHEMA_VERSION,
        revision,
        updatedAt: new Date().toISOString(),
        updatedBy: 'admin',
        overrides,
      }),
      'utf8',
    );
  }

  it('读取时脱敏当前值，并标记未覆盖/无需重启', async () => {
    const response = await service.get();

    expect(response).toMatchObject({
      file,
      revision: 0,
      updatedAt: null,
      updatedBy: null,
      requiresRestart: false,
    });
    expect(response.fields).toHaveLength(4);
    const mongo = response.fields.find((field) => field.key === 'MONGODB_URI');
    expect(mongo).toMatchObject({
      secret: true,
      currentConfigured: true,
      currentPreview: 'mongodb://db-host:27017/daily-hot-api',
      overridden: false,
      overridePreview: '',
    });
    const redisPassword = response.fields.find(
      (field) => field.key === 'REDIS_PASSWORD',
    );
    expect(redisPassword).toMatchObject({
      secret: true,
      currentConfigured: false,
      overridden: false,
    });
    const json = JSON.stringify(response);
    expect(json).not.toContain('s3cret-pass');
    expect(json).not.toContain('app-user');
  });

  it('保存写入文件、递增 revision，并标记需要重启', async () => {
    const response = await service.update({
      baseRevision: 0,
      set: { REDIS_HOST: 'cache-host', REDIS_PORT: 6380 },
    });

    expect(response).toMatchObject({ revision: 1, requiresRestart: true });
    const saved = JSON.parse(await readFile(file, 'utf8')) as {
      revision: number;
      updatedBy: string;
      overrides: Record<string, unknown>;
    };
    expect(saved).toMatchObject({
      revision: 1,
      updatedBy: 'admin',
      overrides: { REDIS_HOST: 'cache-host', REDIS_PORT: 6380 },
    });
    const redisHost = response.fields.find(
      (field) => field.key === 'REDIS_HOST',
    );
    expect(redisHost).toMatchObject({
      overridden: true,
      currentPreview: '127.0.0.1',
      overridePreview: 'cache-host',
    });
  });

  it('密钥覆盖值只返回是否已配置，响应不泄露密码', async () => {
    await seed(1, {});
    const response = await service.update({
      baseRevision: 1,
      set: {
        MONGODB_URI:
          'mongodb://user:new-pass@new-db:27017/app?proxyPassword=options-fixture',
        REDIS_PASSWORD: 'redis-secret',
      },
    });

    const mongo = response.fields.find((field) => field.key === 'MONGODB_URI');
    expect(mongo).toMatchObject({
      overridden: true,
      overrideConfigured: true,
      overridePreview: 'mongodb://new-db:27017/app',
    });
    const redisPassword = response.fields.find(
      (field) => field.key === 'REDIS_PASSWORD',
    );
    expect(redisPassword).toMatchObject({
      overridden: true,
      overrideConfigured: true,
      overridePreview: '',
    });
    const json = JSON.stringify(response);
    expect(json).not.toContain('new-pass');
    expect(json).not.toContain('options-fixture');
    expect(json).not.toContain('redis-secret');

    // 文件本身需要保存原文，重启后业务才能读取。
    const saved = await readFile(file, 'utf8');
    expect(saved).toContain('redis-secret');
  });

  it('恢复所有覆盖后 requiresRestart 回到 false', async () => {
    await service.update({
      baseRevision: 0,
      set: { REDIS_HOST: 'cache-host' },
    });
    const restored = await service.update({
      baseRevision: 1,
      reset: ['REDIS_HOST'],
    });

    expect(restored.revision).toBe(2);
    expect(restored.requiresRestart).toBe(false);
    expect(
      restored.fields.find((field) => field.key === 'REDIS_HOST'),
    ).toMatchObject({ overridden: false, currentPreview: '127.0.0.1' });
  });

  it('重启后恢复继承使用原始启动地址试连并标记待重启', async () => {
    await seed(1, { MONGODB_URI: running.MONGODB_URI });
    const baselineUri = 'mongodb://startup-db:27018/app';
    jest
      .spyOn(deploymentBootstrap, 'getStartupDeploymentSettings')
      .mockReturnValue({
        baseline: {
          MONGODB_URI: baselineUri,
          REDIS_HOST: '127.0.0.1',
          REDIS_PORT: 6379,
          REDIS_PASSWORD: '',
        },
        requiresMongoUri: true,
      });
    const afterRestart = new AdminDeploymentSettingsService(
      config,
      tester as unknown as DeploymentConnectionTester,
    );
    await expect(afterRestart.get()).resolves.toMatchObject({
      requiresRestart: false,
    });
    await afterRestart.test({ reset: ['MONGODB_URI'] });
    expect(tester.testAll).toHaveBeenCalledWith(
      expect.objectContaining({ MONGODB_URI: baselineUri }),
    );

    const response = await afterRestart.update({
      baseRevision: 1,
      reset: ['MONGODB_URI'],
    });
    expect(response).toMatchObject({ revision: 2, requiresRestart: true });
    expect(
      response.fields.find(({ key }) => key === 'MONGODB_URI'),
    ).toMatchObject({
      overridden: false,
      currentPreview: 'mongodb://db-host:27017/daily-hot-api',
      baselinePreview: baselineUri,
    });
  });

  it('保留生产环境的 Mongo 覆盖，直到有可继承的启动连接串', async () => {
    await seed(1, { MONGODB_URI: running.MONGODB_URI });
    jest
      .spyOn(deploymentBootstrap, 'getStartupDeploymentSettings')
      .mockReturnValue({
        baseline: {
          MONGODB_URI: '',
          REDIS_HOST: '127.0.0.1',
          REDIS_PORT: 6379,
          REDIS_PASSWORD: '',
        },
        requiresMongoUri: true,
      });
    const afterRestart = new AdminDeploymentSettingsService(
      config,
      tester as unknown as DeploymentConnectionTester,
    );
    await expect(
      afterRestart.update({ baseRevision: 1, reset: ['MONGODB_URI'] }),
    ).rejects.toMatchObject({
      response: {
        fieldErrors: [expect.objectContaining({ field: 'MONGODB_URI' })],
      },
    });
    await expect(afterRestart.get()).resolves.toMatchObject({ revision: 1 });
  });

  it('没有实际变化时不写文件、不递增 revision', async () => {
    await service.update({
      baseRevision: 0,
      set: { REDIS_HOST: 'cache-host' },
    });
    const response = await service.update({
      baseRevision: 1,
      set: { REDIS_HOST: 'cache-host' },
    });

    expect(response.revision).toBe(1);
  });

  it('版本冲突返回 409 与当前 revision', async () => {
    await seed(4, {});
    await expect(
      service.update({ baseRevision: 3, set: {} }),
    ).rejects.toMatchObject({
      response: { code: 'revision_conflict', currentRevision: 4 },
    });
  });

  it('串行处理并发保存，重新提交冲突的变更时保留先前的修改与备份', async () => {
    await seed(4, {});
    const first = service.update({
      baseRevision: 4,
      set: { REDIS_HOST: 'cache-host' },
    });
    const second = service.update({
      baseRevision: 4,
      set: { REDIS_PORT: 6380 },
    });
    await Promise.all([
      expect(first).resolves.toMatchObject({ revision: 5 }),
      expect(second).rejects.toMatchObject({
        response: { code: 'revision_conflict', currentRevision: 5 },
      }),
    ]);

    await expect(
      service.update({ baseRevision: 5, set: { REDIS_PORT: 6380 } }),
    ).resolves.toMatchObject({ revision: 6 });
    expect(JSON.parse(await readFile(file, 'utf8'))).toMatchObject({
      revision: 6,
      overrides: { REDIS_HOST: 'cache-host', REDIS_PORT: 6380 },
    });
    expect(JSON.parse(await readFile(`${file}.bak`, 'utf8'))).toMatchObject({
      revision: 5,
      overrides: { REDIS_HOST: 'cache-host' },
    });
  });

  it('更换 Redis 目标时要求显式选择凭据，启动密码只用于启动目标', async () => {
    running.REDIS_PASSWORD = 'startup-fixture';
    const secured = new AdminDeploymentSettingsService(
      config,
      tester as unknown as DeploymentConnectionTester,
    );
    const set = { REDIS_HOST: 'new-cache' };
    const credentialRequired = {
      response: {
        code: 'invalid_request',
        fieldErrors: [expect.objectContaining({ field: 'REDIS_PASSWORD' })],
      },
    };
    await expect(secured.test({ set })).rejects.toMatchObject(
      credentialRequired,
    );
    await expect(
      secured.update({ baseRevision: 0, set }),
    ).rejects.toMatchObject(credentialRequired);
    expect(tester.testAll).not.toHaveBeenCalled();
    await expect(readFile(file, 'utf8')).rejects.toMatchObject({
      code: 'ENOENT',
    });

    await secured.test({ set: { ...set, REDIS_PASSWORD: '' } });
    expect(tester.testAll).toHaveBeenLastCalledWith(
      expect.objectContaining({
        REDIS_HOST: 'new-cache',
        REDIS_PASSWORD: '',
      }),
    );
    await secured.update({
      baseRevision: 0,
      set: { ...set, REDIS_PASSWORD: 'new-fixture' },
    });
    await expect(
      secured.test({ reset: ['REDIS_PASSWORD'] }),
    ).rejects.toMatchObject(credentialRequired);
    await secured.test({ reset: ['REDIS_HOST', 'REDIS_PASSWORD'] });
    expect(tester.testAll).toHaveBeenLastCalledWith(
      expect.objectContaining({
        REDIS_HOST: '127.0.0.1',
        REDIS_PASSWORD: 'startup-fixture',
      }),
    );
  });

  it('文件里的 Redis 密码绑定当前保存的端口', async () => {
    await seed(1, { REDIS_PORT: 6380, REDIS_PASSWORD: 'file-fixture' });
    await expect(service.test({ reset: ['REDIS_PORT'] })).rejects.toMatchObject(
      {
        response: {
          fieldErrors: [expect.objectContaining({ field: 'REDIS_PASSWORD' })],
        },
      },
    );
    expect(tester.testAll).not.toHaveBeenCalled();
    await service.test({
      set: { REDIS_PORT: 6381, REDIS_PASSWORD: 'different-fixture' },
    });
    expect(tester.testAll).toHaveBeenCalledWith(
      expect.objectContaining({
        REDIS_PORT: 6381,
        REDIS_PASSWORD: 'different-fixture',
      }),
    );
  });

  it('非法值/未知键返回字段级错误，且不写文件', async () => {
    await expect(
      service.update({
        baseRevision: 0,
        set: { MONGODB_URI: 'http://not-mongo', PORT: 6689 },
      }),
    ).rejects.toMatchObject({
      response: {
        code: 'invalid_request',
        fieldErrors: expect.arrayContaining([
          expect.objectContaining({ field: 'MONGODB_URI' }),
          expect.objectContaining({ field: 'PORT' }),
        ]),
      },
    });
    await expect(readFile(file, 'utf8')).rejects.toThrow();
  });

  it('测试连接使用「文件覆盖 + 本次草稿」合并值，且不写文件', async () => {
    await seed(2, { REDIS_HOST: 'file-cache' });
    const result = await service.test({
      set: { REDIS_PORT: 6381, REDIS_PASSWORD: 'candidate-pass' },
    });

    expect(result.mongodb.ok).toBe(true);
    expect(result.redis.ok).toBe(true);
    expect(tester.testAll).toHaveBeenCalledWith({
      MONGODB_URI: running.MONGODB_URI,
      REDIS_HOST: 'file-cache',
      REDIS_PORT: 6381,
      REDIS_PASSWORD: 'candidate-pass',
    });
    const state = await service.get();
    expect(state.revision).toBe(2);
  });

  it('部署文件损坏时返回 503 而不是把半截配置当成有效值', async () => {
    await writeFile(file, '{broken', 'utf8');
    await expect(service.get()).rejects.toMatchObject({
      response: { code: 'unavailable' },
    });
  });
});
