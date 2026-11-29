import {
  HttpException,
  Injectable,
  Logger,
  ServiceUnavailableException,
} from '@nestjs/common';
import { createHash, createHmac, randomBytes } from 'crypto';
import { AdminSessionRepository } from '../../database/repositories/admin-session.repository';
import { AdminLoginWindowRepository } from '../../database/repositories/admin-login-window.repository';
import type { AdminSessionInfo } from '../contracts';
import {
  constantTimeEquals,
  getPreparedAdminRuntime,
} from './admin-credentials';

/** 登录限流：15 分钟一个时间窗，每窗最多 10 次尝试。 */
const LOGIN_WINDOW_MS = 15 * 60 * 1000;
const LOGIN_MAX_ATTEMPTS = 10;

/**
 * 计数窗口过期后多留 60 秒再让 TTL 清理，避免边界上正好被 Mongo 后台线程删掉
 * 而让同一个窗口重新从 0 开始计数。
 */
const LOGIN_WINDOW_GRACE_MS = 60 * 1000;

const SESSION_TTL_MS = 8 * 60 * 60 * 1000;

/** 会话在数据库中只保存标识的摘要，泄露数据库也拿不到可用的 Cookie 值。 */
export interface AdminSessionRecord {
  id: string;
  credentialLabel: string;
  createdAt: Date;
  expiresAt: Date;
}

export interface LoginAttemptGate {
  allowed: boolean;
  retryAfterSeconds: number;
}

@Injectable()
export class AdminSessionService {
  private readonly logger = new Logger(AdminSessionService.name);

  constructor(
    private readonly sessionRepository: AdminSessionRepository,
    private readonly loginWindowRepository: AdminLoginWindowRepository,
  ) {}

  /**
   * 登录尝试的原子计数。
   *
   * 在验证密码**之前**计数：否则暴力破解者只要一直失败就可以无限尝试。
   * 超过上限时返回 429 需要的 `Retry-After` 秒数。
   */
  async consumeLoginAttempt(clientIp: string): Promise<LoginAttemptGate> {
    const now = Date.now();
    const windowStart = Math.floor(now / LOGIN_WINDOW_MS) * LOGIN_WINDOW_MS;
    const windowEnd = windowStart + LOGIN_WINDOW_MS;
    const expiresAt = new Date(windowEnd + LOGIN_WINDOW_GRACE_MS);
    const id = `${hashIp(clientIp)}:${windowStart}`;

    const count = await this.withStorage(() =>
      this.loginWindowRepository.increment(id, expiresAt),
    );

    if (count > LOGIN_MAX_ATTEMPTS) {
      return {
        allowed: false,
        retryAfterSeconds: Math.max(1, Math.ceil((windowEnd - now) / 1000)),
      };
    }
    return { allowed: true, retryAfterSeconds: 0 };
  }

  /** 签发新会话：返回明文标识（只写进 Cookie）、摘要与过期时间。 */
  async createSession(): Promise<{
    token: string;
    sessionId: string;
    expiresAt: Date;
  }> {
    const runtime = getPreparedAdminRuntime();
    const token = randomBytes(32).toString('base64url');
    const sessionId = hashSessionToken(token);
    const expiresAt = new Date(Date.now() + SESSION_TTL_MS);
    await this.withStorage(() =>
      this.sessionRepository.insert({
        id: sessionId,
        credentialLabel: runtime.credentialLabel,
        expiresAt,
      }),
    );
    return { token, sessionId, expiresAt };
  }

  /**
   * 校验会话。
   *
   * 三条都要满足：记录存在、未过期、凭据版本标签与当前一致。
   * 过期判定由应用完成（TTL 索引只负责后台清理，Mongo 的删除线程每 60 秒才跑一次）。
   */
  async findValidSession(
    token: string | undefined,
  ): Promise<AdminSessionRecord | null> {
    if (!token) return null;
    const id = hashSessionToken(token);
    const record = await this.withStorage(() =>
      this.sessionRepository.findById(id),
    );
    if (!record) return null;

    const runtime = getPreparedAdminRuntime();
    const expired = record.expiresAt.getTime() <= Date.now();
    const credentialChanged = !constantTimeEquals(
      record.credentialLabel,
      runtime.credentialLabel,
    );
    if (expired || credentialChanged) {
      await this.revokeById(id);
      return null;
    }
    return record as AdminSessionRecord;
  }

  /** 退出：先删记录，再清浏览器 Cookie（控制器负责后者）。 */
  async revoke(token: string | undefined): Promise<void> {
    if (!token) return;
    await this.withStorage(() =>
      this.sessionRepository.deleteById(hashSessionToken(token)),
    );
  }

  private async revokeById(id: string): Promise<void> {
    try {
      await this.sessionRepository.deleteById(id);
    } catch (error) {
      // 失效会话删不掉不影响「已失效」这个结论，只记录。
      this.logger.warn(
        `清理失效会话失败: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }

  /** 由会话标识派生的 CSRF 令牌；同一会话可随时重新获取。 */
  csrfTokenFor(sessionId: string): string {
    const runtime = getPreparedAdminRuntime();
    return createHmac('sha256', runtime.sessionSecret)
      .update(JSON.stringify(['dha:admin-csrf:v1', sessionId]))
      .digest('base64url');
  }

  verifyCsrfToken(sessionId: string, provided: string): boolean {
    return constantTimeEquals(this.csrfTokenFor(sessionId), provided);
  }

  /** 会话恢复与登录成功统一的响应体。 */
  buildSessionInfo(
    session: Pick<AdminSessionRecord, 'id' | 'expiresAt'>,
  ): AdminSessionInfo {
    return {
      username: getPreparedAdminRuntime().username,
      expiresAt: session.expiresAt.toISOString(),
      csrfToken: this.csrfTokenFor(session.id),
    };
  }

  /**
   * 管理接口依赖主库做会话校验；存储不可用时统一 503，让客户端保留草稿并重试，
   * 而不是误以为是凭据错误把人踢回登录页。
   */
  private async withStorage<T>(operation: () => Promise<T>): Promise<T> {
    try {
      return await operation();
    } catch (error) {
      if (error instanceof HttpException) throw error;
      const reason = error instanceof Error ? error.message : String(error);
      this.logger.error(`管理存储不可用: ${reason}`);
      throw new ServiceUnavailableException({
        code: 'unavailable',
        message: '管理存储暂不可用，请稍后重试',
      });
    }
  }
}

function hashSessionToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

function hashIp(clientIp: string): string {
  return createHash('sha256').update(clientIp).digest('hex');
}
