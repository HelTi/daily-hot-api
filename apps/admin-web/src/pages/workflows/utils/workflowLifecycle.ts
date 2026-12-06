/**
 * 工作流的生命周期可用性判断。
 *
 * 服务端已移除 `DELETE /api/admin/workflows/:id?force=true`：永久删除只允许用于
 * **从未对外公开过**的私有草稿（`everPublished=false && visible=false`）。
 * 曾公开或正在公开的栏目只能下线、归档，保留公开链接与历史期次。
 *
 * 这里只依赖公开状态的两个布尔字段，便于前后端与单测共用。
 */
export interface WorkflowPublicationState {
  everPublished: boolean;
  visible: boolean;
}

/** 只有从未公开的私有草稿可以永久删除。 */
export function isDeletableDraft(workflow: WorkflowPublicationState): boolean {
  return !workflow.everPublished && !workflow.visible;
}

/**
 * 不可删除时给管理员的操作建议；可删除时返回 null。
 * 文案用于按钮悬停说明与误触后的兜底提示。
 */
export function draftDeleteBlockedHint(
  workflow: WorkflowPublicationState,
): string | null {
  if (isDeletableDraft(workflow)) return null;
  if (workflow.visible) {
    return '栏目正在公开上线，只能先下线或归档，不能永久删除。';
  }
  return '栏目曾对外公开过，只能归档保留历史，不能永久删除。';
}
