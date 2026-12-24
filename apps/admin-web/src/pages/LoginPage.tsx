import { useState } from 'react';
import { Alert, Button, Card, Flex, Form, Input, Typography } from 'antd';
import { LockOutlined, UserOutlined } from '@ant-design/icons';
import { AdminApiError } from '../api/admin';
import { useSession } from '../hooks/useSession';

interface LoginFormValues {
  username: string;
  password: string;
}

/** 登录失败提示：401 一律给同一条文案，避免暴露用户名是否存在。 */
function loginErrorMessage(error: unknown): string {
  if (error instanceof AdminApiError) {
    switch (error.status) {
      case 0:
        return error.message;
      case 400:
        return '登录请求格式不正确，请刷新页面后重试。';
      case 401:
        return '用户名或密码错误。';
      case 403:
        return '来源校验失败：请通过 ADMIN_ORIGIN 配置的地址访问管理后台。';
      case 404:
        return '管理后台未启用或入口不存在，请联系运维检查 ADMIN_MODE。';
      case 415:
        return '请求格式不被接受，请刷新页面后重试。';
      case 429:
        return `登录尝试过于频繁，请 ${
          error.retryAfterSeconds ?? 900
        } 秒后再试。`;
      case 503:
        return '管理存储暂时不可用，请稍后重试。';
      default:
        return error.message;
    }
  }
  if (error instanceof Error && error.message) return error.message;
  return '登录失败，请稍后重试。';
}

export function LoginPage() {
  const { status, error: sessionError, login, retryRestore } = useSession();
  const [form] = Form.useForm<LoginFormValues>();
  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  const handleFinish = (values: LoginFormValues) => {
    if (submitting) return;
    const submittedPassword = values.password;
    // 密码只用于这一次请求：先读走再清空输入框，失败时也不回填。
    form.setFieldValue('password', '');
    setFormError(null);
    setSubmitting(true);
    void (async () => {
      try {
        await login(values.username.trim(), submittedPassword);
        // 登录成功后 SessionProvider 切到 authenticated，App 自动跳到设置页。
      } catch (error) {
        setFormError(loginErrorMessage(error));
      } finally {
        setSubmitting(false);
      }
    })();
  };

  return (
    <div className="login-page">
      <Card
        style={{
          width: '100%',
          maxWidth: 400,
          boxShadow: '0 12px 32px rgba(15, 23, 42, 0.08)',
        }}
      >
        <Flex
          vertical
          align="center"
          gap={2}
          style={{ marginBottom: 24, textAlign: 'center' }}
        >
          <img
            src={`${import.meta.env.BASE_URL}logo.png`}
            alt="Daily Hot API"
            width={48}
            height={48}
            style={{
              width: 48,
              height: 48,
              display: 'block',
              marginBottom: 8,
            }}
          />
          <Typography.Title level={3} style={{ margin: 0 }}>
            Daily Hot API
          </Typography.Title>
          <Typography.Text type="secondary">管理后台登录</Typography.Text>
        </Flex>

        {status === 'error' && sessionError && (
          <Alert
            type="warning"
            showIcon
            message="无法确认登录状态"
            description={sessionError}
            action={
              <Button size="small" onClick={retryRestore}>
                重试
              </Button>
            }
            style={{ marginBottom: 16 }}
          />
        )}

        {formError && (
          <Alert
            type="error"
            showIcon
            message={formError}
            style={{ marginBottom: 16 }}
          />
        )}

        <Form
          form={form}
          layout="vertical"
          requiredMark={false}
          onFinish={handleFinish}
          disabled={submitting}
        >
          <Form.Item
            label="用户名"
            name="username"
            rules={[{ required: true, message: '请输入用户名' }]}
          >
            <Input
              size="large"
              prefix={<UserOutlined />}
              autoComplete="username"
              autoFocus
              placeholder="请输入管理员用户名"
            />
          </Form.Item>
          <Form.Item
            label="密码"
            name="password"
            rules={[{ required: true, message: '请输入密码' }]}
          >
            <Input.Password
              size="large"
              prefix={<LockOutlined />}
              autoComplete="current-password"
              placeholder="请输入密码"
            />
          </Form.Item>
          <Button
            type="primary"
            htmlType="submit"
            size="large"
            block
            loading={submitting}
          >
            登录
          </Button>
        </Form>

        <Typography.Paragraph
          type="secondary"
          style={{ margin: '16px 0 0', fontSize: 12, textAlign: 'center' }}
        >
          登录后可修改运行时配置，变更会记录版本与操作人。
        </Typography.Paragraph>
      </Card>
    </div>
  );
}
