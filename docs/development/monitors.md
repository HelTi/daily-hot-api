# 智能监控（Monitors）模块

智能监控模块提供「X 帖子 + 热榜/快讯」双源统一监控能力：抓取到**真正新入库**的条目后，经零成本内存粗筛与 AI 批量语义判定，命中后按需联网补充背景，并按规则各自合并邮件推送（支持跨零点静音时段与夜间汇总）。

## 启用前置与门控

智能监控开关支持**管理后台在线热开关**（已加入 `settings.registry.ts` 运行时配置白名单），**无需在 `.env` 中配置或重启服务**：

- 登录管理后台后，左侧边栏常驻「智能监控」二级菜单（`/monitors/rules`、`/monitors/hits`、`/monitors/settings`，旧路径 `/monitors` 及 `?tab=` 自动重定向到对应子页面）；
- 未启用时页面提供 **「立即启用智能监控」** 一键按钮，也可在「配置 → 运行时配置 → 智能监控」中切换 `MONITORS_ENABLED`；
- 已启用后可在「智能监控 → 全局设置与概览」顶部的总开关卡片内随时关闭（不会删除已有规则与历史记录）；
- `.env` 中的 `MONITORS_ENABLED=false` 仅作为可选启动基线，后台覆盖优先。

门控规则（实时求值）：

- `active = enabledFlag && ADMIN_MODE !== 'off'`：为 `true` 时按需创建集合索引并运行后台评估/推送循环；`MonitorIngestBus.hasListeners()` 通过 `isActive()` 动态切换，关闭时抓取零开销、开启即刻生效。`ADMIN_MODE=off` 且基线 `MONITORS_ENABLED=true` 时仅打印 warn 并跳过。
- `manageEnabled = enabledFlag && ADMIN_MODE === 'manage'`：登录会话返回 `monitorsEnabled: true`，开放 `/api/admin/monitors/*`；未启用时相关接口统一返回 `404`。
- **零新增密钥**：AI 判定与总结复用 `RuntimeSettingsService` 的 `OPENAI_API_KEY` / `OPENAI_API_BASE_URL` / `AI_MODEL` / `AI_MAX_RETRIES`（及 `AI_TIMEOUT_MS`）；联网背景补充复用 `TavilySearchClient` / `DeepseekSearchClient`；消息推送复用 `NotificationsService`（新增 `monitor_alert` 事件）。

## 架构与数据流

```text
FetchHotDataTask (saveHotItemsDetailed) ──┐
                                          ├─→ MonitorIngestBus (零依赖叶子模块，无循环依赖)
XPostsScheduler (insertNewDetailed, !first)┘
                                          │
                                          ▼  Stage 0: 内存粗筛（来源、帖子类型、时效、关键词/排除词）
                                  monitor_candidates (TTL 7 天，按 ruleId+sourceType+itemId 唯一)
                                          │
                                          ▼  Stage 1: AI 批量判定（最多 10 条/次 LLM 调用，X 帖拼接引用原文）
                                          │  (未命中零搜索开销)
                                          ▼  Stage 2: 命中后联网补充背景（Tavily/DeepSeek + 15 分钟缓存，失败降级）
                                   monitor_hits (TTL 90 天，含反馈标记与邮件预览)
                                          │
                                          ▼  Stage 3: 按规则合并 / 即时 / 静音顺延调度
                                 monitor_dispatches (TTL 90 天，含通道回执与 HTML 快照)
                                          │
                                          ▼
                            NotificationsService.sendMonitorAlertToChannels
```

关键保护：

- **X 账号首次同步不触发**：`XPostsScheduler` 仅在 `lastSeenTweetId !== null`（非首次回填）且本轮真正新插入帖子时发事件，防止刚加账号瞬间炸群。
- **MongoDB 索引键上限保护**：`hot_item` 的 `itemId` 使用 `sha256(source + "\0" + url)`，避免超长 URL 超过 1024 字节索引键上限。
- **按规则各自合并**：支持短窗聚合（默认 15 分钟或攒满 10 条提前发），多条命中邮件在发信前生成顶部「本批动态总览」。
- **静音时段**：支持跨零点（如 `23:00–07:30`）与 IANA 时区，静音期间照常分析入库，默认顺延至静音结束发送「夜间监控汇总」（也可选仅记录或高紧急度突破静音）。
- **历史数据试跑**：`POST /api/admin/monitors/dry-run` 直接用库内真实 `x_posts` / `hotitems` 跑粗筛 + AI 判定 + 可选联网背景与 HTML 预览，**只读、不落库、不发邮件**。

