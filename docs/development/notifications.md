# 消息通知模块

消息通知模块（`src/notifications/`）负责在系统关键事件发生时向已配置的推送渠道分发消息，服务于：

- **定时任务通知**：支持在「定时任务 → 系统任务 → 调度与消息推送」按任务独立配置执行成功 / 执行失败推送、指定推送渠道（留空为全部已配置渠道）及是否包含手动触发；默认开启失败告警（`onFailure: true`）、关闭成功推送（`onSuccess: false`）、仅自动调度触发（`includeManual: false`）。
- **自定义定时任务报告**：按任务选定的推送渠道（可多选）并行投递 Markdown / HTML 分析报告。

模块按**渠道抽象 + 统一分发服务**设计，当前内置 **邮箱（`email`）、飞书（`feishu`）、钉钉（`dingtalk`）、Telegram（`telegram`）、自定义 Webhook（`webhook`）** 五大渠道，全部可通过「配置 → 运行时配置 → 消息通知」在线维护与逐渠道发送测试消息。

## 1. 功能与行为

### 1.1 触发条件

- 由 `TaskRunsService` 在任务收尾时统一触发：
  - `finishRun()`：当数据库更新确认该任务仍处于 `running`（`repository.finish()` 返回非空，或写库异常仍保留通知尝试）时，读取 `TaskSchedulesService.getNotificationSettings(taskKey)` 策略：
    - 触发方式校验：`trigger === 'cron'` 或策略开启 `includeManual === true`。
    - `status === 'failed'` 且 `onFailure === true` 时调用 `notifyTaskFailure()`（走 10 分钟冷却）；
    - `status === 'success'` 且 `onSuccess === true` 时调用 `notifyTaskSuccess()`（不走冷却）；
    - 策略配置了 `channels`（非空数组）时仅向选定且已配置的渠道推送，留空则向全部已配置渠道推送。
  - `recordWorkflowTerminalAudit()` / `recordCustomTaskTerminalAudit()`：当自定义简报工作流或自定义定时任务回填终态审计记录为 `written`、`trigger === 'cron'` 且 `status === 'failed'` 时触发失败告警。
- **不触发通知的场景**：
  - 记录已被其他进程抢占/超时回收（`repository.finish()` 返回 `null`）时跳过，避免重复通知。
  - 任务策略未开启对应结果事件或未开启 `includeManual` 时的手动触发。
  - 通知分发采用异步触发且内部捕获全部异常，**不会**阻塞调度器释放任务锁或影响任务结果落库。

### 1.2 防重复冷却

- 按 `taskKey + error`（错误信息截断前 200 字符）做进程内防刷屏冷却，默认冷却窗口为 **10 分钟**。
- 仅当至少有一个渠道发送成功时才记录冷却时间戳；发送失败不进入冷却，便于修复或下一轮立即重试。
- 对高频自动重试型任务（当前为 `x-posts-sync`，在 `src/task-runs/task.registry.ts` 标记 `notifyFailureOnceUntilRecovery: true`），`TaskRunsService.finishRun()` 额外基于 `task_runs` 历史判断连续失败：同一故障连续失败期间仅首次发送告警，直到有后续执行成功（含手动触发成功）后再恢复告警；跨进程重启同样生效。

### 1.3 五大推送渠道与安全防护

1. **邮箱（`email`，SMTP）**
   - 依赖 `EMAIL_SMTP_HOST`、`EMAIL_USER`、`EMAIL_PASS`、`EMAIL_TO` 四项：全部留空静默跳过；`EMAIL_USER` 仅用于 SMTP 登录认证与发件人，`EMAIL_TO` 支持最多 20 个英文逗号分隔的收件邮箱。
   - 默认 `465` 端口开启直连 SSL/TLS，非 `465`（如 `587`）走 STARTTLS。
2. **飞书自定义机器人（`feishu`）**
   - 配置 `FEISHU_WEBHOOK_URL` 及可选签名密钥 `FEISHU_WEBHOOK_SECRET`。
   - 发送 `msg_type: "interactive"` 卡片（含 Markdown 内容，超 12,000 字自动截断）。若配置了密钥，按飞书规范使用 `HmacSHA256("${timestamp}\n${secret}", "")` 的 Base64 签名并检查响应 `code === 0`。
