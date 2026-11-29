import { Module } from '@nestjs/common';
import { DatabaseModule } from '../database/database.module';
import { RuntimeSettingsService } from './runtime-settings.service';

/**
 * 运行时配置内核。
 *
 * 只依赖启动配置与 `DatabaseModule`：不能反过来 import 缓存、HTTP、热榜或
 * 简报模块，否则这些模块导入本模块时会形成循环依赖。来源发现的结果由应用层
 * 在 `onApplicationBootstrap` 通过 `RuntimeSettingsBootstrap` 传入。
 */
@Module({
  imports: [DatabaseModule],
  providers: [RuntimeSettingsService],
  exports: [RuntimeSettingsService],
})
export class RuntimeSettingsModule {}
