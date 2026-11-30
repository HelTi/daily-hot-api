import { HttpService } from '@nestjs/axios';
import { Injectable, Logger } from '@nestjs/common';
import { isAxiosError } from 'axios';
import { firstValueFrom } from 'rxjs';
import { z } from 'zod';
import {
  XPostUsageBlock,
  XPostUsageRepository,
  xPostsUsageWindow,
} from '../database/repositories/x-post-usage.repository';
import type { XPost } from '../database/schemas/x-post.schema';
import { XPostsConfigService } from './x-posts.config';
import { XPostsError, xPostsStorageUnavailable } from './x-posts.errors';
import { X_ID, X_USERNAME } from './x-posts.input';
import type { XPostAccountInfo, XPostMedia, XPostQuote } from './x-posts.types';

const SOCIALDATA_ORIGIN = 'https://api.socialdata.tools';
const MAX_RESPONSE_BYTES = 4 * 1024 * 1024;
export const SOCIALDATA_RESULT_PRICE_USD = 0.0002;

const userSchema = z.object({
  id_str: z.string().regex(X_ID),
  screen_name: z.string().regex(X_USERNAME),
});
const profileSchema = userSchema.extend({
  name: z.string(),
  profile_image_url_https: z.string().nullish(),
  protected: z.boolean(),
});
const mediaSchema = z.object({
  type: z.enum(['photo', 'video', 'animated_gif']),
  media_url_https: z.string(),
});
const mediaEntitiesSchema = z
  .object({ media: z.array(z.unknown()).nullish() })
  .nullish();
/** 引用帖就是一条完整推文，但只有展示需要的字段必须可靠。 */
const quotedTweetSchema = z.object({
  id_str: z.string().regex(X_ID),
  user: userSchema
    .extend({
      name: z.string().nullish(),
      profile_image_url_https: z.string().nullish(),
    })
    .nullish(),
  full_text: z.string().nullish(),
  text: z.string().nullish(),
  entities: mediaEntitiesSchema,
  extended_entities: mediaEntitiesSchema,
});
const tweetSchema = z.object({
  id_str: z.string().regex(X_ID),
  user: userSchema,
  tweet_created_at: z
    .string()
    .refine((value) => Number.isFinite(Date.parse(value))),
  full_text: z.string().nullish(),
  text: z.string().nullish(),
  in_reply_to_status_id_str: z.string().nullish(),
  retweeted_status: z.unknown(),
  is_quote_status: z.boolean().nullish(),
  quoted_status_id_str: z.string().regex(X_ID).nullish(),
  quoted_status: quotedTweetSchema.nullish(),
  entities: mediaEntitiesSchema,
  extended_entities: mediaEntitiesSchema,
});
const searchSchema = z.object({
  tweets: z.array(z.unknown()),
  next_cursor: z.string().max(4096).nullish(),
});

export interface SocialDataProfile extends XPostAccountInfo {
  id: string;
  protected: boolean;
}

export interface SocialDataTweet {
  id: string;
  authorId: string;
  post: XPost | null;
}

export interface SocialDataSearchPage {
  tweets: SocialDataTweet[];
  nextCursor: string | null;
}

@Injectable()
export class SocialDataClient {
  private readonly logger = new Logger(SocialDataClient.name);

  constructor(
    private readonly config: XPostsConfigService,
    private readonly http: HttpService,
    private readonly usage: XPostUsageRepository,
  ) {}

  assertConfigured(): void {
    if (!this.config.enabled) {
      throw new XPostsError('x_posts_disabled', 'X 帖子功能未开启', 404);
    }
    if (!this.config.apiKey) {
      throw new XPostsError(
        'x_provider_unconfigured',
        '请在服务端配置 SocialData API Key',
        503,
      );
    }
  }

  async assertAvailable(): Promise<void> {
    this.assertConfigured();
    const now = new Date();
    const { day, resetsAt } = xPostsUsageWindow(now);
    try {
      const [block, usage] = await Promise.all([
        this.usage.findBlock(now),
        this.usage.findDay(day),
      ]);
      if (block) throw this.blockError(block);
      if ((usage?.requests ?? 0) >= this.config.dailyRequestLimit) {
        throw this.blockError({
          code: 'x_request_budget_exhausted',
          retryAt: resetsAt,
        });
      }
    } catch (error) {
      if (error instanceof XPostsError) throw error;
      throw xPostsStorageUnavailable();
    }
  }

