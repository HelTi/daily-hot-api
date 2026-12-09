import { ConflictException, HttpException, Injectable } from '@nestjs/common';
import { InjectConnection } from '@nestjs/mongoose';
import { Connection, ConnectionStates } from 'mongoose';
import { z } from 'zod';
import type {
  AdminXPostAccount,
  AdminXPostAccountCreate,
  AdminXPostAccountDetail,
  AdminXPostAccountPatch,
  AdminXPostAccountsResponse,
  AdminXPostFeedPage,
  AdminXPostPreview,
  AdminXPostProviderState,
  DashboardXPostsSummarySnapshot,
} from '../admin/contracts';
import { isMongoDuplicate } from '../database/mongo-error';
import {
  XPostAccountRepository,
  type XPostAccountUpdateOptions,
} from '../database/repositories/x-post-account.repository';
import { XPostRepository } from '../database/repositories/x-post.repository';
import {
  XPostUsageRepository,
  xPostsUsageWindow,
} from '../database/repositories/x-post-usage.repository';
import type { XPostAccount } from '../database/schemas/x-post-account.schema';
import type { XPost } from '../database/schemas/x-post.schema';
import {
  SOCIALDATA_RESULT_PRICE_USD,
  SocialDataClient,
  SocialDataProfile,
  SocialDataTweet,
} from './socialdata.client';
import { XPostsConfigService } from './x-posts.config';
import type {
  AdminXPostAccountsQueryDto,
  AdminXPostsPageQueryDto,
  XPostsPageQueryDto,
} from './x-posts.dto';
import { XPostsError, xPostsStorageUnavailable } from './x-posts.errors';
import {
  DEFAULT_SYNC_INTERVAL,
  normalizeXUsername,
  requireXId,
  X_ID,
  X_USERNAME,
} from './x-posts.input';
import type {
  XPostAccountInfo,
  XPostAccountsPage,
  XPostItem,
  XPostsPage,
  XPostsSyncStatus,
} from './x-posts.types';

const DEFAULT_PAGE_SIZE = 20;
const PREVIEW_SIZE = 20;
const ALL_ACCOUNTS = 'all';
const accountReviewCodes = [
  'x_account_not_found',
  'x_account_not_public',
  'x_account_identity_conflict',
  'x_username_conflict',
] as const;
type AccountReviewError = XPostsError & {
  code: (typeof accountReviewCodes)[number];
};
const postsCursorSchema = z.tuple([
  z.union([z.string().regex(X_ID), z.literal(ALL_ACCOUNTS)]),
  z.string().datetime(),
  z.string().regex(X_ID),
]);

@Injectable()
export class XPostsService {
  private indexesReady?: Promise<void>;

  constructor(
    private readonly config: XPostsConfigService,
    private readonly accounts: XPostAccountRepository,
    private readonly posts: XPostRepository,
    private readonly usage: XPostUsageRepository,
    private readonly socialData: SocialDataClient,
    @InjectConnection() private readonly connection: Connection,
  ) {}

  assertEnabled(): void {
    if (!this.config.enabled) {
      throw new XPostsError('x_posts_disabled', 'X 帖子功能未开启', 404);
    }
  }

  async prepareWrites(): Promise<void> {
    this.assertStorage();
    this.indexesReady ??= Promise.all([
      this.accounts.ensureIndexes(),
      this.posts.ensureIndexes(),
      this.usage.ensureIndexes(),
    ])
      .then(() => undefined)
      .catch(() => {
        this.indexesReady = undefined;
        throw xPostsStorageUnavailable();
      });
    await this.indexesReady;
  }

  async listPublic(query: XPostsPageQueryDto): Promise<XPostAccountsPage> {
    const limit = query.limit ?? DEFAULT_PAGE_SIZE;
    const after = query.cursor
      ? decodeCursor(query.cursor, z.string().regex(X_USERNAME)).toLowerCase()
      : null;
    const rows = await this.readStorage(() =>
      this.accounts.listPublic(after, limit + 1),
    );
    const items = rows.slice(0, limit);
    return {
      items: items.map(accountInfo),
      nextCursor:
        rows.length > limit
          ? encodeCursor(items[items.length - 1].usernameKey)
          : null,
    };
  }

  async findPublicPosts(
    input: string,
    query: XPostsPageQueryDto,
  ): Promise<XPostsPage | null> {
    const key = normalizeXUsername(input);
    const account = await this.readStorage(() => this.accounts.findPublic(key));
    return account ? this.readPosts(account, query) : null;
  }

