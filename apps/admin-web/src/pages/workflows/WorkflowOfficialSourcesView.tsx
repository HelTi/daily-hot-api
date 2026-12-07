import { ArrowLeftOutlined } from '@ant-design/icons';
import { Button, Flex, Space, Typography } from 'antd';
import { navigate } from '../../router';
import { WorkflowOfficialSourcesPanel } from './components/WorkflowOfficialSourcesPanel';
import { WORKFLOWS_PATH } from './navigation';

export function WorkflowOfficialSourcesView() {
  return (
    <Flex vertical gap={16}>
      <Flex justify="space-between" align="center" gap={12} wrap>
        <Space align="center" size={12} wrap>
          <Button
            icon={<ArrowLeftOutlined />}
            onClick={() => navigate(WORKFLOWS_PATH)}
          >
            返回列表
          </Button>
          <div>
            <Typography.Title level={4} style={{ margin: 0 }}>
              官网白名单策略
            </Typography.Title>
            <Typography.Text type="secondary">
              集中管理「官方原文核验」与「联网搜索定向补搜」允许抓取的 HTTPS
              官网域名及路径前缀，所有简报工作流栏目共用。
            </Typography.Text>
          </div>
        </Space>
      </Flex>

      <WorkflowOfficialSourcesPanel />
    </Flex>
  );
}
