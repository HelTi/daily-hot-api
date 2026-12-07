import { Button, Result } from 'antd';
import { navigate, useRoute } from '../../router';
import { workflowRouteMatch, WORKFLOWS_PATH } from './navigation';
import { WorkflowCreateView } from './WorkflowCreateView';
import { WorkflowDetailEditorView } from './WorkflowDetailEditorView';
import { WorkflowOfficialSourcesView } from './WorkflowOfficialSourcesView';
import { WorkflowRunDetailView } from './WorkflowRunDetailView';
import { WorkflowsListView } from './WorkflowsListView';

export function WorkflowsPage({ enabled }: { enabled: boolean }) {
  const path = useRoute();

  if (!enabled) {
    return (
      <Result
        status="info"
        title="自定义简报工作流未启用"
        subTitle="请在服务端环境配置 WORKFLOWS_ENABLED=true 并确保 ADMIN_MODE=manage 后重启服务。"
        extra={
          <Button type="primary" onClick={() => navigate('/settings')}>
            返回运行时配置
          </Button>
        }
      />
    );
  }

  const matched = workflowRouteMatch(path);
  if (!matched || matched.view === 'list') {
    return <WorkflowsListView />;
  }
  if (matched.view === 'new') {
    return <WorkflowCreateView />;
  }
  if (matched.view === 'official-sources') {
    return <WorkflowOfficialSourcesView />;
  }
  if (matched.view === 'detail') {
    return <WorkflowDetailEditorView workflowId={matched.id} />;
  }
  if (matched.view === 'run') {
    return (
      <WorkflowRunDetailView workflowId={matched.id} runId={matched.runId} />
    );
  }

  return (
    <Result
      status="404"
      title="页面不存在"
      extra={
        <Button type="primary" onClick={() => navigate(WORKFLOWS_PATH)}>
          返回工作流列表
        </Button>
      }
    />
  );
}
