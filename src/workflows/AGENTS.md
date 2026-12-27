# Workflows 模块约定

覆盖 `src/workflows/`、`src/admin/workflows/`、`views/feeds-*.hbs` 与 `test/workflows.e2e-spec.ts`（系统任务键 `workflow-dispatch`）。详档：`docs/development/brief-workflow-architecture.md`、`docs/development/brief-workflow-implementation.md`、`docs/guide/brief-workflow.md`。

## 门控与配置

- **双层门控**：`active = WORKFLOWS_ENABLED && ADMIN_MODE !== 'off'` 才注册 `workflow-dispatch`、按需建索引并挂载 `/feeds` 与 `/api/feeds/*`（`ADMIN_MODE=off` 只 warn 并跳过）；`manageEnabled = WORKFLOWS_ENABLED && ADMIN_MODE === 'manage'` 才开放 `/api/admin/workflows/*`、后台菜单与 `session.workflowsEnabled`。公开入口未启用统一 `404`。
- `WORKFLOWS_OFFICIAL_SOURCES`：策略名（字母/数字开头，含 `_`/`-`，≤ 64 字符）→ 非空 HTTPS 443 URL 前缀数组，禁 IP/`localhost`/凭据/query/hash；非法直接**启动失败**。复用 `OPENAI_*`/`AI_*`/`TAVILY_*`/`DEEPSEEK_SEARCH_*`，不进运行时配置白名单。

## 数据库、索引与额度

- **6 集合全部 `autoCreate: false, autoIndex: false`**：`workflows`、`workflow_versions`、`workflow_results`、`workflow_evidence`（TTL 30d）、`workflow_previews`（TTL 7d）、`workflow_quota_usage`（TTL 14d）。仅 `active` 时由 `WorkflowPersistenceService.ensureAllIndexes()` 按需创建（失败下轮重试），**禁止改回 schema 自动创建**。
- 启用时在 `hotitems` 上按需建 `workflow_source_createdAt_desc`（`{ source: 1, createdAt: -1, _id: -1 }`，供 `getFirstSeenByTimeRange`）。
- **额度账本**：`workflow_quota_usage` 按 `{ workflowId, dateUtc }` 分桶、回执键幂等 `reserve`/`release`；受执行版本 `limits` + 栏目 `dailyLimits`（默认 20/40/10）+ 平台硬上限（6/12/3 次、40 证据、180s）限制；编译/试跑/正式/重试共用，耗尽以 `budget_exhausted` 结束。

## 调度、审计与锁

- `workflow-dispatch`（`staleAfterMinutes=5`，默认每分钟）两阶段：原子预留 `pendingSlot` → 按幂等键 `cron/<ISO>` 入队 → 成功后才推进 `nextRunAt`（崩溃先恢复预留，停机超 24h 只补最近一档）。
- 单栏目另有 `workflow_results` 上 `{ workflowId }` + `state: 'running'` 唯一部分索引与租约/心跳。
- 终态补写 `task_runs`：`taskKey = workflow/<workflowId>`、`_id = runId`、**严禁写 `running`**、`summary` 含 `workflowName`/`runKind`/`attemptSeq`。

## 公开 Feed 与不可逆约束

- 公开路由：`GET /api/feeds/:slug/v:major/{schema,latest,status}`、`GET /feeds[/:slug?issue=]`。无期次 `204`、未公开/非法 `404`、存储失败 `503`；全部 `Cache-Control: no-store`；`latest` 200 带 `X-Feed-Issue`/`As-Of`/`Release`/`Coverage`/`Observed-Through`（经 `Access-Control-Expose-Headers` 暴露）。`reader_and_api` 含阅读页与 API，`api_only` 仅 API；无内建鉴权。
- **不可逆约束**：曾公开栏目只能下架/归档，**禁止物理删除**（已移除 `?force=true`，删已公开返 `409 workflow_already_published`），**slug 永不复用**；跨主版变更只存候选版并在上线向导切换，旧版 `frozen` 且 `status.migratedTo` 指向新地址；不兼容契约变更须升主版（`contract-consistency.ts` 拦截）。

## 管理 API 鉴权与版本字段

- 位于 `src/admin/workflows/`，与公开门控独立、禁混用；错误体统一走 `src/admin/admin-exception.filter.ts`。
- 只读 Guard：`AdminModeGuard → AdminSessionGuard`；写 Guard：`AdminModeGuard → AdminOriginGuard → AdminSessionGuard → AdminCsrfGuard`（精确 `ADMIN_ORIGIN`、JSON、`X-CSRF-Token`）。
- 并发字段：业务写传 `baseRevision = editRevision`；布局写传 `baseEditorRevision`/`baseLayoutRevision`；**排期写也用 `editRevision`**（`scheduleRevision` 仅标识调度游标）。
- `previews`/`runs`/`retry` 支持 `Idempotency-Key` 并返 `202` 轮询。错误码：`404` 未知/跨栏目、`409`（`revision_conflict`/`workflow_draft_hash_mismatch`/`workflow_editor_draft_pending`）、`422 workflow_*`、`503`。

## 验证

```bash
pnpm exec jest --runInBand src/workflows
WORKFLOWS_TEST_MONGO_URI=mongodb://127.0.0.1:27017 pnpm run test:e2e --runInBand
pnpm run test:admin
```
