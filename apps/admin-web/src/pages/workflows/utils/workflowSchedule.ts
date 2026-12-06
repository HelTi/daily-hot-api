import type { TaskSchedulePlan } from '@contracts';

export interface WorkflowScheduleActionInput {
  enabled: boolean;
  plan: TaskSchedulePlan | null;
  timezone: string;
}

export interface WorkflowScheduleUpdateBody extends WorkflowScheduleActionInput {
  baseRevision: number;
}

/**
 * 构造 `PATCH /api/admin/workflows/:id/schedule` 的请求体。
 *
 * 服务端 `updateSchedule` 以 `editRevision` 做 CAS（见 `workflow.repository.ts`），
 * `scheduleRevision` 只用于调度侧的版本追踪。两者从创建起就相差 1 且之后各自
 * 递增，绝不能把 `scheduleRevision` 当作 `baseRevision`，否则保存排期、暂停自动
 * 更新会永远返回 `409 revision_conflict`（本次发布前检测到的真实缺陷）。
 */
export function buildWorkflowScheduleUpdate(
  workflow: { editRevision: number },
  input: WorkflowScheduleActionInput,
): WorkflowScheduleUpdateBody {
  return {
    baseRevision: workflow.editRevision,
    enabled: input.enabled,
    plan: input.plan,
    timezone: input.timezone,
  };
}
