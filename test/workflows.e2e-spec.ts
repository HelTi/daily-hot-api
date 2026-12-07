import { ValidationPipe } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { getConnectionToken } from '@nestjs/mongoose';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { SchedulerRegistry } from '@nestjs/schedule';
import { Test } from '@nestjs/testing';
import { randomBytes, randomUUID } from 'node:crypto';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout } from 'node:timers/promises';
import type { Connection } from 'mongoose';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { installPathScopedCors } from '../src/admin/admin-http';
import { prepareAdminRuntime } from '../src/admin/auth/admin-credentials';
import type { AdminWorkflowPreviewItem } from '../src/admin/contracts';
import { CacheService } from '../src/cache/cache.service';
import { configValidationSchema } from '../src/config/validation.schema';
import { OfficialReadConnector } from '../src/workflows/connectors/official-read.connector';
import { WorkflowSearchConnector } from '../src/workflows/connectors/search.connector';
import { AiWorkflowClient } from '../src/workflows/execution/ai-workflow.client';

const mongoUri = process.env.WORKFLOWS_TEST_MONGO_URI;
const runWithMongo = mongoUri ? describe : describe.skip;
const origin = 'http://127.0.0.1:6689';
const credential = {
  username: 'wf-fixture-admin',
  password: 'wf-fixture-password',
};

const WAIT_TIMEOUT_MS = 10_000;
const WAIT_INTERVAL_MS = 50;

async function waitUntil(
  condition: () => boolean | Promise<boolean>,
  label: string,
): Promise<void> {
  const deadline = Date.now() + WAIT_TIMEOUT_MS;
  while (Date.now() < deadline) {
    if (await condition()) return;
    await setTimeout(WAIT_INTERVAL_MS);
  }
  throw new Error(`Timed out waiting for ${label}`);
}

function isolatedMongoUri(uri: string): string {
  const url = new URL(uri);
  url.pathname = '/workflows_e2e_' + randomBytes(6).toString('hex');
  return url.href;
}

