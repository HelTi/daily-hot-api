# 消息通知模块

消息通知模块（`src/notifications/`）负责在系统关键事件（首版为定时任务 `cron` 执行失败）发生时，向已配置的推送渠道发送告警通知。模块按**渠道抽象 + 分发服务**设计，首版实现邮箱（SMTP）推送，后续新增飞书、钉钉、Webhook 等渠道只需实现 `NotificationChannel` 接口并注册到 `NotificationsService`。

## 1. 功能与行为

### 1.1 触发条件

- 由 `TaskRunsService` 在任务收尾时统一触发：
  - `finishRun()`：当 `status === 'failed'`、`trigger === 'cron'` 且数据库更新确认该任务仍处于 `running`（`repository.finish()` 返回非空）时触发。若写库失败抛出异常，仍保留通知尝试；若记录已被其他进程抢占/超时回收（`repository.finish()` 返回 `null`），则跳过以避免重复告警。
  - `recordWorkflowTerminalAudit()`：当自定义简报工作流回填终态审计记录为 `written`、`trigger === 'cron'` 且 `status === 'failed'` 时触发。
- **不触发的场景**：
  - 管理员在后台点击「立即运行」产生的手动执行（`trigger === 'manual'`）失败时不发告警邮件。
  - 任务执行成功（`status === 'success'`）时不发邮件。
  - 通知分发采用异步触发（fire-and-forget）且内部捕获全部异常，**不会**阻塞调度器释放任务锁，也不会影响任务执行结果落库。

### 1.2 防重复冷却

- 按 `taskKey + error`（错误信息截断前 200 字符）做进程内防刷屏冷却，默认冷却窗口为 **10 分钟**。
- 仅当至少有一个渠道发送成功时才记录冷却时间戳；发送失败不进入冷却，便于修复或下一轮立即重试。

### 1.3 首版渠道：邮箱（SMTP）推送

- 依赖 `EMAIL_SMTP_HOST`、`EMAIL_USER`、`EMAIL_PASS`、`EMAIL_TO` 四个配置项：
  - **全部留空**：视为未启用邮件推送，任务失败时静默跳过。
  - **四项齐全**：启用邮件推送，`EMAIL_USER` 仅用于 SMTP 登录认证与发件人地址，`EMAIL_TO` 指定管理员收件邮箱（支持单个或英文逗号分隔的多个邮箱，最多 20 个）。
  - **仅填写部分项或格式非法**：任务失败告警时打印警告日志并跳过，不抛异常；后台「发送测试邮件」接口返回 `400 invalid_request`。
- `EMAIL_SMTP_HOST` 端口与 TLS 规则：
  - 仅填写主机名（如 `smtp.qq.com`）：默认使用 **465** 端口并开启直连 SSL/TLS（`secure: true`）。
  - 填写 `主机:端口`（如 `smtp.gmail.com:587` 或 `[::1]:1025`）：使用指定端口；端口为 `465` 时开启 `secure: true`，其余端口走 STARTTLS（`secure: false`）。
- 凭据安全：`EMAIL_PASS` 在运行时配置中标记为 `secret: true`（只写不读），且所有 SMTP 报错信息在写入日志或返回给后台测试接口前都会经过 `redactSecret()` 脱敏。

## 2. 关键文件

| 文件 | 职责 |
| --- | --- |
| `src/notifications/notifications.module.ts` | 导出 `NotificationsService` 与 `EmailNotificationChannel`，仅依赖 `RuntimeSettingsModule`（避免与 `TaskRunsModule` / `AdminModule` 循环依赖） |
| `src/notifications/notifications.types.ts` | `NotificationChannel`、`NotificationMessage`、`TaskFailureNotification` 等核心接口定义 |
| `src/notifications/notifications.service.ts` | 渠道汇总分发、定时任务失败正文/HTML 渲染、防重冷却、`sendTestEmail()` |
| `src/notifications/channels/email-smtp.config.ts` | `EMAIL_SMTP_HOST` / `EMAIL_USER` 解析校验与 `redactSecret()` 脱敏 |
| `src/notifications/channels/email-notification.channel.ts` | 基于 `nodemailer` 的 SMTP 发送实现（带 10s 连接/握手超时与 15s Socket 超时） |
| `src/admin/notifications/admin-notifications.controller.ts` | `POST /api/admin/notifications/test-email` 管理测试接口 |
| `src/task-runs/task-runs.service.ts` | 通过 `@Optional()` 注入 `NotificationsService`，在 `finishRun()` / `recordWorkflowTerminalAudit()` 触发失败通知 |

## 3. 配置与管理后台

环境变量与默认值见[环境变量参考](/reference/environment-variables#消息通知)：

- `EMAIL_SMTP_HOST`（默认空）：SMTP 服务器地址，支持 `host` 或 `host:port`。
- `EMAIL_USER`（默认空）：发件邮箱账号，仅用于 SMTP 登录账号与发件人地址。
- `EMAIL_PASS`（默认空）：邮箱密码或 SMTP 授权码（只写不读）。
- `EMAIL_TO`（默认空）：管理员收件邮箱，支持单个或英文逗号分隔的多个邮箱（最多 20 个）。

四个配置键已注册到 `src/runtime-settings/settings.registry.ts` 的「消息通知」（`notifications`）分组，在 `ADMIN_MODE=manage` 下可通过「运行时配置 → 消息通知」在线修改与恢复继承，并可通过页面中的「发送测试邮件」按钮直接验证 SMTP 连通性。

### 管理测试接口

```text
POST /api/admin/notifications/test-email
```

- 鉴权：`AdminModeGuard` → `AdminOriginGuard` → `AdminSessionGuard` → `AdminCsrfGuard`（需 `ADMIN_MODE=manage`、匹配 `ADMIN_ORIGIN`、有效会话 Cookie 及 `X-CSRF-Token`）。
- 响应：
  - 配置不完整或格式无效：`400 invalid_request`。
  - 运行时配置未就绪或存储不兼容：`503 unavailable`。
  - 配置有效：返回 `200`，响应体 `{ ok: boolean, recipient: string, message: string }`。

## 4. 扩展新渠道

1. 在 `src/notifications/channels/` 新增实现 `NotificationChannel` 的 `@Injectable()` 类；
2. 如有配置项，加入 `src/config/validation.schema.ts` 与 `src/runtime-settings/settings.registry.ts` 的 `notifications` 分组；
3. 在 `NotificationsModule` 注册并注入到 `NotificationsService` 的 `channels` 列表即可自动参与 `notify()` 与 `notifyTaskFailure()` 分发。

## 5. 验证命令

```bash
pnpm run build
pnpm run lint
./node_modules/.bin/jest src/notifications src/admin/notifications src/task-runs src/runtime-settings src/admin/settings
pnpm run test:admin
pnpm run docs:build
```
