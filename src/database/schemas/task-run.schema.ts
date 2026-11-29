import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { Document, SchemaTypes } from 'mongoose';

export type TaskRunDocument = TaskRun & Document;

export type TaskRunStatus = 'running' | 'success' | 'failed';
export type TaskRunTrigger = 'cron' | 'manual';

/**
 * 定时任务的一次执行记录。
 *
 * 只存「发生了什么」：任务键、触发方式、状态、起止时间、结构化摘要和错误。
 * 30 天后由 TTL 索引清理（后台分页最多看最近 30 天）。
 *
 * `taskKey + status='running'` 上有唯一部分索引：同一任务在集群内同时只能
 * 有一次执行，Cron 与手动触发共用同一把锁。进程崩溃留下的 running 记录由
 * `TaskRunsService` 在下次触发前按 `staleAfterMinutes` 自动标记失败。
 */
@Schema({ collection: 'task_runs', versionKey: false, bufferCommands: false })
export class TaskRun {
  /** randomUUID()：既是执行记录 id，也是触发接口返回给前端的 runId。 */
  @Prop({ type: String, required: true })
  _id: string;

  @Prop({ type: String, required: true })
  taskKey: string;

  @Prop({ type: String, required: true, enum: ['cron', 'manual'] })
  trigger: TaskRunTrigger;

  @Prop({
    type: String,
    required: true,
    enum: ['running', 'success', 'failed'],
  })
  status: TaskRunStatus;

  @Prop({ type: Date, required: true })
  startedAt: Date;

  @Prop({ type: Date })
  finishedAt?: Date;

  @Prop({ type: Number })
  durationMs?: number;

  /** `scheduler`（Cron）或 `admin`（后台手动触发）。 */
  @Prop({ type: String })
  actor?: string;

  /** 各任务自己的摘要字段，用 Mixed 原样保存。 */
  @Prop({ type: SchemaTypes.Mixed })
  summary?: Record<string, unknown>;

  @Prop({ type: String })
  error?: string;
}

export const TaskRunSchema = SchemaFactory.createForClass(TaskRun);

/** 列表按任务 + 时间倒序分页，后台最常用。 */
TaskRunSchema.index({ taskKey: 1, startedAt: -1 });
TaskRunSchema.index({ startedAt: -1 });
TaskRunSchema.index({ status: 1 });
/** 只保留最近 30 天，避免执行记录无限增长。 */
TaskRunSchema.index(
  { startedAt: 1 },
  { expireAfterSeconds: 30 * 24 * 60 * 60 },
);
/** 同一任务同时只允许一个 running；Cron 与手动触发共用。 */
TaskRunSchema.index(
  { taskKey: 1 },
  { unique: true, partialFilterExpression: { status: 'running' } },
);