3. **钉钉自定义机器人（`dingtalk`）**
   - 配置 `DINGTALK_WEBHOOK_URL` 及可选加签密钥 `DINGTALK_WEBHOOK_SECRET`。
   - 发送 `msgtype: "markdown"` 消息（超 15,000 字自动截断）。若配置了密钥，按钉钉规范计算 `HmacSHA256(secret, "${timestamp}\n${secret}")` Base64 并附加 `timestamp` 与 `sign` 查询参数，同时检查响应 `errcode === 0`。
4. **Telegram 机器人（`telegram`）**
   - 同时配置 `TELEGRAM_BOT_TOKEN`（校验 `<数字>:<密钥>` 格式）与 `TELEGRAM_CHAT_ID`（数字 ID 或 `@频道名`）。
   - 调用 `https://api.telegram.org/bot<token>/sendMessage`（超过 3,900 字符自动截断并提示查看管理后台）。
5. **自定义 Webhook（`webhook`）**
   - 配置 `WEBHOOK_URL` 及可选签名密钥 `WEBHOOK_SECRET`。
   - 发送 JSON `{ event, subject, text, timestamp, metadata? }` 并附带 `X-Webhook-Timestamp`、`X-Webhook-Event`；若配置了密钥，附加 `X-Webhook-Signature: sha256=<hex HmacSHA256(secret, "${timestamp}.${rawBody}")>`。

#### SSRF 防护与凭据脱敏

- Webhook / Telegram 请求统一走 `src/notifications/channels/notification-http.ts`：
  - **强制 `https://`**，禁止内嵌用户名/密码、禁止 `localhost` / `.local`、禁止 IP 字面量。
  - **DNS 解析过滤与 Pinning**：拒绝任何解析到回环、私网（RFC1918）、链路本地、CGNAT、文档网段等受限地址（IPv4/IPv6），并将 socket 直连到已校验 IP，防止 DNS 重绑定。
  - **禁止重定向**（HTTP 3xx 直接拦截），强制 10 秒超时与 256 KiB 响应体上限。
- 所有 Webhook 地址与密钥字段在运行时配置中均标记为 `secret: true`（只写不读），且所有异常文本均通过 `redactSecret()` 脱敏后才写入日志或返回前端。

## 2. 关键文件

| 文件 | 职责 |
| --- | --- |
| `src/notifications/notifications.module.ts` | 导出 5 个渠道与 `NotificationsService`，仅依赖 `RuntimeSettingsModule` |
| `src/notifications/notifications.types.ts` | `NotificationChannel`、`NotificationChannelId`、`NotificationMessage`、`TestChannelResult` 等接口 |
| `src/notifications/notifications.service.ts` | 多渠道聚合分发、失败冷却、`sendTestChannel()`、`sendCustomReportToChannels()` |
| `src/notifications/channels/notification-http.ts` | SSRF 防护 HTTPS JSON 客户端与目标 URL 脱敏工具 |
| `src/notifications/channels/email-smtp.config.ts` | SMTP 参数解析与 `redactSecret()` 脱敏工具 |
| `src/notifications/channels/*.channel.ts` | `email` / `feishu` / `dingtalk` / `telegram` / `webhook` 五个渠道实现 |
| `src/admin/notifications/admin-notifications.controller.ts` | `POST /api/admin/notifications/test-email` 与 `POST /api/admin/notifications/test` |
| `src/task-runs/task-runs.service.ts` | 在任务/工作流/自定义任务终态按需触发失败通知 |

## 3. 管理后台与测试接口

12 个通知环境变量均已注册到 `src/runtime-settings/settings.registry.ts` 的「消息通知」（`notifications`）分组。在 `ADMIN_MODE=manage` 下可通过「运行时配置 → 消息通知」修改并点击各个渠道对应的测试按钮验证连通性。

```text
POST /api/admin/notifications/test         # 请求体：{ "channelId": "email" | "feishu" | "dingtalk" | "telegram" | "webhook" }
POST /api/admin/notifications/test-email   # 兼容既有邮件测试入口
```

- 鉴权：`AdminModeGuard` → `AdminOriginGuard` → `AdminSessionGuard` → `AdminCsrfGuard`。
- 响应：`{ channelId, ok, target, message }`（未完整配置或格式无效返回 `400 invalid_request`）。

## 4. 验证命令

```bash
pnpm run build
pnpm run lint
./node_modules/.bin/jest src/notifications src/admin/notifications src/task-runs src/runtime-settings src/admin/settings
pnpm run test:admin
pnpm run docs:build
```
