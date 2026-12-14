import { Injectable, NotFoundException, OnModuleInit } from '@nestjs/common';
import { DiscoveryService } from '@nestjs/core';
import { HotListSource } from './interfaces/hot-list-source.interface';
import { RouterData } from './interfaces/router-data.interface';
import {
  HOT_SOURCE_METADATA,
  HotSourceOptions,
} from './decorators/hot-source.decorator';
import { Logger } from '@nestjs/common';
import { GetListOptions } from './sources/source.types';

@Injectable()
export class HotListsService implements OnModuleInit {
  private readonly sources: Map<string, HotListSource> = new Map();
  private readonly sourceMetadata: Map<
    string,
    { title: string; type: string; link?: string; description?: string }
  > = new Map();
  private readonly logger = new Logger(HotListsService.name);

  constructor(private readonly discoveryService: DiscoveryService) {}

  async onModuleInit() {
    await this.discoverSources();
  }

  /**
   * 自动发现并注册热榜源
   */
  private async discoverSources() {
    // 获取所有带有 @Injectable 装饰器的提供者
    const providers = this.discoveryService.getProviders();

    // Use Promise.all to make use of await, satisfying the async requirement
    await Promise.all(
      providers.map((provider) => {
        // 检查实例是否存在
        if (provider.instance && provider.metatype) {
          // 检查是否有我们的元数据
          const metadata = Reflect.getMetadata(
            HOT_SOURCE_METADATA,
            provider.metatype,
          ) as HotSourceOptions | undefined;

          if (metadata && this.isHotListSource(provider.instance)) {
            const { name, title, type, link, description } = metadata;
            if (this.sources.has(name)) {
              throw new Error(`Duplicate hot list source name: ${name}`);
            }
            // 注册源
            this.sources.set(name, provider.instance);
            this.sourceMetadata.set(name, {
              title,
              type: type ?? '热榜',
              link,
              description,
            });
            this.logger.log(`Registered hot list source: ${name} - ${title}`);
          }
        }
        return Promise.resolve();
      }),
    );
  }

  /**
   * 判断一个实例是否实现了HotListSource接口
   */
  private isHotListSource(instance: unknown): instance is HotListSource {
    return (
      instance !== null &&
      typeof instance === 'object' &&
      'getList' in instance &&
      typeof instance.getList === 'function'
    );
  }

  /**
   * 获取所有可用的热榜源名称
   */
  getAllSources(): string[] {
    return Array.from(this.sources.keys());
  }

  /**
   * 获取所有热榜源的名称与 @HotSource 元数据（用于列表接口）
   */
  getAllSourcesWithMetadata(): Array<{
    name: string;
    title: string;
  }> {
    return Array.from(this.sources.keys()).map((name) => ({
      name,
      title: this.sourceMetadata.get(name)?.title ?? name,
    }));
  }

  /**
   * 获取所有热榜源的完整元数据（供管理后台实时热点展示与筛选）
   */
  getAllSourcesDetail(): Array<{
    name: string;
    title: string;
    type: string;
    link?: string;
    description?: string;
  }> {
    return Array.from(this.sources.keys()).map((name) => {
      const metadata = this.sourceMetadata.get(name);
      return {
        name,
        title: metadata?.title ?? name,
        type: metadata?.type ?? '热榜',
        link: metadata?.link,
        description: metadata?.description,
      };
    });
  }

  /**
   * 获取单个热榜源的中文展示标题（未知来源回退为原始标识）
   */
  getSourceTitle(sourceName: string): string {
    return this.sourceMetadata.get(sourceName)?.title ?? sourceName;
  }

  /**
   * 获取特定热榜的数据
   * @param sourceName 热榜源名称
   * @param noCache 是否跳过缓存
   */
  async getHotList(
    sourceName: string,
    options: GetListOptions,
    noCache: boolean = false,
  ): Promise<RouterData> {
    try {
      return await this.fetchSource(sourceName, options, noCache);
    } catch (error: unknown) {
      if (error instanceof NotFoundException) throw error;
      const errorMessage =
        error instanceof Error ? error.message : 'Unknown error';

      this.logger.error(
        `Failed to get data from ${sourceName}: ${errorMessage}`,
      );

      // 返回一个空结果，避免整个请求失败
      const metadata = this.sourceMetadata.get(sourceName);
      return {
        name: sourceName,
        title: metadata?.title || sourceName,
        type: metadata?.type || '热榜',
        link: metadata?.link,
        description: metadata?.description,
        total: 0,
        data: [],
        fromCache: false,
        updateTime: new Date().toISOString(),
        message: `Failed to get data: ${errorMessage}`,
      };
    }
  }

  /** 内部抓取入口：保留错误，供调度和简报判断失败并重试。 */
  async fetchSource(
    sourceName: string,
    options: GetListOptions,
    noCache = false,
  ): Promise<RouterData> {
    const source = this.sources.get(sourceName);
    if (!source)
      throw new NotFoundException(`Source '${sourceName}' not found`);

    const result = await source.getList(options, noCache);
    const metadata = this.sourceMetadata.get(sourceName);
    return {
      name: sourceName,
      title: metadata?.title || sourceName,
      type: result.type || metadata?.type || '热榜',
      link: metadata?.link,
      description: metadata?.description,
      total: result.data.length,
      data: result.data,
      fromCache: result.fromCache ?? false,
      updateTime: result.updateTime ?? new Date().toISOString(),
      params: result.params,
    };
  }
}
