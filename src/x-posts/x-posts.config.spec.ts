import { ConfigService } from '@nestjs/config';
import type { ConfigType } from '../config/validation.schema';
import { RuntimeSettingsService } from '../runtime-settings/runtime-settings.service';
import { XPostsConfigService } from './x-posts.config';

/**
 * X 帖子配置读取：后台覆盖优先，未覆盖/未就绪时回退启动配置。
 * 不依赖 Nest 容器；两个依赖都用最小假对象。
 */
describe('XPostsConfigService', () => {
  const env: Record<string, unknown> = {
    X_POSTS_ENABLED: true,
    SOCIALDATA_API_KEY: 'env-socialdata-key',
    SOCIALDATA_TIMEOUT_MS: 15000,
    X_POSTS_DAILY_REQUEST_LIMIT: 600,
  };
  const config = {
    getOrThrow: (key: string) => {
      if (!(key in env)) throw new TypeError(`unknown key ${key}`);
      return env[key];
    },
  } as unknown as ConfigService<ConfigType, true>;

  function buildService(input: {
    ready: boolean;
    overrides: Record<string, unknown>;
  }): XPostsConfigService {
    const runtimeSettings = {
      isReady: () => input.ready,
      getCurrentOverrides: () => input.overrides,
    } as unknown as RuntimeSettingsService;
    return new XPostsConfigService(config, runtimeSettings);
  }

  it('运行时快照未就绪时回退启动配置', () => {
    const service = buildService({
      ready: false,
      overrides: {
        X_POSTS_ENABLED: false,
        SOCIALDATA_API_KEY: 'override-key',
      },
    });

    expect(service.enabled).toBe(true);
    expect(service.apiKey).toBe('env-socialdata-key');
    expect(service.timeoutMs).toBe(15000);
    expect(service.dailyRequestLimit).toBe(600);
  });

  it('没有后台覆盖时继续读启动配置', () => {
    const service = buildService({ ready: true, overrides: {} });

    expect(service.enabled).toBe(true);
    expect(service.apiKey).toBe('env-socialdata-key');
  });

  it('后台覆盖优先，且只覆盖提交过的键', () => {
    const service = buildService({
      ready: true,
      overrides: {
        X_POSTS_ENABLED: false,
        SOCIALDATA_API_KEY: 'override-key',
        SOCIALDATA_TIMEOUT_MS: 3000,
      },
    });

    expect(service.enabled).toBe(false);
    expect(service.apiKey).toBe('override-key');
    expect(service.timeoutMs).toBe(3000);
    // 未覆盖的额度继续读启动配置。
    expect(service.dailyRequestLimit).toBe(600);
  });
});
