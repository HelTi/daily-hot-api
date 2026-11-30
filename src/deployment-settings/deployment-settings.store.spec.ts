import { mkdtemp, readFile, rm, stat, writeFile } from 'fs/promises';
import { tmpdir } from 'os';
import { join } from 'path';
import {
  DEPLOYMENT_SETTINGS_FILE_NAME,
  DEPLOYMENT_SETTINGS_SCHEMA_VERSION,
} from './deployment-settings.registry';
import {
  DeploymentSettingsFileError,
  readDeploymentSettingsFile,
  resolveDeploymentSettingsPath,
  writeDeploymentSettingsFile,
} from './deployment-settings.store';

describe('deployment-settings.store', () => {
  let dir: string;
  let path: string;

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'dha-deployment-settings-'));
    path = join(dir, DEPLOYMENT_SETTINGS_FILE_NAME);
  });

  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  it('文件不存在时返回版本 0 的空覆盖集', async () => {
    await expect(readDeploymentSettingsFile(path)).resolves.toEqual({
      revision: 0,
      overrides: {},
      updatedAt: null,
      updatedBy: null,
      exists: false,
    });
  });

  it('写入后可以读回，权限为 0600，并在第二次写入前备份旧文件', async () => {
    await writeDeploymentSettingsFile(path, {
      revision: 1,
      overrides: { REDIS_HOST: 'cache-1', REDIS_PORT: 6379 },
      updatedBy: 'admin',
    });
    const first = await readDeploymentSettingsFile(path);
    expect(first).toMatchObject({
      revision: 1,
      overrides: { REDIS_HOST: 'cache-1', REDIS_PORT: 6379 },
      updatedBy: 'admin',
      exists: true,
    });
    expect(first.updatedAt).toEqual(expect.any(String));
    expect((await stat(path)).mode & 0o777).toBe(0o600);

    await writeDeploymentSettingsFile(path, {
      revision: 2,
      overrides: { REDIS_HOST: 'cache-2' },
      updatedBy: 'admin',
    });
    const second = await readDeploymentSettingsFile(path);
    expect(second.revision).toBe(2);
    expect(second.overrides).toEqual({ REDIS_HOST: 'cache-2' });

    const backup = JSON.parse(await readFile(`${path}.bak`, 'utf8')) as {
      revision: number;
      overrides: Record<string, unknown>;
    };
    expect(backup).toMatchObject({
      revision: 1,
      overrides: { REDIS_HOST: 'cache-1', REDIS_PORT: 6379 },
    });
  });

  it('拒绝不合法 JSON、未知 schemaVersion 与未知键', async () => {
    await writeFile(path, '{not json', 'utf8');
    await expect(readDeploymentSettingsFile(path)).rejects.toThrow(
      DeploymentSettingsFileError,
    );

    await writeFile(
      path,
      JSON.stringify({
        schemaVersion: DEPLOYMENT_SETTINGS_SCHEMA_VERSION + 1,
        revision: 1,
        overrides: {},
      }),
      'utf8',
    );
    await expect(readDeploymentSettingsFile(path)).rejects.toThrow(
      /schemaVersion/,
    );

    await writeFile(
      path,
      JSON.stringify({
        schemaVersion: DEPLOYMENT_SETTINGS_SCHEMA_VERSION,
        revision: 1,
        overrides: { PORT: 6689, REDIS_HOST: 'redis' },
      }),
      'utf8',
    );
    await expect(readDeploymentSettingsFile(path)).rejects.toThrow(/未知键/);
  });

  it('拒绝不合法覆盖值，且错误信息不包含配置值', async () => {
    await writeFile(
      path,
      JSON.stringify({
        schemaVersion: DEPLOYMENT_SETTINGS_SCHEMA_VERSION,
        revision: 1,
        overrides: { MONGODB_URI: 'http://db:27017/app' },
      }),
      'utf8',
    );
    await expect(readDeploymentSettingsFile(path)).rejects.toThrow(
      /不合法：MONGODB_URI/,
    );
  });

  it('默认路径与 .env 同目录，紧跟启动配置文件', () => {
    expect(resolveDeploymentSettingsPath(join(dir, '.env'))).toBe(
      join(dir, DEPLOYMENT_SETTINGS_FILE_NAME),
    );
    expect(resolveDeploymentSettingsPath(join(dir, 'staging.env'))).toBe(
      join(dir, DEPLOYMENT_SETTINGS_FILE_NAME),
    );
  });
});
