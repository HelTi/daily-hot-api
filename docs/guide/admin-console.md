# 管理后台

管理后台支持在线调整运行时配置和定时任务计划，也可查看变更记录、执行记录及手动触发任务。

![运行时配置](/images/admin/settings.png)

管理后台默认关闭（`ADMIN_MODE=off`）：`/admin` 与 `/api/admin/*` 都返回 404，不读数据库、不轮询。只有显式设置 `ADMIN_MODE=manage` 并配置管理员凭据后才会开放。

## 前置条件

- **MongoDB**：登录会话、配置覆盖、变更审计和任务执行记录都保存在 MongoDB。没有数据库时无法使用管理后台。
- **管理员凭据只从服务端 `.env` 文件读取**：CLI 用 `--config` 指定文件，直接 `node dist/main` 时读取工作目录的 `.env`。进程环境变量里的 `ADMIN_USERNAME` / `ADMIN_PASSWORD` 不生效。
- 只用 `npm install` 拉取热榜 API、没有安装数据库的用户**不需要**管理后台，保持 `ADMIN_MODE=off` 即可，也不会读取数据库。

## 快速开始

1. 在服务端 `.env` 中开启并配置：

   ```dotenv
   ADMIN_MODE=manage
   ADMIN_USERNAME=admin
   ADMIN_PASSWORD=<至少 16 个字符的随机密码>
   ADMIN_ORIGIN=http://127.0.0.1:6689
   # 生成方式：openssl rand -base64 48 | tr '+/' '-_' | tr -d '='
   ADMIN_SESSION_SECRET=<生成结果>
   ```

2. 启动服务（CLI、`pnpm run start:prod`、Docker 均可）。

3. 浏览器访问 `http://127.0.0.1:6689/admin/`，用配置的用户名和密码登录。

::: warning 注意
- `ADMIN_ORIGIN` 必须与**浏览器地址栏里的 Origin 完全一致**：`localhost` 与 `127.0.0.1`、端口不同都算不一致，登录会返回 403。
- 密码按原文校验，长度 **16–128** 个字符；`ADMIN_SESSION_SECRET` 至少 32 字节随机数（Base64URL 后 43 个字符起）。配置不合法时服务会在监听端口前启动失败，日志只列字段名、不回显值。
- `ADMIN_MODE` 只在启动时读取，切换模式必须重启。
:::

## 三种模式

| 值 | 业务配置来源 | 管理入口 | 典型用途 |
| --- | --- | --- | --- |
| `off`（默认） | 只使用启动配置，不读库、不轮询 | `/admin`、`/api/admin/*` 全部 404 | 没有数据库的轻量用户、CLI / Agent Skill |
| `read` | 读取并应用 MongoDB 中的覆盖项 | 同 `off`，返回 404 | 只需让业务副本读取覆盖、不开放管理入口 |
| `manage` | 读取并应用覆盖项 | 开放登录页和 `/api/admin` | 需要在线调整配置、查看任务 |

## 页面说明

### 运行时配置

![运行时配置字段](/images/admin/settings.png)

可以在线修改 17 个配置键，覆盖项保存到 MongoDB，按各自的「生效时机」被业务读取（多数是下一次请求，简报类在下次任务）。配置按五组分成「热榜与缓存 / 每日简报 / 新闻简报 / 共用模型 / X 帖子」五个标签页：

| 分组 | 配置键 |
| --- | --- |
| 热榜与缓存 | `CACHE_TTL`、`REQUEST_TIMEOUT`、`RSS_MODE`、`NOT_ALLOWED_REFRESH_SOURCE` |
| 每日简报 | `BRIEF_SOURCES`、`BRIEF_TOP_ITEMS_PER_SOURCE`、`BRIEF_MAX_TOPICS` |
| 新闻简报 | `NEWS_BRIEF_CATEGORIES`、`NEWS_BRIEF_TOP_ITEMS_PER_SOURCE`、`NEWS_BRIEF_MAX_ITEMS_PER_CATEGORY` |
| 共用模型 | `AI_MODEL`、`OPENAI_API_BASE_URL`、`AI_MAX_RETRIES` |
| X 帖子 | `X_POSTS_ENABLED`、`SOCIALDATA_API_KEY`、`SOCIALDATA_TIMEOUT_MS`、`X_POSTS_DAILY_REQUEST_LIMIT` |