  async getProfile(
    usernameOrId: string,
    signal?: AbortSignal,
  ): Promise<SocialDataProfile> {
    const { data, day } = await this.request(
      '/twitter/user/' + encodeURIComponent(usernameOrId),
      {},
      signal,
    );
    await this.recordSuccess(day, null);
    const result = profileSchema.safeParse(data);
    if (!result.success) throw this.invalidResponse();
    const profile = result.data;
    return {
      id: profile.id_str,
      username: profile.screen_name,
      displayName: profile.name || profile.screen_name,
      avatarUrl: cdnUrl(profile.profile_image_url_https),
      protected: profile.protected,
    };
  }

  async search(
    query: string,
    cursor?: string | null,
    signal?: AbortSignal,
  ): Promise<SocialDataSearchPage> {
    const { data, day } = await this.request(
      '/twitter/search',
      { query, type: 'Latest', ...(cursor && { cursor }) },
      signal,
    );
    const result = searchSchema.safeParse(data);
    if (!result.success) throw this.invalidResponse();
    await this.recordSuccess(day, result.data.tweets.length);
    const tweets = z.array(tweetSchema).safeParse(result.data.tweets);
    if (!tweets.success) throw this.invalidResponse();
    return {
      tweets: tweets.data.map(toTweet),
      nextCursor: result.data.next_cursor || null,
    };
  }

  private async request(
    path: string,
    params: Record<string, string>,
    signal?: AbortSignal,
  ): Promise<{ data: unknown; day: string }> {
    this.assertConfigured();
    signal?.throwIfAborted();

    let reservation: Awaited<ReturnType<XPostUsageRepository['reserve']>>;
    try {
      reservation = await this.usage.reserve(
        this.config.dailyRequestLimit,
        new Date(),
      );
    } catch {
      throw xPostsStorageUnavailable();
    }
    if ('code' in reservation) throw this.blockError(reservation);
    const { day } = reservation;
    signal?.throwIfAborted();

    let response;
    try {
      response = await firstValueFrom(
        this.http.get<unknown>(SOCIALDATA_ORIGIN + path, {
          params,
          headers: {
            Authorization: 'Bearer ' + this.config.apiKey,
            Accept: 'application/json',
          },
          timeout: this.config.timeoutMs,
          maxContentLength: MAX_RESPONSE_BYTES,
          maxRedirects: 0,
          signal,
          validateStatus: () => true,
        }),
      );
    } catch (error) {
      signal?.throwIfAborted();
      const timedOut =
        isAxiosError(error) &&
        (error.code === 'ECONNABORTED' || error.code === 'ETIMEDOUT');
      throw new XPostsError(
        timedOut ? 'x_provider_timeout' : 'x_provider_network_error',
        timedOut ? 'SocialData 请求超时' : '无法连接 SocialData',
        502,
      );
    }

    if (response.status !== 200) {
      await this.reject(
        response.status,
        day,
        path,
        params.cursor,
        response.headers['retry-after'],
      );
    }
    return { data: response.data, day };
  }

  private async reject(
    status: number,
    day: string,
    path: string,
    cursor: string | undefined,
    retryAfter: unknown,
  ): Promise<never> {
    if (status === 429 || status === 402 || status === 401 || status === 403) {
      const code =
        status === 429
          ? 'x_provider_rate_limited'
          : status === 402
            ? 'x_provider_balance'
            : 'x_provider_auth';
      const retryAt =
        status === 429
          ? retryAfterDate(retryAfter)
          : new Date(Date.now() + 60 * 60_000);
      const block = { code, retryAt };
      try {
        await this.usage.block(day, block);
      } catch {
        throw xPostsStorageUnavailable();
      }
      throw this.blockError(block);
    }
    if (path.startsWith('/twitter/user/') && status === 404) {
      throw new XPostsError('x_account_not_found', '找不到该 X 账号', 404);
    }
    if (cursor && (status === 400 || status === 422)) {
      throw new XPostsError(
        'x_cursor_invalid',
        'SocialData 分页游标已失效',
        502,
      );
    }
    throw new XPostsError(
      'x_provider_error',
      'SocialData 暂时无法返回数据',
      502,
    );
  }

