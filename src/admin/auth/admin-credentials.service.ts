import { Injectable } from '@nestjs/common';
import {
  getPreparedAdminRuntime,
  verifyPreparedAdminCredentials,
} from './admin-credentials';

/**
 * 管理员凭据的注入式封装。
 *
 * 真正的凭据在 `bootstrap()` 阶段从服务端 `.env` 加载（见 `admin-credentials.ts`），
 * 这里只暴露校验与只读元数据，避免各处直接读进程环境变量。
 */
@Injectable()
export class AdminCredentialsService {
  get username(): string {
    return getPreparedAdminRuntime().username;
  }

  /** 已规范化的后台 Origin，写请求的 Origin 必须与它完全一致。 */
  get origin(): string {
    return getPreparedAdminRuntime().origin;
  }

  verify(username: string, password: string): Promise<boolean> {
    return verifyPreparedAdminCredentials(username, password);
  }
}
