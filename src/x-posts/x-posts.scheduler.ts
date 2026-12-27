import {
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
  Optional,
} from '@nestjs/common';
import type { AdminTaskTriggerResponse } from '../admin/contracts';
import type { TaskRunRecord } from '../database/repositories/task-run.repository';
import { XPostAccountRepository } from '../database/repositories/x-post-account.repository';
import { XPostRepository } from '../database/repositories/x-post.repository';
import type { XPostAccount } from '../database/schemas/x-post-account.schema';
import { mapWithConcurrency } from '../daily-brief/utils/concurrency';
import { MonitorIngestBus } from '../monitor-events/monitor-ingest.bus';
import { X_POSTS_TASK_KEY } from '../task-runs/task.registry';
import {
  FinishTaskRunOptions,
  TaskRunsService,
} from '../task-runs/task-runs.service';
import { TaskSchedulesService } from '../task-schedules/task-schedules.service';
import { SocialDataClient, SocialDataTweet } from './socialdata.client';
import { XPostsConfigService } from './x-posts.config';
import { XPostsError, xPostsStorageUnavailable } from './x-posts.errors';
import {
  assertTweetAuthors,
  isAccountReviewError,
  reviewAccount,
  XPostsService,
  xSearchQuery,
} from './x-posts.service';

const CRON = '* * * * *';
const TIME_ZONE = 'Asia/Shanghai';
const MAX_RUN_MS = 90_000;
const MAX_ACCOUNTS = 10;
const MAX_CONCURRENCY = 2;
const MAX_PAGES = 3;
const FIRST_PAGE_POSTS = 20;
const PROFILE_INTERVAL_MS = 24 * 60 * 60_000;

interface RunContext {
  id: string;
  signal: AbortSignal;
}

interface Counts {
  received: number;
  inserted: number;
}

interface AccountOutcome extends Counts {
  state: 'success' | 'continued' | 'failed' | 'deferred' | 'skipped';
  reason?: string;
  message?: string;
}