runWithMongo('自定义简报工作流模块 (e2e)', () => {
  describe('当 WORKFLOWS_ENABLED=false 时完全关闭', () => {
    let app: NestExpressApplication;
    let connection: Connection;
    let credentialsDir: string;

    beforeAll(async () => {
      credentialsDir = await mkdtemp(join(tmpdir(), 'dha-wf-off-'));
      const envFile = join(credentialsDir, '.env');
      await writeFile(
        envFile,
        `ADMIN_USERNAME=${credential.username}\nADMIN_PASSWORD=${credential.password}\n`,
      );
      await prepareAdminRuntime({
        envFile,
        cwd: credentialsDir,
        origin,
        sessionSecret: Buffer.alloc(32, 9).toString('base64url'),
      });

      const config = new ConfigService(
        configValidationSchema.parse({
          MONGODB_URI: mongoUri ? isolatedMongoUri(mongoUri) : '',
          ADMIN_MODE: 'manage',
          WORKFLOWS_ENABLED: false,
        }),
      );

      const fixture = await Test.createTestingModule({ imports: [AppModule] })
        .overrideProvider(ConfigService)
        .useValue(config)
        .overrideProvider(CacheService)
        .useValue({ ping: () => Promise.resolve(false) })
        .compile();

      app = fixture.createNestApplication<NestExpressApplication>();
      connection = app.get<Connection>(getConnectionToken());
      await connection.asPromise();
      app.setBaseViewsDir(join(process.cwd(), 'views'));
      app.setViewEngine('hbs');
      installPathScopedCors(app, '*');
      await app.init();
    }, 20_000);

    afterAll(async () => {
      try {
        if (connection?.name.startsWith('workflows_e2e_')) {
          await connection.dropDatabase();
        }
      } finally {
        await app?.close();
        if (credentialsDir) {
          await rm(credentialsDir, { recursive: true, force: true });
        }
      }
    });

    it('returns 404 on /feeds, /api/feeds/*, and /api/admin/workflows/*', async () => {
      const server = app.getHttpServer();
      await request(server).get('/feeds').expect(404);
      await request(server).get('/api/feeds/any-slug/v1/latest').expect(404);

      const login = await request(server)
        .post('/api/admin/auth/login')
        .set('Origin', origin)
        .send(credential)
        .expect(200);
      expect(
        (login.body as { workflowsEnabled?: boolean }).workflowsEnabled,
      ).toBeUndefined();

      const cookie = (
        login.headers['set-cookie'] as unknown as string[]
      )[0].split(';')[0];
      await request(server)
        .get('/api/admin/workflows')
        .set('Cookie', cookie)
        .expect(404);

      const home = await request(server).get('/').expect(200);
      expect(home.text).not.toContain('href="/feeds"');
    });
  });

  describe('当 WORKFLOWS_ENABLED=true 且 ADMIN_MODE=manage 时完整闭环', () => {
    let app: NestExpressApplication;
    let connection: Connection;
    let credentialsDir: string;
    let cookie: string;
    let csrfToken: string;
    let pauseNextExtraction: Promise<void> | undefined;

    beforeAll(async () => {
      credentialsDir = await mkdtemp(join(tmpdir(), 'dha-wf-on-'));
      const envFile = join(credentialsDir, '.env');
      await writeFile(
        envFile,
        `ADMIN_USERNAME=${credential.username}\nADMIN_PASSWORD=${credential.password}\n`,
      );
      await prepareAdminRuntime({
        envFile,
        cwd: credentialsDir,
        origin,
        sessionSecret: Buffer.alloc(32, 11).toString('base64url'),
      });

      const config = new ConfigService(
        configValidationSchema.parse({
          MONGODB_URI: mongoUri ? isolatedMongoUri(mongoUri) : '',
          ADMIN_MODE: 'manage',
          WORKFLOWS_ENABLED: true,
          WORKFLOWS_OFFICIAL_SOURCES: JSON.stringify({
            'tool-official': ['https://cursor.com/changelog'],
          }),
          OPENAI_API_KEY: 'fixture-openai-key',
          TAVILY_API_KEY: 'fixture-tavily-key',
        }),
      );

      const nowIso = new Date(Date.now() - 60 * 60_000).toISOString();
      const fixtureEvidence = {
        ref: 'ev-1',
        source: 'web.search',
        sourceName: 'Cursor Changelog',
        url: 'https://cursor.com/changelog/2026-12',
        canonicalUrl: 'https://cursor.com/changelog/2026-12',
        title: 'Cursor 1.5 <script>alert(1)</script>',
        excerpt: '新增多文件工作流支持与终端改进。',
        observedAt: nowIso,
        publishedAt: nowIso,
        publishedAtSource: 'meta',
      };

      const mockSearch = {
        execute: jest.fn(() =>
          Promise.resolve({
            available: true,
            items: [fixtureEvidence],
            attempts: [
              {
                query: 'AI 开发工具 官方 发布 更新',
                provider: 'tavily' as const,
                status: 'ok' as const,
                resultCount: 1,
                filteredCount: 0,
              },
            ],
            cacheHits: 0,
            filteredInvalidCount: 0,
            budgetTruncated: false,
          }),
        ),
      };

      const mockOfficialRead = {
        execute: jest.fn(() =>
          Promise.resolve({
            items: [fixtureEvidence],
            candidateCount: 1,
            truncatedCount: 0,
            checkedCount: 1,
            missingPublishedAtCount: 0,
            conflictingPublishedAtCount: 0,
            failedCount: 0,
            budgetTruncated: false,
          }),
        ),
      };

      const mockAiClient = {
        isConfigured: () => true,
        extractRows: jest.fn(
          async (req: { evidence: Array<{ ref: string }> }) => {
            if (pauseNextExtraction) {
              const pause = pauseNextExtraction;
              pauseNextExtraction = undefined;
              await pause;
            }
            const ref = req.evidence[0]?.ref ?? 'ev-1';
            return {
              rows: [
                {
                  primaryRef: ref,
                  refs: [ref],
                  fields: {
                    product: 'Cursor <script>alert(1)</script>',
                    change: '发布 1.5 版本，强化多文件协作能力。',
                  },
                },
              ],
              model: 'fixture-model',
              promptTokens: 120,
              completionTokens: 60,
            };
          },
        ),
      };

      const fixture = await Test.createTestingModule({ imports: [AppModule] })
        .overrideProvider(ConfigService)
        .useValue(config)
        .overrideProvider(CacheService)
        .useValue({ ping: () => Promise.resolve(false) })
        .overrideProvider(WorkflowSearchConnector)
        .useValue(mockSearch)
        .overrideProvider(OfficialReadConnector)
        .useValue(mockOfficialRead)
        .overrideProvider(AiWorkflowClient)
        .useValue(mockAiClient)
        .compile();

      app = fixture.createNestApplication<NestExpressApplication>();
      connection = app.get<Connection>(getConnectionToken());
      await connection.asPromise();
      app.setBaseViewsDir(join(process.cwd(), 'views'));
      app.setViewEngine('hbs');
      installPathScopedCors(app, '*');
      app.useGlobalPipes(
        new ValidationPipe({
          transform: true,
          whitelist: true,
          forbidNonWhitelisted: true,
        }),
      );
      await app.init();

      // 暂停真实 cron 计时器，测试只验证人工/事件驱动执行，避免干扰。
      try {
        await app.get(SchedulerRegistry).getCronJob('workflow-dispatch').stop();
      } catch {
        // ignore
      }

      const login = await request(app.getHttpServer())
        .post('/api/admin/auth/login')
        .set('Origin', origin)
        .send(credential)
        .expect(200);
      expect(login.body).toMatchObject({ workflowsEnabled: true });
      cookie = (login.headers['set-cookie'] as unknown as string[])[0].split(
        ';',
      )[0];
      csrfToken = (login.body as { csrfToken: string }).csrfToken;
    }, 25_000);

    afterAll(async () => {
      try {
        if (connection?.name.startsWith('workflows_e2e_')) {
          await connection.dropDatabase();
        }
      } finally {
        await app?.close();
        if (credentialsDir) {
          await rm(credentialsDir, { recursive: true, force: true });
        }
      }
    });

    const api = () => request(app.getHttpServer());
    const adminRead = (path: string) =>
      api()
        .get('/api/admin/workflows' + path)
        .set('Cookie', cookie);
    const adminWrite = (
      method: 'post' | 'put' | 'patch' | 'delete',
      path: string,
    ) =>
      api()
        [method]('/api/admin/workflows' + path)
        .set('Cookie', cookie)
        .set('Origin', origin)
        .set('X-CSRF-Token', csrfToken);

    it('enforces CSRF, returns capabilities, validates schedule-preview, and runs full create -> preview -> publish -> public API/SSR -> withdraw -> unpublish lifecycle', async () => {
      // 1. 缺少 CSRF 令牌被拒绝
      await api()
        .post('/api/admin/workflows')
        .set('Cookie', cookie)
        .set('Origin', origin)
        .send({ slug: 'no-csrf', name: 'No CSRF' })
        .expect(403);

      // 2. 能力目录
      const caps = await adminRead('/capabilities').expect(200);
      expect(caps.body.templates.length).toBeGreaterThanOrEqual(2);
      expect(caps.body.officialPolicies).toEqual([
        {
          policy: 'tool-official',
          prefixes: ['https://cursor.com/changelog'],
        },
      ]);

      // 2.5 官网白名单策略管理：查看 / 新增 / 刷新 / 删除
      const initialSources = await adminRead('/official-sources').expect(200);
      expect(initialSources.body.items).toEqual([
        expect.objectContaining({
          policy: 'tool-official',
          origin: 'env',
          prefixes: ['https://cursor.com/changelog'],
        }),
      ]);

      const upsertedSources = await adminWrite(
        'put',
        '/official-sources/custom-e2e',
      )
        .send({
          prefixes: ['https://docs.example.org/releases/'],
          description: 'E2E 策略',
        })
        .expect(200);
      expect(
        upsertedSources.body.items.find(
          (item: { policy: string }) => item.policy === 'custom-e2e',
        ),
      ).toMatchObject({
        policy: 'custom-e2e',
        origin: 'managed',
        description: 'E2E 策略',
        prefixes: ['https://docs.example.org/releases/'],
      });

      const capsAfterUpsert = await adminRead('/capabilities').expect(200);
      expect(
        capsAfterUpsert.body.officialPolicies.map(
          (p: { policy: string }) => p.policy,
        ),
      ).toEqual(expect.arrayContaining(['tool-official', 'custom-e2e']));

      await adminWrite('delete', '/official-sources/custom-e2e').expect(200);
      const capsAfterDelete = await adminRead('/capabilities').expect(200);
      expect(capsAfterDelete.body.officialPolicies).toEqual([
        {
          policy: 'tool-official',
          prefixes: ['https://cursor.com/changelog'],
        },
      ]);

      // 3. 定时预览：拒绝分钟级，接受工作日 09:00 Asia/Shanghai
      await adminWrite('post', '/schedule-preview')
        .send({
          plan: { frequency: 'minutes', interval: 15 },
          timezone: 'Asia/Shanghai',
          window: { hours: 24, basis: 'publishedAt' },
        })
        .expect(422);

      const schedPreview = await adminWrite('post', '/schedule-preview')
        .send({
          plan: {
            frequency: 'weekly',
            daysOfWeek: [1, 2, 3, 4, 5],
            time: '09:00',
          },
          timezone: 'Asia/Shanghai',
          window: { hours: 24, basis: 'publishedAt' },
        })
        .expect(200);
      expect(schedPreview.body.slots).toHaveLength(3);
      expect(schedPreview.body.runsInNext7Days).toBe(5);

      // 4. 创建未发布草稿并彻底删除，确认 slug 被释放
      const tempDraft = await adminWrite('post', '')
        .send({
          slug: 'ai-tool-updates',
          name: '临时草稿',
          templateId: 'official-announcements',
        })
        .expect(201);
      await adminWrite(
        'delete',
        `/${tempDraft.body.id}?baseRevision=${tempDraft.body.editRevision}`,
      ).expect(204);

      // 5. 复用同一 slug 创建正式工作流
      const created = await adminWrite('post', '')
        .send({
          slug: 'ai-tool-updates',
          name: 'AI 编程工具日报',
          purpose: '追踪主流 AI 开发工具官方更新日志',
          templateId: 'official-announcements',
          timezone: 'Asia/Shanghai',
        })
        .expect(201);
      const wfId: string = created.body.id;
      const draftHash: string = created.body.draftHash;

      // 5b. 内联请求体校验：非法 dailyLimits 必须在写库前被拒绝，且列表仍可读
      await adminWrite('patch', `/${wfId}/settings`)
        .send({ baseRevision: created.body.editRevision, dailyLimits: null })
        .expect(400);
      await adminRead('').expect(200);

      // 6. 触发实时试跑并轮询到完成
      let releaseExtraction: () => void = () => undefined;
      pauseNextExtraction = new Promise<void>((resolve) => {
        releaseExtraction = resolve;
      });
      let previewId: string;
      try {
        const previewAccepted = await adminWrite('post', `/${wfId}/previews`)
          .set('Idempotency-Key', randomUUID())
          .send({ draftHash, inputMode: 'live' })
          .expect(202);
        previewId = previewAccepted.body.previewId;
        const previewPath = `/${wfId}/previews/${previewId}`;
        await waitUntil(async () => {
          const response = await adminRead(previewPath).expect(200);
          const body = response.body as AdminWorkflowPreviewItem;
          return Boolean(
            body.nodeSteps?.some(
              (step) => step.kind === 'ai.extract' && step.status === 'running',
            ),
          );
        }, 'AI node progress');

        const running = await adminRead(`${previewPath}/nodes/rows`).expect(
          200,
        );
        expect(running.body.output).toBeNull();
        expect(running.body.input.upstream).toEqual([
          expect.objectContaining({
            nodeId: 'selected',
            count: 1,
            port: 'evidence',
          }),
        ]);
        expect(JSON.parse(running.body.input.upstream[0].sample.json)).toEqual([
          expect.objectContaining({
            ref: 'E1',
            sourceName: 'Cursor Changelog',
          }),
        ]);
        await api()
          .get(`/api/admin/workflows${previewPath}/nodes/rows`)
          .expect(401);
      } finally {
        releaseExtraction();
        pauseNextExtraction = undefined;
      }

      let previewDetail: {
        state: string;
        readerPreview: unknown;
        provenance: Record<string, string[]> | null;
        nodeSteps?: Array<{ nodeId: string; outputCount: number }>;
        payload?: unknown;
      } = { state: 'queued', readerPreview: null, provenance: null };
      await waitUntil(async () => {
        const res = await adminRead(`/${wfId}/previews/${previewId}`).expect(
          200,
        );
        previewDetail = res.body;
        return (
          previewDetail.state === 'success' || previewDetail.state === 'failed'
        );
      }, 'preview completion');
      expect({
        state: previewDetail.state,
        errorCode: (previewDetail as Record<string, unknown>).errorCode,
        errorMessage: (previewDetail as Record<string, unknown>).errorMessage,
      }).toEqual({
        state: 'success',
        errorCode: null,
        errorMessage: null,
      });
      expect(previewDetail.readerPreview).not.toBeNull();
      expect(previewDetail.provenance).not.toBeNull();
      expect(previewDetail.nodeSteps?.map((step) => step.nodeId)).toEqual([
        'search',
        'official',
        'selected',
        'rows',
        'final',
        '__output__',
      ]);
      expect(previewDetail).not.toHaveProperty('nodeTrace');
      const projected = await adminRead(
        `/${wfId}/previews/${previewId}/nodes/__output__`,
      ).expect(200);
      expect(JSON.parse(projected.body.output.json)).toEqual(
        previewDetail.payload,
      );

      // 7. 发布 v1 不可变版本（先验证非法主版本号被拒绝）
      const badMajor = await adminWrite('post', `/${wfId}/publish`)
        .send({
          baseRevision: created.body.editRevision,
          draftHash,
          contractMajor: 0,
        })
        .expect(422);
      expect(badMajor.body.code).toBe('workflow_invalid_contract_major');

      const publishedVer = await adminWrite('post', `/${wfId}/publish`)
        .send({
          baseRevision: created.body.editRevision,
          draftHash,
          contractMajor: 1,
        })
        .expect(200);
      const releaseId: string = publishedVer.body.releaseId;
      const editRevAfterPublish: number = publishedVer.body.editRevision;

      // 8. 验证试跑 ID 不能当作公开首期使用
      await adminWrite('patch', `/${wfId}/visibility`)
        .send({
          baseRevision: editRevAfterPublish,
          visible: true,
          releaseId,
          issueId: previewId,
          deliveryMode: 'reader_and_api',
        })
        .expect(422);

      // 9. 触发正式出刊并等待执行完成
      const runAccepted = await adminWrite('post', `/${wfId}/runs`)
        .set('Idempotency-Key', randomUUID())
        .send({ releaseId })
        .expect(202);
      const runId: string = runAccepted.body.runId;

      let runDetail: { state: string; outcome: string | null } = {
        state: 'queued',
        outcome: null,
      };
      await waitUntil(async () => {
        const res = await adminRead(`/${wfId}/runs/${runId}`).expect(200);
        runDetail = res.body;
        return runDetail.state === 'success' || runDetail.state === 'failed';
      }, 'formal run completion');
      expect(runDetail.state).toBe('success');
      expect(runDetail.outcome).toBe('edition');

      // 10. 公开栏目（首期审核发布）
      const madeVisible = await adminWrite('patch', `/${wfId}/visibility`)
        .send({
          baseRevision: editRevAfterPublish,
          visible: true,
          releaseId,
          issueId: runId,
          deliveryMode: 'reader_and_api',
        })
        .expect(200);
      expect(madeVisible.body.visible).toBe(true);
      expect(madeVisible.body.activeMajor).toBe(1);

      // 10b. 曾公开栏目不可物理删除（force 参数已移除/忽略，仍返回 409）
      const deletePublished = await adminWrite(
        'delete',
        `/${wfId}?baseRevision=${madeVisible.body.editRevision}&force=true`,
      ).expect(409);
      expect(deletePublished.body.code).toBe('workflow_already_published');

      // 11. 验证公开 JSON API（schema / latest / status + Cache-Control + CORS Expose-Headers + X-Feed-*）
      const schemaRes = await api()
        .get('/api/feeds/ai-tool-updates/v1/schema')
        .expect(200);
      expect(schemaRes.headers['cache-control']).toBe('no-store');
      expect(schemaRes.headers['access-control-expose-headers']).toContain(
        'X-Feed-Issue',
      );
      expect(schemaRes.headers['access-control-expose-headers']).toContain(
        'X-Feed-Observed-Through',
      );
      expect(schemaRes.body.type).toBe('object');

      const latestRes = await api()
        .get('/api/feeds/ai-tool-updates/v1/latest')
        .expect(200);
      expect(latestRes.headers['cache-control']).toBe('no-store');
      expect(latestRes.headers['x-feed-issue']).toBe(runId);
      expect(latestRes.headers['x-feed-release']).toBe(releaseId);
      expect(latestRes.headers['x-feed-coverage']).toBe('complete');
      expect(latestRes.headers['x-feed-as-of']).toBeTruthy();
      expect(latestRes.headers['x-feed-observed-through']).toBeUndefined();
      expect(latestRes.body.updates).toHaveLength(1);
      expect(latestRes.body.updates[0].sourceUrl).toBe(
        'https://cursor.com/changelog/2026-12',
      );

      const statusRes = await api()
        .get('/api/feeds/ai-tool-updates/v1/status')
        .expect(200);
      expect(statusRes.headers['cache-control']).toBe('no-store');
      expect(statusRes.body).toMatchObject({
        slug: 'ai-tool-updates',
        major: 1,
        issueId: runId,
        contentState: 'items',
        coverage: 'complete',
      });

      // 不存在的版本号返回 404 且 no-store
      const missingVer = await api()
        .get('/api/feeds/ai-tool-updates/v99/latest')
        .expect(404);
      expect(missingVer.headers['cache-control']).toBe('no-store');

      // 12. 验证 SSR 阅读页（目录 + 详情 + 固定期次 + XSS 转义）
      const dirPage = await api().get('/feeds').expect(200);
      expect(dirPage.headers['cache-control']).toBe('no-store');
      expect(dirPage.text).toContain('AI 编程工具日报');
      expect(dirPage.text).toContain('/feeds/ai-tool-updates');

      const detailPage = await api().get('/feeds/ai-tool-updates').expect(200);
      expect(detailPage.headers['cache-control']).toBe('no-store');
      expect(detailPage.text).toContain('上海时间');
      expect(detailPage.text).toContain('og:title');
      expect(detailPage.text).toContain('https://cursor.com/changelog/2026-12');
      // 严禁未转义脚本标签
      expect(detailPage.text).not.toContain('<script>alert(1)</script>');
      expect(detailPage.text).toContain(
        '&lt;script&gt;alert(1)&lt;/script&gt;',
      );

      const fixedPage = await api()
        .get(`/feeds/ai-tool-updates?issue=${encodeURIComponent(runId)}`)
        .expect(200);
      expect(fixedPage.text).toContain('固定历史期次');

      // 13. 撤回期次：固定链接 404（不泄漏内部原因），latest 204，status contentState=none
      await adminWrite('post', `/${wfId}/runs/${runId}/withdraw`)
        .send({ reason: 'INTERNAL_SECRET_REASON_DO_NOT_LEAK' })
        .expect(200);

      const withdrawnFixed = await api()
        .get(`/feeds/ai-tool-updates?issue=${encodeURIComponent(runId)}`)
        .expect(404);
      expect(withdrawnFixed.headers['cache-control']).toBe('no-store');
      expect(withdrawnFixed.text).not.toContain(
        'INTERNAL_SECRET_REASON_DO_NOT_LEAK',
      );

      const latestEmpty = await api()
        .get('/api/feeds/ai-tool-updates/v1/latest')
        .expect(204);
      expect(latestEmpty.headers['cache-control']).toBe('no-store');

      const statusAfterWithdraw = await api()
        .get('/api/feeds/ai-tool-updates/v1/status')
        .expect(200);
      expect(statusAfterWithdraw.body.contentState).toBe('none');
      // 撤回的期次不再算作“本档已检查”：checkOutcome 必须清空
      expect(statusAfterWithdraw.body.checkOutcome).toBeNull();

      // 14. 取消公开：公开页与公开 API 立即 404
      await adminWrite('patch', `/${wfId}/visibility`)
        .send({
          baseRevision: madeVisible.body.editRevision,
          visible: false,
        })
        .expect(200);

      const afterUnpubPage = await api()
        .get('/feeds/ai-tool-updates')
        .expect(404);
      expect(afterUnpubPage.headers['cache-control']).toBe('no-store');
      const afterUnpubApi = await api()
        .get('/api/feeds/ai-tool-updates/v1/latest')
        .expect(404);
      expect(afterUnpubApi.headers['cache-control']).toBe('no-store');

      // 15. 归档后停止受理新的试跑与运行重试
      const afterUnpub = await adminRead(`/${wfId}`).expect(200);
      await adminWrite('patch', `/${wfId}/lifecycle`)
        .send({ baseRevision: afterUnpub.body.editRevision, action: 'archive' })
        .expect(200);
      const archivedPreview = await adminWrite('post', `/${wfId}/previews`)
        .set('Idempotency-Key', randomUUID())
        .send({ draftHash, inputMode: 'live' })
        .expect(409);
      expect(archivedPreview.body.code).toBe('workflow_archived');
      const archivedRetry = await adminWrite(
        'post',
        `/${wfId}/runs/${runId}/retry`,
      )
        .set('Idempotency-Key', randomUUID())
        .send({ expectedAttempt: 1 })
        .expect(409);
      expect(archivedRetry.body.code).toBe('workflow_archived');
    }, 30_000);

    it('supports legacy workflows without migration, pending canvas drafts, 409 guards, and immutable preview snapshots across mid-flight canvas edits', async () => {
      // 1. 能力目录包含画布特性开关与节点/布局容量约束
      const capsRes = await adminRead('/capabilities').expect(200);
      expect(capsRes.body.editorFeatures).toEqual({ canvas: true });
      expect(capsRes.body.graphLimits).toMatchObject({
        maxNodes: 16,
        maxAiExtractNodes: 1,
        outputNodeId: '__output__',
      });

      // 2. 创建正式模板栏目并抹除 editor* 字段，模拟未迁移存量旧栏目
      const created = await adminWrite('post', '')
        .send({
          slug: 'canvas-phase1-e2e',
          name: '画布闭环验证栏目',
          templateId: 'official-announcements',
          timezone: 'Asia/Shanghai',
        })
        .expect(201);
      const wfId: string = created.body.id;

      await connection.collection<{ _id: string }>('workflows').updateOne(
        { _id: wfId },
        {
          $unset: {
            editorDraft: '',
            editorRevision: '',
            editorBaseDraftHash: '',
            editorLayout: '',
            layoutRevision: '',
            layoutUpdatedAt: '',
          },
        },
      );

      const legacyRead = await adminRead(`/${wfId}`).expect(200);
      expect(legacyRead.body.editorDraft).toBeNull();
      expect(legacyRead.body.editorRevision).toBe(0);
      expect(legacyRead.body.editorLayout).toBeNull();
      expect(legacyRead.body.layoutRevision).toBe(0);
      expect(legacyRead.body.editorStatus).toBe('ready');

      const originalDraft = legacyRead.body.draftSpec;
      const originalHash: string = legacyRead.body.draftHash;
      const baseEditRev: number = legacyRead.body.editRevision;

      // 3. 保存未连完的画布半成品草稿（output.rows: null）+ 初始布局（旧记录首次 CAS 写 0/null）
      const pendingDraft = {
        ...originalDraft,
        output: {
          ...originalDraft.output,
          rows: null,
        },
      };
      const initialLayout = {
        formatVersion: 1,
        nodes: {
          search: { x: 80, y: 120 },
          __output__: { x: 840, y: 120 },
        },
      };
      const savedPending = await adminWrite('patch', `/${wfId}/editor-draft`)
        .send({
          baseRevision: baseEditRev,
          baseEditorRevision: 0,
          draft: pendingDraft,
          layout: {
            baseLayoutRevision: 0,
            value: initialLayout,
          },
        })
        .expect(200);

      expect(savedPending.body.valid).toBe(false);
      expect(savedPending.body.issues.length).toBeGreaterThan(0);
      expect(savedPending.body.workflow.editorStatus).toBe('pending');
      expect(savedPending.body.workflow.editorDraft).not.toBeNull();
      expect(savedPending.body.workflow.editRevision).toBe(baseEditRev);
      expect(savedPending.body.workflow.editorRevision).toBe(1);
      expect(savedPending.body.workflow.layoutRevision).toBe(1);
      const updatedAtBeforeLayout: string =
        savedPending.body.workflow.updatedAt;

      // 4. 待修复草稿期间拦截旧 draft 保存、试跑与发布（409 workflow_editor_draft_pending）
      const draftConflict = await adminWrite('patch', `/${wfId}/draft`)
        .send({ baseRevision: baseEditRev, spec: originalDraft })
        .expect(409);
      expect(draftConflict.body.code).toBe('workflow_editor_draft_pending');

      const previewConflict = await adminWrite('post', `/${wfId}/previews`)
        .set('Idempotency-Key', randomUUID())
        .send({ draftHash: originalHash, inputMode: 'live' })
        .expect(409);
      expect(previewConflict.body.code).toBe('workflow_editor_draft_pending');

      const publishConflict = await adminWrite('post', `/${wfId}/publish`)
        .send({
          baseRevision: baseEditRev,
          draftHash: originalHash,
          contractMajor: 1,
        })
        .expect(409);
      expect(publishConflict.body.code).toBe('workflow_editor_draft_pending');

      // 5. 单独更新画布布局只递增 layoutRevision，不改变业务 updatedAt
      const movedLayout = {
        formatVersion: 1,
        nodes: {
          search: { x: 160, y: 180, displayName: '搜索线索' },
          __output__: { x: 920, y: 180 },
        },
      };
      const layoutSaved = await adminWrite('patch', `/${wfId}/editor-layout`)
        .send({
          baseEditorRevision: 1,
          baseLayoutRevision: 1,
          layout: movedLayout,
        })
        .expect(200);
      expect(layoutSaved.body.layoutRevision).toBe(2);

      const afterLayoutDetail = await adminRead(`/${wfId}`).expect(200);
      expect(afterLayoutDetail.body.updatedAt).toBe(updatedAtBeforeLayout);
      expect(afterLayoutDetail.body.layoutRevision).toBe(2);

      // 6. 补齐输出连线修复草稿，自动清空 editorDraft 并解锁试跑/发布
      const repairedSave = await adminWrite('patch', `/${wfId}/editor-draft`)
        .send({
          baseRevision: baseEditRev,
          baseEditorRevision: 1,
          draft: {
            ...pendingDraft,
            output: {
              ...pendingDraft.output,
              rows: 'final',
            },
          },
        })
        .expect(200);
      expect(repairedSave.body.valid).toBe(true);
      expect(repairedSave.body.workflow.editorDraft).toBeNull();
      expect(repairedSave.body.workflow.editorStatus).toBe('ready');

      const draftHashA: string = repairedSave.body.workflow.draftHash;
      const editRevAfterRepair: number =
        repairedSave.body.workflow.editRevision;
      const editorRevAfterRepair: number =
        repairedSave.body.workflow.editorRevision;

      // 发布定义 A 为执行版本 A
      const publishedA = await adminWrite('post', `/${wfId}/publish`)
        .send({
          baseRevision: editRevAfterRepair,
          draftHash: draftHashA,
          contractMajor: 1,
        })
        .expect(200);
      const releaseIdA: string = publishedA.body.releaseId;
      const editRevAfterPubA: number = publishedA.body.editRevision;

      // 7. 入队基于定义 A 的试跑后，立即改画布为定义 B；断言试跑与晋升首期仍使用原快照 A
      const queuedPreview = await adminWrite('post', `/${wfId}/previews`)
        .set('Idempotency-Key', randomUUID())
        .send({ draftHash: draftHashA, inputMode: 'live' })
        .expect(202);
      const previewId: string = queuedPreview.body.previewId;

      const updatedToB = await adminWrite('patch', `/${wfId}/editor-draft`)
        .send({
          baseRevision: editRevAfterPubA,
          baseEditorRevision: editorRevAfterRepair,
          draft: {
            ...repairedSave.body.normalizedSpec,
            window: { hours: 12, basis: 'publishedAt' },
          },
        })
        .expect(200);
      expect(updatedToB.body.valid).toBe(true);
      const draftHashB: string = updatedToB.body.workflow.draftHash;
      expect(draftHashB).not.toBe(draftHashA);

      let finishedPreview: {
        state: string;
        draftHash: string;
        windowStart: string | null;
        asOf: string | null;
      } = {
        state: 'queued',
        draftHash: '',
        windowStart: null,
        asOf: null,
      };
      await waitUntil(async () => {
        const res = await adminRead(`/${wfId}/previews/${previewId}`).expect(
          200,
        );
        finishedPreview = res.body;
        return (
          finishedPreview.state === 'success' ||
          finishedPreview.state === 'failed'
        );
      }, 'canvas immutable preview completion');

      expect(finishedPreview.state).toBe('success');
      expect(finishedPreview.draftHash).toBe(draftHashA);
      expect(finishedPreview.windowStart).toBeTruthy();
      expect(finishedPreview.asOf).toBeTruthy();

      // 8. 从该试跑免配额晋升首期，断言使用原快照固化的 windowStart / asOf
      const promotedRun = await adminWrite('post', `/${wfId}/runs`)
        .set('Idempotency-Key', randomUUID())
        .send({ releaseId: releaseIdA, fromPreviewId: previewId })
        .expect(202);
      const promotedRunId: string = promotedRun.body.runId;

      let runResult: {
        state: string;
        outcome: string | null;
        windowStart: string;
        asOf: string;
      } = {
        state: 'queued',
        outcome: null,
        windowStart: '',
        asOf: '',
      };
      await waitUntil(async () => {
        const res = await adminRead(`/${wfId}/runs/${promotedRunId}`).expect(
          200,
        );
        runResult = res.body;
        return runResult.state === 'success' || runResult.state === 'failed';
      }, 'promoted formal run completion');

      expect(runResult.state).toBe('success');
      expect(runResult.outcome).toBe('edition');
      expect(runResult.windowStart).toBe(finishedPreview.windowStart);
      expect(runResult.asOf).toBe(finishedPreview.asOf);
    }, 30_000);
  });
});
