import { DEFAULT_MONITOR_GLOBAL_SETTINGS } from '../database/repositories/monitor-settings.repository';
import type { MonitorDispatch } from '../database/schemas/monitor-dispatch.schema';
import type { MonitorHit } from '../database/schemas/monitor-hit.schema';
import type { MonitorRule } from '../database/schemas/monitor-rule.schema';
import type { MonitorSettings } from '../database/schemas/monitor-settings.schema';
import type {
  MonitorDispatchItem,
  MonitorGlobalSettings,
  MonitorHitItem,
  MonitorRuleDetail,
} from './monitors.types';

export function toMonitorGlobalSettings(
  doc: MonitorSettings | null,
): MonitorGlobalSettings {
  if (!doc) {
    return {
      revision: 0,
      updatedBy: '',
      updatedAt: null,
      ...DEFAULT_MONITOR_GLOBAL_SETTINGS,
    };
  }
  return {
    revision: doc.revision,
    updatedBy: doc.updatedBy,
    updatedAt: doc.updatedAt ? doc.updatedAt.toISOString() : null,
    quietHours: doc.quietHours,
    dailyEvalLimit: doc.dailyEvalLimit,
    dailySearchLimit: doc.dailySearchLimit,
    dailyPushLimit: doc.dailyPushLimit,
  };
}

export function toMonitorRuleDetail(doc: MonitorRule): MonitorRuleDetail {
  const nowIso = new Date().toISOString();
  return {
    id: doc._id,
    name: doc.name,
    description: doc.description ?? '',
    enabled: doc.enabled,
    revision: doc.revision,
    updatedBy: doc.updatedBy,
    sources: doc.sources,
    filter: doc.filter,
    ai: doc.ai,
    delivery: doc.delivery,
    createdAt: doc.createdAt ? doc.createdAt.toISOString() : nowIso,
    updatedAt: doc.updatedAt ? doc.updatedAt.toISOString() : nowIso,
  };
}

export function toMonitorHitItem(doc: MonitorHit): MonitorHitItem {
  const nowIso = new Date().toISOString();
  return {
    id: doc._id,
    ruleId: doc.ruleId,
    ruleName: doc.ruleName,
    sourceType: doc.sourceType,
    itemId: doc.itemId,
    item: doc.item,
    evaluation: doc.evaluation,
    webSearch: doc.webSearch,
    deliveryStatus: doc.deliveryStatus,
    dispatchId: doc.dispatchId ?? null,
    feedback: doc.feedback ?? null,
    createdAt: doc.createdAt ? doc.createdAt.toISOString() : nowIso,
    updatedAt: doc.updatedAt ? doc.updatedAt.toISOString() : nowIso,
  };
}

export function toMonitorDispatchItem(
  doc: MonitorDispatch,
): MonitorDispatchItem {
  const nowIso = new Date().toISOString();
  return {
    id: doc._id,
    ruleId: doc.ruleId,
    ruleName: doc.ruleName,
    kind: doc.kind,
    status: doc.status,
    hitCount: doc.hitIds.length,
    hitIds: doc.hitIds,
    channels: doc.channels,
    emailTo: doc.emailTo ?? '',
    scheduledSendAt: doc.scheduledSendAt.toISOString(),
    sentAt: doc.sentAt ? doc.sentAt.toISOString() : null,
    subject: doc.subject ?? '',
    overviewSummary: doc.overviewSummary ?? '',
    results: doc.results ?? [],
    error: doc.error ?? null,
    createdAt: doc.createdAt ? doc.createdAt.toISOString() : nowIso,
    updatedAt: doc.updatedAt ? doc.updatedAt.toISOString() : nowIso,
  };
}
