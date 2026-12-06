import {
  CallHandler,
  CanActivate,
  ExecutionContext,
  Injectable,
  NestInterceptor,
  NotFoundException,
} from '@nestjs/common';
import type { Response } from 'express';
import { Observable } from 'rxjs';
import { WorkflowsConfigService } from './workflows.config';

/**
 * 公开读入口门控：`WORKFLOWS_ENABLED=false` 或 `ADMIN_MODE=off` 时统一返回 404，
 * 并确保在抛出异常前已写入 `Cache-Control: no-store`。
 */
@Injectable()
export class WorkflowsActiveGuard implements CanActivate {
  constructor(private readonly config: WorkflowsConfigService) {}

  canActivate(context: ExecutionContext): boolean {
    const response = context.switchToHttp().getResponse<Response>();
    response.setHeader('Cache-Control', 'no-store');
    if (!this.config.active) {
      throw new NotFoundException('Not Found');
    }
    return true;
  }
}

/**
 * 全路径禁止缓存拦截器：在处理器执行前写入 `Cache-Control: no-store`，
 * 保障 200 / 204 / 404 / 503 响应均携带 `no-store`，防止已撤回期次被浏览器或 CDN 缓存。
 */
@Injectable()
export class FeedNoStoreInterceptor implements NestInterceptor {
  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    context
      .switchToHttp()
      .getResponse<Response>()
      .setHeader('Cache-Control', 'no-store');
    return next.handle();
  }
}