  async listAdmin(
    query: AdminXPostAccountsQueryDto,
  ): Promise<AdminXPostAccountsResponse> {
    const page = query.page ?? 1;
    const limit = query.limit ?? DEFAULT_PAGE_SIZE;
    const usernameKey = query.username
      ? normalizeXUsername(query.username)
      : undefined;
    const [accounts, provider] = await Promise.all([
      this.readStorage(() =>
        this.accounts.list(page, limit, { ...query, usernameKey }),
      ),
      this.providerState(),
    ]);
    return {
      items: accounts.items.map(adminAccount),
      total: accounts.total,
      page,
      limit,
      ...provider,
    };
  }

  async getAdminAccount(id: string): Promise<AdminXPostAccountDetail> {
    const account = await this.requireAccount(id, { includeRemoved: true });
    const [postCount, provider] = await Promise.all([
      this.readStorage(() => this.posts.count(account._id)),
      this.providerState(),
    ]);
    return {
      account: adminAccount(account),
      postCount,
      lastProfileCheckedAt: iso(account.lastProfileCheckedAt ?? null),
      ...provider,
    };
  }

  async listAdminFeed(
    query: AdminXPostsPageQueryDto,
  ): Promise<AdminXPostFeedPage> {
    const { rows, nextCursor } = await this.readPostPage(null, query);
    if (rows.length === 0) return { items: [], nextCursor };
    const ids = [...new Set(rows.map((row) => row.xUserId))];
    const accounts = await this.readStorage(() => this.accounts.findByIds(ids));
    const authors = new Map(
      accounts.map((account) => [
        account._id,
        { ...accountInfo(account), id: account._id },
      ]),
    );
    return {
      items: rows.flatMap((row) => {
        const author = authors.get(row.xUserId);
        return author ? [{ ...postItem(row), author }] : [];
      }),
      nextCursor,
    };
  }

  private async providerState(): Promise<AdminXPostProviderState> {
    const now = new Date();
    const { day, resetsAt } = xPostsUsageWindow(now);
    const [usage, block] = await this.readStorage(() =>
      Promise.all([this.usage.findDay(day), this.usage.findBlock(now)]),
    );
    return {
      providerConfigured: !!this.config.apiKey,
      usage: {
        day,
        requests: usage?.requests ?? 0,
        requestLimit: this.config.dailyRequestLimit,
        returnedPosts: usage?.returnedPosts ?? 0,
        emptySearches: usage?.emptySearches ?? 0,
        estimatedUsd:
          ((usage?.returnedPosts ?? 0) + (usage?.profileRequests ?? 0)) *
          SOCIALDATA_RESULT_PRICE_USD,
        resetsAt: resetsAt.toISOString(),
        blockedUntil: block?.retryAt.toISOString() ?? null,
        blockCode: block?.code ?? null,
      },
    };
  }

  /** 管理后台总览用的轻量摘要（监控账号数、配额消耗与熔断状态）。 */
  async getDashboardSummary(): Promise<DashboardXPostsSummarySnapshot> {
    const [provider, stats] = await Promise.all([
      this.providerState(),
      this.readStorage(() => this.accounts.getDashboardStats()),
    ]);
    return {
      providerConfigured: provider.providerConfigured,
      monitoredAccounts: stats.monitoredAccounts,
      publicAccounts: stats.publicAccounts,
      reviewRequiredAccounts: stats.reviewRequiredAccounts,
      todayReturnedPosts: provider.usage.returnedPosts,
      requests: provider.usage.requests,
      requestLimit: provider.usage.requestLimit,
      estimatedUsd: provider.usage.estimatedUsd,
      resetsAt: provider.usage.resetsAt,
      blockedUntil: provider.usage.blockedUntil,
      blockCode: provider.usage.blockCode,
      lastSyncAt: iso(stats.lastSuccessAt),
    };
  }

  async requireAccount(
    id: string,
    { includeRemoved = false } = {},
  ): Promise<XPostAccount> {
    const accountId = requireXId(id);
    const account = await this.readStorage(() =>
      this.accounts.findById(accountId),
    );
    if (!account || (!includeRemoved && account.removedAt))
      throw new XPostsError('x_account_not_found', '找不到该监控账号', 404);
    return account;
  }

