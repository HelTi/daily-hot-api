# News Brief 模块约定

本文件覆盖 `src/news-brief/`（通用多分类新闻简报，`/api/news-briefs/*`，集合 `newsbriefs`，统一 `title/summary/content/source` 契约）。与 `src/daily-brief/` 完全独立，不得改变 `/api/briefs` 行为与响应。详档见 `docs/guide/news-brief.md`、`docs/development/news-brief-design.md`、`docs/development/news-brief-frontend.md`。

## 核心不变量

- **分类注册与启动校验**：分类代码定义在 `categories/news-category.registry.ts`（`finance/general/tech/sports`，无 `auto`），`NEWS_BRIEF_CATEGORIES` 仅筛选和排序；`finance` 只做新闻摘要，不做股票或产业链映射。`NewsBriefScheduler.onModuleInit` 会校验**全部已注册** profile（含未启用分类）的来源，该校验必须留在 `onModuleInit`（构造函数阶段来源发现尚未完成）。
- **配置与快照**：通过 `NewsBriefConfigService`（`getOrThrow`）读配置，默认值只在 `src/config/validation.schema.ts`。生成入口捕获一次参数快照（含模型地址）并放入 `GenerationRun` 贯穿本轮。
- **单源刷新去重（严禁删除 memo）**：多个分类共享热榜源（`weibo/baidu/zhihu/toutiao/sina-news` 同时属于 `general` 与 `sports`）且刷新为 `noCache=true`，`GenerationRun` 必须按来源缓存 in-flight Promise，确保单次 `generate()` 对每个源最多刷新一次，避免重复请求上游和重复写历史。
- **历史 `limit` 与交错上限陷阱**：读取历史必须传 `NEWS_BRIEF_TOP_ITEMS_PER_SOURCE` 作为 `getDataByTimeRange` 的 `limit`（走 `{ source: 1, timestamp: -1 }` 索引）。fresh 与 history 按 `{ source, url }` 合并去重、交错截断至 `NEWS_BRIEF_MAX_CANDIDATES` 时，交错循环上限必须是**最长单源桶长度，而非 `NEWS_BRIEF_TOP_ITEMS_PER_SOURCE`**（fresh 与 history 各最多贡献 N 条，用 N 当上限会在达到候选上限前丢弃一半候选）。
- **AI 契约校验**：提示词不暴露 URL，经 zod 校验后由 `sourceRef` 回填 `source`，丢弃非法条目；零有效条目记为 `failed`，不得写入空 `success`。
- **状态机与容错**：唯一索引 `{ briefDate: 1, period: 1, category: 1 }`，原子 claim + `generationId` + 心跳。`claimGeneration` 重试 `failed` 时重置为 `generating` 并 `$unset` 旧 `error`，**绝不触碰 `success` 记录**。`generate()` 为每个分类加 `.catch` 兜底，将意外异常转为该分类的 `failed` 结果，避免抛出 500 丢弃其他分类成果。
- **搜索增强门控**：`isSearchActive(profile)` 纯看配置三条件：`NEWS_BRIEF_SEARCH_ENABLED=true`、`profile.search === true`、`NewsBriefSearchService.isConfigured()`。复用 `DailyBriefModule` 导出的 `TavilySearchClient` / `DeepseekSearchClient`（无新增密钥变量）；单条查询失败降级为空不阻塞，成功结果缓存 1 小时（`news-brief:search:v1:*`）。**仅在门控激活时**才将正文目标从 300 提至 600 字，避免无搜索时模型硬凑字数。
- **接口、兼容与安全**：`POST /api/news-briefs/generate` 默认关闭（`NEWS_BRIEF_MANUAL_GENERATE_ENABLED=false` 返回 403）。`GET /digest` 的 `missing` 仅为读层状态（数据库枚举保持三态）。`GET /api/news-briefs` 聚合管道必须兼容 MongoDB 6.0 并被 `src/database/repositories/mongo-compatibility.spec.ts` 覆盖。查无数据时返回 `200` 空体；默认隐藏 `rawInputItems`/`searchEvidence`。写/删/调度接口无内置鉴权（由网关限制），`DELETE /:date` 必传 `category`，`olderThan` 与 `beforeDate` 互斥。

## 验证

- 构建后起临时端口：`PORT=6699 BRIEF_ENABLED=false NEWS_BRIEF_ENABLED=false pnpm run start:prod`，验证 `/config`、`/categories`、`/scheduler/status`、`/digest`、列表、`POST /generate`（期望 403）。
- 破坏性路由先用 `1900-01-01` 做空操作验证（期望 `deletedCount: 0`）。
