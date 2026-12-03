import { lazy, Suspense } from 'react';
import { LoadingState } from '../../../../components/Feedback';
import type { WorkflowCanvasWorkspaceProps } from './WorkflowCanvas';

const LazyWorkspaceImpl = lazy(() =>
  import('./WorkflowCanvas').then(({ WorkflowCanvasWorkspace }) => ({
    default: WorkflowCanvasWorkspace,
  })),
);

/**
 * 按工作流路由懒加载画布工作台（将 `@xyflow/react` 等图依赖拆分到独立 chunk）。
 */
export function LazyWorkflowCanvasWorkspace(
  props: WorkflowCanvasWorkspaceProps,
) {
  return (
    <Suspense fallback={<LoadingState text="正在加载可视化画布组件…" />}>
      <LazyWorkspaceImpl {...props} />
    </Suspense>
  );
}
