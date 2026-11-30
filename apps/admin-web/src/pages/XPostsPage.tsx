import { useCallback, useEffect, useState } from 'react';
import {
  BarsOutlined,
  ExportOutlined,
  SettingOutlined,
} from '@ant-design/icons';
import { Card, Flex, Result, Typography } from 'antd';
import { Link, useRoute, useRouteLocation } from '../router';
import { AccountPostsPage } from './x-posts/AccountPostsPage';
import { AccountsConfigPage } from './x-posts/AccountsConfigPage';
import {
  accountIdFromPath,
  CONFIG_PATH,
  POSTS_PATH,
  returnPath,
} from './x-posts/navigation';
import { PostsBrowsePage } from './x-posts/PostsBrowsePage';
import { SyncNotice } from './x-posts/SyncNotice';
import { useAccountSync } from './x-posts/useAccountSync';

export function XPostsPage({ enabled }: { enabled: boolean }) {
  const path = useRoute();
  const location = useRouteLocation();
  const [revision, setRevision] = useState(0);
  const onChange = useCallback(
    () => setRevision((previous) => previous + 1),
    [],
  );
  const sync = useAccountSync(onChange);
  const id = accountIdFromPath(path);
  const config = path === CONFIG_PATH;
  const back = id ? returnPath(location) : '';

  useEffect(() => {
    window.scrollTo({ top: 0 });
  }, [path]);

  return (
    <div className="x-posts-workspace">
      <div className="x-workspace-heading">
        <Typography.Title level={2}>X 帖子</Typography.Title>
        {enabled && (
          <a
            href="/x-posts"
            target="_blank"
            rel="noopener noreferrer"
            className="x-secondary-link"
          >
            打开访客页 <ExportOutlined aria-hidden />
          </a>
        )}
      </div>
      {enabled ? (
        <>
          <nav className="x-workspace-nav" aria-label="X 帖子页面">
            <Link
              current={path === POSTS_PATH}
              to={
                back.startsWith(CONFIG_PATH) ? POSTS_PATH : back || POSTS_PATH
              }
            >
              <BarsOutlined aria-hidden /> 帖子浏览
            </Link>
            <Link
              current={config}
              to={back.startsWith(CONFIG_PATH) ? back : CONFIG_PATH}
            >
              <SettingOutlined aria-hidden /> 监控配置
            </Link>
          </nav>
          {id ? (
            <AccountPostsPage
              key={id}
              id={id}
              location={location}
              revision={revision}
              sync={sync}
              onChange={onChange}
            />
          ) : config ? (
            <AccountsConfigPage
              location={location}
              revision={revision}
              sync={sync}
              onChange={onChange}
            />
          ) : (
            <Flex vertical gap={16}>
              <SyncNotice sync={sync} />
              <PostsBrowsePage location={location} revision={revision} />
            </Flex>
          )}
        </>
      ) : (
        <Card>
          <Result
            status="info"
            title="X 帖子尚未启用"
            subTitle={
              <Flex vertical gap={4}>
                <Typography.Text>
                  在实例启动配置中设置{' '}
                  <Typography.Text code>X_POSTS_ENABLED=true</Typography.Text>{' '}
                  并重启服务。
                </Typography.Text>
                <Typography.Text type="secondary">
                  试查和定时同步需要配置{' '}
                  <Typography.Text code>SOCIALDATA_API_KEY</Typography.Text>。
                </Typography.Text>
              </Flex>
            }
          />
        </Card>
      )}
    </div>
  );
}
