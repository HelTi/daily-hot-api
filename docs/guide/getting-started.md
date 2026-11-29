# 快速开始

本页介绍如何在本地启动 Daily Hot API，并完成第一条热榜和健康检查请求。

## 环境要求

- Node.js 24 或更高版本（仓库 `.nvmrc` 固定 24，CI 与 Docker 镜像同版本）
- 从源码开发用 pnpm（版本由根目录 `package.json` 固定），安装已发布 CLI 用 npm 11 或以上
- MongoDB（历史热点、调度持久化和每日简报需要）
- Redis（可选；不可用时部分缓存会降级到进程内存）

::: tip 想最快体验？
如果本机已经安装 Docker，直接使用 [Docker Compose](/operations/docker) 可以一次启动应用、MongoDB 和 Redis。
:::

## 安装

```bash
git clone https://github.com/HelTi/daily-hot-api.git
cd daily-hot-api
corepack enable pnpm
pnpm install --frozen-lockfile
cp .env.example .env
```

默认配置适合本地开发。至少确认 MongoDB 和 Redis 的地址与你本机环境一致：

```dotenv
PORT=6689
MONGODB_URI=mongodb://localhost:27017/daily-hot-api
REDIS_HOST=127.0.0.1
REDIS_PORT=6379
SCHEDULER_AUTO_START=false
BRIEF_ENABLED=false
```

完整配置见[环境变量参考](/reference/environment-variables)。

## 启动服务

开发模式会监听源码变化并自动重启：

```bash
pnpm run dev
```

服务默认监听 `http://localhost:6689`。如果 `.env` 中将 `PORT` 设置为其他值，请同步替换后续示例的端口。

::: tip 用 npm CLI 启动
包已发布到 npm，可以全局安装 `@ttkit/daily-hot-api`（命令为 `daily-hot-api`），从任意目录启动和停止服务：

```bash
npm install -g @ttkit/daily-hot-api
daily-hot-api start -d      # 后台启动
daily-hot-api status        # 查看状态
daily-hot-api logs -f       # 跟踪日志
daily-hot-api stop          # 停止服务
```

CLI 默认读取当前工作目录的 `.env` 并支持 `--config` 指定配置文件，详见[命令行工具](/guide/cli)。
:::

::: tip 用 Agent Skill
如果使用 Claude Code、Codex、Cursor 等 agent，可以安装仓库内置的 Agent Skill，让 agent 直接查热榜：

```bash
npx skills add HelTi/daily-hot-api --skill daily-hot-api -g
```

详见 [Agent Skill](/guide/agent-skill)。
:::

## 验证

检查服务状态：

```bash
curl http://localhost:6689/health
curl http://localhost:6689/ready
```

正常响应包含：

```json
{
  "status": "ok",
  "timestamp": "2026-07-19T06:00:00.000Z",
  "uptime": 12.34,
  "checks": {
    "redis": true,
    "memory": {
      "used": 12345678,
      "total": 23456789
    }
  }
}
```

Redis 不可用时，`status` 可能为 `degraded`，但不一定影响实时热榜接口。

获取全部可用来源：

```bash
curl http://localhost:6689/hot-lists/all
```

获取知乎热榜：

```bash
curl 'http://localhost:6689/hot-lists/zhihu?limit=10'
```

## 生产运行

先构建再启动：

```bash
pnpm run build
pnpm run start:prod
```

生产环境还应确认 MongoDB 持久化、Redis 连接、CORS、任务开关以及 API Key 均已正确配置。部署方式可参考 [Docker 部署](/operations/docker)和 [PM2 部署](/operations/pm2)。

## 下一步

- [获取热榜](/guide/hot-lists)
- [查询历史热点](/guide/history)
- [管理定时任务](/guide/scheduler)
- [生成 AI 每日简报](/guide/daily-brief)
