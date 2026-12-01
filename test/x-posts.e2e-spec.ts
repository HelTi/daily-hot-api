import { HttpService } from '@nestjs/axios';
import { ValidationPipe } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { getConnectionToken } from '@nestjs/mongoose';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { SchedulerRegistry } from '@nestjs/schedule';
import { Test } from '@nestjs/testing';
import { randomBytes } from 'node:crypto';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout } from 'node:timers/promises';
import type { Connection } from 'mongoose';
import { from, of } from 'rxjs';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { prepareAdminRuntime } from '../src/admin/auth/admin-credentials';
import type {
  AdminTaskSchedulePatch,
  AdminTaskSchedulePreview,
  AdminTasksResponse,
} from '../src/admin/contracts';
import { configValidationSchema } from '../src/config/validation.schema';
import { CacheService } from '../src/cache/cache.service';
import { XPostAccountRepository } from '../src/database/repositories/x-post-account.repository';
import { XPostRepository } from '../src/database/repositories/x-post.repository';
import type { XPostAccount } from '../src/database/schemas/x-post-account.schema';
import { TaskRunRepository } from '../src/database/repositories/task-run.repository';
import { TaskScheduleRepository } from '../src/database/repositories/task-schedule.repository';
import {
  XPostUsageRepository,
  xPostsUsageWindow,
} from '../src/database/repositories/x-post-usage.repository';
import { TaskRunsService } from '../src/task-runs/task-runs.service';
import { TaskSchedulesService } from '../src/task-schedules/task-schedules.service';
import { XPostsScheduler } from '../src/x-posts/x-posts.scheduler';

const mongoUri = process.env.X_POSTS_TEST_MONGO_URI;
const runWithMongo = mongoUri ? describe : describe.skip;
const origin = 'http://127.0.0.1:6689';
const credential = {
  username: 'fixture-admin',
  password: 'fixture-only-password',
};
const accountId = '42';
const baseId = 2127203455595446272n;
const tweetId = (offset: number) => (baseId + BigInt(offset)).toString();

// 扫描进度、任务收尾都在进程内异步完成；慢 CI/冷启动下留足 10 秒，
// 避免固定 1.5 秒的轮询上限造成 flaky。
const WAIT_TIMEOUT_MS = 10_000;
const WAIT_INTERVAL_MS = 50;

async function waitUntil(
  condition: () => boolean | Promise<boolean>,
  message: string,
): Promise<void> {
  const deadline = Date.now() + WAIT_TIMEOUT_MS;
  while (Date.now() < deadline) {
    if (await condition()) return;
    await setTimeout(WAIT_INTERVAL_MS);
  }
  throw new Error('Timed out waiting for ' + message);
}

function isolatedMongoUri(uri: string): string {
  const url = new URL(uri);
  url.pathname = '/x_posts_test_' + randomBytes(8).toString('hex');
  return url.href;
}

interface FixtureReply {
  status: number;
  data: unknown;
  headers: Record<string, string>;
}

function result(
  tweets: unknown[],
  nextCursor: string | null = null,
): FixtureReply {
  return {
    status: 200,
    data: { tweets, next_cursor: nextCursor },
    headers: {},
  };
}

