import { Injectable, Logger, OnApplicationBootstrap } from '@nestjs/common';
import { HotListsService } from '../host-lists/hot-lists.service';
import { RuntimeSettingsService } from './runtime-settings.service';

/**
 * 在来源发现完成后初始化运行时配置。
 *
 * 必须放在应用层的 `onApplicationBootstrap`：`HotListsService` 在自己的
 * `onModuleInit` 里通过 `DiscoveryService` 注册来源，构造函数阶段拿到的
 * 来源列表还是空的。校验 `BRIEF_SOURCES` / `NOT_ALLOWED_REFRESH_SOURCE`
 * 这类字段需要完整来源表，所以顺序不能反。
 */
@Injectable()
export class RuntimeSettingsBootstrap implements OnApplicationBootstrap {
  private readonly logger = new Logger(RuntimeSettingsBootstrap.name);

  constructor(
    private readonly runtimeSettings: RuntimeSettingsService,
    private readonly hotListsService: HotListsService,
  ) {}

  async onApplicationBootstrap(): Promise<void> {
    const sources = this.hotListsService.getAllSourcesWithMetadata();
    this.logger.log(`运行时配置初始化：${sources.length} 个已注册来源`);
    await this.runtimeSettings.initialize(sources);
  }
}