每个字段都会展示：

- **启动配置**：进程启动时从环境变量 / `.env` / 默认值解析出的值；
- **当前生效值**：存在覆盖时取覆盖值，否则取启动值；
- **来源**：`继承启动配置` 或 `后台覆盖`；
- **生效时机**：这个键下一次被读取的时间点。

操作方式：

- **按模块独立保存**：每个标签页底部有自己的「保存本页修改」按钮，只提交本页改过的字段。本页未保存的项数会显示在标签页徽标和页面顶部。
- **切换标签不丢草稿**：可以同时在多个标签页修改，只保存其中一个时，其他页的草稿会保留；切回对应标签页可继续编辑或点「放弃本页修改」。
- **显式选择来源**：每行需要在「继承启动配置」和「自定义（后台覆盖）」之间显式选择；选择自定义并保存后写入覆盖，选择继承并保存会删除该键的覆盖。
- **重新加载**：右上角「重新加载」会丢弃全部未保存草稿并从服务器重新读取，有草稿时会先二次确认。
- **版本冲突**：保存基于版本号；如果另一个标签页或另一个实例已经改过配置，会返回冲突并自动拉取最新值，草稿保留、标出服务器值差异，核对后重新保存即可，不会覆盖别人的修改。
- **X 帖子配置**：开关、SocialData Key、超时与每日请求上限保存后立即生效，不需要重启；关闭模块会让访客页和接口返回 404，但不会删除已存档帖子与监控账号。
- **密钥只写不读**：`SocialData API Key` 保存后页面只显示「已配置」，不展示原文；需要修改时输入新密钥再保存，选择「继承启动配置」则回到 `.env` 里的值。
- 在「共用模型」可修改模型接口路径，协议、主机和端口应与启动配置一致。留空使用同源的 SDK 默认地址。更换服务商时，请在启动配置一并设置地址和对应密钥后重启。

### 部署配置（重启生效）

![部署配置](/images/admin/deployment.png)

MongoDB 与 Redis 的连接参数不能像业务配置那样即时生效：运行时配置本身就存在 MongoDB 里，改 Mongo 连接串会出现自举问题。因此侧栏「部署配置」（`/admin/#/deployment`）编辑的是**启动层配置文件**：

- 管理 `MONGODB_URI`、`REDIS_HOST`、`REDIS_PORT`、`REDIS_PASSWORD`；保存后写入 `.env` 同目录的 `deployment-settings.json`，**重启服务进程后生效**，页面会提示还需要重启。
- 「继承启动配置」使用应用部署文件前的启动值。试连也使用该值，生产环境须先提供有效的启动 MongoDB 连接串才能移除文件中的连接串。
- 保存前可以分别「测试连接」MongoDB 和 Redis；连接串与密码在页面和接口里只显示脱敏结果或「已配置」。
- 更换 Redis 地址或端口时，如有已配置的密码，请填写新目标使用的密码或选择「无密码」。启动配置里的密码只在连接启动目标时使用。
- 每次保存会先备份旧文件为 `deployment-settings.json.bak`；`deployment-settings.json` 含凭据，不要提交到 Git，Docker/PM2 部署需要挂载持久化。
- **风险**：MongoDB 地址写错会导致下次启动失败、后台也打不开。恢复方法：把 `.bak` 改回 `deployment-settings.json`，或删除该文件回退到 `.env`。

### 变更记录

![变更记录](/images/admin/history.png)

- 记录每次保存的版本、时间、操作人和被修改的键名，可以一键「恢复继承」。
- 审计**只记录键名与 set/reset**，不记录设置的具体值、请求体、Cookie 或密码。
- 版本冲突的处理与保存一致：基于当前版本提交，冲突后刷新重试。

### X 帖子

设置 `X_POSTS_ENABLED=true` 并配置 `SOCIALDATA_API_KEY` 后，左侧「X 帖子」入口可用；模块关闭时页面显示启用说明。访客页 `/x-posts` 与公开接口只读取 MongoDB 中的存档。