runWithMongo('X 帖子模块 (e2e)', () => {
  let app: NestExpressApplication;
  let connection: Connection;
  let credentialsDir: string;
  let cookie: string;
  let csrfToken: string;
  let handle = 'OpenAI';
  const searchReplies: (FixtureReply | Promise<FixtureReply>)[] = [];
  const config = new ConfigService(
    configValidationSchema.parse({
      MONGODB_URI: mongoUri ? isolatedMongoUri(mongoUri) : '',
      ADMIN_MODE: 'manage',
      X_POSTS_ENABLED: true,
      SOCIALDATA_API_KEY: 'fixture-socialdata-key',
    }),
  );
  const get = jest.fn(
    (url: string, options: { params: Record<string, string> }) => {
      if (url.startsWith('https://api.socialdata.tools/twitter/user/')) {
        return of({
          status: 200,
          data: {
            id_str: accountId,
            screen_name: handle,
            name: '示例账号',
            protected: false,
          },
          headers: {},
        });
      }
      if (url === 'https://api.socialdata.tools/twitter/search') {
        expect(options.params.type).toBe('Latest');
        const reply = searchReplies.shift();
        if (reply) return from(Promise.resolve(reply));
        throw new Error('Unexpected search call');
      }
      throw new Error('Unexpected upstream address');
    },
  );

  function tweet(offset: number, extra: Record<string, unknown> = {}) {
    return {
      id_str: tweetId(offset),
      tweet_created_at: '2026-11-30T00:50:00.000Z',
      full_text: '<script>fixture</script>',
      user: { id_str: accountId, screen_name: handle },
      ...extra,
    };
  }

  beforeAll(async () => {
    credentialsDir = await mkdtemp(join(tmpdir(), 'dha-x-posts-test-'));
    const envFile = join(credentialsDir, '.env');
    await writeFile(
      envFile,
      'ADMIN_USERNAME=' +
        credential.username +
        '\nADMIN_PASSWORD=' +
        credential.password +
        '\n',
    );
    await prepareAdminRuntime({
      envFile,
      cwd: credentialsDir,
      origin,
      sessionSecret: Buffer.alloc(32, 7).toString('base64url'),
    });

    const fixture = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(ConfigService)
      .useValue(config)
      .overrideProvider(HttpService)
      .useValue({ get })
      .overrideProvider(CacheService)
      .useValue({ ping: () => Promise.resolve(false) })
      .compile();
    app = fixture.createNestApplication<NestExpressApplication>();
    connection = app.get<Connection>(getConnectionToken());
    await connection.asPromise();
    app.setBaseViewsDir(join(process.cwd(), 'views'));
    app.setViewEngine('hbs');
    app.useGlobalPipes(
      new ValidationPipe({
        transform: true,
        whitelist: true,
        forbidNonWhitelisted: true,
      }),
    );
    await app.init();
    // 用例通过 runScheduled 驱动扫描，暂停真实计时器避免抢占模拟响应。
    await app.get(SchedulerRegistry).getCronJob('x-posts-sync').stop();

    const login = await api()
      .post('/api/admin/auth/login')
      .set('Origin', origin)
      .send(credential)
      .expect(200);
    const headers = login.headers['set-cookie'] as unknown as string[];
    cookie = headers[0].split(';')[0];
    csrfToken = (login.body as { csrfToken: string }).csrfToken;
    expect(login.body).toMatchObject({ xPostsEnabled: true });
  }, 20_000);

  afterAll(async () => {
    try {
      if (connection?.name.startsWith('x_posts_test_'))
        await connection.dropDatabase();
    } finally {
      await app?.close();
      if (credentialsDir)
        await rm(credentialsDir, { recursive: true, force: true });
    }
  });

  function api() {
    return request(app.getHttpServer());
  }

  function adminRead(path: string) {
    return api()
      .get('/api/admin/x-posts' + path)
      .set('Cookie', cookie);
  }

  function adminWrite(method: 'post' | 'patch' | 'delete', path: string) {
    return api()
      [method]('/api/admin/x-posts' + path)
      .set('Cookie', cookie)
      .set('Origin', origin)
      .set('X-CSRF-Token', csrfToken);
  }

  async function trigger(id = accountId) {
    const response = await adminWrite(
      'post',
      '/accounts/' + id + '/sync',
    ).expect(202);
    return (response.body as { runId: string }).runId;
  }

  async function completed(runId: string) {
    const deadline = Date.now() + WAIT_TIMEOUT_MS;
    while (Date.now() < deadline) {
      const response = await api()
        .get('/api/admin/tasks/runs?taskKey=x-posts-sync')
        .set('Cookie', cookie)
        .expect(200);
      const body = response.body as {
        items: {
          id: string;
          status: string;
          summary?: Record<string, unknown>;
        }[];
      };
      const run = body.items.find((entry) => entry.id === runId);
      if (run && run.status !== 'running') return run;
      await setTimeout(WAIT_INTERVAL_MS);
    }
    throw new Error('Timed out waiting for X sync');
  }

  it('uses a guarded preview and resumes paid pagination from a durable checkpoint', async () => {
    await api().get('/api/admin/x-posts/accounts').expect(401);
    await api()
      .post('/api/admin/x-posts/preview')
      .set('Cookie', cookie)
      .set('Origin', origin)
      .send({ username: '@OpenAI' })
      .expect(403);
    expect(get).not.toHaveBeenCalled();

    searchReplies.push(result([tweet(9)]));
    await adminWrite('post', '/preview')
      .send({ username: 'https://x.com/OpenAI' })
      .expect(200)
      .expect(({ body }) =>
        expect(body).toMatchObject({ monitoredAccountId: null }),
      );
    await api()
      .get('/api/x-posts/accounts')
      .expect(200, { items: [], nextCursor: null });
    await adminWrite('post', '/accounts')
      .send({ username: '@OpenAI', intervalMinutes: null })
      .expect(400);
    const created = await adminWrite('post', '/accounts')
      .send({ username: '@OpenAI' })
      .expect(201);
    expect(created.body).toMatchObject({
      intervalMinutes: 30,
      enabled: true,
      visible: true,
    });
    const beforeReads = get.mock.calls.length;
    await api()
      .get('/api/x-posts/accounts/OPENAI/posts')
      .expect(200)
      .expect(({ body }) => {
        expect(body).toMatchObject({ sync: { status: 'pending' }, items: [] });
      });
    await api().get('/api/x-posts/accounts/unmonitored/posts').expect(404);
    expect(get.mock.calls).toHaveLength(beforeReads);

    searchReplies.push(
      result(
        [
          tweet(12, { in_reply_to_status_id_str: tweetId(1) }),
          tweet(11, { retweeted_status: {} }),
          tweet(10, {
            is_quote_status: true,
            quoted_status_id_str: tweetId(3),
            quoted_status: {
              id_str: tweetId(3),
              tweet_created_at: '2026-11-29T12:00:00.000Z',
              full_text: 'quoted <script>fixture</script>',
              user: {
                id_str: '99',
                screen_name: 'quotedfixture',
                name: '被引用账号',
                profile_image_url_https:
                  'https://pbs.twimg.com/profile_images/fixture_normal.jpg',
              },
              entities: {
                media: [
                  {
                    type: 'photo',
                    media_url_https:
                      'https://pbs.twimg.com/media/quoted-fixture.jpg',
                  },
                ],
              },
            },
          }),
          tweet(9),
        ],
        'initial-page-ignored',
      ),
    );
    const scheduler = app.get(XPostsScheduler);
    await scheduler.runScheduled();
    const latest = await app
      .get(TaskRunsService)
      .findLatestByTaskKeys(['x-posts-sync']);
    expect(latest.get('x-posts-sync')).toMatchObject({
      trigger: 'cron',
      status: 'success',
      summary: { received: 4, inserted: 2 },
    });
    const callsAfterSync = get.mock.calls.length;
    await scheduler.runScheduled();
    await api()
      .get('/api/admin/tasks')
      .set('Cookie', cookie)
      .expect(200)
      .expect(({ body }) => {
        expect(body).toMatchObject({
          tasks: expect.arrayContaining([
            expect.objectContaining({
              key: 'x-posts-sync',
              scheduleEnabled: true,
            }),
          ]),
        });
      });
    const manualBatch = await api()
      .post('/api/admin/tasks/x-posts-sync/run')
      .set('Cookie', cookie)
      .set('Origin', origin)
      .set('X-CSRF-Token', csrfToken)
      .expect(202);
    expect(
      await completed((manualBatch.body as { runId: string }).runId),
    ).toMatchObject({ status: 'success', summary: { accounts: 0 } });
    expect(get.mock.calls).toHaveLength(callsAfterSync);
    const accounts = app.get(XPostAccountRepository);
    expect((await accounts.findById(accountId))?.lastSeenTweetId).toBe(
      tweetId(12),
    );
    const first = await api()
      .get('/api/x-posts/accounts/openai/posts?limit=1')
      .expect(200);
    expect(first.body).toMatchObject({
      items: [
        {
          tweetId: tweetId(10),
          type: 'quote',
          quoteUrl: 'https://x.com/quotedfixture/status/' + tweetId(3),
          quote: {
            tweetId: tweetId(3),
            url: 'https://x.com/quotedfixture/status/' + tweetId(3),
            author: {
              username: 'quotedfixture',
              displayName: '被引用账号',
              avatarUrl:
                'https://pbs.twimg.com/profile_images/fixture_normal.jpg',
            },
            text: 'quoted <script>fixture</script>',
            media: [
              {
                kind: 'image',
                previewUrl: 'https://pbs.twimg.com/media/quoted-fixture.jpg',
              },
            ],
          },
        },
      ],
    });
    const firstPage = first.body as { nextCursor: string };
    await api()
      .get('/api/x-posts/accounts/openai/posts')
      .query({ limit: 1, cursor: firstPage.nextCursor })
      .expect(200)
      .expect(({ body }) =>
        expect(body).toMatchObject({ items: [{ tweetId: tweetId(9) }] }),
      );
    const html = await api().get('/x-posts?username=OpenAI').expect(200);
    expect(html.text).toContain('&lt;script&gt;fixture&lt;/script&gt;');
    expect(html.text).not.toContain('<script>fixture</script>');

    searchReplies.push(
      result([tweet(19)], 'page-2'),
      result([tweet(18)], 'page-3'),
      result([tweet(17)], 'expired'),
    );
    expect(await completed(await trigger())).toMatchObject({
      summary: { continued: 1, inserted: 3 },
    });
    expect(await accounts.findById(accountId)).toMatchObject({
      lastSeenTweetId: tweetId(12),
      pendingScan: {
        nextCursor: 'expired',
        newestId: tweetId(19),
        oldestId: tweetId(17),
      },
    });

    searchReplies.push({ status: 422, data: {}, headers: {} });
    expect(await completed(await trigger())).toMatchObject({
      summary: { continued: 1 },
    });
    expect(await accounts.findById(accountId)).toMatchObject({
      lastSeenTweetId: tweetId(12),
      pendingScan: {
        query: expect.stringContaining('max_id:' + tweetId(17)),
        nextCursor: null,
      },
    });
    searchReplies.push(result([tweet(17), tweet(16)]));
    expect(await completed(await trigger())).toMatchObject({
      summary: { success: 1, inserted: 1 },
    });
    expect(await accounts.findById(accountId)).toMatchObject({
      lastSeenTweetId: tweetId(19),
      pendingScan: null,
    });

    handle = 'OpenAIRenamed';
    await adminWrite('post', '/accounts/' + accountId + '/revalidate').expect(
      200,
    );
    await api().get('/api/x-posts/accounts/openai/posts').expect(404);
    await api().get('/api/x-posts/accounts/openairenamed/posts').expect(200);

    searchReplies.push({ status: 402, data: {}, headers: {} });
    expect(await completed(await trigger())).toMatchObject({
      status: 'failed',
      summary: { deferred: 1, stopReason: 'x_provider_balance' },
    });
    const callsWhileBlocked = get.mock.calls.length;
    await api().get('/api/x-posts/accounts/openairenamed/posts').expect(200);
    await adminWrite('post', '/preview').send({ username: handle }).expect(503);
    expect(get.mock.calls).toHaveLength(callsWhileBlocked);
    await connection
      .collection<{
        _id: string;
        blockedUntil: Date | null;
        blockCode: string | null;
      }>('x_post_usage_days')
      .updateOne(
        { _id: xPostsUsageWindow(new Date()).day },
        { $set: { blockedUntil: null, blockCode: null } },
      );

    await adminWrite('patch', '/accounts/' + accountId)
      .send({ baseRevision: 1, enabled: false })
      .expect(409);

    let completePage: (reply: FixtureReply) => void = () => undefined;
    searchReplies.push(
      new Promise<FixtureReply>((resolve) => {
        completePage = resolve;
      }),
    );
    const inFlight = await trigger();
    await waitUntil(
      () => searchReplies.length === 0,
      'the in-flight scan to block on the fixture reply',
    );
    expect(searchReplies).toHaveLength(0);
    const current = await accounts.findById(accountId);
    await adminWrite('patch', '/accounts/' + accountId)
      .send({ baseRevision: current?.revision, enabled: false, visible: false })
      .expect(200);
    completePage(result([tweet(20)]));
    expect(await completed(inFlight)).toMatchObject({
      summary: { skipped: 1, inserted: 0 },
    });
    expect((await accounts.findById(accountId))?.lastSeenTweetId).toBe(
      tweetId(19),
    );
    await api().get('/api/x-posts/accounts/openairenamed/posts').expect(404);
    await api()
      .get('/api/admin/x-posts/accounts/' + accountId + '/posts')
      .set('Cookie', cookie)
      .expect(200);
    expect(searchReplies).toHaveLength(0);
  });

  it('reads the filtered timeline and private account detail without using supplier quota', async () => {
    const before = get.mock.calls.length;
    const accounts = app.get(XPostAccountRepository);
    const posts = app.get(XPostRepository);
    const now = new Date('2026-11-30T00:50:00.000Z');
    for (const [id, visible] of [
      ['77', true],
      ['78', false],
    ] as const) {
      const username = 'fixture' + id;
      await accounts.create({
        _id: id,
        username,
        usernameKey: username,
        displayName: '测试+ ' + id,
        avatarUrl: null,
        enabled: visible,
        visible,
        intervalMinutes: 30,
        nextSyncAt: null,
        lastProfileCheckedAt: now,
        updatedBy: 'admin',
      });
    }
    const photo = {
      kind: 'image' as const,
      previewUrl: 'https://pbs.twimg.com/media/fixture.jpg',
    };
    await posts.insertNew(
      [0, 1, 2, 3].map((index) => {
        const id = tweetId(100 + index);
        const xUserId = index === 1 ? '78' : '77';
        return {
          _id: id,
          xUserId,
          publishedAt: now,
          fetchedAt: now,
          text: 'fixture+ archive',
          type: index === 2 ? 'original' : 'quote',
          url: 'https://x.com/fixture' + xUserId + '/status/' + id,
          quoteUrl: null,
          quote:
            index === 0
              ? {
                  tweetId: tweetId(200),
                  url: 'https://x.com/archived/status/' + tweetId(200),
                  author: {
                    username: 'archived',
                    displayName: '存档账号',
                    avatarUrl: null,
                  },
                  text: 'archived quote',
                  media: [],
                }
              : null,
          media: index === 3 ? [] : [photo],
        };
      }),
    );

    await api().get('/api/admin/x-posts/posts').expect(401);
    await api().get('/api/admin/x-posts/accounts/78').expect(401);
    await adminRead('/accounts')
      .query({ q: '测试+', visibility: 'hidden', state: 'paused' })
      .expect(200)
      .expect(({ body }) =>
        expect(body).toMatchObject({ total: 1, items: [{ id: '78' }] }),
      );
    await adminRead('/accounts')
      .query({ q: '@fixture7', visibility: 'public', state: 'enabled' })
      .expect(200)
      .expect(({ body }) =>
        expect(body).toMatchObject({ total: 1, items: [{ id: '77' }] }),
      );
    await adminRead('/accounts/78')
      .expect(200)
      .expect(({ body }) =>
        expect(body).toMatchObject({
          account: { id: '78', enabled: false, visible: false },
          postCount: 1,
          lastProfileCheckedAt: now.toISOString(),
        }),
      );
    await adminRead('/accounts/79').expect(404);
    await api().get('/api/x-posts/accounts/fixture78/posts').expect(404);

    const filters = { limit: 1, type: 'quote', media: 'with', q: 'fixture+' };
    const first = await adminRead('/posts').query(filters).expect(200);
    expect(first.body).toMatchObject({
      items: [{ tweetId: tweetId(101), author: { id: '78' }, quote: null }],
      nextCursor: expect.any(String),
    });
    const { nextCursor } = first.body as { nextCursor: string };
    await adminRead('/posts')
      .query({ ...filters, cursor: nextCursor })
      .expect(200)
      .expect(({ body }) =>
        expect(body).toMatchObject({
          items: [
            {
              tweetId: tweetId(100),
              author: { id: '77' },
              quote: {
                tweetId: tweetId(200),
                url: 'https://x.com/archived/status/' + tweetId(200),
                author: { username: 'archived', displayName: '存档账号' },
                text: 'archived quote',
                media: [],
              },
            },
          ],
          nextCursor: null,
        }),
      );
    await adminRead('/accounts/77/posts')
      .query(filters)
      .expect(200)
      .expect(({ body }) =>
        expect(body).toMatchObject({ items: [{ tweetId: tweetId(100) }] }),
      );
    await adminRead('/accounts/77/posts')
      .query({ cursor: nextCursor })
      .expect(400);
    await adminRead('/posts').query({ type: 'unknown' }).expect(400);
    expect(get.mock.calls).toHaveLength(before);
  });

  it('removes an account from monitoring while preserving its archive and allowing re-addition', async () => {
    const id = '91';
    const username = 'ArchiveFixture';
    const path = '/accounts/' + id;
    const publicPath = '/api/x-posts/accounts/' + username + '/posts';
    const archiveText = 'Saved post from ArchiveFixture';
    const profile = of({
      status: 200,
      data: {
        id_str: id,
        screen_name: username,
        name: username,
        protected: false,
      },
      headers: {},
    });
    const archiveTweet = (offset: number) =>
      tweet(offset, {
        user: { id_str: id, screen_name: username },
        full_text: archiveText,
      });

    get.mockReturnValueOnce(profile);
    const created = await adminWrite('post', '/accounts')
      .send({ username })
      .expect(201);
    const { revision: baseRevision } = created.body as { revision: number };
    await connection
      .collection<XPostAccount>('x_post_accounts')
      .updateOne({ _id: id }, { $unset: { removedAt: '' } });
    searchReplies.push(result([archiveTweet(300)]));
    expect(await completed(await trigger(id))).toMatchObject({
      summary: { success: 1, inserted: 1 },
    });
    await api().get(publicPath).expect(200);
    await adminRead('/accounts')
      .query({ q: username })
      .expect(200)
      .expect(({ body }) =>
        expect(body).toMatchObject({ total: 1, items: [{ id }] }),
      );

    const remove = () => adminWrite('delete', path).query({ baseRevision });
    await api()
      .delete('/api/admin/x-posts' + path)
      .set('Origin', origin)
      .query({ baseRevision })
      .expect(401);
    await api()
      .delete('/api/admin/x-posts' + path)
      .set('Origin', origin)
      .set('Cookie', cookie)
      .query({ baseRevision })
      .expect(403);
    await adminWrite('delete', path).expect(400);
    await adminWrite('delete', '/accounts/123456789')
      .query({ baseRevision })
      .expect(404);

    let completePage: (reply: FixtureReply) => void = () => undefined;
    searchReplies.push(new Promise((resolve) => (completePage = resolve)));
    const inFlight = await trigger(id);
    try {
      await waitUntil(
        () => searchReplies.length === 0,
        'the in-flight scan to block on the fixture reply',
      );
      expect(searchReplies).toHaveLength(0);
      const calls = get.mock.calls.length;
      await remove().expect(204);
      await remove().expect(204);
      expect(get.mock.calls).toHaveLength(calls);
    } finally {
      completePage(result([archiveTweet(301)]));
    }
    expect(await completed(inFlight)).toMatchObject({
      summary: { skipped: 1, inserted: 0 },
    });

    await adminRead('/accounts')
      .query({ q: username })
      .expect(200)
      .expect(({ body }) =>
        expect(body).toMatchObject({ total: 0, items: [] }),
      );
    await adminRead('/accounts')
      .query({ scope: 'all', q: username })
      .expect(200)
      .expect(({ body }) =>
        expect(body).toMatchObject({
          items: [
            {
              id,
              enabled: false,
              visible: false,
              nextSyncAt: null,
              removedAt: expect.any(String),
            },
          ],
          total: 1,
        }),
      );
    await api().get(publicPath).expect(404);
    await api()
      .get('/api/x-posts/accounts')
      .expect(200)
      .expect(({ body }) =>
        expect(body.items).not.toEqual(
          expect.arrayContaining([expect.objectContaining({ username })]),
        ),
      );
    await adminWrite('post', path + '/sync').expect(404);
    await adminWrite('patch', path)
      .send({ baseRevision: baseRevision + 1, enabled: true })
      .expect(404);
    await adminRead(path + '/posts')
      .expect(200)
      .expect(({ body }) =>
        expect(body).toMatchObject({ items: [{ tweetId: tweetId(300) }] }),
      );
    await adminRead('/posts')
      .query({ q: archiveText })
      .expect(200)
      .expect(({ body }) =>
        expect(body).toMatchObject({
          items: [{ tweetId: tweetId(300), author: { id, username } }],
        }),
      );

    get.mockReturnValueOnce(profile);
    searchReplies.push(result([]));
    await adminWrite('post', '/preview')
      .send({ username })
      .expect(200)
      .expect(({ body }) =>
        expect(body).toMatchObject({ monitoredAccountId: null }),
      );
    get.mockReturnValueOnce(profile);
    await adminWrite('post', '/accounts')
      .send({ username, intervalMinutes: 60 })
      .expect(201)
      .expect(({ body }) =>
        expect(body).toMatchObject({
          id,
          enabled: true,
          intervalMinutes: 60,
          removedAt: null,
          revision: baseRevision + 2,
        }),
      );
    await remove()
      .expect(409)
      .expect(({ body }) =>
        expect(body).toMatchObject({
          code: 'revision_conflict',
          currentRevision: baseRevision + 2,
        }),
      );
    await api()
      .get(publicPath)
      .expect(200)
      .expect(({ body }) =>
        expect(body).toMatchObject({ items: [{ tweetId: tweetId(300) }] }),
      );
    searchReplies.push(result([]));
    expect(await completed(await trigger(id))).toMatchObject({
      summary: { success: 1, inserted: 0 },
    });
    expect(get.mock.lastCall?.[1].params.query).toContain(
      'since_id:' + tweetId(300),
    );
  });

  it('deletes review-required accounts and reports storage outages', async () => {
    const id = '4300000000000000001';
    const username = 'ReviewFixture';
    const path = '/accounts/' + id;
    const profile = of({
      status: 200,
      data: {
        id_str: id,
        screen_name: username,
        name: '待校验账号',
        protected: false,
      },
      headers: {},
    });
    get.mockReturnValueOnce(profile);
    const created = await adminWrite('post', '/accounts')
      .send({ username })
      .expect(201);
    const { revision } = created.body as { revision: number };
    // 模拟供应商资料异常后转人工复核的账号（直接改库，不递增 revision）。
    await connection
      .collection<XPostAccount>('x_post_accounts')
      .updateOne(
        { _id: id },
        { $set: { availability: 'review_required', enabled: false } },
      );

    // MongoDB 不可用时删除返回 503，且符合管理错误体契约。
    const readyState = connection.readyState;
    (connection as unknown as { readyState: number }).readyState = 0;
    try {
      await adminWrite('delete', path)
        .query({ baseRevision: revision })
        .expect(503)
        .expect(({ body }) =>
          expect(body).toMatchObject({
            code: 'x_storage_unavailable',
            message: expect.any(String) as unknown,
          }),
        );
    } finally {
      (connection as unknown as { readyState: number }).readyState = readyState;
    }

    // 待校验账号同样可删除，重复删除保持 204 幂等。
    await adminWrite('delete', path)
      .query({ baseRevision: revision })
      .expect(204);
    await adminWrite('delete', path)
      .query({ baseRevision: revision })
      .expect(204);

    // 已移出账号的详情仍可读（含 removedAt），公开接口与访客页 404。
    await adminRead(path)
      .expect(200)
      .expect(({ body }) => {
        expect(body).toMatchObject({
          account: {
            id,
            enabled: false,
            visible: false,
            availability: 'review_required',
            removedAt: expect.any(String) as unknown,
          },
        });
      });
    await api()
      .get('/api/x-posts/accounts/' + username + '/posts')
      .expect(404);
    await api()
      .get('/x-posts?username=' + username)
      .expect(404);
    await api()
      .get('/api/x-posts/accounts')
      .expect(200)
      .expect(({ body }) => {
        expect(body.items).not.toEqual(
          expect.arrayContaining([expect.objectContaining({ username })]),
        );
      });
  });

  it('atomically shares the daily quota across concurrent reservations', async () => {
    const repo = app.get(XPostUsageRepository);
    await repo.ensureIndexes();
    const now = new Date();
    const { day } = xPostsUsageWindow(now);
    const limit = ((await repo.findDay(day))?.requests ?? 0) + 2;
    const reservations = await Promise.all(
      Array.from({ length: 5 }, () => repo.reserve(limit, now)),
    );
    expect(
      reservations.filter((reservation) => 'day' in reservation),
    ).toHaveLength(2);
    expect((await repo.findDay(day))?.requests).toBe(limit);
    config.set('X_POSTS_DAILY_REQUEST_LIMIT', limit);
    const before = get.mock.calls.length;
    await adminWrite('post', '/preview').send({ username: handle }).expect(429);
    expect(get.mock.calls).toHaveLength(before);
  });

  it('shares the X task lock between schedulers and manual runs', async () => {
    const scheduled = app.get(TaskRunsService);
    const manual = new TaskRunsService(app.get(TaskRunRepository));
    await scheduled.ensureIndexes();
    const runs = await Promise.all([
      scheduled.startRun({
        taskKey: 'x-posts-sync',
        trigger: 'cron',
        actor: 'scheduler',
      }),
      manual.startRun({
        taskKey: 'x-posts-sync',
        trigger: 'manual',
        actor: 'admin',
      }),
    ]);
    expect(runs.filter(Boolean)).toHaveLength(1);
    const winner = runs.find((run) => run !== null);
    if (winner) await scheduled.finishRun(winner, { status: 'success' });
  });

  it('applies X settings overrides without restart and never leaks the API key', async () => {
    type SettingsField = {
      key: string;
      secret?: boolean;
      configured?: boolean;
      baselineConfigured?: boolean;
      source?: string;
      baselineValue?: unknown;
      effectiveValue?: unknown;
    };
    type SettingsBody = {
      revision: number;
      fields: SettingsField[];
    };
    const fieldOf = (body: SettingsBody, key: string) =>
      body.fields.find((field) => field.key === key);
    const adminSettings = () =>
      api().get('/api/admin/settings').set('Cookie', cookie).expect(200);
    const commitSettings = (payload: Record<string, unknown>) =>
      api()
        .patch('/api/admin/settings')
        .set('Cookie', cookie)
        .set('Origin', origin)
        .set('X-CSRF-Token', csrfToken)
        .send(payload)
        .expect(200);

    const initial = (await adminSettings()).body as SettingsBody;
    expect(fieldOf(initial, 'SOCIALDATA_API_KEY')).toMatchObject({
      secret: true,
      configured: true,
      baselineConfigured: true,
      source: 'baseline',
      baselineValue: '',
      effectiveValue: '',
    });
    // 响应里不能出现 .env 中的密钥原文。
    expect(JSON.stringify(initial)).not.toContain('fixture-socialdata-key');

    const committed = (
      await commitSettings({
        baseRevision: initial.revision,
        set: {
          X_POSTS_ENABLED: false,
          SOCIALDATA_API_KEY: 'runtime-socialdata-key',
          SOCIALDATA_TIMEOUT_MS: 3000,
          X_POSTS_DAILY_REQUEST_LIMIT: 10,
        },
      })
    ).body as SettingsBody;
    expect(committed.revision).toBe(initial.revision + 1);
    expect(JSON.stringify(committed)).not.toContain('runtime-socialdata-key');
    expect(fieldOf(committed, 'SOCIALDATA_API_KEY')).toMatchObject({
      secret: true,
      configured: true,
      source: 'override',
      effectiveValue: '',
    });

    // 关闭开关立即生效，不需要重启进程。
    await api().get('/x-posts').expect(404);
    await api().get('/api/x-posts/accounts').expect(404);
    await api()
      .get('/api/admin/x-posts/accounts')
      .set('Cookie', cookie)
      .expect(404);
    await api()
      .get('/api/admin/tasks')
      .set('Cookie', cookie)
      .expect(200)
      .expect(({ body }) => {
        const tasks = (body as { tasks: { key: string }[] }).tasks;
        expect(tasks.some((task) => task.key === 'x-posts-sync')).toBe(false);
      });

    // 恢复继承后回到 .env 的配置，路由立即恢复。
    const restored = (
      await commitSettings({
        baseRevision: committed.revision,
        reset: [
          'X_POSTS_ENABLED',
          'SOCIALDATA_API_KEY',
          'SOCIALDATA_TIMEOUT_MS',
          'X_POSTS_DAILY_REQUEST_LIMIT',
        ],
      })
    ).body as SettingsBody;
    expect(fieldOf(restored, 'SOCIALDATA_API_KEY')).toMatchObject({
      secret: true,
      configured: true,
      source: 'baseline',
    });
    expect(JSON.stringify(restored)).not.toContain('fixture-socialdata-key');
    await api().get('/api/x-posts/accounts').expect(200);
  });

  it('returns 404 for X routes when the module is disabled', async () => {
    config.set('X_POSTS_ENABLED', false);
    try {
      const before = get.mock.calls.length;
      await api().get('/x-posts').expect(404);
      await api().get('/api/x-posts/accounts').expect(404);
      await api()
        .get('/api/admin/x-posts/accounts')
        .set('Cookie', cookie)
        .expect(404);
      expect(get.mock.calls).toHaveLength(before);
    } finally {
      config.set('X_POSTS_ENABLED', true);
    }
  });

  it('validates, saves and applies the schedule of every task without restarting', async () => {
    const editPath = (key: string) => `/api/admin/tasks/${key}/schedule`;
    const edit = (key: string) =>
      api()
        .patch(editPath(key))
        .set('Cookie', cookie)
        .set('Origin', origin)
        .set('X-CSRF-Token', csrfToken);
    const settings: AdminTaskSchedulePatch = {
      baseRevision: 0,
      plan: { frequency: 'monthly', dayOfMonth: 31, time: '23:42' },
      enabled: true,
    };
    const compiledCron = '42 23 31 * *';
    const serverTimezone = Intl.DateTimeFormat().resolvedOptions().timeZone;
    const hot = 'hot-data-fetch';
    await api()
      .patch(editPath(hot))
      .set('Origin', origin)
      .send(settings)
      .expect(401);
    await api()
      .patch(editPath(hot))
      .set('Origin', origin)
      .set('Cookie', cookie)
      .send(settings)
      .expect(403);
    await edit('unknown-task').send(settings).expect(404);
    const invalidPlan = { frequency: 'weekly', daysOfWeek: [], time: '09:00' };
    await edit(hot)
      .send({ ...settings, plan: invalidPlan })
      .expect(400)
      .expect(({ body }) =>
        expect(body).toMatchObject({ fieldErrors: [{ field: 'plan' }] }),
      );
    await edit(hot)
      .send({ ...settings, timezone: 'Pacific/Kiritimati' })
      .expect(400);

    const previewPath = '/api/admin/tasks/schedule/preview';
    await api()
      .post(previewPath)
      .set('Origin', origin)
      .set('Cookie', cookie)
      .send({ plan: settings.plan })
      .expect(403);
    const preview = () =>
      api()
        .post(previewPath)
        .set('Cookie', cookie)
        .set('Origin', origin)
        .set('X-CSRF-Token', csrfToken);
    await preview().send({ plan: invalidPlan }).expect(400);
    const { nextRunAt } = (
      await preview().send({ plan: settings.plan }).expect(200)
    ).body as AdminTaskSchedulePreview;

    const registry = app.get(SchedulerRegistry);
    const jobs = {
      'hot-data-fetch': 'hot-data-fetch',
      'daily-brief': 'daily-brief-generate',
      'news-brief': 'news-brief-generate',
      'x-posts-sync': 'x-posts-sync',
    };
    for (const [key, name] of Object.entries(jobs)) {
      await edit(key)
        .send(settings)
        .expect(200)
        .expect(({ body }) => {
          expect(body).toMatchObject({
            revision: 1,
            enabled: true,
            cronExpression: compiledCron,
            timezone: null,
          });
        });
      const job = registry.getCronJob(name);
      expect(job.isActive).toBe(true);
      expect(job.cronTime.source).toBe(compiledCron);
      expect(job.nextDate().toJSDate().toISOString()).toBe(nextRunAt);
      expect(job.nextDate().toFormat('d HH:mm')).toBe('31 23:42');
      await edit(key).send({ baseRevision: 1, enabled: false }).expect(200);
      expect(registry.doesExist('cron', name)).toBe(false);
      expect(job.isActive).toBe(false);
    }
    await edit(hot)
      .send(settings)
      .expect(409)
      .expect(({ body }) =>
        expect(body).toMatchObject({
          code: 'revision_conflict',
          currentRevision: 2,
        }),
      );
    await api()
      .get('/api/admin/tasks')
      .set('Cookie', cookie)
      .expect(200)
      .expect(({ body }) => {
        const response = body as AdminTasksResponse;
        expect(response.serverTimezone).toBe(serverTimezone);
        const { tasks } = response;
        expect(tasks).toHaveLength(4);
        for (const task of tasks) {
          expect(task).toMatchObject({
            enabled: false,
            scheduleEnabled: false,
            scheduleRevision: 2,
            nextRunAt: null,
            cronExpression: compiledCron,
            timezone: null,
            schedulePlan: settings.plan,
          });
        }
      });

    const repository = app.get(TaskScheduleRepository);
    const replica = new TaskSchedulesService(
      new SchedulerRegistry(),
      new ConfigService({ ADMIN_MODE: 'read' }),
      repository,
      connection,
    );
    replica.register({
      key: hot,
      jobName: hot,
      baseline: { enabled: true, cronExpression: '0 0 2 2 *', timezone: null },
      run: () => Promise.resolve(),
    });
    try {
      await replica.onApplicationBootstrap();
      expect(replica.getStatus(hot)).toMatchObject({
        active: false,
        revision: 2,
      });
      const legacyPlan = {
        cronExpression: '15 0 8 * * *',
        timezone: 'Pacific/Kiritimati',
        enabled: true,
      };
      await expect(repository.save(hot, 2, legacyPlan)).resolves.toMatchObject({
        revision: 3,
      });
      await edit(hot)
        .send({ baseRevision: 3, enabled: false })
        .expect(200)
        .expect(({ body }) =>
          expect(body).toMatchObject({
            ...legacyPlan,
            enabled: false,
            revision: 4,
          }),
        );
      await api()
        .get('/api/admin/tasks')
        .set('Cookie', cookie)
        .expect(200)
        .expect(({ body }) => {
          const { tasks } = body as AdminTasksResponse;
          expect(tasks.find(({ key }) => key === hot)).toMatchObject({
            schedulePlan: null,
            timezone: legacyPlan.timezone,
            cronExpression: legacyPlan.cronExpression,
            scheduleEnabled: false,
          });
        });
      await edit(hot)
        .send({ ...settings, baseRevision: 4 })
        .expect(200);
      await replica.refresh();
      expect(replica.getStatus(hot)).toMatchObject({
        active: true,
        timezone: null,
        revision: 5,
      });
    } finally {
      replica.onModuleDestroy();
    }

    config.set('X_POSTS_DAILY_REQUEST_LIMIT', 600);
    const manual = await api()
      .post('/api/admin/tasks/x-posts-sync/run')
      .set('Cookie', cookie)
      .set('Origin', origin)
      .set('X-CSRF-Token', csrfToken)
      .expect(202);
    expect(
      await completed((manual.body as { runId: string }).runId),
    ).toMatchObject({
      status: 'success',
    });
  });
});
