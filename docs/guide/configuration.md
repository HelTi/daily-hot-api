# 环境配置

服务通过根目录的 `.env` 读取运行配置。复制示例文件后再按环境修改：

```bash
cp .env.example .env
```

## 推荐的开发配置

```dotenv
PORT=6689
ALLOWED_DOMAIN=*
REDIS_HOST=127.0.0.1
REDIS_PORT=6379
MONGODB_URI=mongodb://localhost:27017/daily-hot-api
SCHEDULER_AUTO_START=false
BRIEF_ENABLED=false
NEWS_BRIEF_ENABLED=false
```

开发环境建议关闭自动调度（默认四个任务都保持停用；启用自定义简报工作流后还有第五个系统任务 `workflow-dispatch`，同样建议先停用或改低频），避免调试时批量抓取外部来源或意外调用付费的搜索与模型接口。

## 推荐的生产配置

```dotenv
PORT=6689
ALLOWED_DOMAIN=https://your-frontend.example.com
REDIS_HOST=redis
REDIS_PORT=6379
MONGODB_URI=mongodb://mongodb:27017/daily-hot-api
SCHEDULER_AUTO_START=true
BRIEF_ENABLED=true
BRIEF_TIMEZONE=Asia/Shanghai
NEWS_BRIEF_ENABLED=false
```

新闻简报默认关闭，确认板块、来源和模型费用符合预期后再改为 `NEWS_BRIEF_ENABLED=true`。手动生成接口另有 `NEWS_BRIEF_MANUAL_GENERATE_ENABLED` 开关，默认关闭。

生产环境应另外配置真实的 `OPENAI_API_KEY` 和 `TAVILY_API_KEY`。不要把 `.env` 或密钥提交到 Git。

## 管理后台

管理后台相关变量默认关闭，只有需要在线修改运行时配置时才配置：

```dotenv
ADMIN_MODE=manage
ADMIN_USERNAME=admin
ADMIN_PASSWORD=<至少 16 个字符>
ADMIN_ORIGIN=https://ops.example.com
# 生成方式：openssl rand -base64 48 | tr '+/' '-_' | tr -d '='
ADMIN_SESSION_SECRET=<生成结果>
```

- `ADMIN_MODE=off`（默认）完全使用启动配置；`read` 读取后台覆盖但不开放管理页面与接口；`manage` 额外开放登录页与 `/api/admin`。
- 管理员账号密码**只从服务端 `.env` 文件读取**，进程环境变量里的同名值不生效；`manage` 缺配置时会在监听端口前启动失败。
- `ADMIN_ORIGIN` 必须与浏览器地址栏的 Origin 一致；生产使用 HTTPS，本地回环地址允许 HTTP（如 `http://127.0.0.1:5173`）。
- 修改 `.env` 后需要重启才更新启动值；已被后台覆盖的键继续使用后台值，「恢复继承」后取当前进程的启动值。
- 使用说明（页面、三种模式、Docker / 网关配置、常见问题）见[管理后台使用指南](/guide/admin-console)；完整的开发、部署、验证与回退说明见[管理后台与运行时配置](../development/admin-console.md)。

## 配置生效规则

- 修改 `.env` 后需要重启服务。
- `SCHEDULER_AUTO_START`、`BRIEF_ENABLED` 和 `NEWS_BRIEF_ENABLED` 是各任务的**启动默认开关**：任务从未在后台「定时任务」保存过计划时生效；保存过之后以 `task_schedules` 中的计划为准，`.env` 不再覆盖。
- 通过 API 手动启停任务只影响当前进程，不写库；下一次后台保存或进程重启会按持久化计划重建。
- `ALLOWED_DOMAIN` 用于 CORS 的 `origin`，公开 API 可使用 `*`，限定前端时填写完整 Origin。
- 被列入 `NOT_ALLOWED_REFRESH_SOURCE` 的来源会忽略客户端的 `noCache=true`。
- 被列入 `IGNORE_SAVE_SOURCES` 的来源仍可实时访问，但不会保存到历史数据库。
- 自定义简报工作流默认关闭：`WORKFLOWS_ENABLED=false`。开启需要同时配置 `ADMIN_MODE=read|manage` 与 MongoDB；`WORKFLOWS_OFFICIAL_SOURCES` 是官网白名单的环境变量基线（只有官方原文节点需要，修改 `.env` 需重启；也可直接在管理后台「简报工作流 → 官网白名单」在线增改）。完整说明见[自定义简报工作流](/guide/brief-workflow#启用前置)。

所有字段、默认值和用途见[环境变量参考](/reference/environment-variables)。
