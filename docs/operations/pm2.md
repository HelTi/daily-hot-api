# PM2 部署

PM2 适合在已有 Node.js、MongoDB 和 Redis 的服务器上运行单实例服务。

::: tip 只想本机快速启停？
可以使用 npm CLI 的 `daily-hot-api` 命令前台/后台启动服务，并用 `stop`、`status`、`logs` 管理，见[命令行工具](/guide/cli)。CLI 不接管 PM2 进程，同一端口不要同时用两种方式启动。
:::

## 准备

```bash
corepack enable pnpm
pnpm install --frozen-lockfile --prod=false
cp .env.example .env
pnpm run build
```

编辑 `.env`，确认生产端口、MongoDB、Redis、CORS 和任务开关。生产服务器不要保留示例 API Key。

::: warning MONGODB_URI 必填
`ecosystem.config.cjs` 设置了 `NODE_ENV=production`，此时 `MONGODB_URI` 为必填项。`.env` 里缺失（包括从旧版本升级、`.env` 早于该变量存在的情况）会导致进程在启动阶段反复崩溃，PM2 重试到上限后把状态置为 `errored`：

```text
ERROR [ExceptionHandler] Error: 配置验证失败: Error: MONGODB_URI is required when NODE_ENV=production. ...
```

`deploy-pm2.sh` 会在调用 PM2 之前检查这一项并直接报错退出。手动 `pm2 start` 时请先确认：

```bash
grep -E '^MONGODB_URI=.+' .env || echo '缺少 MONGODB_URI'
```
:::

服务端口取自 `.env` 的 `PORT`（默认 `6689`），`ecosystem.config.cjs` 不再覆盖它，因此改端口只需改 `.env` 并重启。

## 使用项目脚本

仓库提供 `deploy-pm2.sh`：

```bash
sh deploy-pm2.sh
```

脚本会先 `git pull`。如果拉取更新了脚本自身，它会自动用新文件重新执行一次，避免运行中的 Bash 继续读取旧内容（旧的 `npm ci` 命令因此会在工作区迁移后的仓库上失败）。首次从还没有这段保护的旧版本升级时，先手动执行一次 `git pull`，再运行脚本。

也可以直接使用 `ecosystem.config.cjs`：

```bash
npx pm2 start ecosystem.config.cjs
npx pm2 status
npx pm2 logs daily-hot-api
```

当前 PM2 配置以单实例运行。AI 简报和热点抓取使用进程内调度状态，除非另行实现分布式锁，否则不要把启用了调度器的应用直接扩展为多个 PM2 实例。

## 启用管理后台

默认 `ADMIN_MODE=off`，不需要额外配置。要启用后台（或让业务副本读取后台覆盖），在服务端 `.env` 里配置 `ADMIN_MODE`、`ADMIN_USERNAME`、`ADMIN_PASSWORD`、`ADMIN_ORIGIN`、`ADMIN_SESSION_SECRET`（说明见[环境变量参考](../reference/environment-variables.md#管理后台)）。

关键点：**管理员账号密码只从服务端 `.env` 文件本身读取**，进程环境变量里的同名值不生效，因此要让 PM2 启动时能明确选中这份文件。

推荐让 PM2 通过 CLI 启动服务，用 `--config` 指定配置文件：

```js
// ecosystem.config.cjs（示意）
module.exports = {
  apps: [{
    name: 'daily-hot-api',
    script: 'bin/daily-hot-api.js',
    args: 'start --config /etc/daily-hot-api/prod.env',
    cwd: '/opt/daily-hot-api',
    instances: 1,
    autorestart: true,
    watch: false,
    max_memory_restart: '1G',
    env: { NODE_ENV: 'production' },
  }],
};
```

- `--config` 同时决定业务配置和管理员凭据来源；`ADMIN_MODE=read` 只读取覆盖、不开放页面与接口，不需要凭据。
- 如果继续用当前的 `script: 'dist/main.js'`，必须给 PM2 显式设置 `cwd` 指向含 `.env` 的目录：没有 CLI 上下文时，凭据加载器回退到 `<cwd>/.env`，开机自启或从其他目录 `pm2 start` 时 `cwd` 可能不是仓库目录。
- `ADMIN_ORIGIN` 填浏览器实际访问的完整 Origin（如 `https://ops.example.com`）；端口仍由 `.env` 的 `PORT` 决定，PM2 不覆盖端口。
- 修改 `.env`（包括轮换密码或会话密钥）后执行 `pm2 restart daily-hot-api --update-env`；有多个管理实例时要全部重启。轮换期间先从网关摘除仍使用旧凭据的节点。
- `manage` / `read` 依赖 MongoDB 中的覆盖集：Mongo 不可用时进程仍能启动，但 `/ready` 及依赖运行时配置的业务入口返回 503。启用后核对一次 TTL 索引（Mongoose 默认自动创建）：

  ```bash
  mongosh 'mongodb://127.0.0.1:27017/daily-hot-api' --eval \
    'db.admin_sessions.getIndexes(); db.admin_login_windows.getIndexes()'
  ```

- 后台只支持同源访问，需要网关把 `/admin/` 与 `/api/admin/` 一起反代到同一实例，见[网关与端口](./gateway.md#管理后台入口-仅-manage-模式)。
- 回退：改 `ADMIN_MODE=read`（关闭管理入口但继续应用覆盖）或 `off`（恢复启动配置）后 `pm2 restart daily-hot-api --update-env`，覆盖记录保留在 MongoDB 中。

## 启用自定义简报工作流

工作流默认关闭。启用时在 PM2 实际读取的配置文件里（推荐 `--config` 指向的 `prod.env`）添加：

```dotenv
WORKFLOWS_ENABLED=true
ADMIN_MODE=read            # 或 manage；off 时工作流整体跳过
# 只有 official.read 节点需要；JSON 对象：策略名 -> HTTPS URL 前缀数组
WORKFLOWS_OFFICIAL_SOURCES={"tool-official":["https://releases.example.org/notes/"]}
```

注意事项：

- 三个条件缺一不可：`WORKFLOWS_ENABLED=true`、`ADMIN_MODE=read|manage`、可用的 MongoDB；`ADMIN_MODE=off` 只会在启动日志告警并跳过。
- `WORKFLOWS_OFFICIAL_SOURCES` 是 JSON 文本，直接写在 `.env` / `prod.env` 里即可；不要依赖 PM2 `env` 对象里的多行字符串。
- 修改后执行 `pm2 restart daily-hot-api --update-env`（配置只启动时读取）。若确需部署多个实例（当前 PM2 文档默认单实例），所有实例的 `WORKFLOWS_*`、`ADMIN_MODE` 与 Mongo 连接必须一致，写入口只给 `manage` 实例。
- 首次启用会按需创建 6 个工作流集合索引与 `hotitems` 的 `{ source: 1, createdAt: -1, _id: -1 }` 索引，大表建索引可能耗时；失败下一轮重试。详见[热榜索引迁移](./hot-item-index-migration.md#启用自定义简报工作流时新增的索引)。
- `workflow-dispatch` 默认每分钟扫描，由 `TaskSchedulesService` 托管；可在管理后台「定时任务」中调整或停用自动执行。公开面 `/feeds`、`/api/feeds/*` 无内建鉴权，需网关限流；后台写接口要求会话 + Origin + CSRF。
- 完整操作流程见[自定义简报工作流](/guide/brief-workflow)。

## 更新服务

```bash
git pull
pnpm install --frozen-lockfile --prod=false
pnpm run build
npx pm2 restart daily-hot-api --update-env
```

重启后检查：

```bash
curl http://localhost:6689/health
curl http://localhost:6689/api/scheduler/status
curl http://localhost:6689/api/briefs/scheduler/status
```

## 开机启动

根据 PM2 输出配置当前系统的启动服务：

```bash
npx pm2 startup
npx pm2 save
```

`pm2 startup` 会输出一条需要按服务器环境执行的命令，请审阅后再运行。
