import * as fs from 'fs';
import * as path from 'path';

const ROOT_DIR = path.resolve(__dirname, '..');

function resolveFromRoot(...segments: string[]): string {
  return path.join(ROOT_DIR, ...segments);
}

function readText(...segments: string[]): string {
  return fs.readFileSync(resolveFromRoot(...segments), 'utf8');
}

function readJson<T = Record<string, unknown>>(...segments: string[]): T {
  return JSON.parse(readText(...segments)) as T;
}

function stripComments(source: string): string {
  return source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
}

function walkFiles(
  dir: string,
  predicate: (relPath: string) => boolean,
): string[] {
  const results: string[] = [];
  if (!fs.existsSync(dir)) return results;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...walkFiles(fullPath, predicate));
      continue;
    }
    const relPath = path.relative(ROOT_DIR, fullPath).split(path.sep).join('/');
    if (predicate(relPath)) {
      results.push(relPath);
    }
  }
  return results.sort();
}

function findNestedAgentsFiles(): string[] {
  const candidates: string[] = [];
  for (const parent of ['src', 'apps']) {
    const parentDir = resolveFromRoot(parent);
    if (!fs.existsSync(parentDir)) continue;
    for (const entry of fs.readdirSync(parentDir, { withFileTypes: true })) {
      if (!entry.isDirectory()) continue;
      const rel = `${parent}/${entry.name}/AGENTS.md`;
      if (fs.existsSync(resolveFromRoot(rel))) {
        candidates.push(rel);
      }
    }
  }
  if (fs.existsSync(resolveFromRoot('skills/AGENTS.md'))) {
    candidates.push('skills/AGENTS.md');
  }
  return candidates.sort();
}

