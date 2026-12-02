import {
  ArgumentsHost,
  Catch,
  ExceptionFilter,
  HttpException,
  HttpStatus,
  Injectable,
  Logger,
  NestInterceptor,
  ExecutionContext,
  CallHandler,
} from '@nestjs/common';
import type { Response } from 'express';
import { Observable } from 'rxjs';
import type { AdminErrorBody, AdminFieldError } from './contracts';

/**
 * 管理 API 的统一错误体。
 *
 * 公开 API 仍然使用 Nest 默认结构（避免影响既有调用方）；这里只把
 * `/api/admin` 的异常整理成 `{code, message, fieldErrors?, currentRevision?}`，
 * 前端因此只需要实现一套错误映射。
 */

const DEFAULT_MESSAGES: Record<
  number,
  { code: AdminErrorBody['code']; message: string }
> = {
  400: { code: 'invalid_request', message: '请求参数不合法' },
  401: { code: 'unauthenticated', message: '需要登录' },
  403: { code: 'forbidden', message: '请求被拒绝' },
  404: { code: 'not_found', message: 'Not Found' },
  409: { code: 'revision_conflict', message: '配置已被其他修改更新' },
  410: { code: 'workflow_snapshot_expired', message: '关联的证据快照已过期' },
  413: { code: 'invalid_request', message: '请求体过大' },
  415: {
    code: 'unsupported_media_type',
    message: '请求体必须是 application/json',
  },
  422: {
    code: 'workflow_spec_invalid',
    message: '提交的工作流定义或参数不满足语义要求',
  },
  429: { code: 'rate_limited', message: '请求过于频繁，请稍后再试' },
  503: { code: 'unavailable', message: '服务暂不可用，请稍后重试' },
};

@Catch()
export class AdminExceptionFilter implements ExceptionFilter {
  private readonly logger = new Logger(AdminExceptionFilter.name);

  catch(exception: unknown, host: ArgumentsHost): void {
    const response = host.switchToHttp().getResponse<Response>();
    // 管理响应一律不缓存：配置与会话信息都不应进入浏览器或中间层缓存。
    response.setHeader('Cache-Control', 'no-store');

    if (!(exception instanceof HttpException)) {
      this.logger.error(
        `管理接口内部错误: ${
          exception instanceof Error
            ? (exception.stack ?? exception.message)
            : String(exception)
        }`,
      );
      response.status(HttpStatus.INTERNAL_SERVER_ERROR).json({
        code: 'internal_error',
        message: '服务器内部错误',
      } satisfies AdminErrorBody);
      return;
    }

    const status = exception.getStatus();
    const body = this.toBody(exception, status);
    if (status === 429 && body.retryAfterSeconds) {
      response.setHeader('Retry-After', String(body.retryAfterSeconds));
    }
    response.status(status).json(body);
  }

  private toBody(exception: HttpException, status: number): AdminErrorBody {
    const payload = exception.getResponse();

    if (typeof payload === 'object' && payload !== null) {
      const record = payload as Record<string, unknown>;

      // 我们自己抛出的结构化异常已经符合契约。
      if (typeof record.code === 'string') {
        return {
          ...(record as unknown as AdminErrorBody),
          message:
            typeof record.message === 'string'
              ? record.message
              : (DEFAULT_MESSAGES[status]?.message ?? '请求失败'),
        };
      }

      // ValidationPipe 的默认结构：{ message: string[], error, statusCode }。
      // 每条 message 由 class-validator 生成，通常以属性名开头。
      if (Array.isArray(record.message)) {
        const fieldErrors: AdminFieldError[] = record.message.map(
          (message: unknown) => {
            const text = String(message);
            const field = text.split(' ')[0] ?? '';
            return { field, message: text };
          },
        );
        return {
          code: DEFAULT_MESSAGES[status]?.code ?? 'invalid_request',
          message: DEFAULT_MESSAGES[status]?.message ?? '请求参数不合法',
          fieldErrors,
        };
      }

      if (typeof record.message === 'string') {
        const fallback = DEFAULT_MESSAGES[status];
        return {
          code: fallback?.code ?? 'invalid_request',
          message: record.message,
        };
      }
    }

    const fallback = DEFAULT_MESSAGES[status];
    return {
      code: fallback?.code ?? 'invalid_request',
      message:
        fallback?.message ??
        (typeof payload === 'string' ? payload : '请求失败'),
    };
  }
}

/** 给成功响应也加上 `Cache-Control: no-store`。 */
@Injectable()
export class AdminNoStoreInterceptor implements NestInterceptor {
  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    context
      .switchToHttp()
      .getResponse<Response>()
      .setHeader('Cache-Control', 'no-store');
    return next.handle();
  }
}