@Injectable()
export class XPostsScheduler implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(XPostsScheduler.name);
  private readonly shutdown = new AbortController();

  constructor(
    private readonly config: XPostsConfigService,
    private readonly service: XPostsService,
    private readonly socialData: SocialDataClient,
    private readonly accounts: XPostAccountRepository,
    private readonly posts: XPostRepository,
    private readonly taskRuns: TaskRunsService,
    private readonly taskSchedules: TaskSchedulesService,
    @Optional() private readonly monitorIngest?: MonitorIngestBus,
  ) {}

  get enabled(): boolean {
    return this.config.enabled;
  }

  onModuleInit(): void {
    // 模块开关与密钥可独立在线修改，扫描每次按当前值判断是否可以执行。
    this.taskSchedules.register({
      key: X_POSTS_TASK_KEY,
      jobName: X_POSTS_TASK_KEY,
      baseline: { enabled: true, cronExpression: CRON, timezone: TIME_ZONE },
      run: () => this.runScheduled(),
      available: () => this.canSyncAutomatically(),
    });
  }

  onModuleDestroy(): void {
    this.shutdown.abort();
  }

  private canSyncAutomatically(): boolean {
    return (
      this.config.isRuntimeReady() &&
      this.config.enabled &&
      Boolean(this.config.apiKey) &&
      !this.shutdown.signal.aborted
    );
  }

  async prepareRun(): Promise<void> {
    this.socialData.assertConfigured();
    await this.service.prepareWrites();
    try {
      await this.taskRuns.ensureIndexes();
    } catch {
      throw xPostsStorageUnavailable();
    }
    await this.socialData.assertAvailable();
  }

  async runScheduled(): Promise<void> {
    if (
      !this.taskSchedules.isEnabled(X_POSTS_TASK_KEY) ||
      !this.canSyncAutomatically()
    ) {
      return;
    }
    try {
      if (!(await this.accounts.hasDue(new Date()))) return;
      await this.prepareRun();
      const run = await this.taskRuns.startRun({
        taskKey: X_POSTS_TASK_KEY,
        trigger: 'cron',
        actor: 'scheduler',
      });
      if (!run) {
        this.logger.warn('X 帖子同步任务已在执行，跳过本轮');
        return;
      }
      await this.finish(run);
    } catch (error) {
      if (error instanceof XPostsError && error.retryAt) return;
      const code =
        error instanceof XPostsError ? error.code : 'x_storage_unavailable';
      this.logger.warn('跳过 X 帖子同步，原因 ' + code);
    }
  }

  async triggerAccount(
    id: string,
    actor: string,
  ): Promise<AdminTaskTriggerResponse> {
    const account = await this.service.requireAccount(id);
    if (!account.enabled || account.availability !== 'public') {
      throw new XPostsError(
        'x_account_cannot_sync',
        '请先启用并校验该账号',
        409,
      );
    }
    await this.prepareRun();
    let run: TaskRunRecord | null;
    try {
      run = await this.taskRuns.startRun({
        taskKey: X_POSTS_TASK_KEY,
        trigger: 'manual',
        actor,
      });
    } catch {
      throw xPostsStorageUnavailable();
    }
    if (!run) {
      throw new XPostsError('task_running', 'X 帖子同步正在执行', 409);
    }
    void this.finish(run, account._id);
    return { runId: run.id, taskKey: X_POSTS_TASK_KEY, status: 'running' };
  }

  private async finish(run: TaskRunRecord, accountId?: string): Promise<void> {
    await this.taskRuns.finishRun(run, await this.execute(run, accountId));
  }

  /** 执行已获取任务锁的批次。任务中心和 Cron 使用同一个入口。 */
  async execute(
    run: TaskRunRecord,
    accountId?: string,
  ): Promise<FinishTaskRunOptions> {
    const remaining = Math.max(
      0,
      MAX_RUN_MS - (Date.now() - run.startedAt.getTime()),
    );
    const context: RunContext = {
      id: run.id,
      signal: AbortSignal.any([
        this.shutdown.signal,
        AbortSignal.timeout(remaining),
      ]),
    };
    try {
      const ids = accountId
        ? [accountId]
        : await this.accounts.dueIds(run.startedAt, MAX_ACCOUNTS);
      const outcomes = await mapWithConcurrency(ids, MAX_CONCURRENCY, (id) =>
        this.syncAccount(id, context, accountId ? undefined : run.startedAt),
      );
      return summarize(outcomes);
    } catch {
      return { status: 'failed', error: 'X 帖子同步暂时无法读取账号' };
    }
  }

  private async syncAccount(
    id: string,
    context: RunContext,
    dueBy?: Date,
  ): Promise<AccountOutcome> {
    const counts: Counts = { received: 0, inserted: 0 };
    let account: XPostAccount | null = null;
    try {
      context.signal.throwIfAborted();
      account = await this.accounts.claim(id, context.id, dueBy);
      if (!account) return { ...counts, state: 'skipped' };

      if (
        Date.now() - account.lastProfileCheckedAt.getTime() >=
        PROFILE_INTERVAL_MS
      ) {
        if (!(await this.canProceed(account, context)))
          return { ...counts, state: 'skipped' };
        const profile = await this.socialData.getProfile(
          account._id,
          context.signal,
        );
        context.signal.throwIfAborted();
        account = await this.service.saveProfile(
          account,
          profile,
          'scheduler',
          context.id,
        );
        if (!account) return { ...counts, state: 'skipped' };
      }

      return await this.readPages(account, context, counts);
    } catch (error) {
      if (context.signal.aborted) {
        return {
          ...counts,
          state: 'deferred',
          reason: 'x_sync_deadline',
          message: '本轮同步超时',
        };
      }
      return {
        ...counts,
        ...(await this.recordFailure(account, context, error)),
      };
    } finally {
      if (counts.inserted > 0) await this.trimSafely(id);
    }
  }

  private async readPages(
    initialAccount: XPostAccount,
    context: RunContext,
    counts: Counts,
  ): Promise<AccountOutcome> {
    let account = initialAccount;
    const first = account.lastSeenTweetId === null;
    const pageLimit = first ? 1 : MAX_PAGES;

    for (let page = 0; page < pageLimit; page += 1) {
      if (!(await this.canProceed(account, context)))
        return { ...counts, state: 'skipped' };
      const pending = account.pendingScan;
      const query =
        pending?.query ??
        xSearchQuery(account.username, account.lastSeenTweetId);
      const result = await this.readPage(account, query, context);
      if (!result) return { ...counts, state: 'continued' };
      counts.received += result.tweets.length;
      assertTweetAuthors(result.tweets, account._id);
      if (!(await this.canProceed(account, context)))
        return { ...counts, state: 'skipped' };

      const candidates = result.tweets.flatMap((tweet) =>
        tweet.post ? [tweet.post] : [],
      );
      const postsToSave = first
        ? candidates.slice(0, FIRST_PAGE_POSTS)
        : candidates;
      // 首次同步回填的历史帖子不触发监控告警，避免刚加账号瞬间炸群。
      const shouldEmit = !first && Boolean(this.monitorIngest?.hasListeners());
      if (shouldEmit && typeof this.posts.insertNewDetailed === 'function') {
        const detailed = await this.posts.insertNewDetailed(postsToSave);
        counts.inserted += detailed.insertedCount;
        if (detailed.insertedPosts.length > 0) {
          this.monitorIngest?.emitXPosts({
            account: {
              id: account._id,
              username: account.username,
              displayName: account.displayName,
            },
            posts: detailed.insertedPosts,
            fetchedAt: new Date(),
          });
        }
      } else {
        counts.inserted += await this.posts.insertNew(postsToSave);
      }
      const range = observedIds(result.tweets, pending);
      const now = new Date();
      const next =
        !first && result.tweets.length > 0 ? result.nextCursor : null;
      if (!next) {
        const saved = await this.saveProgress(account, context, {
          lastSeenTweetId: newerId(account.lastSeenTweetId, range.newestId),
          lastSuccessAt: now,
          nextSyncAt: new Date(
            now.getTime() + account.intervalMinutes * 60_000,
          ),
          pendingScan: null,
          activeRunId: null,
          consecutiveFailures: 0,
          lastErrorCode: null,
        });
        // 也清理上一次写入成功但进程未完成清理的批次。
        if (saved && counts.inserted === 0) await this.trimSafely(account._id);
        return { ...counts, state: saved ? 'success' : 'skipped' };
      }

      if (
        pending &&
        (next === pending.nextCursor || range.oldestId === pending.oldestId)
      ) {
        if (
          pending.nextCursor &&
          (await this.restartCursor(account, context))
        ) {
          return { ...counts, state: 'continued' };
        }
        throw new XPostsError(
          'x_pagination_stalled',
          'SocialData 分页没有进展',
          502,
        );
      }

      const saved = await this.saveProgress(account, context, {
        pendingScan: {
          query,
          nextCursor: next,
          newestId: range.newestId!,
          oldestId: range.oldestId!,
        },
        nextSyncAt: now,
        consecutiveFailures: 0,
        lastErrorCode: null,
      });
      if (!saved) return { ...counts, state: 'skipped' };
      account = saved;
    }

    return { ...counts, state: 'continued' };
  }

  private async readPage(
    account: XPostAccount,
    query: string,
    context: RunContext,
  ) {
    try {
      return await this.socialData.search(
        query,
        account.pendingScan?.nextCursor,
        context.signal,
      );
    } catch (error) {
      if (
        error instanceof XPostsError &&
        error.code === 'x_cursor_invalid' &&
        (await this.restartCursor(account, context))
      ) {
        return null;
      }
      throw error;
    }
  }

  private async restartCursor(
    account: XPostAccount,
    context: RunContext,
  ): Promise<boolean> {
    const pending = account.pendingScan;
    if (!pending?.nextCursor) return false;
    const saved = await this.saveProgress(account, context, {
      pendingScan: {
        ...pending,
        query:
          xSearchQuery(account.username, account.lastSeenTweetId) +
          ' max_id:' +
          pending.oldestId,
        nextCursor: null,
      },
      nextSyncAt: new Date(),
    });
    return !!saved;
  }

  private async canProceed(
    account: XPostAccount,
    context: RunContext,
  ): Promise<boolean> {
    context.signal.throwIfAborted();
    return this.accounts.ownsSync(account, context.id);
  }

  private saveProgress(
    account: XPostAccount,
    context: RunContext,
    updates: Partial<Omit<XPostAccount, '_id' | 'revision'>>,
    bumpRevision = false,
  ) {
    context.signal.throwIfAborted();
    return this.accounts.compareUpdate(account, updates, {
      runId: context.id,
      bumpRevision,
    });
  }

  private async recordFailure(
    account: XPostAccount | null,
    context: RunContext,
    error: unknown,
  ): Promise<Pick<AccountOutcome, 'state' | 'reason' | 'message'>> {
    const failure =
      error instanceof XPostsError ? error : xPostsStorageUnavailable();
    const reason = failure.code;
    const state = failure.retryAt ? 'deferred' : 'failed';
    if (account) {
      try {
        const review = isAccountReviewError(failure);
        const failures =
          account.consecutiveFailures + (state === 'failed' ? 1 : 0);
        const delayMinutes = Math.min(60, 5 * 2 ** Math.min(failures - 1, 4));
        await this.saveProgress(
          account,
          context,
          {
            ...(review
              ? reviewAccount(failure, 'scheduler')
              : {
                  nextSyncAt:
                    failure.retryAt ??
                    new Date(Date.now() + delayMinutes * 60_000),
                  lastErrorCode: reason,
                }),
            consecutiveFailures: failures,
            activeRunId: null,
          },
          review,
        );
      } catch {
        this.logger.warn('无法保存 X 账号同步结果，账号 ID ' + account._id);
      }
    }
    return { state, reason, message: failure.message };
  }

  private async trimSafely(id: string): Promise<void> {
    try {
      const account = await this.accounts.findById(id);
      if (account && !account.removedAt) await this.posts.trim(id);
    } catch {
      this.logger.warn('无法清理 X 账号旧帖，账号 ID ' + id);
    }
  }
}

