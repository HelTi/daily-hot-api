# 自定义简报工作流

自定义简报工作流是 0.5.0 新增的功能：运营在管理后台用可视化画布编排「取数 → 筛选 → AI 提炼 → 投影」流程，按栏目自己的计划生成结构化简报，并以**公开阅读页 + 版本化 JSON API** 的方式交付给读者和接入方。

它与 [AI 每日简报](/guide/daily-brief)、[通用新闻简报](/guide/news-brief) 并列存在，但完全独立：自己的模块（`src/workflows/`）、自己的 6 个集合、自己的任务键 `workflow-dispatch`、自己的公开路由（`/feeds`、`/api/feeds/*`）。默认关闭，**必须同时满足** `WORKFLOWS_ENABLED=true`、`ADMIN_MODE=read|manage` 和可用的 MongoDB 才会注册调度、创建索引并开放公开入口。

::: info 版本口径
0.5.0 之前 `/feeds` 与管理后台的工作流入口都不存在；升级后只要不改环境变量，行为与 0.4.0 一致（启动日志不会出现工作流模块）。
:::

## 功能概览

```text
管理后台画布 / 模板
  -> 保存执行版本（不可变，带主版本号与 draftHash）
  -> 试跑（实时 / 快照回放，私有）
  -> 选择首期，上线栏目（reader_and_api 或 api_only）
  -> workflow-dispatch 每分钟扫描到期栏目，按计划预留档位并投递执行
  -> 执行器调用搜索 / 官网 / 热榜 / 历史 / AI，落 workflow_results
  -> 读者页 /feeds 与版本化 API /api/feeds/{slug}/v{major}/{schema,latest,status}
```

| 能力 | 说明 |
| --- | --- |
| 内置模板 | 热榜 AI 精选简报（推荐）、搜索线索追踪、官方公告核验追踪、多源热榜纯数据聚合、搜索指标提取（单对象 JSON API） |
| 节点类型 | `web.search`、`official.read`、`hot.list`、`history.read`、`evidence.select`、`ai.extract`、`rows.select` |
| 计划粒度 | 按小时 / 每天 / 每周 / 每月，按栏目自己的 IANA 时区执行；禁用分钟级高频 |
| 交付方式 | `reader_and_api`（公开阅读页 + API）或 `api_only`（仅 API） |
| 时间窗口 | 固定窗口 `(asOf − hours, asOf]`，或「上一档」窗口（`previous_slot`） |
| 空结果策略 | `publish`（发布合法空刊）或 `retain_previous`（沿用上一期并记录 `no_change`） |
| 覆盖策略 | `publish_verified`（只发已核实条目并标 `partial`）或 `retain_previous` |
| 额度 | 单次运行预算 + 栏目日额度，搜索 / 原文读取 / 模型调用分项计数 |

## 启用前置

### 1. 环境变量

工作流依赖 MongoDB（`ADMIN_MODE=read|manage` 本来就需要）和模型 / 搜索密钥。最小可用组合：

```dotenv
# 开启自定义简报工作流（默认 false）
WORKFLOWS_ENABLED=true

# read：执行计划并提供公开读取；manage：额外开放管理后台写入口
# off（默认）会让工作流整体跳过：不注册调度、不建索引、公开路由 404
ADMIN_MODE=manage

# manage 模式必需（read 模式可留空）
ADMIN_USERNAME=admin
ADMIN_PASSWORD=<至少 16 个字符的随机密码>
ADMIN_ORIGIN=http://127.0.0.1:6689
ADMIN_SESSION_SECRET=<openssl rand -base64 48 | tr '+/' '-_' | tr -d '='>

# MongoDB（沿用服务既有连接配置，可在管理后台「部署配置」里改）
MONGODB_URI=mongodb://127.0.0.1:27017/daily-hot-api

# 官网白名单：只有 official.read 节点需要；默认 {} 表示不允许抓任何官网
WORKFLOWS_OFFICIAL_SOURCES={}

# 模型与搜索（与两类简报共用，已有配置则无需新增）
OPENAI_API_KEY=skxxx
OPENAI_API_BASE_URL=https://api.deepseek.com
AI_MODEL=deepseek-v4-flash
TAVILY_API_KEY=tvly-dev-xxx
```

