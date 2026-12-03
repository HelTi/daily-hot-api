import {
  FireOutlined,
  FilterOutlined,
  GlobalOutlined,
  HistoryOutlined,
  QuestionCircleOutlined,
  RobotOutlined,
  SearchOutlined,
  SortAscendingOutlined,
} from '@ant-design/icons';
import { resolveNodeIconKey } from './WorkflowCanvasContext';

/**
 * 纯节点图标组件（不依赖 `@xyflow/react`，确保画布包严格按需分包）。
 */
export function WorkflowKindIcon({ kind }: { kind: string }) {
  switch (resolveNodeIconKey(kind)) {
    case 'web.search':
      return <SearchOutlined />;
    case 'hot.list':
      return <FireOutlined />;
    case 'history.read':
      return <HistoryOutlined />;
    case 'official.read':
      return <GlobalOutlined />;
    case 'evidence.select':
      return <FilterOutlined />;
    case 'ai.extract':
      return <RobotOutlined />;
    case 'rows.select':
      return <SortAscendingOutlined />;
    default:
      return <QuestionCircleOutlined />;
  }
}