  async listAdminPosts(
    id: string,
    query: AdminXPostsPageQueryDto,
  ): Promise<XPostsPage> {
    const account = await this.requireAccount(id, { includeRemoved: true });
    return this.readPosts(account, query);
  }

  async preview(input: string): Promise<AdminXPostPreview> {
    const username = normalizeXUsername(input);
    this.socialData.assertConfigured();
    await this.prepareWrites();
    const profile = await this.publicProfileForUsername(username);
    const [page, existing] = await Promise.all([
      this.socialData.search(xSearchQuery(profile.username)),
      this.readStorage(() => this.accounts.findById(profile.id)),
    ]);
    assertTweetAuthors(page.tweets, profile.id);
    const items = page.tweets
      .flatMap((tweet) => (tweet.post ? [postItem(tweet.post)] : []))
      .slice(0, PREVIEW_SIZE);
    return {
      account: accountInfo(profile),
      items,
      monitoredAccountId: existing && !existing.removedAt ? existing._id : null,
    };
  }

  async create(
    input: AdminXPostAccountCreate,
    actor: string,
  ): Promise<AdminXPostAccount> {
    const usernameKey = normalizeXUsername(input.username);
    this.socialData.assertConfigured();
    await this.prepareWrites();
    const profile = await this.publicProfileForUsername(usernameKey);
    const now = new Date();
    const enabled = input.enabled ?? true;
    const settings = {
      _id: profile.id,
      ...accountInfo(profile),
      usernameKey,
      enabled,
      visible: input.visible ?? true,
      intervalMinutes: input.intervalMinutes ?? DEFAULT_SYNC_INTERVAL,
      nextSyncAt: enabled ? now : null,
      lastProfileCheckedAt: now,
      updatedBy: actor,
    };
    try {
      const restored = await this.accounts.restore(settings);
      return adminAccount(restored ?? (await this.accounts.create(settings)));
    } catch (error) {
      if (!isMongoDuplicate(error)) throw xPostsStorageUnavailable();
      const existing = await this.readStorage(() =>
        this.accounts.findById(profile.id),
      );
      if (existing) {
        throw new XPostsError(
          'x_account_exists',
          '该账号已经在监控名单中，请修改已有配置',
          409,
        );
      }
      throw this.usernameConflict();
    }
  }

  async patch(
    id: string,
    input: AdminXPostAccountPatch,
    actor: string,
  ): Promise<AdminXPostAccount> {
    let account = await this.requireAccount(id);
    for (let attempt = 0; attempt < 2; attempt += 1) {
      if (account.revision !== input.baseRevision)
        throw this.revisionConflict(account);

      const enabled = input.enabled ?? account.enabled;
      const visible = input.visible ?? account.visible;
      const intervalMinutes = input.intervalMinutes ?? account.intervalMinutes;
      const timingChanged =
        enabled !== account.enabled ||
        intervalMinutes !== account.intervalMinutes;
      if (!timingChanged && visible === account.visible)
        return adminAccount(account);

      await this.prepareWrites();
      const updated = await this.updateConfig(
        account,
        {
          enabled,
          visible,
          intervalMinutes,
          ...(timingChanged && {
            nextSyncAt: updatedNextSyncAt(account, enabled, intervalMinutes),
          }),
          updatedBy: actor,
        },
        {
          bumpRevision: true,
          ...(timingChanged && { expectedNextSyncAt: account.nextSyncAt }),
        },
      );
      if (updated) return adminAccount(updated);
      // 同步可能刚完成，此时用新时间重算间隔，配置版本仍由调用者校验。
      account = await this.requireAccount(id);
    }
    throw this.revisionConflict(account);
  }

  async remove(id: string, baseRevision: number, actor: string): Promise<void> {
    const accountId = requireXId(id);
    this.assertStorage();
    const removed = await this.updateConfig(
      { _id: accountId, revision: baseRevision },
      {
        removedAt: new Date(),
        enabled: false,
        visible: false,
        nextSyncAt: null,
        activeRunId: null,
        pendingScan: null,
        consecutiveFailures: 0,
        lastErrorCode: null,
        updatedBy: actor,
      },
      { bumpRevision: true },
    );
    if (removed) return;
    const current = await this.requireAccount(accountId, {
      includeRemoved: true,
    });
    if (!current.removedAt) throw this.revisionConflict(current);
  }

