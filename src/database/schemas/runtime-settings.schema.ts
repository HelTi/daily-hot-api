import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { Document, Schema as MongooseSchema, SchemaTypes } from 'mongoose';

export type RuntimeSettingsDocument = RuntimeSettings & Document;

/** 一次后台提交的审计记录：只保留键名，不保存任何设置值或凭据。 */
export interface RuntimeSettingsChange {
  revision: number;
  at: Date;
  actor: string;
  setKeys: string[];
  resetKeys: string[];
}

const RuntimeSettingsChangeSchema = new MongooseSchema<RuntimeSettingsChange>(
  {
    revision: { type: Number, required: true },
    at: { type: Date, required: true },
    actor: { type: String, required: true },
    setKeys: { type: [String], default: [] },
    resetKeys: { type: [String], default: [] },
  },
  { _id: false },
);

/**
 * 运行时配置的唯一文档（`_id = "global"`）。
 *
 * 整个覆盖集和最近 100 条变更记录放在同一文档里，用单文档原子写保证
 * 「版本递增 + 覆盖集替换 + 审计追加」要么全成功要么全失败。
 */
@Schema({
  collection: 'runtime_settings',
  versionKey: false,
  bufferCommands: false,
})
export class RuntimeSettings {
  @Prop({ type: String, required: true })
  _id: string;

  @Prop({ type: Number, required: true, default: 1 })
  schemaVersion: number;

  @Prop({ type: Number, required: true })
  revision: number;

  /**
   * 只含被后台显式覆盖的键；键名与取值由业务注册表校验。
   * 必须用 Mixed 原样保存类型化 JSON 值，不能按子文档做类型转换。
   */
  @Prop({ type: SchemaTypes.Mixed, default: {} })
  overrides: Record<string, unknown>;

  @Prop({ type: [RuntimeSettingsChangeSchema], default: [] })
  changes: RuntimeSettingsChange[];

  @Prop({ type: Date, required: true })
  updatedAt: Date;
}

export const RuntimeSettingsSchema =
  SchemaFactory.createForClass(RuntimeSettings);