**帖子浏览**：按发布时间倒序汇总所有监控账号的存档，可按正文、原创/引用、是否含媒体筛选；引用帖会直接展开被引用内容快照。右侧「账号存档」目录可以搜索账号，包括已移出监控的账号。

![X 帖子浏览](/images/admin/x-posts-archive.png)

**监控配置**：展示今日请求数、返回帖子数和已知费用估算；可按账号名、同步状态、访客可见性筛选监控名单。添加账号前先试查资料与最近帖子，确认后设置同步间隔（15–1440 分钟）和是否公开。账号行的「更多操作」菜单支持立即同步、暂停同步、重新校验资料、暂停并取消公开，以及**删除监控账号**。

![X 帖子监控配置](/images/admin/x-posts-config.png)

删除监控账号是软删除：停止同步、从监控名单和访客页移除，清空本轮执行与分页进度，但保留账号资料、历史帖子和同步水位；之后在「帖子浏览 → 账号存档」仍可查看，用「添加账号」重新添加同一 X 用户即可恢复监控并从原水位继续。账号详情页同样提供立即同步、重新校验和单账号存档查看。

完整的同步、分页、额度与费用规则见[X 帖子模块设计](../development/x-posts-design.md)。

### 定时任务

![定时任务概览](/images/admin/tasks.png)

- **任务概览**显示自动执行状态、执行计划、下次执行时间和最近结果。默认展示四个任务；启用自定义简报工作流后新增第五个「自定义简报调度」。
- **执行计划**从任务行的齿轮按钮打开。选择按分钟、小时、每天、每周或每月执行，再选间隔、日期和时间。保存前可预览按服务器时间计算的下次执行。计划保存在 MongoDB，本实例立即应用，其他 `read` / `manage` 实例约 15 秒内同步。
- **停用自动调度**后，已开始的任务会继续执行，也可以继续手动触发。要恢复自动执行，重新打开开关并保存。
- **执行记录**可按任务、状态和触发方式筛选，点击单条记录可看详情。记录保留 30 天，手动触发后页面会轮询执行结果。启用工作流后，除「自定义简报调度」的批次记录外，每个栏目还会有一条 `workflow/<栏目 ID>` 审计记录（展示名取栏目名，只写终态，不会出现 running），用于按栏目追溯某次出刊。

执行计划编辑器：

![执行计划编辑器](/images/admin/tasks-schedule.png)

执行记录：

![执行记录](/images/admin/tasks-runs.png)

页面顶部与任务概览会标注服务器时区；新保存的计划按该时区执行。旧计划沿用原有执行时刻（可能来自 `BRIEF_TIMEZONE` 等启动配置），若编辑器显示「重新选择执行时间」，可用它将旧计划改为按服务器时间执行；原计划时区与服务器不同时，弹窗会同时列出两个时区下的下次执行时间，保存前请确认时刻是否仍符合预期。

![跨时区旧计划替换提示](/images/admin/tasks-schedule-timezone.png)

多实例部署中请统一所有实例的系统时区，否则同一计划会在不同时刻各触发一次。X 帖子自动同步还需要打开模块并配置 SocialData 密钥。 [定时任务 API 与生效规则](../development/admin-console.md#_7-定时任务中心)

### 简报工作流

只有 `WORKFLOWS_ENABLED=true` 且 `ADMIN_MODE=manage` 时，左侧才会出现「简报工作流」菜单（会话返回 `workflowsEnabled` 时才挂载页面与路由）。该功能依赖 MongoDB，`WORKFLOWS_ENABLED=true` + `ADMIN_MODE=off` 会整体跳过并在启动日志告警。

- **工作流列表**（`/admin/#/workflows`）：按「需要处理」与「一般提醒」分级展示栏目，可切换显示已归档栏目、按来源依赖反查栏目；每行显示对外期次、最近运行与下次计划。
- **官网白名单**（`/admin/#/workflows/official-sources`）：集中新增、编辑、覆盖或删除官网抓取白名单策略（与 `.env` 中的 `WORKFLOWS_OFFICIAL_SOURCES` 合并生效，严格校验 HTTPS / 默认 443 / 非 IP），展示引用该策略的栏目并在编辑器内通过抽屉即时配置、免跳转保存。
- **画布编辑**（`/admin/#/workflows/:id`）：节点库拖拽添加（窄屏与列表视图支持点击添加）、连线、属性面板、即时校验、撤销重做、自动排版；内置模板包括热榜 AI 精选、搜索线索追踪、官方公告核验追踪与多源热榜纯数据聚合。支持保存草稿、试跑（实时/快照回放）、保存执行版本、一键上线、调整排期、撤回期次、下架与归档。拖动布局不会污染业务修订号。
- **运行详情**（`/admin/#/workflows/:id/runs/:runId`）：展示窗口、步骤、证据、用量与耗时，提供重试原期（不改变原窗口）、撤回单期与更正确认。
- **写接口鉴权**：`/api/admin/workflows/*` 的写请求要求会话 + `Origin` + `X-CSRF-Token`，`/api/admin` 保持同源；排期保存使用栏目当前的 `editRevision` 作为 `baseRevision`。曾公开过的栏目只能下架/归档，不能物理删除，slug 永不复用。

操作流程与常见问题见[自定义简报工作流](/guide/brief-workflow)。

## 安全说明

- 管理员密码使用 scrypt 哈希保存，服务端只保存哈希；凭据文件与进程环境变量中的同名值不会混用。
- 登录成功后签发 HttpOnly、SameSite=Strict 的会话 Cookie（`Path=/api/admin`，HTTPS 下带 Secure），会话摘要存 MongoDB，绝对有效期 8 小时；修改密码或会话密钥后旧会话立即失效。
- 所有写请求（包括登录、退出）校验收到的 `Origin` 必须与 `ADMIN_ORIGIN` 完全一致，登录后还需要 `X-CSRF-Token`；登录接口按 IP 限制 10 次 / 15 分钟。
- `/api/admin` 不下发任何 CORS 头，只允许同源访问；`/admin` 静态资源只在 `manage` 模式挂载。
- 后台建议只在内网或经 TLS 网关访问，不要在公网直接暴露 `/admin/`；网关配置见[网关与端口](../operations/gateway.md#管理后台入口-仅-manage-模式)。
- 多实例部署时，配置覆盖与任务记录共享 MongoDB，但读取是**最终一致**的：保存成功后其他实例最多约 15 秒后更新，没有分布式推送。

## 没有 MongoDB 时

不需要管理后台的部署保持默认即可：

```dotenv
ADMIN_MODE=off
```

此时管理入口全部 404，服务也不会因为缺少数据库而启动失败。如果误把模式设置成 `read` / `manage` 又没有可用的 MongoDB，服务仍会启动，但管理接口会返回 `503`，`read` 模式下依赖配置快照的热榜请求也会 `503`；启动日志和前端 503 文案都会提示「管理后台依赖 MongoDB，仅需热榜 API 请设置 `ADMIN_MODE=off`」。

## 常见问题

| 现象 | 排查方向 |
| --- | --- |
| 登录返回 403 | 浏览器地址栏的 Origin 与 `ADMIN_ORIGIN` 不一致（`localhost` / `127.0.0.1`、端口、HTTPS 都要逐字符一致） |
| 服务启动失败，日志提示凭据无效 | `ADMIN_PASSWORD` 是否 16–128 个字符、`ADMIN_SESSION_SECRET` 是否至少 32 字节随机数、`ADMIN_ORIGIN` 是否为完整 Origin |
| 管理接口返回 503 | MongoDB 连接/权限问题，或运行时配置文档 `schemaVersion` 不兼容；先看 `GET /ready` 与启动日志 |
| `/admin/` 页面 404，但 `/api/admin` 正常 | 静态资源未构建或未复制：执行 `pnpm run build`（只跑 `build:server` 不会复制 `dist/admin-web`） |
| 保存提示版本冲突 | 其他标签页或实例已保存新版本，刷新页面后重新修改 |
| 登录页提示存储不可用 | 首次读取配置失败或会话存储不可用，检查 MongoDB 后重试 |

## 相关文档

- 开发与部署细节：[管理后台与运行时配置](../development/admin-console.md)
- 环境变量：[环境变量参考](../reference/environment-variables.md#管理后台)
- Docker 部署中的后台配置：[Docker 部署](../operations/docker.md#启用管理后台)
- CLI 的配置文件与模式说明：[命令行工具](./cli.md)
