import { createParamDecorator, ExecutionContext } from '@nestjs/common';
import type { AdminRequest } from './admin.guards';

/** 取出当前请求已校验的会话（由 `AdminSessionGuard` 挂载）。 */
export const CurrentAdminSession = createParamDecorator(
  (_data: unknown, context: ExecutionContext) => {
    const request = context.switchToHttp().getRequest<AdminRequest>();
    return request.adminSession;
  },
);