  private blockError(block: XPostUsageBlock): XPostsError {
    switch (block.code) {
      case 'x_request_budget_exhausted':
        return new XPostsError(
          block.code,
          '今日 SocialData 请求额度已用完',
          429,
          block.retryAt,
        );
      case 'x_provider_rate_limited':
        return new XPostsError(
          block.code,
          'SocialData 已限流',
          429,
          block.retryAt,
        );
      case 'x_provider_balance':
        return new XPostsError(
          block.code,
          'SocialData 余额不足',
          503,
          block.retryAt,
        );
      default:
        return new XPostsError(
          'x_provider_auth',
          '请检查 SocialData API Key 和权限',
          503,
          block.retryAt,
        );
    }
  }

  private invalidResponse(): XPostsError {
    return new XPostsError(
      'x_provider_invalid_response',
      'SocialData 返回的数据格式无效',
      502,
    );
  }

  private async recordSuccess(
    day: string,
    posts: number | null,
  ): Promise<void> {
    try {
      await this.usage.recordSuccess(day, posts);
    } catch {
      this.logger.warn('无法更新 SocialData 费用估算');
    }
  }
}

function retryAfterDate(value: unknown): Date {
  const now = Date.now();
  if (typeof value === 'string' || typeof value === 'number') {
    const seconds = Number(value);
    const retryAt = new Date(
      Number.isFinite(seconds)
        ? now + seconds * 1000
        : Date.parse(String(value)),
    );
    if (retryAt.getTime() > now) return retryAt;
  }
  return new Date(now + 60_000);
}

function cdnUrl(raw: string | null | undefined): string | null {
  if (!raw) return null;
  try {
    const url = new URL(raw);
    if (
      url.protocol === 'https:' &&
      (url.hostname === 'pbs.twimg.com' ||
        url.hostname === 'video.twimg.com') &&
      !url.username &&
      !url.password &&
      !url.port
    ) {
      return url.href;
    }
  } catch {
    return null;
  }
  return null;
}

interface MediaEntities {
  entities?: { media?: unknown[] | null } | null;
  extended_entities?: { media?: unknown[] | null } | null;
}

function collectMedia(tweet: MediaEntities): XPostMedia[] {
  const media: XPostMedia[] = [];
  for (const raw of tweet.extended_entities?.media ??
    tweet.entities?.media ??
    []) {
    const entry = mediaSchema.safeParse(raw);
    if (!entry.success) continue;
    const previewUrl = cdnUrl(entry.data.media_url_https);
    if (previewUrl) {
      media.push({
        kind: entry.data.type === 'photo' ? 'image' : 'video',
        previewUrl,
      });
    }
  }
  return media;
}

function statusUrl(username: string, id: string): string {
  return 'https://x.com/' + username + '/status/' + id;
}

function toQuote(quoted: z.infer<typeof quotedTweetSchema>): XPostQuote {
  const author = quoted.user
    ? {
        username: quoted.user.screen_name,
        displayName: quoted.user.name?.trim() || quoted.user.screen_name,
        avatarUrl: cdnUrl(quoted.user.profile_image_url_https),
      }
    : null;
  return {
    tweetId: quoted.id_str,
    url: statusUrl(author?.username ?? 'i', quoted.id_str),
    author,
    text: quoted.full_text ?? quoted.text ?? '',
    media: collectMedia(quoted),
  };
}

function toTweet(tweet: z.infer<typeof tweetSchema>): SocialDataTweet {
  const id = tweet.id_str;
  const authorId = tweet.user.id_str;
  if (tweet.retweeted_status != null || tweet.in_reply_to_status_id_str) {
    return { id, authorId, post: null };
  }
  const quoted = tweet.quoted_status;
  const quoteId = quoted?.id_str ?? tweet.quoted_status_id_str;
  return {
    id,
    authorId,
    post: {
      _id: id,
      xUserId: authorId,
      publishedAt: new Date(tweet.tweet_created_at),
      fetchedAt: new Date(),
      text: tweet.full_text ?? tweet.text ?? '',
      type: quoteId || tweet.is_quote_status ? 'quote' : 'original',
      url: statusUrl(tweet.user.screen_name, id),
      quoteUrl:
        quoteId == null
          ? null
          : statusUrl(quoted?.user?.screen_name ?? 'i', quoteId),
      quote: quoted ? toQuote(quoted) : null,
      media: collectMedia(tweet),
    },
  };
}
