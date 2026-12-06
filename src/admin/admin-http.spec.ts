import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import type { NestExpressApplication } from '@nestjs/platform-express';
import {
  adminWebMountCandidates,
  installPathScopedCors,
  pickExistingAdminWebDirs,
} from './admin-http';

describe('admin web asset resolution', () => {
  let workspace: string;

  beforeEach(() => {
    workspace = mkdtempSync(join(tmpdir(), 'dha-admin-web-'));
  });

  afterEach(() => {
    rmSync(workspace, { recursive: true, force: true });
  });

  const makeBuiltDir = (dir: string): string => {
    mkdirSync(dir, { recursive: true });
    writeFileSync(
      join(dir, 'index.html'),
      '<!doctype html><main id="root"></main>',
    );
    return dir;
  };

  it('keeps the packaged directory ahead of the workspace build output', () => {
    const candidates = adminWebMountCandidates();

    // 第一个候选是相对本文件定位的发布形态目录（编译后即 dist/admin-web）：
    // npm 包与镜像只带这一份，必须优先。
    expect(candidates[0]).toBe(join(__dirname, '..', 'admin-web'));
    // 第二个是仓库内 apps/admin-web/dist：pnpm dev 会清空 dist，需要它兜底。
    expect(candidates[1]).toBe(
      join(__dirname, '..', '..', 'apps', 'admin-web', 'dist'),
    );
    // 去重：同一目录不能挂两遍。
    expect(new Set(candidates).size).toBe(candidates.length);
  });

  it('falls back to the workspace build output when dist/admin-web was wiped', () => {
    const packaged = join(workspace, 'dist', 'admin-web');
    const workspaceBuild = makeBuiltDir(
      join(workspace, 'apps', 'admin-web', 'dist'),
    );

    // 模拟 pnpm dev：nest 的 deleteOutDir 清空了 dist/admin-web。
    expect(pickExistingAdminWebDirs([packaged, workspaceBuild])).toEqual([
      workspaceBuild,
    ]);
  });

  it('prefers the packaged directory when both exist and ignores dirs without index.html', () => {
    const packaged = makeBuiltDir(join(workspace, 'dist', 'admin-web'));
    const workspaceBuild = makeBuiltDir(
      join(workspace, 'apps', 'admin-web', 'dist'),
    );
    const empty = join(workspace, 'empty');

    expect(pickExistingAdminWebDirs([packaged, empty, workspaceBuild])).toEqual(
      [packaged, workspaceBuild],
    );
  });
});

describe('installPathScopedCors', () => {
  type Middleware = (
    req: { path: string; method: string; headers: Record<string, string> },
    res: {
      setHeader: (name: string, value: string) => void;
      status: (code: number) => { end: () => void };
    },
    next: () => void,
  ) => void;

  function buildMiddleware(allowedDomain = '*'): Middleware {
    let captured: Middleware | undefined;
    const fakeApp = {
      use: (fn: Middleware) => {
        captured = fn;
      },
    } as unknown as NestExpressApplication;
    installPathScopedCors(fakeApp, allowedDomain);
    if (!captured) throw new Error('Middleware was not registered');
    return captured;
  }

  function invoke(middleware: Middleware, path: string, method = 'GET') {
    const headers: Record<string, string> = {};
    let statusCode: number | undefined;
    let nextCalled = false;
    middleware(
      { path, method, headers: {} },
      {
        setHeader: (name, value) => {
          headers[name] = value;
        },
        status: (code) => {
          statusCode = code;
          return { end: () => undefined };
        },
      },
      () => {
        nextCalled = true;
      },
    );
    return { headers, statusCode, nextCalled };
  }

  it('exposes X-Feed-* metadata headers on /api/feeds/* routes', () => {
    const mw = buildMiddleware('https://reader.example.com');
    const res = invoke(mw, '/api/feeds/ai-tool-updates/v1/latest');
    expect(res.nextCalled).toBe(true);
    expect(res.headers['Access-Control-Allow-Origin']).toBe(
      'https://reader.example.com',
    );
    expect(res.headers['Access-Control-Expose-Headers']).toBe(
      'X-Feed-Issue, X-Feed-As-Of, X-Feed-Release, X-Feed-Coverage, X-Feed-Observed-Through',
    );
  });

  it('does not attach Expose-Headers on unrelated public APIs', () => {
    const mw = buildMiddleware('*');
    const res = invoke(mw, '/api/briefs/latest');
    expect(res.nextCalled).toBe(true);
    expect(res.headers['Access-Control-Allow-Origin']).toBe('*');
    expect(res.headers['Access-Control-Expose-Headers']).toBeUndefined();
  });

  it('treats path prefixes case-insensitively like Express routing', () => {
    const mw = buildMiddleware('*');
    // Express 路由大小写不敏感：大写路径同样会命中管理/公开路由。
    const adminRes = invoke(mw, '/API/ADMIN/workflows');
    expect(adminRes.nextCalled).toBe(true);
    expect(adminRes.headers['Access-Control-Allow-Origin']).toBeUndefined();

    const feedsRes = invoke(mw, '/API/FEEDS/ai-tool-updates/v1/latest');
    expect(feedsRes.nextCalled).toBe(true);
    expect(feedsRes.headers['Access-Control-Expose-Headers']).toBe(
      'X-Feed-Issue, X-Feed-As-Of, X-Feed-Release, X-Feed-Coverage, X-Feed-Observed-Through',
    );
  });

  it('omits all CORS headers on /api/admin/* routes', () => {
    const mw = buildMiddleware('*');
    const getRes = invoke(mw, '/api/admin/workflows');
    expect(getRes.nextCalled).toBe(true);
    expect(getRes.headers['Access-Control-Allow-Origin']).toBeUndefined();
    expect(getRes.headers['Access-Control-Expose-Headers']).toBeUndefined();

    const optRes = invoke(mw, '/api/admin/workflows', 'OPTIONS');
    expect(optRes.nextCalled).toBe(false);
    expect(optRes.statusCode).toBe(204);
    expect(optRes.headers['Access-Control-Allow-Origin']).toBeUndefined();
  });
});
