import { Inject, Injectable, Logger } from '@nestjs/common';
import { InjectRedis } from '@nestjs-modules/ioredis';
import Redis from 'ioredis';
import { CACHE_MANAGER, Cache } from '@nestjs/cache-manager';
import { RuntimeSettingsService } from '../runtime-settings/runtime-settings.service';

export type CacheData<T> = {
  data: T; // 缓存数据
  updateTime: string; // 缓存更新时间
};

@Injectable()
export class CacheService {
  private readonly logger = new Logger(CacheService.name);
  private useMemoryCache = false; // 标记是否使用内存缓存
  private readonly memoryCacheKeys = new Set<string>();

  constructor(
    @InjectRedis() private readonly redis: Redis,
    private readonly runtimeSettings: RuntimeSettingsService,
    @Inject(CACHE_MANAGER) private readonly memoryCache: Cache,
  ) {
    // 默认 TTL 来自运行时配置快照，后台可随时修改，因此不在构造函数里缓存；
    // 每次写入落到默认分支时现读生效值（见 set）。
    void this.checkRedisConnection();
  }

  // 检查Redis连接状态
  private async checkRedisConnection(): Promise<void> {
    try {
      await this.redis.ping();
      this.logger.log('Redis 连接正常');
    } catch {
      this.useMemoryCache = true;
      this.logger.warn('Redis 不可用，已降级到内存缓存');
    }
  }

  /**
   * 获取缓存数据
   * @param key 缓存键
   * @returns 缓存数据或null
   */
  async get<T>(key: string): Promise<T | null> {
    if (this.useMemoryCache) {
      return this.getFromMemory<T>(key);
    }
    try {
      const data = await this.redis.get(key);
      if (!data) return null;

      const parsed = JSON.parse(data) as T;
      this.logger.debug(`Cache hit for key: ${key}`);
      return parsed;
    } catch (error) {
      this.logger.error(`Error getting cached data for key: ${key}`, error);
      return null;
    }
  }

  /**
   * 设置缓存数据
   * @param key 缓存键
   * @param value 缓存值
   * @param ttl 过期时间(秒)，显式传入时优先；不传则读取运行时配置 CACHE_TTL
   */
  async set(
    key: string,
    value: CacheData<unknown>,
    ttl?: number,
  ): Promise<void> {
    // 默认 TTL 是运行时可改配置：显式 ttl 优先，否则每次写入现读当前快照，
    // 这样后台调整后无需重启即可影响后续缓存。快照未就绪时 get() 会抛 503，
    // 这里不吞异常，避免在未知配置下静默写入。
    const effectiveTtl = ttl ?? this.runtimeSettings.get('CACHE_TTL');
    if (this.useMemoryCache) {
      return this.setToMemory(key, value, effectiveTtl);
    }
    try {
      await this.redis.set(key, JSON.stringify(value), 'EX', effectiveTtl);
      this.logger.log(`💾 [REDIS] ${key} has been cached for ${effectiveTtl}s`);
    } catch (error) {
      this.logger.error(`Error setting cache for key: ${key}`, error);
    }
  }

  /**
   * 删除缓存
   * @param key 缓存键
   */
  async del(key: string): Promise<void> {
    if (this.useMemoryCache) {
      return this.delFromMemory(key);
    }
    try {
      await this.redis.del(key);
      this.logger.log(`🗑️ [REDIS] Deleted cache for ${key}`);
    } catch (error) {
      this.logger.error(`Error deleting cache for key: ${key}`, error);
    }
  }

  /**
   * 清除特定前缀的所有缓存
   * @param prefix 缓存键前缀
   */
  async delByPattern(prefix: string): Promise<void> {
    if (this.useMemoryCache) {
      const keys = [...this.memoryCacheKeys].filter((key) =>
        key.startsWith(prefix),
      );
      await Promise.all(keys.map((key) => this.delFromMemory(key)));
      return;
    }
    try {
      // KEYS 会阻塞整个 Redis 实例遍历全库，改用 SCAN 游标分批扫描并分批删除。
      // SCAN 可能重复返回同一个 key，因此用 del 的实际返回值统计，而不是扫到的数量。
      const stream = this.redis.scanStream({
        match: `${prefix}*`,
        count: 100,
      });
      let deleted = 0;

      for await (const keys of stream as AsyncIterable<string[]>) {
        if (keys.length > 0) {
          deleted += await this.redis.del(...keys);
        }
      }

      if (deleted > 0) {
        this.logger.log(
          `🗑️ [REDIS] Deleted ${deleted} keys with prefix: ${prefix}`,
        );
      }
    } catch (error) {
      this.logger.error(`Error deleting cache by pattern: ${prefix}`, error);
    }
  }

  /**
   * 检查Redis连接状态
   */
  async ping(): Promise<boolean> {
    try {
      const result = await this.redis.ping();
      return result === 'PONG';
    } catch (error) {
      this.logger.error('Redis ping failed', error);
      return false;
    }
  }

  // =============== 内存缓存方法 ===============
  private async getFromMemory<T>(key: string): Promise<T | null> {
    try {
      const data = await this.memoryCache.get<T>(key);
      this.logger.debug(`[MEMORY] Cache hit for key: ${key}`);
      return data as T;
    } catch (error) {
      this.logger.error(`内存缓存读取失败: ${error.message}`);
      return null;
    }
  }

  private async setToMemory(
    key: string,
    value: CacheData<unknown>,
    ttl: number,
  ): Promise<void> {
    try {
      await this.memoryCache.set(key, value, ttl * 1000); // 转换为毫秒
      this.memoryCacheKeys.add(key);
      this.logger.log(`💾 [MEMORY] ${key} cached for ${ttl}s`);
    } catch (error) {
      this.logger.error(`内存缓存写入失败: ${error.message}`);
    }
  }

  private async delFromMemory(key: string): Promise<void> {
    try {
      await this.memoryCache.del(key);
      this.memoryCacheKeys.delete(key);
      this.logger.log(`🗑️ [MEMORY] Deleted cache for ${key}`);
    } catch (error) {
      this.logger.error(`内存缓存删除失败: ${error.message}`);
    }
  }
}