  async revalidate(id: string, actor: string): Promise<AdminXPostAccount> {
    const account = await this.requireAccount(id);
    this.socialData.assertConfigured();
    await this.prepareWrites();
    try {
      const profile = await this.socialData.getProfile(account._id);
      const updated = await this.saveProfile(account, profile, actor);
      if (!updated) throw this.revisionConflict(await this.requireAccount(id));
      return adminAccount(updated);
    } catch (error) {
      if (isAccountReviewError(error)) {
        await this.submitConfig(account, reviewAccount(error, actor));
      }
      throw error;
    }
  }

  async saveProfile(
    account: XPostAccount,
    profile: SocialDataProfile,
    actor: string,
    runId?: string,
  ): Promise<XPostAccount | null> {
    if (profile.id !== account._id) throw accountIdentityError();
    if (profile.protected) throw accountProtectedError();
    const usernameKey = profile.username.toLowerCase();
    const renamed = usernameKey !== account.usernameKey;
    const restored = account.availability === 'review_required';
    return this.updateConfig(
      account,
      {
        ...accountInfo(profile),
        usernameKey,
        availability: 'public',
        lastProfileCheckedAt: new Date(),
        updatedBy: actor,
        ...(renamed && { pendingScan: null }),
        ...(restored && {
          nextSyncAt: account.enabled ? new Date() : null,
          lastErrorCode: null,
          consecutiveFailures: 0,
        }),
      },
      { runId, bumpRevision: renamed || restored || runId === undefined },
    );
  }

  private async publicProfileForUsername(
    username: string,
  ): Promise<SocialDataProfile> {
    const profile = await this.socialData.getProfile(username);
    if (profile.username.toLowerCase() !== username) {
      throw new XPostsError('x_account_not_found', '找不到该 X 用户名', 404);
    }
    if (profile.protected) throw accountProtectedError();
    return profile;
  }

  private async readPosts(
    account: XPostAccount,
    query: AdminXPostsPageQueryDto,
  ): Promise<XPostsPage> {
    const { rows, nextCursor } = await this.readPostPage(account._id, query);
    return {
      account: accountInfo(account),
      sync: {
        status: syncStatus(account),
        lastSuccessAt: iso(account.lastSuccessAt),
      },
      items: rows.map(postItem),
      nextCursor,
    };
  }

  private async readPostPage(
    accountId: string | null,
    query: AdminXPostsPageQueryDto,
  ) {
    const limit = query.limit ?? DEFAULT_PAGE_SIZE;
    const scope = accountId ?? ALL_ACCOUNTS;
    const cursor = query.cursor
      ? decodeCursor(query.cursor, postsCursorSchema)
      : null;
    if (cursor && cursor[0] !== scope) throw invalidCursor();
    const rows = await this.readStorage(() =>
      this.posts.list(
        accountId,
        limit + 1,
        cursor ? { publishedAt: new Date(cursor[1]), _id: cursor[2] } : null,
        query,
      ),
    );
    const last = rows[limit - 1];
    return {
      rows: rows.slice(0, limit),
      nextCursor:
        rows.length > limit
          ? encodeCursor([scope, last.publishedAt.toISOString(), last._id])
          : null,
    };
  }

  private async submitConfig(
    account: XPostAccount,
    updates: Partial<XPostAccount>,
  ): Promise<XPostAccount> {
    const updated = await this.updateConfig(account, updates, {
      bumpRevision: true,
    });
    if (!updated)
      throw this.revisionConflict(await this.requireAccount(account._id));
    return updated;
  }

  private async updateConfig(
    account: Pick<XPostAccount, '_id' | 'revision'>,
    updates: Partial<Omit<XPostAccount, '_id' | 'revision'>>,
    options: XPostAccountUpdateOptions,
  ): Promise<XPostAccount | null> {
    try {
      return await this.accounts.compareUpdate(account, updates, options);
    } catch (error) {
      if (isMongoDuplicate(error)) throw this.usernameConflict();
      throw xPostsStorageUnavailable();
    }
  }

  private revisionConflict(account: XPostAccount) {
    return new ConflictException({
      code: 'revision_conflict',
      message: '账号配置已更新，请刷新后重试',
      currentRevision: account.revision,
    });
  }

  private usernameConflict() {
    return new XPostsError(
      'x_username_conflict',
      '该用户名已有公开监控账号，请先处理用户名冲突',
      409,
    );
  }

