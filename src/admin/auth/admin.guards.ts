import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
  NotFoundException,
  UnauthorizedException,
  UnsupportedMediaTypeException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Request } from 'express';
import type { AdminModeValue } from '../../config/validation.schema';
import { ADMIN_CSRF_HEADER, constantTimeEquals } from './admin-credentials';
import { AdminCredentialsService } from './admin-credentials.service';
import { readSessionToken } from './admin-cookie';
import { AdminSessionService } from './admin-session.service';

/** 已校验会话在请求上的挂载点。 */
export interface AdminSessionContext {
  id: string;
  expiresAt: Date;
}

export interface AdminRequest extends Request {
  adminSession?: AdminSessionContext;
}

/**
 * 部署模式闸门：只有 `manage` 才存在管理入口。
 *
 * 404 而不是 403：非管理实例不应暴露「这里有后台」这一事实。
 * 必须排在所有其他 Guard 之前。
 */
@Injectable()
export class AdminModeGuard implements CanActivate {
  private readonly mode: AdminModeValue;

  constructor(configService: ConfigService) {
    this.mode = configService.getOrThrow<AdminModeValue>('ADMIN_MODE');
  }

  canActivate(): boolean {
    if (this.mode !== 'manage') {
      throw new NotFoundException({
        code: 'not_found',
        message: 'Not Found',
      });
    }
    return true;
  }
}

/**
 * 写请求的来源校验。
 *
 * - `Origin` 必须与 `ADMIN_ORIGIN` 完全一致（缺失或 `null` 一律拒绝）；
 * - 带请求体时 Content-Type 必须是 `application/json`，否则 415。
 *
 * 读请求不要求 Origin：同源 GET 浏览器不会带这个头。
 */
@Injectable()
export class AdminOriginGuard implements CanActivate {
  constructor(private readonly credentials: AdminCredentialsService) {}

  canActivate(context: ExecutionContext): boolean {
    const request = context.switchToHttp().getRequest<Request>();
    const method = request.method.toUpperCase();
    if (method === 'GET' || method === 'HEAD' || method === 'OPTIONS') {
      return true;
    }

    const origin = request.headers.origin;
    if (
      typeof origin !== 'string' ||
      !constantTimeEquals(origin, this.credentials.origin)
    ) {
      throw new ForbiddenException({
        code: 'forbidden',
        message: '请求来源校验失败',
      });
    }

    const hasBody =
      request.headers['transfer-encoding'] !== undefined ||
      Number(request.headers['content-length'] ?? 0) > 0;
    if (hasBody) {
      const contentType = String(request.headers['content-type'] ?? '')
        .split(';')[0]
        .trim()
        .toLowerCase();
      if (contentType !== 'application/json') {
        throw new UnsupportedMediaTypeException({
          code: 'unsupported_media_type',
          message: '请求体必须是 application/json',
        });
      }
    }
    return true;
  }
}

/**
 * 会话校验。
 *
 * 每次请求都回查主库：只有这样才能做到「退出 / 过期 / 轮换密码后立即失效」。
 * 会话标识的摘要存在 Mongo，清理靠 TTL 索引，判定靠应用时间。
 */
@Injectable()
export class AdminSessionGuard implements CanActivate {
  constructor(private readonly sessions: AdminSessionService) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<AdminRequest>();
    const token = readSessionToken(request.headers.cookie);
    const session = await this.sessions.findValidSession(token);
    if (!session) {
      throw new UnauthorizedException({
        code: 'unauthenticated',
        message: '会话已失效，请重新登录',
      });
    }
    request.adminSession = {
      id: session.id,
      expiresAt: session.expiresAt,
    };
    return true;
  }
}

/**
 * CSRF 校验。
 *
 * 令牌由会话密钥与随机会话标识派生，只存在内存里（页面刷新时通过
 * `GET /auth/session` 重新获取），不写 Cookie、不落 localStorage。
 * 必须排在 `AdminSessionGuard` 之后。
 */
@Injectable()
export class AdminCsrfGuard implements CanActivate {
  constructor(private readonly sessions: AdminSessionService) {}

  canActivate(context: ExecutionContext): boolean {
    const request = context.switchToHttp().getRequest<AdminRequest>();
    const session = request.adminSession;
    if (!session) {
      throw new UnauthorizedException({
        code: 'unauthenticated',
        message: '会话已失效，请重新登录',
      });
    }
    const header = request.headers[ADMIN_CSRF_HEADER];
    const provided = Array.isArray(header) ? header[0] : header;
    if (
      typeof provided !== 'string' ||
      provided.length === 0 ||
      !this.sessions.verifyCsrfToken(session.id, provided)
    ) {
      throw new ForbiddenException({
        code: 'forbidden',
        message: 'CSRF 校验失败，请重新加载页面后再试',
      });
    }
    return true;
  }
}
