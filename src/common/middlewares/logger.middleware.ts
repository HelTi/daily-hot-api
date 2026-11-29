import { Injectable, Logger, NestMiddleware } from '@nestjs/common';
import type { NextFunction, Request, Response } from 'express';

@Injectable()
export class LoggerMiddleware implements NestMiddleware {
  private readonly logger: Logger;
  constructor() {
    this.logger = new Logger('daily-hot-api');
  }
  use(req: Request, res: Response, next: NextFunction) {
    // 管理接口的查询串可能含配置值，日志只留方法、去查询串的路径和结果码；
    // 变更审计走 runtime_settings.changes，不靠访问日志。
    const isAdminRequest =
      req.path === '/api/admin' || req.path.startsWith('/api/admin/');
    if (isAdminRequest) {
      res.once('finish', () => {
        this.logger.log(
          `管理请求: ${req.method} ${req.path} -> ${res.statusCode}`,
        );
      });
      next();
      return;
    }

    const info = `访问ip:${req.ip}，访问路径:${req.originalUrl}`;
    this.logger.log(info);
    next();
  }
}