  private assertStorage(): void {
    this.assertEnabled();
    if (this.connection.readyState !== ConnectionStates.connected) {
      throw xPostsStorageUnavailable();
    }
  }

  private async readStorage<T>(operation: () => Promise<T>): Promise<T> {
    this.assertStorage();
    try {
      return await operation();
    } catch (error) {
      if (error instanceof HttpException) throw error;
      throw xPostsStorageUnavailable();
    }
  }
}

function updatedNextSyncAt(
  account: XPostAccount,
  enabled: boolean,
  interval: number,
): Date | null {
  if (!enabled || account.availability !== 'public') return null;
  if (!account.enabled) return new Date();
  if (
    interval === account.intervalMinutes ||
    account.pendingScan ||
    account.lastErrorCode
  ) {
    return account.nextSyncAt;
  }
  const now = Date.now();
  const last = account.lastSuccessAt?.getTime() ?? 0;
  return new Date(Math.max(now, last + interval * 60_000));
}

export function xSearchQuery(
  username: string,
  sinceId?: string | null,
): string {
  const base = 'from:' + username + ' -filter:replies';
  return sinceId ? base + ' since_id:' + sinceId : base;
}

export function assertTweetAuthors(
  tweets: SocialDataTweet[],
  id: string,
): void {
  if (tweets.some((tweet) => tweet.authorId !== id))
    throw accountIdentityError();
}

function accountIdentityError() {
  return new XPostsError(
    'x_account_identity_conflict',
    '推文作者与绑定账号不符，请重新校验',
    409,
  );
}

function accountProtectedError() {
  return new XPostsError('x_account_not_public', '该账号目前为受保护账号', 422);
}

export function isAccountReviewError(
  error: unknown,
): error is AccountReviewError {
  return (
    error instanceof XPostsError &&
    accountReviewCodes.some((code) => code === error.code)
  );
}

export function reviewAccount(error: XPostsError, actor: string) {
  return {
    availability: 'review_required' as const,
    nextSyncAt: null,
    lastErrorCode: error.code,
    updatedBy: actor,
  };
}

function iso(value: Date | null): string | null {
  return value?.toISOString() ?? null;
}

function syncStatus(account: XPostAccount): XPostsSyncStatus {
  if (!account.enabled) return 'paused';
  const time = account.lastSuccessAt?.getTime();
  if (
    account.lastErrorCode ||
    (time !== undefined &&
      Date.now() - time > account.intervalMinutes * 120_000)
  ) {
    return 'delayed';
  }
  return time === undefined ? 'pending' : 'ready';
}

function accountInfo(account: XPostAccountInfo): XPostAccountInfo {
  return {
    username: account.username,
    displayName: account.displayName,
    avatarUrl: account.avatarUrl,
  };
}

function adminAccount(account: XPostAccount): AdminXPostAccount {
  return {
    ...accountInfo(account),
    id: account._id,
    enabled: account.enabled,
    visible: account.visible,
    removedAt: iso(account.removedAt ?? null),
    intervalMinutes: account.intervalMinutes,
    availability: account.availability,
    revision: account.revision,
    status: syncStatus(account),
    lastAttemptAt: iso(account.lastAttemptAt),
    lastSuccessAt: iso(account.lastSuccessAt),
    nextSyncAt: iso(account.nextSyncAt),
    pendingPages: !!account.pendingScan,
    consecutiveFailures: account.consecutiveFailures,
    lastErrorCode: account.lastErrorCode,
  };
}

function postItem(row: XPost): XPostItem {
  return {
    tweetId: row._id,
    type: row.type,
    text: row.text,
    publishedAt: row.publishedAt.toISOString(),
    url: row.url,
    quoteUrl: row.quoteUrl,
    quote: row.quote ?? null,
    media: row.media,
  };
}

function invalidCursor() {
  return new XPostsError('x_invalid_cursor', '分页游标无效', 400);
}

function encodeCursor(value: unknown): string {
  return Buffer.from(JSON.stringify(value)).toString('base64url');
}

function decodeCursor<T>(cursor: string, schema: z.ZodType<T>): T {
  try {
    const data = Buffer.from(cursor, 'base64url');
    if (data.toString('base64url') === cursor) {
      const value = schema.safeParse(JSON.parse(data.toString('utf8')));
      if (value.success) return value.data;
    }
  } catch {
    throw invalidCursor();
  }
  throw invalidCursor();
}
