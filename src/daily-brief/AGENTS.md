# Daily Brief 模块约定

本文件覆盖 `src/daily-brief/`（A 股财经 AI 每日简报，`/api/briefs/*`）。与 `src/news-brief/` 严格隔离，互不影响。详档见 `docs/guide/daily-brief.md` 与 `docs/development/daily-brief-frontend.md`。

## 核心不变量

- **配置读取**：禁止直接调用 `ConfigService`，统一通过 `DailyBriefConfigService`（使用 `getOrThrow`，默认值仅在 `src/config/validation.schema.ts`）。新增环境变量时同步添加 typed getter。
- **来源与历史快照**：通过 `FetchHotDataTask` 刷新来源，`source_configs` 中禁用的来源只 warn 跳过（`BRIEF_SOURCES` 单独不启用来源）。历史条目写入仅 `$setOnInsert`（首见快照，不覆写 `hot`/`title`/`timestamp`）；历史读取必须传 `BRIEF_TOP_ITEMS_PER_SOURCE` 作为 `getDataByTimeRange` 的 `limit`，以走 `{ source: 1, timestamp: -1 }` 索引避免拉取窗口内全量文档。
- **模型输入预算与解析重试**：`PROMPT_BUDGET`（`clients/ai-analysis.client.ts`）上限为 60 条目 / 12 证据块，`BRIEF_MAX_TOPICS` 在启动校验中受该上限约束以防静默截断。外部调用均受超时与重试上限控制；无 summary 或无 topics 必须记 `failed` 而非空 `success`。AI 返回会先防御性解析（去 Markdown fence、修补根对象提前闭合、提取首个完整 JSON）；解析或校验失败触发最多 3 次内容级重试（`ANALYSIS_PARSE_ATTEMPTS`），该重试独立于 SDK HTTP 重试 `AI_MAX_RETRIES`。
- **状态机与运行时快照**：集合唯一索引 `{ briefDate: 1, period: 1 }`。处于 `generating` 超过 `BRIEF_GENERATING_TIMEOUT_MINUTES` 视为 stale，可免 `force` 重新生成。`claimGeneration` 重试 `failed` 记录时会重置为 `generating` 并 `$unset` 旧 `error`，但**绝不触碰 `success` 记录**——强制重新生成期间须持续提供旧内容，且 `markFailed` 的 `previousSuccess` 分支依赖此行为。生成入口必须捕获一次运行时参数快照（含模型地址）并显式透传，保证运行中途后台保存配置不影响本轮。
- **接口与安全边界**：`GET /api/briefs/config` 的 `enabled` 读取调度器实时状态（反映 `scheduler/start` 与 `scheduler/stop`）。默认响应隐藏 `rawInputItems` 与 `searchEvidence`，仅后端调试传 `includeDebug=true`。所有路由无内置鉴权，`POST /generate`、两个 `DELETE` 及 `scheduler/*` 依赖网关限制，未经维护者同意勿加应用层鉴权。

## 验证

- 构建后使用临时端口验证（避免冲突）：`PORT=6699 BRIEF_ENABLED=false pnpm run start:prod`，检查 `GET /api/briefs/config` 与 `GET /api/briefs/latest`。
- 破坏性 `DELETE` 路由先用空操作日期验证（期望 `deletedCount: 0`）：`DELETE /api/briefs/1900-01-01?period=manual-test` 与 `DELETE /api/briefs/history?beforeDate=1900-01-01`。