要点：

- **三个条件缺一不可**：`WORKFLOWS_ENABLED=true` 且 `ADMIN_MODE=read|manage`，且 MongoDB 可用。只开 `WORKFLOWS_ENABLED` 而 `ADMIN_MODE=off` 时启动日志会打印一条 warn，然后跳过注册调度、索引与公开入口。
- 环境变量只在**启动时**读取；修改后需要重启（`ADMIN_MODE=off` → `read|manage` 属于启动层变化）。运行时配置页不能在线开启/关闭工作流。
- `read` 实例会加载调度计划、执行到期的栏目并提供公开读取，但不开放 `/api/admin/workflows/*` 写接口；`manage` 实例额外开放后台写入口。多实例部署时建议只让 `manage` 实例承载后台操作，所有实例的 `WORKFLOWS_*`、Mongo 连接与 `ADMIN_ORIGIN` / 凭据保持一致（`ADMIN_MODE` 可按实例区分）。
- 首次真正启用时，执行器会**按需**创建 6 个工作流集合的索引，并在既有 `hotitems` 集合上创建 `{ source: 1, createdAt: -1, _id: -1 }` 索引（`workflow_source_createdAt_desc`）。索引未就绪前扫描会跳过，下一轮自动重试。

### 2. 官网来源白名单（管理后台或 `WORKFLOWS_OFFICIAL_SOURCES`）

`official.read`（以及开启官网定向补搜的 `web.search`）节点会由服务端直接抓取官网页面，因此必须显式登记允许访问的站点。白名单支持两种配置方式，且同名策略以管理后台为准：

1. **管理后台在线配置（推荐）**：进入「简报工作流 → 官网白名单」（`/admin/#/workflows/official-sources`），或直接在画布节点属性面板 / 辅助表单中点击「管理白名单」抽屉增改。保存至 MongoDB 后本实例立即生效，多实例约 15 秒同步，**无需重启**。
2. **环境变量基线（`WORKFLOWS_OFFICIAL_SOURCES`）**：在 `.env` 中配置 **JSON 对象**，键是策略名（节点参数 `sourcePolicy` 引用它），值是该策略允许的 **HTTPS URL 前缀数组**。

```dotenv
WORKFLOWS_OFFICIAL_SOURCES={"tool-official":["https://releases.example.org/notes/"],"gov-notice":["https://www.example.gov.cn/notice/"]}
```

校验规则（后台保存与启动解析共用同一套防 SSRF 边界；环境变量不合法会在启动时失败，不会带半截配置运行）：

| 规则 | 说明 |
| --- | --- |
| JSON 对象 | 必须是 `{ "策略名": ["https://..."] }`，空字符串等价 `{}` |
| 策略名 | 字母或数字开头，后续允许字母、数字、`_`、`-`，最长 64 字符 |
| 非空数组 | 每个策略至少一个 URL 前缀 |
| HTTPS | 只允许 `https:`；必须使用默认端口 443（不能写 `:8443`） |
| 禁用 IP / localhost | 主机名不能是 IP 字面量（含 IPv6）或 `localhost` |
| 无凭据 / 查询 / 片段 | URL 前缀里不能带 `user:pass@`、`?query`、`#hash` |
| 规范化 | 保存为 `origin + pathname`，重复项自动去重 |

节点参数 `sourcePolicy` 必须与某个策略名完全一致；策略不存在等价于没有授权，执行时该节点的候选会被拒绝（晋升试跑时返回 `workflow_source_policy_revoked`），不会静默降级为任意抓取。只有 `official.read` 节点需要白名单；`hot-ai-brief`、`search-discovery`、`hot-list-digest`、`search-metric-object` 模板都不依赖它。

### 3. 验证启用成功

```bash
# 启动（建议用独立端口，避免影响现有实例）
PORT=6699 pnpm run start:prod

# 未启用时：三个公开地址都应该是 404
curl -i http://127.0.0.1:6699/api/feeds/no-such-feed/v1/latest

# 启用后：未创建的栏目仍是 404，但响应带 Cache-Control: no-store
curl -i http://127.0.0.1:6699/api/feeds/no-such-feed/v1/latest
curl -i http://127.0.0.1:6699/feeds

# 管理后台（manage 模式）
curl -i http://127.0.0.1:6699/api/admin/workflows/capabilities   # 未登录 401
```

