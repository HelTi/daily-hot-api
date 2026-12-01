import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { ConfigType } from '../config/validation.schema';
import type {
  EditableSettingKey,
  EditableSettings,
} from '../runtime-settings/settings.registry';
import { RuntimeSettingsService } from '../runtime-settings/runtime-settings.service';

/**
 * X 帖子模块读取配置的统一入口。
 *
 * X 帖子的开关、SocialData 凭据、请求超时与每日额度都可以在管理后台覆盖：
 * - 有后台覆盖时优先读运行时快照，保存后本实例立即生效、其他实例 15 秒内更新；
 * - 没有覆盖（或运行时快照尚未就绪 / `ADMIN_MODE=off`）时继续读启动配置，
 *   保持无管理后台部署与既有 `X_POSTS_*` 环境变量的行为不变。
 *
 * 因此这里不能用 `RuntimeSettingsService.get()` 兜底：在 `off` 模式下它虽然
 * 返回启动值，但在 `read/manage` 首次读数前会抛 503，而 X 帖子的守卫/调度器
 * 在模块初始化阶段就要判断开关，不能因为管理后台未就绪而启动失败。
 */
@Injectable()
export class XPostsConfigService {
  constructor(
    private readonly config: ConfigService<ConfigType, true>,
    private readonly runtimeSettings: RuntimeSettingsService,
  ) {}

  get enabled(): boolean {
    return this.value('X_POSTS_ENABLED');
  }

  get apiKey(): string {
    return this.value('SOCIALDATA_API_KEY');
  }

  get timeoutMs(): number {
    return this.value('SOCIALDATA_TIMEOUT_MS');
  }

  get dailyRequestLimit(): number {
    return this.value('X_POSTS_DAILY_REQUEST_LIMIT');
  }

  isRuntimeReady(): boolean {
    return this.runtimeSettings.isReady();
  }

  /** 后台覆盖优先；未覆盖时读启动配置。 */
  private value<K extends EditableSettingKey>(key: K): EditableSettings[K] {
    if (this.runtimeSettings.isReady()) {
      const overrides = this.runtimeSettings.getCurrentOverrides();
      if (Object.prototype.hasOwnProperty.call(overrides, key)) {
        return overrides[key] as EditableSettings[K];
      }
    }
    return this.config.getOrThrow<EditableSettings[K]>(key as never);
  }
}
