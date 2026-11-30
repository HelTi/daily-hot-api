import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module';
import { ConfigService } from '@nestjs/config';
import { NestExpressApplication } from '@nestjs/platform-express';
import { Logger, ValidationPipe } from '@nestjs/common';
import { existsSync } from 'fs';
import { join } from 'path';
import { prepareAdminRuntime } from './admin/auth/admin-credentials';
import { loadDeploymentSettings } from './deployment-settings/deployment-settings.bootstrap';
import { installPathScopedCors, mountAdminWeb } from './admin/admin-http';
import type { AdminModeValue } from './config/validation.schema';

process.on('unhandledRejection', (reason) => {
  const name = reason instanceof Error ? reason.name : typeof reason;
  if (
    name === 'MongoTopologyClosedError' ||
    name === 'MongoServerSelectionError'
  ) {
    console.warn(`MongoDB connection unavailable: ${name}`);
    return;
  }
  console.error(`Unhandled Rejection: ${name}`);
  process.exit(1);
});

process.on('uncaughtException', (error) => {
  if (
    error.name === 'MongoTopologyClosedError' ||
    error.name === 'MongoServerSelectionError'
  ) {
    console.warn(
      'MongoDB connection error caught globally, service continues running',
    );
    return;
  }
  console.error(`Uncaught Exception: ${error.name}: ${error.message}`);
  process.exit(1);
});

/**
 * 解析模板目录。
 *
 * CLI 通过 npm 全局安装后可能在任意 cwd 启动，模板必须相对包根目录解析；
 * 同时保留 cwd/views 作为兜底，兼容把 dist 拷到其他目录运行的旧部署方式。
 */
export function resolveViewsDir(): string {
  const packageRootViews = join(__dirname, '..', 'views');
  if (existsSync(packageRootViews)) {
    return packageRootViews;
  }
  return join(process.cwd(), 'views');
}

export interface BootstrapOptions {
  /**
   * CLI 选定的配置文件。
   *
   * 管理模式的账号密码必须来自部署者指定的这份文件：进程变量里可能残留同名
   * 旧值，`ConfigService` 无法证明凭据来自哪里。直接启动 Nest 时传 null，
   * 凭据加载器回退到工作目录的 `.env`。
   */
  envFile?: string | null;
}

export async function bootstrap(
  options: BootstrapOptions = {},
): Promise<NestExpressApplication> {
  // 连接级参数（Mongo/Redis）无法存进 MongoDB 自举；先应用启动层部署配置，
  // 再创建 Nest 应用，ConfigModule 后续读取的 .env 不会覆盖这些进程变量。
  await loadDeploymentSettings(options.envFile ?? null);
  const app = await NestFactory.create<NestExpressApplication>(AppModule);
  app.enableShutdownHooks();

  // 启用全局验证管道，支持 class-transformer
  app.useGlobalPipes(
    new ValidationPipe({
      transform: true,
      whitelist: true,
      forbidNonWhitelisted: true,
    }),
  );

  // 配置模板引擎 - 优先使用包根目录的 views，兼容 npm 全局安装的 CLI
  app.setBaseViewsDir(resolveViewsDir());
  app.setViewEngine('hbs');

  const config = app.get(ConfigService);
  const adminMode = config.getOrThrow<AdminModeValue>('ADMIN_MODE');

  // 管理后台的所有状态（会话、配置覆盖、执行记录）都在 MongoDB 里。
  // 没有配置 MONGODB_URI 的 npm 用户通常也没有本地库，提前给出可操作的提示，
  // 避免只看到一堆 503。真正「配置了但连不上」的情况由运行时配置服务在首次
  // 读取失败时告警。
  if (adminMode !== 'off' && !config.get<string>('MONGODB_URI')) {
    new Logger('AdminStorage').warn(
      `ADMIN_MODE=${adminMode} 需要 MongoDB，但 MONGODB_URI 未配置` +
        '（将回退到本地 mongodb://localhost:27017/daily-hot-api）。' +
        '管理后台与运行时覆盖会不可用；仅需热榜 API 请设置 ADMIN_MODE=off。',
    );
  }

  // 管理模式必须在开始监听之前加载并校验凭据；失败时只列字段名，不回显值。
  if (adminMode === 'manage') {
    try {
      await prepareAdminRuntime({
        envFile: options.envFile ?? null,
        cwd: process.cwd(),
        origin: config.getOrThrow<string>('ADMIN_ORIGIN'),
        sessionSecret: config.getOrThrow<string>('ADMIN_SESSION_SECRET'),
      });
    } catch (error) {
      // 启动失败要释放已建立的 Mongo/Redis 连接，避免留下悬挂句柄。
      await app.close().catch(() => undefined);
      throw error;
    }
  }

  // 跨域：公开 API 沿用 ALLOWED_DOMAIN，/api/admin 仅同源。
  installPathScopedCors(app, config.get<string>('ALLOWED_DOMAIN', '*'));
  // 静态资源只在 manage 模式挂载；off / read 下 /admin 与未知路径一样 404。
  mountAdminWeb(app, adminMode);

  const port = config.getOrThrow<number>('PORT');
  const host = config.getOrThrow<string>('HOST');
  await app.listen(port, host);
  return app;
}

async function main(): Promise<void> {
  const app = await bootstrap();
  const config = app.get(ConfigService);
  const port = config.getOrThrow<number>('PORT');
  console.log(`Server is running on port http://localhost:${port}`);
  if (config.getOrThrow<string>('ADMIN_MODE') === 'manage') {
    console.log(`Admin console: http://localhost:${port}/admin/`);
  }
}

// 只有直接执行 dist/main 时才自动启动；被 CLI require 时导出 bootstrap 供其复用。
if (require.main === module) {
  main().catch((err: any) => {
    console.error('Bootstrap error:', err);
    process.exitCode = 1;
  });
}
