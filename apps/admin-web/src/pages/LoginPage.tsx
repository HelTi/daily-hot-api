import { useState, type FormEvent } from 'react';
import { AdminApiError } from '../api/admin';
import { Banner } from '../components/Feedback';
import { useSession } from '../hooks/useSession';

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
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (submitting) return;
    const trimmedUsername = username.trim();
    const submittedPassword = password;
    // 密码只用于这一次请求：先读走再清空输入框，失败时也不回填。
    setPassword('');
    setFormError(null);
    if (!trimmedUsername || !submittedPassword) {
      setFormError('请输入用户名和密码。');
      return;
    }
    setSubmitting(true);
    void (async () => {
      try {
        await login(trimmedUsername, submittedPassword);
        // 登录成功后 SessionProvider 会切到 authenticated，App 自动跳到设置页。
      } catch (error) {
        setFormError(loginErrorMessage(error));
      } finally {
        setSubmitting(false);
      }
    })();
  };

  return (
    <div className="login-page">
      <form className="card login-card" onSubmit={handleSubmit} noValidate>
        <div className="login-brand">
          <h1>Daily Hot API</h1>
          <p className="hint">管理后台</p>
        </div>
        <p className="hint">
          登录后可修改运行时配置。每次变更都会记录版本与操作人，便于核对。
        </p>

        {status === 'error' && sessionError && (
          <Banner
            tone="warning"
            actions={
              <button
                type="button"
                className="button ghost"
                onClick={retryRestore}
              >
                重试
              </button>
            }
          >
            无法确认登录状态：{sessionError}
          </Banner>
        )}

        <div className="form-field">
          <label className="field-label" htmlFor="admin-username">
            用户名
          </label>
          <input
            id="admin-username"
            className="input"
            type="text"
            name="username"
            autoComplete="username"
            value={username}
            disabled={submitting}
            autoFocus
            onChange={(event) => setUsername(event.target.value)}
          />
        </div>

        <div className="form-field">
          <label className="field-label" htmlFor="admin-password">
            密码
          </label>
          <input
            id="admin-password"
            className="input"
            type="password"
            name="password"
            autoComplete="current-password"
            value={password}
            disabled={submitting}
            onChange={(event) => setPassword(event.target.value)}
          />
        </div>

        {formError && (
          <Banner tone="error">
            <span role="alert">{formError}</span>
          </Banner>
        )}

        <button
          type="submit"
          className="button primary block"
          disabled={submitting}
        >
          {submitting ? '登录中…' : '登录'}
        </button>
      </form>
    </div>
  );
}