function newerId(a: string | null, b: string | null): string | null {
  if (a === null || b === null) return a ?? b;
  return BigInt(a) >= BigInt(b) ? a : b;
}

function observedIds(
  tweets: SocialDataTweet[],
  pending: XPostAccount['pendingScan'],
) {
  let newestId = pending?.newestId ?? null;
  let oldestId = pending?.oldestId ?? null;
  for (const { id } of tweets) {
    newestId = newerId(newestId, id);
    if (!oldestId || BigInt(id) < BigInt(oldestId)) oldestId = id;
  }
  return { newestId, oldestId };
}

function summarize(outcomes: AccountOutcome[]): FinishTaskRunOptions {
  const states = {
    success: 0,
    continued: 0,
    failed: 0,
    deferred: 0,
    skipped: 0,
  };
  let received = 0;
  let inserted = 0;
  for (const outcome of outcomes) {
    states[outcome.state] += 1;
    received += outcome.received;
    inserted += outcome.inserted;
  }
  const stopOutcome = outcomes.find((outcome) => outcome.reason);
  const stopReason = stopOutcome?.reason;
  const stopMessage = stopOutcome?.message?.trim();
  const summary = {
    accounts: outcomes.length,
    ...states,
    received,
    inserted,
    stopReason,
  };
  return states.failed + states.deferred > 0 &&
    states.success + states.continued === 0
    ? {
        status: 'failed',
        summary,
        error: stopMessage
          ? `本批 X 账号同步未完成：${stopMessage}`
          : '本批 X 账号同步未完成',
      }
    : { status: 'success', summary };
}