describe('architecture guardrails', () => {
  describe('configuration single source of truth', () => {
    it('keeps validation.schema.ts, .env.example, and environment-variables.md in sync', () => {
      const schemaSrc = readText('src/config/validation.schema.ts');
      const envExample = readText('.env.example');
      const envDocs = readText('docs/reference/environment-variables.md');

      const schemaKeys = [
        ...schemaSrc.matchAll(/^\s+([A-Z][A-Z0-9_]+):\s/gm),
      ].map((m) => m[1]);
      const envExampleKeys = new Set(
        [...envExample.matchAll(/^#?\s*([A-Z][A-Z0-9_]+)=/gm)].map((m) => m[1]),
      );

      expect(schemaKeys.length).toBeGreaterThan(0);

      const missingInExample = schemaKeys.filter(
        (key) => !envExampleKeys.has(key),
      );
      expect(missingInExample).toEqual(
        missingInExample.length === 0
          ? []
          : (() => {
              throw new Error(
                `以下环境变量已写入 src/config/validation.schema.ts，但缺少 .env.example 示例：${missingInExample.join(', ')}。请同步更新 .env.example。`,
              );
            })(),
      );

      const missingInDocs = schemaKeys.filter((key) => !envDocs.includes(key));
      expect(missingInDocs).toEqual(
        missingInDocs.length === 0
          ? []
          : (() => {
              throw new Error(
                `以下环境变量缺少文档说明：${missingInDocs.join(', ')}。请同步更新 docs/reference/environment-variables.md。`,
              );
            })(),
      );
    });

    it('forbids direct ConfigService imports in daily-brief and news-brief business files', () => {
      const targets = [
        ...walkFiles(
          resolveFromRoot('src/daily-brief'),
          (rel) =>
            rel.endsWith('.ts') &&
            !rel.endsWith('.spec.ts') &&
            rel !== 'src/daily-brief/daily-brief.config.ts',
        ),
        ...walkFiles(
          resolveFromRoot('src/news-brief'),
          (rel) =>
            rel.endsWith('.ts') &&
            !rel.endsWith('.spec.ts') &&
            rel !== 'src/news-brief/news-brief.config.ts',
        ),
      ];

      const violations = targets.filter((rel) =>
        /import\s+[^;]*?\bConfigService\b[^;]*?from\s+['"]@nestjs\/config['"]/.test(
          stripComments(readText(rel)),
        ),
      );

      if (violations.length > 0) {
        throw new Error(
          `禁止在业务代码中直接导入 ConfigService（${violations.join(', ')}）。请改用 DailyBriefConfigService 或 NewsBriefConfigService。`,
        );
      }
      expect(violations).toEqual([]);
    });
  });

  describe('dependency and packaging pins', () => {
    it('keeps cron exact-pinned to @nestjs/schedule and @nestjs-modules/ioredis pinned to 2.0.2', () => {
      const rootPkg = readJson<{
        name: string;
        bin?: Record<string, string>;
        files?: string[];
        publishConfig?: { access?: string };
        dependencies: Record<string, string>;
      }>('package.json');
      const schedulePkg = readJson<{
        dependencies: Record<string, string>;
      }>('node_modules/@nestjs/schedule/package.json');

      const rootCron = rootPkg.dependencies.cron;
      const scheduleCron = schedulePkg.dependencies.cron;
      if (!rootCron || /^[~^]/.test(rootCron) || rootCron !== scheduleCron) {
        throw new Error(
          `package.json 的 cron（${rootCron}）必须无范围前缀且与 @nestjs/schedule 的 cron（${scheduleCron}）完全一致，否则会装入两份 CronJob 类型导致 TS2345。`,
        );
      }

      const ioredisModule = rootPkg.dependencies['@nestjs-modules/ioredis'];
      if (ioredisModule !== '2.0.2') {
        throw new Error(
          `package.json 的 @nestjs-modules/ioredis 必须精确锁定为 2.0.2（当前为 ${ioredisModule}），2.3.x 会引入 ESM-only @nestjs/terminus 导致 Jest CJS 失败。`,
        );
      }

      expect(rootPkg.name).toBe('@ttkit/daily-hot-api');
      const binTarget = rootPkg.bin?.['daily-hot-api'];
      if (!binTarget || !fs.existsSync(resolveFromRoot(binTarget))) {
        throw new Error(
          `package.json 的 bin['daily-hot-api']（${binTarget ?? '缺失'}）指向的文件不存在。`,
        );
      }

      const requiredFiles = ['bin/', 'dist/', 'views/', '.env.example'];
      const missingFiles = requiredFiles.filter(
        (entry) => !(rootPkg.files ?? []).includes(entry),
      );
      if (missingFiles.length > 0) {
        throw new Error(
          `package.json 的 files 白名单缺少必需项：${missingFiles.join(', ')}（缺 views/ 会导致全局安装后首页渲染失败）。`,
        );
      }

      expect(rootPkg.publishConfig?.access).toBe('public');
    });

    it('forbids react-router in apps/admin-web/package.json', () => {
      const webPkg = readJson<{
        dependencies?: Record<string, string>;
        devDependencies?: Record<string, string>;
      }>('apps/admin-web/package.json');
      const allDeps = {
        ...(webPkg.dependencies ?? {}),
        ...(webPkg.devDependencies ?? {}),
      };
      const forbidden = ['react-router', 'react-router-dom'].filter(
        (dep) => dep in allDeps,
      );
      if (forbidden.length > 0) {
        throw new Error(
          `apps/admin-web 使用自写 hash 路由（apps/admin-web/src/router.tsx），禁止引入：${forbidden.join(', ')}。`,
        );
      }
      expect(forbidden).toEqual([]);
    });
  });

  describe('module boundaries', () => {
    it('allows only one ScheduleModule.forRoot() call in src/scheduler/scheduler.module.ts', () => {
      const files = walkFiles(
        resolveFromRoot('src'),
        (rel) => rel.endsWith('.ts') && !rel.endsWith('.spec.ts'),
      );
      const hits: string[] = [];
      for (const rel of files) {
        const content = stripComments(readText(rel));
        const matches = content.match(/ScheduleModule\.forRoot\(/g);
        if (matches) {
          for (let i = 0; i < matches.length; i++) {
            hits.push(rel);
          }
        }
      }
      if (
        hits.length !== 1 ||
        hits[0] !== 'src/scheduler/scheduler.module.ts'
      ) {
        throw new Error(
          `ScheduleModule.forRoot() 必须且只能出现在 src/scheduler/scheduler.module.ts 一次，当前命中：${hits.join(', ')}。`,
        );
      }
      expect(hits).toEqual(['src/scheduler/scheduler.module.ts']);
    });

    it('keeps monitor-events free of runtime parent-directory imports', () => {
      const files = walkFiles(
        resolveFromRoot('src/monitor-events'),
        (rel) => rel.endsWith('.ts') && !rel.endsWith('.spec.ts'),
      );
      const violations: string[] = [];
      for (const rel of files) {
        const content = stripComments(readText(rel));
        for (const match of content.matchAll(
          /^import\s+([^;]*?)\s+from\s+['"](\.\.\/[^'"]+)['"];?/gm,
        )) {
          if (!/^type\b/.test(match[1].trim())) {
            violations.push(`${rel} -> ${match[2]}`);
          }
        }
      }
      if (violations.length > 0) {
        throw new Error(
          `src/monitor-events 必须保持零外部业务依赖，只允许 import type 引用 ../ 模块。违规导入：${violations.join(', ')}。`,
        );
      }
      expect(violations).toEqual([]);
    });

    it('keeps src/admin/contracts.ts free of runtime imports', () => {
      const content = stripComments(readText('src/admin/contracts.ts'));
      const violations: string[] = [];
      for (const match of content.matchAll(
        /^import\s+([^;]*?)\s+from\s+['"][^'"]+['"];?/gm,
      )) {
        if (!/^type\b/.test(match[1].trim())) {
          violations.push(match[0]);
        }
      }
      if (violations.length > 0) {
        throw new Error(
          `src/admin/contracts.ts 是前后端共用纯类型文件，禁止运行时 import：${violations.join(' | ')}。请改为 import type。`,
        );
      }
      expect(violations).toEqual([]);
    });

    it('prevents runtime-settings and task-schedules modules from importing business modules', () => {
      const forbiddenSegments = [
        'daily-brief',
        'news-brief',
        'workflows',
        'monitors',
        'custom-tasks',
        'admin',
        'host-lists',
        'x-posts',
        'cache',
        'http',
      ];
      const modules = [
        'src/runtime-settings/runtime-settings.module.ts',
        'src/task-schedules/task-schedules.module.ts',
      ];
      const violations: string[] = [];
      for (const rel of modules) {
        const content = readText(rel);
        for (const match of content.matchAll(/from\s+['"]([^'"]+)['"]/g)) {
          const spec = match[1];
          if (
            forbiddenSegments.some(
              (seg) => spec.includes(`/${seg}/`) || spec.endsWith(`/${seg}`),
            )
          ) {
            violations.push(`${rel} -> ${spec}`);
          }
        }
      }
      if (violations.length > 0) {
        throw new Error(
          `RuntimeSettingsModule 与 TaskSchedulesModule 只允许依赖 DatabaseModule，禁止反向依赖业务模块：${violations.join(', ')}。`,
        );
      }
      expect(violations).toEqual([]);
    });

    it('requires type-only @contracts imports and forbids includeDebug=true in apps/admin-web/src', () => {
      const files = walkFiles(resolveFromRoot('apps/admin-web/src'), (rel) =>
        /\.(ts|tsx)$/.test(rel),
      );
      const badImports: string[] = [];
      const debugHits: string[] = [];
      for (const rel of files) {
        const content = readText(rel);
        for (const match of content.matchAll(
          /^import\s+([^;]+?)\s+from\s+['"]@contracts['"];?/gm,
        )) {
          if (!/^type\b/.test(match[1].trim())) {
            badImports.push(`${rel}: ${match[0]}`);
          }
        }
        if (/includeDebug\s*[:=]\s*['"]?true/.test(content)) {
          debugHits.push(rel);
        }
      }
      if (badImports.length > 0) {
        throw new Error(
          `apps/admin-web 只允许 import type 引用 @contracts，禁止值导入：${badImports.join(' | ')}。`,
        );
      }
      if (debugHits.length > 0) {
        throw new Error(
          `前端正常用户流禁止请求 includeDebug=true：${debugHits.join(', ')}。`,
        );
      }
      expect(badImports).toEqual([]);
      expect(debugHits).toEqual([]);
    });
  });

  describe('database schemas and MongoDB 6.0 coverage', () => {
    it('registers every schema and repository in src/database/database.module.ts', () => {
      const dbModule = readText('src/database/database.module.ts');
      const schemas = fs
        .readdirSync(resolveFromRoot('src/database/schemas'))
        .filter((f) => f.endsWith('.schema.ts'));
      const repos = fs
        .readdirSync(resolveFromRoot('src/database/repositories'))
        .filter((f) => f.endsWith('.repository.ts'));

      const missingSchemas = schemas.filter(
        (file) => !dbModule.includes(file.replace(/\.ts$/, '')),
      );
      const missingRepos = repos.filter(
        (file) => !dbModule.includes(file.replace(/\.ts$/, '')),
      );

      if (missingSchemas.length > 0 || missingRepos.length > 0) {
        throw new Error(
          `以下文件未在 src/database/database.module.ts 注册/导入：schemas=[${missingSchemas.join(', ')}]，repositories=[${missingRepos.join(', ')}]。`,
        );
      }
      expect(missingSchemas).toEqual([]);
      expect(missingRepos).toEqual([]);
    });

    it('keeps optional feature schemas with autoCreate: false and autoIndex: false', () => {
      const optionalPattern =
        /^(?:workflow(?!-official-source)|monitor-|custom-task|x-post).*\.schema\.ts$/;
      const files = fs
        .readdirSync(resolveFromRoot('src/database/schemas'))
        .filter((f) => optionalPattern.test(f));
      expect(files.length).toBeGreaterThan(0);

      const violations: string[] = [];
      for (const file of files) {
        const content = readText('src/database/schemas', file);
        const hasAutoCreateFalse = /autoCreate\s*:\s*false/.test(content);
        const hasAutoIndexFalse = /autoIndex\s*:\s*false/.test(content);
        if (!hasAutoCreateFalse || !hasAutoIndexFalse) {
          violations.push(file);
        }
      }
      if (violations.length > 0) {
        throw new Error(
          `可选特性集合 schema 必须同时声明 autoCreate: false 与 autoIndex: false（按需建索引）：${violations.join(', ')}。`,
        );
      }
      expect(violations).toEqual([]);
    });

    it('ensures every repository using .aggregate() is covered by mongo-compatibility.spec.ts', () => {
      const compatSpec = readText(
        'src/database/repositories/mongo-compatibility.spec.ts',
      );
      const repos = fs
        .readdirSync(resolveFromRoot('src/database/repositories'))
        .filter((f) => f.endsWith('.repository.ts'));

      const uncovered: string[] = [];
      for (const file of repos) {
        const content = readText('src/database/repositories', file);
        if (/\.aggregate\s*(?:<[^>]*>)?\s*\(/.test(content)) {
          const moduleName = file.replace(/\.ts$/, '');
          if (!compatSpec.includes(moduleName)) {
            uncovered.push(file);
          }
        }
      }
      if (uncovered.length > 0) {
        throw new Error(
          `以下 repository 使用了聚合管道 .aggregate()，但未在 src/database/repositories/mongo-compatibility.spec.ts 中覆盖 MongoDB 6.0 兼容性检查：${uncovered.join(', ')}。`,
        );
      }
      expect(uncovered).toEqual([]);
    });
  });

  describe('hot list sources and agent skill sync', () => {
    it('matches src/host-lists/sources with skills/daily-hot-api/references/sources.md', () => {
      const sourceDir = resolveFromRoot('src/host-lists/sources');
      const registry = new Set<string>();
      for (const file of fs.readdirSync(sourceDir)) {
        if (
          !file.endsWith('.ts') ||
          file === 'index.ts' ||
          file.endsWith('.spec.ts')
        ) {
          continue;
        }
        const text = fs.readFileSync(path.join(sourceDir, file), 'utf8');
        const match = text.match(
          /@HotSource\(\{[\s\S]*?name:\s*['"]([^'"]+)['"]/,
        );
        if (match) registry.add(match[1]);
      }

      const doc = readText('skills/daily-hot-api/references/sources.md');
      const documented = new Set(
        [...doc.matchAll(/^\|\s*`([a-z0-9-]+)`/gm)].map((m) => m[1]),
      );

      const missing = [...registry].filter((name) => !documented.has(name));
      const stale = [...documented].filter((name) => !registry.has(name));
      if (missing.length > 0 || stale.length > 0) {
        throw new Error(
          `skills/daily-hot-api/references/sources.md 与热榜源注册表不一致：缺少=[${missing.join(', ')}]，残留=[${stale.join(', ')}]。请同步更新该文档。`,
        );
      }
      expect(missing).toEqual([]);
      expect(stale).toEqual([]);
    });
  });

  describe('CLI and AGENTS.md health guardrails', () => {
    it('forbids --env-file in src/cli/help.ts', () => {
      const helpText = readText('src/cli/help.ts');
      if (helpText.includes('--env-file')) {
        throw new Error(
          'Node.js 24 会抢先解析 --env-file 并导致文件缺失时退出码 9；src/cli/help.ts 请统一使用 --config。',
        );
      }
      expect(helpText).not.toContain('--env-file');
    });

    it('keeps AGENTS.md files within size budgets and out of skills/daily-hot-api/', () => {
      if (fs.existsSync(resolveFromRoot('skills/daily-hot-api/AGENTS.md'))) {
        throw new Error(
          '严禁将维护者 AGENTS.md 放进 skills/daily-hot-api/（会被 npx skills add 分发给终端用户），请放到 skills/AGENTS.md。',
        );
      }

      const rootContent = readText('AGENTS.md');
      const rootBytes = Buffer.byteLength(rootContent, 'utf8');
      const rootLines = rootContent.split(/\r?\n/).length;
      if (rootBytes > 12288 || rootLines > 220) {
        throw new Error(
          `根 AGENTS.md 超出预算（${rootBytes} B / ${rootLines} 行，上限 12288 B / 220 行）。请精简或将模块细节下沉到嵌套 AGENTS.md。`,
        );
      }

      const nestedFiles = findNestedAgentsFiles();
      const oversized: string[] = [];
      for (const rel of nestedFiles) {
        const bytes = Buffer.byteLength(readText(rel), 'utf8');
        if (bytes > 4608) {
          oversized.push(`${rel} (${bytes} B)`);
        }
      }
      if (oversized.length > 0) {
        throw new Error(
          `以下嵌套 AGENTS.md 超出 4608 B 上限：${oversized.join(', ')}。请精简内容。`,
        );
      }
      expect(oversized).toEqual([]);
    });

    it('keeps all repo-relative paths referenced in AGENTS.md files valid', () => {
      const files = ['AGENTS.md', ...findNestedAgentsFiles()];
      const pathRe =
        /`((?:docs|src|skills|apps|views|bin|test|evals|\.github)\/[A-Za-z0-9._\-/*]+)`/g;
      const missing: string[] = [];
      for (const rel of files) {
        const content = readText(rel);
        for (const match of content.matchAll(pathRe)) {
          const ref = match[1];
          if (ref.includes('*') || ref.includes('<') || ref.includes('{')) {
            continue;
          }
          if (!fs.existsSync(resolveFromRoot(ref))) {
            missing.push(`${rel} -> ${ref}`);
          }
        }
      }
      if (missing.length > 0) {
        throw new Error(
          `AGENTS.md 中存在失效路径引用：${missing.join(', ')}。请修复路径或更新文档。`,
        );
      }
      expect(missing).toEqual([]);
    });
  });
});
