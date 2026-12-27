import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpException,
  HttpStatus,
  Optional,
  Post,
  Req,
  Res,
  UnauthorizedException,
  UseFilters,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import type { Request, Response } from 'express';
import { XPostsConfigService } from '../../x-posts/x-posts.config';
import { WorkflowsConfigService } from '../../workflows/workflows.config';
import { MonitorsConfigService } from '../../monitors/monitors.config';
import {
  AdminExceptionFilter,
  AdminNoStoreInterceptor,
} from '../admin-exception.filter';
import type { AdminSessionInfo } from '../contracts';
import { AdminLoginDto } from '../dto/admin.dto';
import {
  buildClearSessionCookie,
  buildSessionCookie,
  readSessionToken,
  shouldUseSecureCookie,
} from './admin-cookie';
import { AdminCredentialsService } from './admin-credentials.service';
import { CurrentAdminSession } from './admin.decorators';
import {
  AdminCsrfGuard,
  AdminModeGuard,
  AdminOriginGuard,
  AdminSessionContext,
  AdminSessionGuard,
} from './admin.guards';
import { AdminSessionService } from './admin-session.service';

/**
 * 登录、会话恢复与退出。
 *
 * 命名空间闸门（`AdminModeGuard`）在所有管理控制器上重复声明而不是全局注册：
 * 公开 API 的 Guard 链保持原样，`ADMIN_MODE=off/read` 时这些路由返回 404。
 */
@Controller('api/admin/auth')
@UseFilters(AdminExceptionFilter)
@UseInterceptors(AdminNoStoreInterceptor)
export class AdminAuthController {
  constructor(
    private readonly credentials: AdminCredentialsService,
    private readonly sessions: AdminSessionService,
    private readonly xPostsConfig: XPostsConfigService,
    @Optional() private readonly workflowsConfig?: WorkflowsConfigService,
    @Optional() private readonly monitorsConfig?: MonitorsConfigService,
  ) {}

  @Post('login')
  @HttpCode(HttpStatus.OK)
  @UseGuards(AdminModeGuard, AdminOriginGuard)
  async login(
    @Body() dto: AdminLoginDto,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ): Promise<AdminSessionInfo> {
    // 计数在验证密码之前：否则失败尝试不受限制。
    const clientIp =
      request.ip ?? request.socket.remoteAddress ?? 'unknown-address';
    const gate = await this.sessions.consumeLoginAttempt(clientIp);
    if (!gate.allowed) {
      throw new HttpException(
        {
          code: 'rate_limited',
          message: `登录尝试过于频繁，请在 ${gate.retryAfterSeconds} 秒后重试`,
          retryAfterSeconds: gate.retryAfterSeconds,
        },
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }

    const valid = await this.credentials.verify(dto.username, dto.password);
    if (!valid) {
      // 统一提示，不区分账号不存在与密码错误。
      throw new UnauthorizedException({
        code: 'unauthenticated',
        message: '用户名或密码错误',
      });
    }

    const { token, sessionId, expiresAt } = await this.sessions.createSession();
    response.setHeader(
      'Set-Cookie',
      buildSessionCookie(token, shouldUseSecureCookie()),
    );
    return this.sessionResponse({ id: sessionId, expiresAt });
  }

  /** 页面刷新时恢复登录态；同时重新下发 CSRF 令牌（令牌只存在页面内存里）。 */
  @Get('session')
  @UseGuards(AdminModeGuard, AdminSessionGuard)
  getSession(
    @CurrentAdminSession() session: AdminSessionContext,
  ): AdminSessionInfo {
    return this.sessionResponse(session);
  }

  private sessionResponse(session: AdminSessionContext): AdminSessionInfo {
    const info = this.sessions.buildSessionInfo(session);
    return {
      ...info,
      ...(this.xPostsConfig.enabled ? { xPostsEnabled: true as const } : {}),
      ...(this.workflowsConfig?.manageEnabled
        ? { workflowsEnabled: true as const }
        : {}),
      ...(this.monitorsConfig?.manageEnabled
        ? { monitorsEnabled: true as const }
        : {}),
    };
  }

  @Post('logout')
  @HttpCode(HttpStatus.NO_CONTENT)
  @UseGuards(
    AdminModeGuard,
    AdminOriginGuard,
    AdminSessionGuard,
    AdminCsrfGuard,
  )
  async logout(
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ): Promise<void> {
    // 先删记录再清 Cookie：顺序反了会让「退出」在失败时看起来成功。
    await this.sessions.revoke(readSessionToken(request.headers.cookie));
    response.setHeader(
      'Set-Cookie',
      buildClearSessionCookie(shouldUseSecureCookie()),
    );
  }
}
