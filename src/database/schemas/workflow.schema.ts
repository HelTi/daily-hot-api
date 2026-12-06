import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { SchemaTypes } from 'mongoose';
import type { TaskSchedulePlan } from '../../admin/contracts';
import type {
  WorkflowDeliveryMode,
  WorkflowEditorDraft,
  WorkflowEditorLayout,
  WorkflowSpecV1,
} from '../../workflows/workflow.types';

@Schema({ _id: false })
export class WorkflowPendingSlot {
  @Prop({ type: Date, required: true })
  scheduledFor: Date;

  @Prop({ type: Date, required: true })
  windowStart: Date;

  @Prop({ type: Date, required: true })
  asOf: Date;

  @Prop({ type: String, required: true })
  releaseId: string;

  @Prop({ type: Number, required: true })
  contractMajor: number;

  @Prop({ type: String, default: null })
  cycleId: string | null;

  @Prop({ type: String, default: null })
  batchId: string | null;

  @Prop({ type: Date, default: null })
  nextRunAt: Date | null;

  @Prop({ type: Number, required: true })
  scheduleRevision: number;

  @Prop({ type: Date, required: true })
  reservedAt: Date;
}

const workflowPendingSlotSchema =
  SchemaFactory.createForClass(WorkflowPendingSlot);

@Schema({ _id: false })
export class WorkflowPublicationBatch {
  @Prop({ type: Number, required: true })
  major: number;

  @Prop({ type: String, required: true })
  batchId: string;

  @Prop({ type: String, required: true })
  releaseId: string;

  @Prop({ type: String, required: true })
  firstIssueId: string;

  @Prop({ type: Date, required: true })
  openedAt: Date;

  @Prop({ type: Date, default: null })
  closedAt: Date | null;

  @Prop({ type: String, required: true })
  schemaHash: string;

  @Prop({ type: String, required: true })
  semanticsHash: string;
}

const workflowPublicationBatchSchema = SchemaFactory.createForClass(
  WorkflowPublicationBatch,
);

@Schema({ _id: false })
export class WorkflowPublicationState {
  @Prop({ type: Boolean, default: false })
  visible: boolean;

  @Prop({ type: String, default: null })
  cycleId: string | null;

  @Prop({
    type: String,
    enum: ['reader_and_api', 'api_only', null],
    default: null,
  })
  deliveryMode: WorkflowDeliveryMode | null;

  @Prop({ type: Number, default: null })
  activeMajor: number | null;

  @Prop({ type: [workflowPublicationBatchSchema], default: [] })
  batches: WorkflowPublicationBatch[];
}

const workflowPublicationStateSchema = SchemaFactory.createForClass(
  WorkflowPublicationState,
);

@Schema({ _id: false })
export class WorkflowDailyLimits {
  @Prop({ type: Number, default: 20 })
  searchCalls: number;

  @Prop({ type: Number, default: 40 })
  articleReads: number;

  @Prop({ type: Number, default: 10 })
  modelCalls: number;
}

const workflowDailyLimitsSchema =
  SchemaFactory.createForClass(WorkflowDailyLimits);

export interface WorkflowMajorContractDigest {
  schemaHash: string;
  semanticsHash: string;
}

@Schema({
  collection: 'workflows',
  versionKey: false,
  bufferCommands: false,
  autoCreate: false,
  autoIndex: false,
  timestamps: true,
})
export class Workflow {
  @Prop({ type: String, required: true })
  _id: string;

  @Prop({ type: String, required: true })
  slug: string;

  @Prop({ type: String, required: true })
  name: string;

  @Prop({ type: String, default: '' })
  purpose: string;

  @Prop({ type: String, default: '' })
  maintenanceNote: string;

  @Prop({ type: SchemaTypes.Mixed, required: true })
  draftSpec: WorkflowSpecV1;

  @Prop({ type: String, required: true })
  draftHash: string;

  @Prop({ type: Number, default: 1 })
  editRevision: number;

  @Prop({ type: SchemaTypes.Mixed, default: null })
  editorDraft?: WorkflowEditorDraft | null;

  @Prop({ type: Number, default: 0 })
  editorRevision?: number;

  @Prop({ type: String, default: null })
  editorBaseDraftHash?: string | null;

  @Prop({ type: SchemaTypes.Mixed, default: null })
  editorLayout?: WorkflowEditorLayout | null;

  @Prop({ type: Number, default: 0 })
  layoutRevision?: number;

  @Prop({ type: Date, default: null })
  layoutUpdatedAt?: Date | null;

  @Prop({ type: Number, default: 0 })
  scheduleRevision: number;

  @Prop({ type: String, default: null })
  latestReleaseId: string | null;

  @Prop({ type: String, default: null })
  activeReleaseId: string | null;

  @Prop({ type: Boolean, default: false })
  everPublished: boolean;

  @Prop({ type: Date, default: null })
  archivedAt: Date | null;

  @Prop({ type: Boolean, default: false })
  scheduleEnabled: boolean;

  @Prop({ type: SchemaTypes.Mixed, default: null })
  schedulePlan: TaskSchedulePlan | null;

  @Prop({ type: String, default: null })
  cronExpression: string | null;

  @Prop({ type: String, default: 'Asia/Shanghai' })
  timezone: string;

  @Prop({ type: Date, default: null })
  nextRunAt: Date | null;

  @Prop({ type: workflowPendingSlotSchema, default: null })
  pendingSlot: WorkflowPendingSlot | null;

  @Prop({
    type: workflowDailyLimitsSchema,
    default: () => ({ searchCalls: 20, articleReads: 40, modelCalls: 10 }),
  })
  dailyLimits: WorkflowDailyLimits;

  @Prop({
    type: workflowPublicationStateSchema,
    default: () => ({
      visible: false,
      cycleId: null,
      deliveryMode: null,
      activeMajor: null,
      batches: [],
    }),
  })
  publication: WorkflowPublicationState;

  /** 记录每个曾发行主版本固定的契约与语义摘要（键为字符串形式的主版本号）。 */
  @Prop({ type: SchemaTypes.Mixed, default: () => ({}) })
  majorContracts: Record<string, WorkflowMajorContractDigest>;

  @Prop({ type: String, required: true })
  updatedBy: string;

  @Prop({ type: Date })
  createdAt?: Date;

  @Prop({ type: Date })
  updatedAt?: Date;
}

export const WorkflowSchema = SchemaFactory.createForClass(Workflow);

WorkflowSchema.index({ slug: 1 }, { unique: true });
WorkflowSchema.index({ scheduleEnabled: 1, archivedAt: 1, nextRunAt: 1 });
WorkflowSchema.index({ 'pendingSlot.reservedAt': 1 }, { sparse: true });
WorkflowSchema.index({
  'publication.visible': 1,
  'publication.deliveryMode': 1,
  archivedAt: 1,
  slug: 1,
});
