# X Posts 模块约定

本文件覆盖 `src/x-posts/` 与 `test/x-posts.e2e-spec.ts`（`X_POSTS_ENABLED` 默认 `false`；后台管理需 `ADMIN_MODE=manage`；访客入口 `/x-posts` 与 `GET /api/x-posts/accounts/:username/posts`）。设计与接口契约见 `docs/development/x-posts-design.md`。

## 核心不变量

- **运行时覆盖**：`X_POSTS_ENABLED`、`SOCIALDATA_API_KEY`、`SOCIALDATA_TIMEOUT_MS`、`X_POSTS_DAILY_REQUEST_LIMIT` 支持运行时覆盖，经 `XPostsConfigService` 读取 `RuntimeSettingsService.getCurrentOverrides()`（默认值回退启动值）。自动扫描同时要求任务计划启用、运行时配置就绪、模块开启且密钥非空。
- **软删除红线**：`DELETE /api/admin/x-posts/accounts/:id?baseRevision=`（要求会话 + Origin + CSRF）只设置 `x_post_accounts.removedAt`，同时关闭同步与公开、清空本轮执行/分页状态，保留账号资料、历史帖子与 `lastSeenTweetId`。监控名单默认 `scope=monitored` 排除已移出账号，访客接口返回 `404`，后台「帖子浏览」用 `scope=all` 查询存档。重新添加同一 X 用户 ID 时清除 `removedAt`、递增版本并从原水位续跑。**所有账号查询（`claim` / `dueIds` / `compareUpdate` / `hasDue`）必须带 `removedAt: null`**，否则旧扫描会继续写入已移出账号。
- **作者校验与水位推进**：账号绑定 X 用户 ID，入库前必须校验作者身份；先幂等写入帖子，再持久化分页 checkpoint；仅在增量搜索完整完成后推进 `lastSeenTweetId`。
- **锁、配额与监控解耦**：Cron 与手动触发共用 `x-posts-sync` 任务锁（`staleAfterMinutes=5`）；预览与同步共享 MongoDB SocialData 请求额度。通过零依赖 `MonitorEventsModule` 上报新贴，**首次同步回填不触发智能监控事件**。

## 验证

- e2e 使用 fixture SocialData 客户端与独立测试库，缺环境变量会整组 skip：

```bash
X_POSTS_TEST_MONGO_URI=mongodb://127.0.0.1:27017 pnpm run test:e2e --runInBand
```