已登录管理后台时，`GET /api/admin/tasks` 会多出第五个任务 `workflow-dispatch`（展示名「自定义简报调度」）。

## 管理后台使用流程

后台入口：登录后左侧「简报工作流」菜单 → `http://<host>:<port>/admin/#/workflows`。菜单与页面只在会话返回 `workflowsEnabled`（即 `WORKFLOWS_ENABLED=true` 且 `ADMIN_MODE=manage`）时出现。

### 1. 栏目列表

- **需要处理**：阻塞异常（已上线但暂无可读期次、最近一次执行失败、当日额度耗尽）置顶；一般提醒（策略允许的部分覆盖）默认折叠。
- 可按来源依赖反查「哪些栏目引用了某个来源」，可切换显示已归档栏目。
- 新建入口提供 5 个内置模板，选择后可改用途、来源、字段与计划。

### 2. 新建与画布编辑

| 模板 | 默认交付 | 依赖 |
| --- | --- | --- |
| 热榜 AI 精选简报（推荐） | `reader_and_api` | 只需模型密钥，开箱可跑 |
| 搜索线索追踪 | `reader_and_api` | 模型 + 搜索密钥（Tavily / DeepSeek） |
| 官方公告核验追踪 | `reader_and_api` | 模型 + 搜索密钥 + 官网白名单 |
| 多源热榜纯数据聚合 | `api_only` | 零模型消耗 |
| 搜索指标提取（单对象 JSON API） | `api_only` | 模型 + 搜索密钥（Tavily / DeepSeek），顶层单对象平铺输出 |

新建时填写：

- `slug`：2–48 位小写字母、数字与连字符。`new`、`api`、`admin`、`feeds`、`latest`、`status`、`schema`、`method`、`issues`、`health`、`ready` 为保留词。**已公开过的栏目 slug 永不复用**。
- 栏目名称（≤ 64 字）、用途、维护说明、时区（IANA，默认 `Asia/Shanghai`）。

画布编辑：

- 桌面端画布从左侧节点库按住拖拽到画布添加（窄屏抽屉与列表视图提供「+」按钮点击添加）；节点之间连线表达数据流，`__output__` 是固定输出节点。
- 右侧属性面板编辑节点参数、字段绑定、阅读卡片映射以及交付方式；「流程设置」抽屉编辑时间窗口、必查来源、空结果 / 覆盖策略与单次预算。
- **自定义 AI 提取字段（含多层嵌套对象）、JSON 样例导入与单对象输出**：在 `AI 结构化提取（ai.extract）` 节点中可自由增删自定义英文标识符字段，支持标量类型（`string` / `number` / `integer` / `boolean`）与**多层嵌套对象（`object`，最多 4 层）**，为每个标量字段单独设置可选枚举值（`enum`，最多 32 项）、可空开关（`nullable`）及提取口径描述（`description`）；下游 `rows.select` 与输出终点支持通过点分路径（如 `row.shanghai_composite.latest`）引用嵌套子字段，画布输出终点与辅助表单均保持可视化树形编辑，并支持**从 JSON 样例一键导入**自动推导字段树。修改提取字段后若尚未与下游对齐，面板会自动提醒并支持一键「同步字段至输出终点」/「同步为单对象输出」。单对象模式使用 `output.shape.first` 取首条提炼结果，使 `GET /api/feeds/{slug}/v{major}/latest` 直接返回顶层单对象（支持平铺或嵌套对象），自动采用 `api_only` 交付与 `retain_previous` 空结果策略。
- **节点级 AI 生成 / 修饰**：`AI 结构化提取（ai.extract）` 与 `网页搜索（web.search）` 节点均提供「AI 生成 / 修饰」入口——输入一句话即可从零生成或基于当前配置增量优化嵌套字段树、AI 提取说明（可勾选控制）以及多条带日期变量的搜索关键词与时效范围，先展示预览再确认应用，并自动校验参数与同步搜索调用预算。
- **首次上线 3 步引导**：针对尚未上线的新建草稿，工作台上方展示精简的 3 步状态条（**① 配置并试跑 → ② 保存版本 → ③ 上线公开**），集中呈现当前下一步推荐操作，上线后自动隐藏。
- **时间锚定与搜索时效控制**：
  - `AI 结构化提取（ai.extract）` 在执行或快照回放时会自动将本次运行的基准时间（`asOf`）与统计时间窗口（`windowStart ~ asOf`，按栏目时区格式化）注入提取提示词，要求模型优先采用最接近基准时间的最新有效数据。
  - `网页搜索（web.search）` 查询词支持按栏目时区动态替换日期变量（`{{today}}`、`{{yesterday}}`、`{{year}}`、`{{month}}`、`{{windowStart}}`），并可通过 `timeRange`（`auto` 跟随窗口 / `day` / `week` / `month` / `year` / `none`）控制搜索引擎返回内容的时效范围（对 Tavily 生效）。
