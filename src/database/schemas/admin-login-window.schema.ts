import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { Document } from 'mongoose';

export type AdminLoginWindowDocument = AdminLoginWindow & Document;

/**
 * 登录尝试计数窗口。
 *
 * `_id` 由「来源地址摘要 + 固定时间窗」组成，用 `$inc` 原子累加；
 * `expiresAt` 上的 TTL 索引只负责回收旧窗口，计数有效性由应用按时间窗判断。
 */
@Schema({
  collection: 'admin_login_windows',
  versionKey: false,
  bufferCommands: false,
})
export class AdminLoginWindow {
  @Prop({ type: String, required: true })
  _id: string;

  @Prop({ type: Number, required: true })
  count: number;

  @Prop({ type: Date, required: true })
  expiresAt: Date;
}

export const AdminLoginWindowSchema =
  SchemaFactory.createForClass(AdminLoginWindow);

AdminLoginWindowSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });
