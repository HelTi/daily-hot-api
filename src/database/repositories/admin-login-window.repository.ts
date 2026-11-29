import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import {
  AdminLoginWindow,
  AdminLoginWindowDocument,
} from '../schemas/admin-login-window.schema';

@Injectable()
export class AdminLoginWindowRepository {
  constructor(
    @InjectModel(AdminLoginWindow.name)
    private readonly adminLoginWindowModel: Model<AdminLoginWindowDocument>,
  ) {}

  /**
   * 原子累加一个时间窗的登录尝试次数，返回累加后的计数。
   *
   * 首次调用走 `$setOnInsert` 建文档并同时 `$inc`；两个请求同时首次 upsert
   * 时只有一个能插入，另一个抛重复主键错误，重试一次就会命中已存在的文档、
   * 只走 `$inc` 分支。`expiresAt` 只在插入时写入，同一窗口内保持不变。
   */
  async increment(id: string, expiresAt: Date): Promise<number> {
    try {
      return await this.incrementOnce(id, expiresAt);
    } catch (error) {
      if (!isDuplicateKeyError(error)) throw error;
      return this.incrementOnce(id, expiresAt);
    }
  }

  private async incrementOnce(id: string, expiresAt: Date): Promise<number> {
    const updated = await this.adminLoginWindowModel
      .findOneAndUpdate(
        { _id: id },
        {
          $inc: { count: 1 },
          $setOnInsert: { expiresAt },
        },
        // schema 里 count / expiresAt 没有默认值，关掉默认值注入避免与 $inc 冲突。
        { upsert: true, new: true, setDefaultsOnInsert: false },
      )
      .lean();

    return updated?.count ?? 0;
  }
}

function isDuplicateKeyError(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    (error as { code?: unknown }).code === 11000
  );
}