- 工具栏提供撤销 / 重做、自动排版、保存草稿、立即校验、试跑、保存执行版本、放弃待修复草稿。
- 平台硬上限：16 个业务节点、128 个字段、8 层嵌套（提取字段最多 4 层嵌套对象）、**全图至多 1 个 `ai.extract`**、单次运行 6 次搜索 / 12 次原文读取 / 3 次模型调用 / 40 条证据 / 180 秒；草稿 64 KiB、布局 16 KiB、Schema 32 KiB。
- 拖动节点只改变布局（递增 `layoutRevision`），不递增业务修订 `editRevision`；改业务内容才递增 `editRevision`。两个会话同时编辑时，旧 `baseRevision` 返回 `409 revision_conflict`，页面保留草稿并提示当前版本。

### 3. 试跑（私有）

- **实时试跑**：按当前草稿真实调用搜索 / 官网 / 模型，默认**绕过 30 分钟搜索缓存**并用最新检索结果刷新缓存（来源诊断中会标注已绕过缓存及命中的供应商）；正式调度运行仍沿用 30 分钟搜索缓存。结果私有，可作为上线首期候选（`fromPreviewId` 免重复采集晋升）。
- **快照回放与快捷重跑**：试跑抽屉顶部和「返回数据」页签均提供**「用本次快照重跑 AI（免重搜）」**按钮，在 24 小时有效期内可直接复用上次采集的证据快照重跑提取与投影（不产生新的外呼），并在「返回数据」与「简报预览」中即时对比本次与上次的字段差异。
- **字段级来源溯源**：「返回数据」页签在结构化 JSON 下方提供「字段来源溯源」列表，点击任意字段的 `E1` / `E2` 引用标签即可在当前页签内查看对应的原文标题、摘录、发布/收录时间与出处链接，并可一键跳转到「证据快照」高亮该条证据；`api_only` 单对象模式下「简报预览」同样会展示对应的「原始证据核验」摘录。
- 试跑返回 `202 + previewId`，页面轮询 `GET /api/admin/workflows/{id}/previews/{previewId}`；请求带 `Idempotency-Key`，重复点击复用同一次受理。
- 试跑结果默认私有，不能直接当作公开期次；只有经「晋升」创建正式运行（或直接走正式出刊）后，其结果才可能成为公开期次。

### 4. 保存执行版本

- 保存前校验草稿摘要（`draftHash`）与静态契约；通过后写入不可变版本，版本号 `releaseNo` 递增，并记录主版本 `contractMajor`。
- **同一主版本内**只允许不影响公开契约的修订（提示词、字段展示等）；修改 JSON 结构 / 字段类型 / 语义声明需要升主版本。已公开栏目保存跨主版变更时先成为待切换候选版本，旧版本继续服务现有计划。
- 可在版本链中回滚到同一栏目的历史版本。

### 5. 生成首期并上线

