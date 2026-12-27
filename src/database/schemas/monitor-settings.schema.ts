import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import type { MonitorQuietHoursConfig } from '../../monitors/monitors.types';

export const MONITOR_GLOBAL_SETTINGS_ID = 'global';

@Schema({
  collection: 'monitor_settings',
  versionKey: false,
  bufferCommands: false,
  autoCreate: false,
  autoIndex: false,
})
export class MonitorSettings {
  @Prop({ type: String, required: true })
  _id: string;

  @Prop({ type: Number, default: 1 })
  revision: number;

  @Prop({ type: String, required: true })
  updatedBy: string;

  @Prop({ type: Object, required: true })
  quietHours: MonitorQuietHoursConfig;

  @Prop({ type: Number, required: true })
  dailyEvalLimit: number;

  @Prop({ type: Number, required: true })
  dailySearchLimit: number;

  @Prop({ type: Number, required: true })
  dailyPushLimit: number;

  @Prop({ type: Date, required: true })
  updatedAt: Date;
}

export const MonitorSettingsSchema =
  SchemaFactory.createForClass(MonitorSettings);
