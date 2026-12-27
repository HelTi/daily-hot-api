import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import type {
  MonitorAiConfig,
  MonitorDeliveryConfig,
  MonitorFilterConfig,
  MonitorSourcesConfig,
} from '../../monitors/monitors.types';

@Schema({
  collection: 'monitor_rules',
  versionKey: false,
  bufferCommands: false,
  autoCreate: false,
  autoIndex: false,
  timestamps: true,
})
export class MonitorRule {
  @Prop({ type: String, required: true })
  _id: string;

  @Prop({ type: String, required: true })
  name: string;

  @Prop({ type: String, default: '' })
  description: string;

  @Prop({ type: Boolean, default: true })
  enabled: boolean;

  @Prop({ type: Number, default: 1 })
  revision: number;

  @Prop({ type: String, required: true })
  updatedBy: string;

  @Prop({ type: Object, required: true })
  sources: MonitorSourcesConfig;

  @Prop({ type: Object, required: true })
  filter: MonitorFilterConfig;

  @Prop({ type: Object, required: true })
  ai: MonitorAiConfig;

  @Prop({ type: Object, required: true })
  delivery: MonitorDeliveryConfig;

  @Prop({ type: Date })
  createdAt?: Date;

  @Prop({ type: Date })
  updatedAt?: Date;
}

export const MonitorRuleSchema = SchemaFactory.createForClass(MonitorRule);
MonitorRuleSchema.index({ enabled: 1, updatedAt: -1 });