- 首期来自一次成功的正式运行（试跑晋升也算），必须在「一键上线公开」时明确选择：交付方式、执行版本、首期期次、是否同时开启自动排期。
- `reader_and_api` 要求首期有内容；确实无新增时页面提供「我已确认首期确实无新增，同意以空期状态开启阅读页」的二次确认。`api_only` 允许空刊首期。
- 上线后页面展示公开阅读页地址与版本化 API 地址（`/api/feeds/{slug}/v{major}/...`）。
- 切换主版本时旧主版本变为 `frozen`，`status.migratedTo` 指向新版本地址；旧版期次保留可读。

### 6. 排期

- 在「流程设置 / 上线弹窗」里选择按小时、每天、每周或每月，设置 IANA 时区，页面调用 `POST /api/admin/workflows/schedule-preview` 预览未来三档时间与窗口。
- 保存排期使用 `PATCH /api/admin/workflows/{id}/schedule`，请求体的 `baseRevision` 必须是栏目当前的**业务修订号 `editRevision`**（不是 `scheduleRevision`）。0.5.0 已修复管理端误用 `scheduleRevision` 导致的必现 `409`。
- 保存后本实例立即重建计划，其他 `read` / `manage` 实例在 15 秒内同步；暂停自动更新只停新任务，在途任务继续执行。
- `workflow-dispatch` 任务本身默认每分钟扫描一次，可在「定时任务」页查看它的执行记录和手动触发；扫描采用两阶段提交（先写 `pendingSlot` 再幂等入队 `cron/<ISO>`），两个实例同时扫描也只会产生一份结果。

### 7. 撤回、下架、归档与删除

| 操作 | 影响 | 可恢复 |
| --- | --- | --- |
| 撤回单期 | 该期立即不可读，固定链接 `404`，栏目回到前一期；需填内部原因 | 不可直接恢复，重新出刊生成新期 |
| 下架栏目 | 所有公开页、固定链接和版本化 API 立即 `404`；自动计划不会自动暂停（需要时在排期里手动暂停），后续运行按私有执行 | 重新上线需重新选择首期与计划，不自动恢复历史 |
| 归档栏目 | 从列表隐藏、同一写入中关闭自动计划与新任务受理；可切换「显示已归档」找回 | 恢复后为私有 + 暂停状态，需重新上线 |
| 删除未上线草稿 | 物理删除栏目、版本、结果、证据、试跑与额度记录，释放 slug；需 `baseRevision` | 不可恢复 |

**强制约束**：曾经公开过的栏目**只能下架 / 归档，不能物理删除**（`409 workflow_already_published`）；`slug` 永不复用，避免旧链接、接入方缓存和审计记录指向另一个栏目。0.5.0 已移除后台的 force 物理删除入口。

### 8. 额度

每个栏目同时受两层额度约束：

- **单次运行预算**：写在执行版本里的 `limits`，受平台硬上限（搜索 6 / 原文 12 / 模型 3 / 证据 40 / 180 秒）限制。
- **栏目日额度**：`dailyLimits.searchCalls / articleReads / modelCalls`，默认 `20 / 40 / 10`，可在栏目设置里调整（0–1000000 的整数，0 表示该分项不可用）。

日额度按 **UTC 自然日**分桶（北京时间每天 08:00 重置），编译、试跑、正式执行、重试**共用**同一份账本。每次外呼前先原子预留，确认未发出时归还；额度耗尽时运行以 `budget_exhausted` 失败，列表把栏目标为阻塞异常并提示「当日调用额度已耗尽」。账本记录保留 14 天（TTL）。

## 读者页与接入方契约

