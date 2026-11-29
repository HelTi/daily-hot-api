import {
  Controller,
  Get,
  Render,
  ServiceUnavailableException,
} from '@nestjs/common';
import { InjectConnection } from '@nestjs/mongoose';
import { Connection, ConnectionStates } from 'mongoose';
import { AppService } from './app.service';
import { CacheService } from './cache/cache.service';
import { RuntimeSettingsService } from './runtime-settings/runtime-settings.service';

@Controller()
export class AppController {
  constructor(
    private readonly appService: AppService,
    private readonly cacheService: CacheService,
    private readonly runtimeSettings: RuntimeSettingsService,
    @InjectConnection() private readonly mongoConnection: Connection,
  ) {}

  @Get()
  @Render('home')
  getHello() {
    return this.appService.getHomeData();
  }

  // 健康检查
  @Get('health')
  async getHealth() {
    const health = {
      status: 'ok',
      timestamp: new Date().toISOString(),
      uptime: process.uptime(),
      checks: {
        redis: false,
        memory: {
          used: process.memoryUsage().heapUsed,
          total: process.memoryUsage().heapTotal,
        },
      },
    };

    try {
      // 检查 Redis 连接
      health.checks.redis = await this.cacheService.ping();
      if (!health.checks.redis) health.status = 'degraded';
    } catch {
      health.checks.redis = false;
      health.status = 'degraded';
    }

    return health;
  }

  /**
   * 发布验收用的就绪检查。
   *
   * `/health` 继续只做进程存活探测（CLI 依赖它）；配置是否已从主库读到
   * 属于发布验收的一部分，所以放在这里而不是 `/health`。
   */
  @Get('ready')
  getReadiness() {
    const checks = {
      mongodb: this.mongoConnection.readyState === ConnectionStates.connected,
      runtimeSettings: this.runtimeSettings.isReady(),
    };
    if (!checks.mongodb || !checks.runtimeSettings) {
      throw new ServiceUnavailableException({
        status: 'not_ready',
        checks,
        runtimeSettings: this.runtimeSettings.getStatus(),
      });
    }
    return { status: 'ready', checks };
  }
}
