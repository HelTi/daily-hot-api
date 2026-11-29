import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import {
  AdminSession,
  AdminSessionDocument,
} from '../schemas/admin-session.schema';

export interface InsertAdminSessionInput {
  /** 会话标识的 SHA-256 摘要，直接作为 `_id`。 */
  id: string;
  /** 凭据版本标签；账号、密码或会话密钥轮换后旧会话据此失效。 */
  credentialLabel: string;
  expiresAt: Date;
}

export interface AdminSessionRecord {
  id: string;
  credentialLabel: string;
  createdAt: Date;
  expiresAt: Date;
}

@Injectable()
export class AdminSessionRepository {
  constructor(
    @InjectModel(AdminSession.name)
    private readonly adminSessionModel: Model<AdminSessionDocument>,
  ) {}

  async insert(input: InsertAdminSessionInput): Promise<void> {
    await this.adminSessionModel.create({
      _id: input.id,
      credentialLabel: input.credentialLabel,
      createdAt: new Date(),
      expiresAt: input.expiresAt,
    });
  }

  async findById(id: string): Promise<AdminSessionRecord | null> {
    const doc = await this.adminSessionModel.findById(id).lean();
    if (!doc) return null;

    return {
      id: doc._id,
      credentialLabel: doc.credentialLabel,
      createdAt: doc.createdAt,
      expiresAt: doc.expiresAt,
    };
  }

  async deleteById(id: string): Promise<void> {
    await this.adminSessionModel.deleteOne({ _id: id });
  }
}
