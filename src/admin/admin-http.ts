import { Logger } from '@nestjs/common';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { existsSync } from 'fs';
import { join } from 'path';
import type { AdminModeValue } from '../config/validation.schema';

/** 管理 API 的路径前缀。 */
const ADMIN_API_PREFIX = '/api/admin';

/** 管理页面的挂载前缀。 */
const ADMIN_WEB_PREFIX = '/admin/';

/** 公开工作流数据接口前缀（需要向跨域浏览器暴露期次元数据头）。 */
const PUBLIC_FEEDS_API_PREFIX = '/api/feeds/';
const PUBLIC_FEEDS_EXPOSE_HEADERS =
  'X-Feed-Issue, X-Feed-As-Of, X-Feed-Release, X-Feed-Coverage, X-Feed-Observed-Through';

const CORS_METHODS = 'GET,POST,PUT,DELETE,OPTIONS';
const CORS_DEFAULT_HEADERS = 'Content-Type,Authorization,X-Requested-With';

/**
 * 按路径分派的 CORS 策略。
 *
 * 公开 API 继续沿用 `ALLOWED_DOMAIN`（与改造前 `enableCors` 的行为一致）；
 * `/api/admin` 及其子路径**仅同源**，因此一个 CORS 头都不下发——浏览器会据此
 * 拒绝跨域读取，写请求还有 Origin + CSRF 两层校验。
 *
 * 之所以手写而不用 `app.enableCors()`：那个开关只能全局生效，无法按路径区分，
 * 而 `cors` 包也不在公开包的依赖清单里（不能为了一个响应头新增运行依赖）。
 */
export function installPathScopedCors(
  app: NestExpressApplication,
  allowedDomain: string,
): void {
  app.use((req, res, next) => {
    // Express 路由匹配大小写不敏感，这里做同样的规范化，
    // 避免 /API/ADMIN/* 被当作公开 API 下发 CORS 头。
    const path = req.path.toLowerCase();
    const isAdminRequest =
      path === ADMIN_API_PREFIX || path.startsWith(`${ADMIN_API_PREFIX}/`);

    if (isAdminRequest) {
      if (req.method === 'OPTIONS') {
        // 不下发任何 Access-Control-* 头，预检必然失败，管理接口拒绝跨域。
        res.status(204).end();
        return;
      }
      next();
      return;
    }

    res.setHeader('Access-Control-Allow-Origin', allowedDomain);
    if (path.startsWith(PUBLIC_FEEDS_API_PREFIX)) {
      res.setHeader(
        'Access-Control-Expose-Headers',
        PUBLIC_FEEDS_EXPOSE_HEADERS,
      );
    }
    if (req.method === 'OPTIONS') {
      res.setHeader('Access-Control-Allow-Methods', CORS_METHODS);
      const requestedHeaders = req.headers['access-control-request-headers'];
      res.setHeader(
        'Access-Control-Allow-Headers',
        typeof requestedHeaders === 'string'
          ? requestedHeaders
          : CORS_DEFAULT_HEADERS,
      );
      res.status(204).end();
      return;
    }
    next();
  });
}

/**
 * 管理后台静态资源的候选目录（按优先级）。
 *
 * 1. `dist/admin-web`：发布形态。`pnpm run build` 的复制步骤把 `apps/admin-web/dist`
 *    放进来，npm 包与镜像只带这一份；
 * 2. `apps/admin-web/dist`：仓库内开发形态。`nest-cli.json` 开了 `deleteOutDir`，
 *    `pnpm run dev` 启动时会清空 `dist/`，把第 1 项删掉，但工作区里的构建产物
 *    不会被清，因此开发时靠它兜底；
 * 3. 相对 cwd 的两项：兼容把 dist 整体搬到别处、或在别的目录启动旧部署。
 */
export function adminWebMountCandidates(): string[] {
  const candidates = [
    join(__dirname, '..', 'admin-web'),
    join(__dirname, '..', '..', 'apps', 'admin-web', 'dist'),
    join(process.cwd(), 'dist', 'admin-web'),
    join(process.cwd(), 'apps', 'admin-web', 'dist'),
  ];
  // 同一个目录可能由不同写法指向，去重后保持优先级。
  return [...new Set(candidates)];
}

/** 候选目录里真正带入口 HTML 的那些（保持优先级）。 */
export function pickExistingAdminWebDirs(candidates: string[]): string[] {
  return candidates.filter((dir) => existsSync(join(dir, 'index.html')));
}

/**
 * 仅在 `manage` 模式挂载管理页面。
 *
 * `off` / `read` 模式下 `/admin` 与普通未知路径一样返回 404：不暴露管理入口的
 * 存在，也不把前端包暴露给业务副本。
 */
export function mountAdminWeb(
  app: NestExpressApplication,
  mode: AdminModeValue,
): void {
  if (mode !== 'manage') return;

  const candidates = adminWebMountCandidates();

  // 按优先级依次挂载：`serve-static` 找不到文件会 next()，所以前者缺失时
  // 自然落到后者；也允许进程启动后再构建前端（刷新即可，无需重启）。
  for (const dir of candidates) {
    app.useStaticAssets(dir, {
      prefix: ADMIN_WEB_PREFIX,
      index: ['index.html'],
      etag: true,
      setHeaders: (res, filePath) => {
        if (filePath.endsWith('index.html')) {
          // 入口 HTML 必须每次回源校验，否则发版后旧页面会继续引用已删除的哈希资源。
          res.setHeader('Cache-Control', 'no-store');
          return;
        }
        // Windows 上 serve-static 传来的路径用反斜杠，两种分隔符都要匹配。
        if (/[\\/]assets[\\/]/.test(filePath)) {
          // Vite 产物带内容哈希，可以长期缓存。
          res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
          return;
        }
        res.setHeader('Cache-Control', 'no-cache');
      },
    });
  }

  // 只提供 `/admin/` 入口；`/admin` 补一个跳转，避免用户少打斜杠看到 404。
  const expressApp = app.getHttpAdapter().getInstance() as {
    get: (
      path: string,
      handler: (req: unknown, res: { redirect: (url: string) => void }) => void,
    ) => void;
  };
  expressApp.get('/admin', (_req, res) => {
    res.redirect(`${ADMIN_WEB_PREFIX}`);
  });

  const existing = pickExistingAdminWebDirs(candidates);
  if (existing.length === 0) {
    // 不阻断启动：构建前端后刷新即可，无需重启。
    new Logger('AdminWeb').warn(
      `管理后台静态资源尚未构建：${candidates.join(' 与 ')} 都不存在。` +
        '请执行 pnpm run build（或 pnpm run build:admin）后刷新页面',
    );
    return;
  }
  new Logger('AdminWeb').log(`管理后台静态资源: ${existing.join(' , ')}`);
}