公开面只有只读能力，完整字段说明见 [API 接口参考 · 自定义简报 Feed](/reference/api#自定义简报-feed-公开只读)。

### 读者页

- `/feeds`：公开栏目目录，只列出 `reader_and_api` 的公开栏目。服务首页在有公开阅读栏目时显示「简报栏目」入口（30 秒缓存，读取失败静默隐藏）。
- `/feeds/{slug}`：当前主版最新一期 + 最近十个可读期次；显示栏目时区、「AI 整理，请以原文为准」标识、至多两枚主状态标签与附注。
- `/feeds/{slug}?issue={issueId}`：固定期次分享页，出下一期后仍指向原期；期次被撤回后为通用 404 错误页。

### API

| 方法与路径 | 说明 |
| --- | --- |
| `GET /api/feeds/{slug}/v{major}/schema` | 该主版本的公开 JSON 契约（JSON Schema） |
| `GET /api/feeds/{slug}/v{major}/latest` | 最近一期正文；无期次时 `204` |
| `GET /api/feeds/{slug}/v{major}/status` | 内容 / 覆盖 / 更新三轴状态 |

约定：

- **状态码**：`200` 正常；`204` 栏目已公开但暂无可读期次（响应体为空）；`404` slug / major / 期次非法、栏目未公开或模块未启用；`503` MongoDB 读取失败。
- **`X-Feed-*` 响应头**（`latest` 命中时）：`X-Feed-Issue`（期次 ID，与 `status.issueId` 一致）、`X-Feed-As-Of`、`X-Feed-Release`、`X-Feed-Coverage`、`X-Feed-Observed-Through`（仅实时采样）。
- **CORS**：`/api/feeds/*` 沿用 `ALLOWED_DOMAIN`，并通过 `Access-Control-Expose-Headers` 暴露以上 5 个头；`/feeds` 是服务端 HTML，不参与 CORS。
- **缓存**：所有公开 Feed 响应（含 `204` / `404` / `503`）都带 `Cache-Control: no-store`，撤回后立即失效，不要自己加 CDN 缓存。
- **无内建鉴权**：任何能访问服务的人都能读已公开内容。请在反向代理 / 网关层为 `/api/feeds/*` 与 `/feeds/*` 配置限流与来源限制，见[网关与反向代理](/operations/gateway)。
- **`api_only` 与 `reader_and_api` 的区别**：前者只有版本化 JSON API，`/feeds` 目录与阅读页对它是 `404`；后者同时提供阅读页与 API。两种模式共享同一份公开 JSON 契约与 `status` 语义。

示例（虚构 slug）：

```bash
curl -i http://localhost:6689/api/feeds/demo-daily-digest/v1/schema
curl -i http://localhost:6689/api/feeds/demo-daily-digest/v1/latest
curl -i http://localhost:6689/api/feeds/demo-daily-digest/v1/status
curl -i 'http://localhost:6689/feeds/demo-daily-digest?issue=<issueId>'
```

## 常见问题

### 访问 `/feeds` 或 `/api/feeds/*` 全部 404

按顺序检查：

1. `WORKFLOWS_ENABLED=true` 是否生效（`GET /api/feeds/...` 在关闭时也返回 404，但管理后台菜单不出现）。
2. `ADMIN_MODE` 是否为 `read` 或 `manage`。`off` 时功能整体跳过；启动日志会打印 warn。
3. 栏目是否**已上线且未归档、未下架**；`api_only` 栏目没有阅读页。
4. 请求的 `slug` / `major` 是否与栏目当前的公开主版本一致（切主版后旧地址的行为见 `status.migratedTo`）。

### `latest` 一直 204 / `status.contentState=none`

栏目公开了但还没有成功出刊的期次。检查栏目列表里该栏目的最近运行：首次上线、计划未到、执行失败或额度耗尽都会停在这里。手动运行一次（运行详情页「立即出刊」或 `POST /api/admin/workflows/{id}/runs`），成功后再看 `latest`。

### 公开接口返回 503

功能已启用但 MongoDB 读取失败（连接断开、主库不可用、权限丢失）。`status` / `latest` 会返回 `503` 与「简报存储暂不可用，请稍后重试」；恢复连接后自动恢复，不需要重启。管理后台同场景返回 `503` 并保留草稿。

### 官网相关节点全部失败 / 提示策略未授权

- `official.read` 节点的 `sourcePolicy` 必须在管理后台「官网白名单」或 `WORKFLOWS_OFFICIAL_SOURCES` 里有对应非空前缀；没有登记时节点拿不到任何候选，晋升试跑会返回 `workflow_source_policy_revoked`。
- 检查 URL 是否满足规则（HTTPS、默认 443、无 IP/localhost、无凭据/query/hash）。在管理后台修改白名单即时生效；若修改的是 `.env` 中的 `WORKFLOWS_OFFICIAL_SOURCES`，需要重启进程。
- 如果只是想追踪搜索线索、不需要核验官网发布时间，改用「搜索线索追踪」模板，它不依赖白名单。

### 提示「当日调用额度已耗尽」/ 执行以 `budget_exhausted` 失败

先看是单次运行预算还是栏目日额度：运行详情会显示实际调用数、触及的上限与重置时间（UTC 日，北京时间 08:00 重置）。可以：

- 在栏目设置里调高 `dailyLimits`（注意平台硬上限仍会限制单次运行）；
- 降低窗口大小、来源数量或 `maxEvidence`；
- 等待日额度重置后重试原期（`POST /api/admin/workflows/{id}/runs/{runId}/retry`，带 `expectedAttempt` 防重复）。

### 为什么发布了一期空刊

空刊不是错误。当策略是 `onEmpty=publish`、所有必查输入都成功执行且确实零命中时，系统会发布合法空刊（`contentState=empty`、正文为空数组/空结构）；这正是「确认没有更新」的对外信号。若策略是 `retain_previous`，同样情况会保留上一期并记录 `checkOutcome=no_change`、`updateState=current`。如果**任一必查输入整体不可用**，或有覆盖缺口且合格条目为零，则无论 `onEmpty` 选什么都会保留上一期（`updateState` 视执行结果变为 `delayed` 或保持 `current`），而不会发一期误导性的空刊。

### 为什么阅读页 404 但 API 正常

栏目 `deliveryMode=api_only`。需要阅读页时在「发布改动 / 升版」或上线向导里改成 `reader_and_api`（阅读映射必须有效），或另建一个阅读栏目。

### 保存排期必现 409

0.5.0 发布前的开发版本里，管理端曾误把 `scheduleRevision` 当作 `baseRevision`，导致保存排期必现 409；当前版本统一用 `editRevision` 作为 `baseRevision`。仍出现 409 时刷新栏目详情，用最新 `editRevision` 重试（不要手动复用旧页面里的数字）。

### 为什么删除栏目返回 409

曾经公开过的栏目不允许物理删除，只能下架或归档。这是有意为之：接入方可能缓存过旧地址，物理删除后 slug 被复用会让旧链接指向另一个栏目。未上线草稿可以删除并释放 slug。

### 任务中心里只有「自定义简报调度」的手动记录，没有按分钟自动记录

确认栏目自己的排期已启用（栏目详情 → 排期），以及 `workflow-dispatch` 这个系统任务没有被停用。自动执行记录按运行时段保留，不做历史回填。

## 验证与排查命令

```bash
# 1. 公开入口（虚构 slug）
curl -i http://localhost:6689/api/feeds/demo-daily-digest/v1/schema
curl -i http://localhost:6689/api/feeds/demo-daily-digest/v1/latest
curl -i http://localhost:6689/api/feeds/demo-daily-digest/v1/status
curl -i http://localhost:6689/feeds

# 2. 关闭功能后的门禁（期望 404，且响应带 Cache-Control: no-store）
curl -i http://localhost:6689/api/feeds/demo-daily-digest/v1/latest

# 3. 管理端（需 manage + 登录 Cookie/CSRF，写法见管理后台文档）
curl -i http://localhost:6689/api/admin/workflows/capabilities        # 未登录 401
curl -i -b "$COOKIE" http://localhost:6689/api/admin/workflows        # 栏目列表
curl -i -b "$COOKIE" 'http://localhost:6689/api/admin/tasks'          # 第五个任务 workflow-dispatch

# 4. 核对工作流索引（首次启用后）
mongosh 'mongodb://127.0.0.1:27017/daily-hot-api' \
  --eval 'db.workflows.getIndexes(); db.hotitems.getIndexes().filter(i => i.name === "workflow_source_createdAt_desc")'
```

自动化验证：

```bash
# 工作流 e2e（需要真实 MongoDB；CI 用 mongo:6.0 service）
WORKFLOWS_TEST_MONGO_URI=mongodb://127.0.0.1:27017 pnpm run test:e2e --runInBand

# 管理端纯前端单测（不需要 Mongo）
pnpm run test:admin
```

更多实现细节见[技术架构](/development/brief-workflow-architecture)、[实施与验收](/development/brief-workflow-implementation)与[环境变量参考](/reference/environment-variables#自定义简报工作流)。
