import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { Document } from 'mongoose';

export type AdminSessionDocument = AdminSession & Document;

/**
 * 管理员会话：`_id` 是随机会话标识的 SHA-256 摘要，库里不保存原始 Cookie。
 *
 * TTL 索引只负责清理过期文档；是否过期由应用在每次校验时按 `expiresAt` 判断，
 * 不能依赖 TTL 的删除时机（MongoDB 后台任务每 60 秒才扫一次）。
 */
@Schema({
  collection: 'admin_sessions',
  versionKey: false,
  bufferCommands: false,
})
export class AdminSession {
  @Prop({ type: String, required: true })
  _id: string;

  /** 凭据版本标签：账号、密码或会话密钥变更后旧会话据此失效。 */
  @Prop({ type: String, required: true })
  credentialLabel: string;

  @Prop({ type: Date, required: true })
  createdAt: Date;

  @Prop({ type: Date, required: true })
  expiresAt: Date;
}

export const AdminSessionSchema = SchemaFactory.createForClass(AdminSession);

AdminSessionSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });
