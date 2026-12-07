# Docker 部署

仓库提供 `Dockerfile`、`docker-compose.yml` 和 `Makefile`。Docker Compose 会启动应用、MongoDB 与 Redis，并使用命名卷保存数据库数据。

## Docker Compose

构建并启动：

```bash
docker compose up -d --build
```

也可以使用 Makefile：

```bash
make deploy
```

默认服务：

| 服务 | 地址 |
| --- | --- |
| API | `http://localhost:6689` |
| MongoDB | `localhost:27017` |
| Redis | `localhost:6380` |

Compose 默认把三个端口绑定到 `127.0.0.1`，远程访问 API 请通过受控反向代理。不要把数据库端口直接发布到公网；示例网关规则见[网关与端口](/operations/gateway)。

检查状态：

```bash
docker compose ps
curl http://localhost:6689/health
curl http://localhost:6689/ready
```

查看日志：

```bash
docker compose logs -f app
```

停止容器但保留数据卷：

```bash
docker compose down
```

::: danger 数据卷
不要在未备份时执行 `docker compose down -v`，该命令会删除 Compose 管理的 MongoDB 和 Redis 数据卷。
:::

## Compose 配置

应用容器默认使用：

```dotenv
PORT=6689
MONGODB_URI=mongodb://mongodb:27017/daily-hot-api
REDIS_HOST=redis
REDIS_PORT=6379
SCHEDULER_AUTO_START=false
SCHEDULER_CRON_EXPRESSION=0 */12 * * *
```

如需开启热点自动抓取或 AI 每日简报，建议创建仅本机保存的 Compose override 或 `.env` 注入配置，不要把真实 API Key 写进 `docker-compose.yml`。

## 启用管理后台

