import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { SchemaTypes } from 'mongoose';
import type { TaskScheduleNotifications } from '../../admin/contracts';

@Schema({
  collection: 'task_schedules',
  versionKey: false,
  bufferCommands: false,
  autoCreate: false,
  timestamps: true,
})
export class TaskSchedule {
  @Prop({ type: String, required: true })
  _id: string;

  @Prop({ required: true })
  enabled: boolean;

  @Prop({ required: true })
  cronExpression: string;

  @Prop({ type: String, default: null })
  timezone: string | null;

  @Prop({ type: SchemaTypes.Mixed, default: undefined })
  notifications?: TaskScheduleNotifications;

  @Prop({ required: true })
  revision: number;
}

export const TaskScheduleSchema = SchemaFactory.createForClass(TaskSchedule);
