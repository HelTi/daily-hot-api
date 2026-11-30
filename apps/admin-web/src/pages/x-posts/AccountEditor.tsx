import { useEffect, useId, useState } from 'react';
import {
  App,
  Alert,
  Button,
  Drawer,
  Flex,
  Form,
  Input,
  InputNumber,
  Steps,
  Switch,
  Tag,
  Typography,
} from 'antd';
import type {
  AdminXPostAccount,
  AdminXPostAccountCreate,
  AdminXPostPreview,
  AdminXPostProviderState,
} from '@contracts';
import {
  addXPostAccount,
  AdminApiError,
  editXPostAccount,
  getXPostAccount,
  previewXPosts,
} from '../../api/admin';
import { useLeaveGuard } from '../../hooks/useLeaveGuard';
import { AccountIdentity, actionError, providerBlock } from './AccountDisplay';
import { PostList } from './PostFeed';

type Settings = Required<Omit<AdminXPostAccountCreate, 'username'>>;
const INTERVALS = [15, 30, 60, 120];

function settingsFor(account?: AdminXPostAccount): Settings {
  return {
    intervalMinutes: account?.intervalMinutes ?? 30,
    enabled: account?.enabled ?? true,
    visible: account?.visible ?? true,
  };
}

export function AccountEditor({
  account: existing,
  provider,
  onClose,
  onSaved,
  onView,
  onUsageChange,
}: {
  account?: AdminXPostAccount;
  provider?: AdminXPostProviderState;
  onClose: () => void;
  onSaved: (account: AdminXPostAccount) => void;
  onView?: (id: string) => void;
  onUsageChange?: () => void;
}) {
  const { modal, message } = App.useApp();
  const { setGuard } = useLeaveGuard();
  const [form] = Form.useForm<Settings>();
  const formId = useId();
  const [account, setAccount] = useState(existing);
  const [preview, setPreview] = useState<AdminXPostPreview>();
  const [configuring, setConfiguring] = useState(!!existing);
  const [previewing, setPreviewing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [error, setError] = useState<string>();
  const [conflict, setConflict] = useState(false);
  const block = provider && providerBlock(provider);
  const busy = saving || refreshing;
  const identity = account ?? preview?.account;
  const monitoredAccountId = preview?.monitoredAccountId;

  useEffect(() => {
    if (!dirty && !busy) return;
    setGuard(() => true);
    const preventUnload = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = '';
    };
    window.addEventListener('beforeunload', preventUnload);
    return () => {
      setGuard(null);
      window.removeEventListener('beforeunload', preventUnload);
    };
  }, [dirty, busy, setGuard]);

  function leave(action: () => void) {
    if (busy) return;
    if (!dirty) {
      action();
      return;
    }
    modal.confirm({
      title: '放弃未保存的监控配置？',
      okText: '放弃修改',
      cancelText: '继续编辑',
      onOk: action,
    });
  }

  async function lookup(input: string) {
    if (!input.trim() || previewing || !provider || block) return;
    setPreviewing(true);
    setPreview(undefined);
    setError(undefined);
    try {
      setPreview(await previewXPosts(input.trim()));
    } catch (failure) {
      setError(actionError(failure));
    } finally {
      setPreviewing(false);
      onUsageChange?.();
    }
  }

  async function save(values: Settings) {
    if (!identity || busy || conflict || (!account && (!provider || block)))
      return;
    setSaving(true);
    setError(undefined);
    try {
      const saved = account
        ? await editXPostAccount(account.id, {
            baseRevision: account.revision,
            ...values,
          })
        : await addXPostAccount({ username: identity.username, ...values });
      message.success(account ? '监控配置已保存' : '账号已加入监控');
      onSaved(saved);
    } catch (failure) {
      setError(actionError(failure));
      setConflict(
        failure instanceof AdminApiError &&
          failure.code === 'revision_conflict',
      );
      onUsageChange?.();
    } finally {
      setSaving(false);
    }
  }

  async function refreshSettings() {
    if (!account) return;
    setRefreshing(true);
    try {
      const latest = (await getXPostAccount(account.id)).account;
      setAccount(latest);
      form.setFieldsValue(settingsFor(latest));
      setConflict(false);
      setDirty(false);
      setError(undefined);
      onUsageChange?.();
    } catch (failure) {
      setError(actionError(failure));
    } finally {
      setRefreshing(false);
    }
  }

  const previewPosts = (preview?.items ?? []).slice(0, 3);
  return (
    <Drawer
      title={existing ? '编辑监控配置' : '添加监控账号'}
      open
      size="min(560px, 100vw)"
      onClose={() => leave(onClose)}
      closable={!busy}
      keyboard={!busy}
      mask={{ closable: !busy }}
      footer={
        <Flex justify="end" gap={8} wrap>
          <Button disabled={busy} onClick={() => leave(onClose)}>
            取消
          </Button>
          {!existing && configuring && (
            <Button
              disabled={busy}
              onClick={() =>
                leave(() => {
                  setConfiguring(false);
                  setDirty(false);
                  setError(undefined);
                })
              }
            >
              返回试查
            </Button>
          )}
          {configuring ? (
            <Button
              type="primary"
              htmlType="submit"
              form={formId}
              loading={saving}
              disabled={
                conflict || refreshing || (!existing && (!provider || !!block))
              }
            >
              {existing ? '保存配置' : '保存并加入'}
            </Button>
          ) : monitoredAccountId ? (
            <Button type="primary" onClick={() => onView?.(monitoredAccountId)}>
              查看已监控账号
            </Button>
          ) : (
            <Button
              type="primary"
              disabled={!preview || !!block || previewing}
              onClick={(event) => {
                // 下一步会把这个按钮替换为提交按钮，避免当前点击提交配置。
                event.preventDefault();
                setConfiguring(true);
              }}
            >
              配置监控
            </Button>
          )}
        </Flex>
      }
    >
      <Flex vertical gap={20}>
        {!existing && (
          <Steps
            size="small"
            current={configuring ? 1 : 0}
            items={[{ title: '试查账号' }, { title: '配置监控' }]}
          />
        )}
        {!existing && block && <Alert type="warning" showIcon title={block} />}
        {error && (
          <Alert
            type="error"
            showIcon
            title={error}
            action={
              conflict && (
                <Button
                  size="small"
                  loading={refreshing}
                  onClick={() => void refreshSettings()}
                >
                  读取最新配置
                </Button>
              )
            }
          />
        )}
        {!configuring && (
          <Flex vertical gap={8}>
            <Typography.Text strong>试查公开账号</Typography.Text>
            <Input.Search
              defaultValue={preview ? '@' + preview.account.username : ''}
              aria-label="X 用户名或账号主页链接"
              placeholder="@用户名或 X 主页链接"
              enterButton="试查账号"
              maxLength={512}
              loading={previewing}
              disabled={!provider || !!block}
              onSearch={(value) => void lookup(value)}
            />
            <Typography.Text type="secondary">
              试查会使用 SocialData 额度。保存后开始监控并归档帖子。
            </Typography.Text>
          </Flex>
        )}
        {identity && (
          <div className="x-editor-account">
            <AccountIdentity account={identity} />
            {monitoredAccountId && <Tag color="processing">已加入监控</Tag>}
          </div>
        )}
        {!configuring && preview && (
          <div>
            <Typography.Title level={5}>
              帖子预览
              {previewPosts.length > 0 && ` · 最近 ${previewPosts.length} 条`}
            </Typography.Title>
            {previewPosts.length > 0 ? (
              <PostList items={previewPosts} />
            ) : (
              <Typography.Text type="secondary">
                公开搜索暂未返回帖子，仍可加入监控。
              </Typography.Text>
            )}
            {preview.items.length > previewPosts.length && (
              <details className="x-preview-more">
                <summary>
                  其余 {preview.items.length - previewPosts.length} 条试查结果
                </summary>
                <PostList items={preview.items.slice(previewPosts.length)} />
              </details>
            )}
          </div>
        )}
        {configuring && (
          <Form<Settings>
            id={formId}
            form={form}
            layout="vertical"
            initialValues={settingsFor(account)}
            disabled={busy}
            onValuesChange={() => setDirty(true)}
            onFinish={(values) => void save(values)}
          >
            <Form.Item
              name="intervalMinutes"
              label="同步间隔（分钟）"
              rules={[
                {
                  required: true,
                  type: 'integer',
                  min: 15,
                  max: 1440,
                  message: '请输入 15–1440 之间的整数',
                },
              ]}
            >
              <InputNumber
                autoFocus
                min={15}
                max={1440}
                precision={0}
                className="x-interval-field"
              />
            </Form.Item>
            <Flex gap={8} wrap className="x-interval-presets">
              {INTERVALS.map((minutes) => (
                <Button
                  key={minutes}
                  size="small"
                  onClick={() => {
                    form.setFieldValue('intervalMinutes', minutes);
                    setDirty(true);
                  }}
                >
                  {minutes} 分钟
                </Button>
              ))}
            </Flex>
            <div className="x-setting-row">
              <div>
                <strong>自动同步</strong>
                <p>启用后按设定间隔采集。暂停会保留已归档帖子和同步进度。</p>
              </div>
              <Form.Item name="enabled" valuePropName="checked" noStyle>
                <Switch aria-label="自动同步" />
              </Form.Item>
            </div>
            <div className="x-setting-row">
              <div>
                <strong>在访客页公开</strong>
                <p>关闭后，账号和帖子仅供管理员在后台查看。</p>
              </div>
              <Form.Item name="visible" valuePropName="checked" noStyle>
                <Switch aria-label="在访客页公开" />
              </Form.Item>
            </div>
          </Form>
        )}
      </Flex>
    </Drawer>
  );
}