## 关键文件

- 事件桥：`src/monitor-events/monitor-ingest.bus.ts`、`src/monitor-events/monitor-events.module.ts`
- 类型与核心引擎：`src/monitors/`（`monitors.types.ts`、`monitors.config.ts`、`monitors.validation.ts`、`monitors.templates.ts`、`monitors.search.service.ts`、`monitors.ai.client.ts`、`monitors.email.ts`、`monitors.ingest.service.ts`、`monitors.worker.service.ts`、`monitors.dry-run.service.ts`、`monitors.mapper.ts`、`monitors.module.ts`）
- 数据层（全 `autoCreate: false, autoIndex: false`）：
  - `monitor_rules` / `MonitorRuleRepository`
  - `monitor_settings` / `MonitorSettingsRepository`
  - `monitor_candidates` / `MonitorCandidateRepository`（TTL 7 天）
  - `monitor_hits` / `MonitorHitRepository`（TTL 90 天）
  - `monitor_dispatches` / `MonitorDispatchRepository`（TTL 90 天）
  - `monitor_quota_usage` / `MonitorQuotaUsageRepository`（TTL 14 天）
- 管理 API：`src/admin/monitors/admin-monitors.controller.ts`、`src/admin/monitors/admin-monitors.service.ts`
- 管理前端：`apps/admin-web/src/pages/monitors/`（`MonitorsPage.tsx`、`MonitorRulesPage.tsx`、`RuleEditorPage.tsx`、`RuleAiAssistModal.tsx`、`RuleSummarySidebar.tsx`、`RuleDryRunDrawer.tsx`、`MonitorHitsPage.tsx`、`MonitorSettingsPage.tsx`、`monitorHelpers.ts`、`navigation.ts`）

## 管理 API 摘要（`/api/admin/monitors/*`）

- 只读（`AdminModeGuard` + `AdminSessionGuard`）：
  - `GET /capabilities`
  - `GET /overview`
  - `GET /settings`
  - `GET /rules`、`GET /rules/:id`
  - `GET /hits`（支持 `ruleId`/`sourceType`/`confidence`/`deliveryStatus`/`q`/`page`/`limit`）、`GET /hits/:id`
  - `GET /dispatches`（支持 `ruleId`/`status`/`page`/`limit`）、`GET /dispatches/:id`
- 写接口（`AdminModeGuard` + `AdminOriginGuard` + `AdminSessionGuard` + `AdminCsrfGuard`）：
  - `PATCH /settings`（乐观锁 `baseRevision`）
  - `POST /rules`、`PATCH /rules/:id`、`PATCH /rules/:id/toggle`、`DELETE /rules/:id?baseRevision=`
  - `POST /ai-assist`（一句话生成规则草稿，仅返回规范化草稿，不落库）
  - `POST /dry-run`、`POST /rules/:id/dry-run`
  - `PATCH /hits/:id/feedback`
  - `POST /hits/:id/resend`、`POST /dispatches/:id/resend`

## 验证步骤

```bash
pnpm run build
pnpm run lint
pnpm test
pnpm run test:admin
pnpm run docs:build
pnpm run pack:check

# 冒烟：关闭时返回 404
PORT=6699 MONITORS_ENABLED=false BRIEF_ENABLED=false pnpm run start:prod
curl -i http://127.0.0.1:6699/api/admin/monitors/overview   # 404

# 冒烟：开启但 ADMIN_MODE=off 时启动告警并跳过
PORT=6699 MONITORS_ENABLED=true ADMIN_MODE=off BRIEF_ENABLED=false pnpm run start:prod
```
