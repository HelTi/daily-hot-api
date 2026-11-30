import { mkdtemp, rm, writeFile } from 'fs/promises';
import { tmpdir } from 'os';
import { join } from 'path';
import { DEPLOYMENT_SETTINGS_FILE_ENV } from './deployment-settings.registry';
import {
  DEPLOYMENT_SETTINGS_FILE_NAME,
  DEPLOYMENT_SETTINGS_SCHEMA_VERSION,
} from './deployment-settings.registry';
import { loadDeploymentSettings } from './deployment-settings.bootstrap';

describe('deployment-settings.bootstrap', () => {
  let dir: string;
  let envFile: string;
  let file: string;
  const original = { ...process.env };

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'dha-deployment-bootstrap-'));
    envFile = join(dir, '.env');
    file = join(dir, DEPLOYMENT_SETTINGS_FILE_NAME);
    await writeFile(envFile, 'MONGODB_URI=mongodb://from-env/app\n', 'utf8');
  });

  afterEach(async () => {
    process.env = { ...original };
    await rm(dir, { recursive: true, force: true });
  });

  it('把部署文件里的覆盖项写入 process.env，并记录文件路径', async () => {
    process.env.REDIS_HOST = 'from-env';
    await writeFile(
      file,
      JSON.stringify({
        schemaVersion: DEPLOYMENT_SETTINGS_SCHEMA_VERSION,
        revision: 3,
        updatedAt: new Date().toISOString(),
        updatedBy: 'admin',
        overrides: {
          MONGODB_URI: 'mongodb://from-file:27017/app',
          REDIS_HOST: 'cache-file',
          REDIS_PORT: 6380,
        },
      }),
      'utf8',
    );

    const applied = await loadDeploymentSettings(envFile);

    expect(applied.path).toBe(file);
    expect(applied.applied).toEqual([
      'MONGODB_URI',
      'REDIS_HOST',
      'REDIS_PORT',
    ]);
    expect(process.env.MONGODB_URI).toBe('mongodb://from-file:27017/app');
    expect(process.env.REDIS_HOST).toBe('cache-file');
    expect(process.env.REDIS_PORT).toBe('6380');
    expect(process.env[DEPLOYMENT_SETTINGS_FILE_ENV]).toBe(file);
  });

  it('文件不存在时不做任何覆盖', async () => {
    const applied = await loadDeploymentSettings(envFile);

    expect(applied).toEqual({ path: file, applied: [] });
    expect(process.env[DEPLOYMENT_SETTINGS_FILE_ENV]).toBe(file);
  });

  it('文件不合法时启动失败，信息带路径但不含配置值', async () => {
    await writeFile(
      file,
      JSON.stringify({
        schemaVersion: DEPLOYMENT_SETTINGS_SCHEMA_VERSION,
        revision: 1,
        overrides: { MONGODB_URI: 'redis://not-a-mongo@host' },
      }),
      'utf8',
    );

    await expect(loadDeploymentSettings(envFile)).rejects.toThrow(
      /部署配置加载失败.*MONGODB_URI/,
    );
    expect(process.env.MONGODB_URI).toBeUndefined();
  });
});