默认 `ADMIN_MODE=off`，不需要任何额外配置。要启用后台（或让业务副本读取后台覆盖），先在[管理后台使用指南](/guide/admin-console)确认前置条件和三种模式，然后在服务端 `.env` 里配置 `ADMIN_MODE`、`ADMIN_USERNAME`、`ADMIN_PASSWORD`、`ADMIN_ORIGIN`、`ADMIN_SESSION_SECRET`（说明见[环境变量参考](../reference/environment-variables.md#管理后台)）。

关键点：**管理员账号密码只从 `.env` 文件本身读取**，`docker compose` 的 `environment` / `env_file` 注入的同名变量不生效；镜像里也没有 `.env`（`.dockerignore` 已排除）。因此必须把宿主的 `.env` 只读挂载到容器的 `/app/.env`：

```yaml
services:
  app:
    # ... 保留原有 build / image / ports / environment / depends_on 等配置
    volumes:
      - ./.env:/app/.env:ro
```

注意事项：

- 容器内进程以非 root 用户 `nestjs`（uid 1001）运行，工作目录为 `/app`。宿主 `.env` 必须对该 uid 可读；如果文件是 `600`，可用 `chmod 644 .env`（或调整所有者/组）。验证：

  ```bash
  docker compose exec app id
  docker compose exec app node -e "require('node:fs').readFileSync('/app/.env')" && echo /app/.env 可读
  ```

- `ADMIN_ORIGIN` 填**浏览器地址栏**里的 Origin：经 TLS 网关访问 `https://ops.example.com/admin/` 时填 `https://ops.example.com`，不要填容器的 `http://127.0.0.1:6689`。
- Compose 默认只把 `127.0.0.1:6689` 发布到宿主；后台不要直接暴露公网，经同源 TLS 网关访问 `/admin/` 与 `/api/admin/`，见[网关与端口](./gateway.md#管理后台入口-仅-manage-模式)。
- `ADMIN_MODE` 等变量可以写在挂载的 `.env` 里（推荐，一处维护），也可以继续走 Compose `environment`；但凭据只能是文件里的值。
- 启用后验收：

  ```bash
  curl -i http://127.0.0.1:6689/ready
  curl -i http://127.0.0.1:6689/api/admin/settings   # 未登录应为 401，而不是 404
  ```

- Compose 构建阶段会执行 `pnpm run build`，前端产物已复制到镜像的 `dist/admin-web/`；只跑 `build:server` 的自定义镜像会缺少后台静态资源（页面 404、API 仍可用）。
- 回退：把 `ADMIN_MODE` 改成 `read`（关闭管理入口但继续应用覆盖）或 `off`（恢复启动配置）后重启容器即可，MongoDB 数据卷里的覆盖记录不会被删除。完整回退说明见[管理后台与运行时配置](../development/admin-console.md#_11-回退方案)。

## 启用自定义简报工作流

工作流默认关闭，不需要任何额外配置。要启用时在**挂载给容器的 `.env`**（或 Compose `environment`）里加：

```dotenv
WORKFLOWS_ENABLED=true
ADMIN_MODE=manage          # 或 read；off 时工作流整体跳过
# 只有 official.read 节点需要；JSON 对象：策略名 -> HTTPS URL 前缀数组
WORKFLOWS_OFFICIAL_SOURCES={"tool-official":["https://releases.example.org/notes/"]}
```

注意事项：

- 三个条件缺一不可：`WORKFLOWS_ENABLED=true`、`ADMIN_MODE=read|manage`、可用的 MongoDB。只写 `WORKFLOWS_ENABLED=true` 而 `ADMIN_MODE=off` 时启动日志会告警并跳过。
- `WORKFLOWS_OFFICIAL_SOURCES` 是 JSON 文本：写在 `.env` 文件里最省事；如果走 Compose `environment`，注意 YAML 引号与 `$` 转义，建议用单引号包裹整个值。
- 变量只在启动时读取，修改后要 `docker compose up -d`（或 `restart`）重建容器。
- 首次启用会在 MongoDB 中按需创建 6 个工作流集合的索引，并在 `hotitems` 上创建 `{ source: 1, createdAt: -1, _id: -1 }`；大表首次建索引可能耗时，建议选择低峰期。失败会在下一轮扫描时重试，期间只有工作流扫描/试跑被跳过。详见[热榜索引迁移](./hot-item-index-migration.md#启用自定义简报工作流时新增的索引)。
- 公开入口为 `/feeds` 与 `/api/feeds/*`（无内建鉴权，建议网关限流），后台入口为 `/admin/#/workflows`；网关前缀与限制见[网关与端口](./gateway.md)。
- 开始使用与前置检查见[自定义简报工作流](/guide/brief-workflow)。

## 使用预构建镜像

预构建的多架构镜像（`linux/amd64`、`linux/arm64`）会在每次发布 `v*` 正式 Release 时自动构建并推送到 GHCR 与 Docker Hub，同时生成语义化版本标签（`:x.y.z`、`:x.y`、`:latest`）及提交哈希标签（`:sha-xxxxxxx`）；预发布版本（prerelease）仅推送对应版本标签，不覆盖 `:latest`。

```bash
docker pull ghcr.io/helti/daily-hot-api:latest

docker run -d \
  --name daily-hot-api \
  --restart unless-stopped \
  -p 127.0.0.1:6689:6689 \
  -e PORT=6689 \
  -e REDIS_HOST=host.docker.internal \
  -e MONGODB_URI=mongodb://host.docker.internal:27017/daily-hot-api \
  ghcr.io/helti/daily-hot-api:latest
```

在 Linux 上，容器访问宿主机服务时可能需要额外添加 `--add-host=host.docker.internal:host-gateway`。生产环境更推荐把应用、Redis 和 MongoDB 放入同一个 Docker 网络，并使用服务名互联。

## 更新

使用本地源码：

```bash
git pull
docker compose up -d --build
```

使用远程镜像：

```bash
docker compose pull
docker compose up -d
```

更新前先阅读变更说明，并为 MongoDB 数据创建备份。数据卷管理见[数据卷与备份](/operations/volumes)。

## 部署配置文件的持久化（管理后台「部署配置」）

管理后台的「部署配置」页会把 MongoDB / Redis 连接参数写入应用启动配置文件（`.env`）同目录的 `deployment-settings.json`。该文件在**重启容器后**生效，且含连接串/Redis 密码：

- 需要把文件或所在目录挂载到宿主机，否则容器重建后配置丢失、回退到 compose / `-e` 环境变量。
- 示例（文件已存在时挂载单文件）：

```yaml
volumes:
  - ./deployment-settings.json:/app/deployment-settings.json
```

- 文件不存在时容器启动不受影响（回退到环境变量）。**不要**把该文件提交到 Git（已在 `.gitignore` 中忽略）。
- 写错 MongoDB 地址会导致容器启动失败、后台不可用；恢复方式：用同目录的 `deployment-settings.json.bak` 覆盖回去，或删除该文件回退到 `.env` / compose 环境变量。

