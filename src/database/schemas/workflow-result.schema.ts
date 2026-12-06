import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { SchemaTypes } from 'mongoose';

export type WorkflowRunState =
  'queued' | 'running' | 'retry_wait' | 'success' | 'failed';

export type WorkflowRunOutcome = 'edition' | 'no_change';

export type WorkflowRunKind =
  'scheduled' | 'manual' | 'candidate' | 'retry' | 'correction';

export type WorkflowCoverageStatus = 'complete' | 'partial';

export type WorkflowPartialReason =
  | 'missing_published_at'
  | 'optional_source_unavailable'
  | 'candidate_budget_truncated';

export interface WorkflowRunUsage {
  searchCalls: number;
  articleReads: number;
  modelCalls: number;
  promptTokens?: number;
  completionTokens?: number;
  durationMs?: number;
}

export interface WorkflowAttemptRecord {
  attemptSeq: number;
  startedAt: Date;
  finishedAt?: Date;
  state: 'running' | 'retry_wait' | 'success' | 'failed';
  errorCode?: string;
  errorMessage?: string;
  actor?: string;
  reason?: string;
}

@Schema({
  collection: 'workflow_results',
  versionKey: false,
  bufferCommands: false,
  autoCreate: false,
  autoIndex: false,
  timestamps: true,
})
export class WorkflowResult {
  /** 稳定运行 ID，同时作为对外公开的 issueId。 */
  @Prop({ type: String, required: true })
  _id: string;

  @Prop({ type: String, required: true })
  workflowId: string;

  @Prop({ type: String, required: true })
  releaseId: string;

  @Prop({ type: Number, required: true })
  contractMajor: number;

  /** 定时 `cron/<ISO>`、手动 `manual/<Idempotency-Key>`、更正 `correction/<Idempotency-Key>`。 */
  @Prop({ type: String, required: true })
  occurrenceKey: string;

  /** 请求参数规范摘要，防止同幂等键带不同参数复用。 */
  @Prop({ type: String, default: null })
  requestHash: string | null;

  @Prop({ type: String, enum: ['cron', 'manual'], required: true })
  trigger: 'cron' | 'manual';

  @Prop({
    type: String,
    enum: ['scheduled', 'manual', 'candidate', 'retry', 'correction'],
    required: true,
  })
  runKind: WorkflowRunKind;

  @Prop({ type: String, required: true })
  actor: string;

  @Prop({ type: String, default: null })
  cycleId: string | null;

  @Prop({ type: String, default: null })
  batchId: string | null;

  @Prop({ type: Date, required: true })
  windowStart: Date;

  @Prop({ type: Date, required: true })
  asOf: Date;

  @Prop({ type: Date, default: null })
  observedThrough: Date | null;

  @Prop({ type: Date, default: null })
  issuedAt: Date | null;

  @Prop({ type: Date, default: null })
  lastCheckedAt: Date | null;

  @Prop({
    type: String,
    enum: ['queued', 'running', 'retry_wait', 'success', 'failed'],
    default: 'queued',
  })
  state: WorkflowRunState;

  @Prop({
    type: String,
    enum: ['edition', 'no_change', null],
    default: null,
  })
  outcome: WorkflowRunOutcome | null;

  @Prop({ type: Date, required: true })
  availableAt: Date;

  @Prop({ type: String, default: null })
  leaseToken: string | null;

  @Prop({ type: Date, default: null })
  leaseExpiresAt: Date | null;

  @Prop({ type: Number, default: 0 })
  attemptSeq: number;

  @Prop({ type: Date, default: null })
  deadlineAt: Date | null;

  @Prop({ type: Date, default: null })
  startedAt: Date | null;

  @Prop({ type: Date, default: null })
  finishedAt: Date | null;

  @Prop({
    type: String,
    enum: ['complete', 'partial', null],
    default: null,
  })
  coverage: WorkflowCoverageStatus | null;

  @Prop({ type: [String], default: [] })
  partialReasons: WorkflowPartialReason[];

  @Prop({ type: [String], default: [] })
  checkedSourceNames: string[];

  @Prop({ type: Number, default: 0 })
  validItemCount: number;

  @Prop({ type: SchemaTypes.Mixed, default: null })
  payload: unknown;

  @Prop({ type: String, default: null })
  payloadHash: string | null;

  @Prop({ type: SchemaTypes.Mixed, default: null })
  provenance: Record<string, string[]> | null;

  @Prop({ type: String, default: null })
  snapshotId: string | null;

  @Prop({ type: SchemaTypes.Mixed, default: null })
  usage: WorkflowRunUsage | null;

  @Prop({ type: String, default: null })
  errorCode: string | null;

  @Prop({ type: String, default: null })
  errorMessage: string | null;

  @Prop({ type: [SchemaTypes.Mixed], default: [] })
  attempts: WorkflowAttemptRecord[];

  /** 撤回状态优先于任何公开周期或批次引用。 */
  @Prop({ type: Date, default: null })
  withdrawnAt: Date | null;

  @Prop({ type: String, default: null })
  withdrawReason: string | null;

  @Prop({ type: String, default: null })
  withdrawnBy: string | null;

  /** 原期更正关联（完整运营能力）。 */
  @Prop({ type: String, default: null })
  correctsIssueId: string | null;

  @Prop({ type: Date, default: null })
  correctionConfirmedAt: Date | null;

  @Prop({ type: String, default: null })
  correctionConfirmedBy: string | null;

  /** 最近一次手动重试使用的幂等键。 */
  @Prop({ type: String, default: null })
  lastRetryKey: string | null;

  /** 任务中心审计待补写标记（存待补写的 attemptSeq）。 */
  @Prop({ type: Number, default: null })
  auditPendingAttemptSeq: number | null;

  @Prop({ type: Date })
  createdAt?: Date;

  @Prop({ type: Date })
  updatedAt?: Date;
}

export const WorkflowResultSchema =
  SchemaFactory.createForClass(WorkflowResult);

WorkflowResultSchema.index(
  { workflowId: 1, occurrenceKey: 1 },
  { unique: true },
);
WorkflowResultSchema.index(
  { workflowId: 1 },
  { unique: true, partialFilterExpression: { state: 'running' } },
);
WorkflowResultSchema.index({ state: 1, availableAt: 1 });
WorkflowResultSchema.index({ state: 1, leaseExpiresAt: 1 });
WorkflowResultSchema.index({
  workflowId: 1,
  contractMajor: 1,
  cycleId: 1,
  batchId: 1,
  state: 1,
  outcome: 1,
  asOf: -1,
  _id: -1,
});
WorkflowResultSchema.index({ workflowId: 1, createdAt: -1 });
WorkflowResultSchema.index(
  { workflowId: 1, correctsIssueId: 1 },
  {
    unique: true,
    partialFilterExpression: { correctionConfirmedAt: { $type: 'date' } },
  },
);
WorkflowResultSchema.index({ auditPendingAttemptSeq: 1 }, { sparse: true });
