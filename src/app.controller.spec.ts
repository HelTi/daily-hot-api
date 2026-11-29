import { ServiceUnavailableException } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { AppController } from './app.controller';
import { AppService } from './app.service';
import { CacheService } from './cache/cache.service';
import {
  RuntimeSettingsService,
  RuntimeSettingsStatus,
} from './runtime-settings/runtime-settings.service';
import { getConnectionToken } from '@nestjs/mongoose';

describe('AppController', () => {
  let appController: AppController;
  const homeData = { title: '每日热榜聚合 API' };
  const cacheService = { ping: jest.fn() };
  const mongoConnection = { readyState: 1 };
  const runtimeStatus: RuntimeSettingsStatus = {
    mode: 'off',
    state: 'ready',
    revision: 0,
    lastSuccessAt: null,
    lastError: null,
  };
  const runtimeSettings = {
    isReady: jest.fn(() => true),
    getStatus: jest.fn((): RuntimeSettingsStatus => runtimeStatus),
  };

  beforeEach(async () => {
    runtimeSettings.isReady.mockReset().mockReturnValue(true);
    runtimeSettings.getStatus.mockReset().mockReturnValue(runtimeStatus);

    const app: TestingModule = await Test.createTestingModule({
      controllers: [AppController],
      providers: [
        { provide: AppService, useValue: { getHomeData: () => homeData } },
        { provide: CacheService, useValue: cacheService },
        { provide: RuntimeSettingsService, useValue: runtimeSettings },
        { provide: getConnectionToken(), useValue: mongoConnection },
      ],
    }).compile();

    appController = app.get<AppController>(AppController);
  });

  it('passes home data to the template', () => {
    expect(appController.getHello()).toEqual(homeData);
  });

  it('reports Redis check result', async () => {
    cacheService.ping.mockResolvedValueOnce(false);
    const health = await appController.getHealth();
    expect(health.checks.redis).toBe(false);
    expect(health.status).toBe('degraded');
  });

  it('reports MongoDB and runtime settings readiness', () => {
    mongoConnection.readyState = 1;
    expect(appController.getReadiness()).toEqual({
      status: 'ready',
      checks: { mongodb: true, runtimeSettings: true },
    });
    // 就绪时不需要再读状态详情
    expect(runtimeSettings.getStatus).not.toHaveBeenCalled();
  });

  it('returns 503 with both checks when MongoDB is not connected', () => {
    mongoConnection.readyState = 0;

    let caught: unknown;
    try {
      appController.getReadiness();
    } catch (error) {
      caught = error;
    }

    expect(caught).toBeInstanceOf(ServiceUnavailableException);
    const response = (caught as ServiceUnavailableException).getResponse();
    expect(response).toMatchObject({
      status: 'not_ready',
      checks: { mongodb: false, runtimeSettings: true },
      runtimeSettings: runtimeStatus,
    });
  });

  it('returns 503 when the runtime snapshot is not ready', () => {
    mongoConnection.readyState = 1;
    runtimeSettings.isReady.mockReturnValue(false);
    runtimeSettings.getStatus.mockReturnValue({
      mode: 'manage',
      state: 'unavailable',
      revision: 0,
      lastSuccessAt: null,
      lastError: '等待 MongoDB 连接超时',
    });

    let caught: unknown;
    try {
      appController.getReadiness();
    } catch (error) {
      caught = error;
    }

    expect(caught).toBeInstanceOf(ServiceUnavailableException);
    const response = (caught as ServiceUnavailableException).getResponse();
    expect(response).toMatchObject({
      status: 'not_ready',
      checks: { mongodb: true, runtimeSettings: false },
      runtimeSettings: {
        mode: 'manage',
        state: 'unavailable',
        lastError: '等待 MongoDB 连接超时',
      },
    });
  });
});
