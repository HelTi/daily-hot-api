# 自定义简报工作流实施与验收

**实施与演进计划 · 更新于 2026-12-03 · 面向后端、前端、测试与运维**

> [!NOTE]
> **实施进展（2026-12-06 · 分支 `ai-workflow`）**
> 基础工作流阶段 1–5 与可视化画布 **T1–T6** 均已落地，并通过构建、Lint、单元测试、`test:admin`、真实 MongoDB 6.0 集成与端到端测试；发版前的一批 P0 修复也已合并。当前唯一未完成项是阶段 6「试点上线与运维演练」，详细记录见文末[实施进度与问题记录](#实施进度与问题记录)。交付分档（**首批试点最小闭环** vs **完整运营能力**）与[产品与体验评审](./brief-workflow-product#版本分档与关键产品决策)保持一致。

首版由三类任务验收。读者能从首页找到公告栏目，看懂哪一期在更新、根据什么材料写成并分享这一期。接入方能使用约定的 JSON，并能识别覆盖缺口和延迟。管理员能在同一个后端构建上开出官方公告、热榜摘要两个结构不同的栏目，私下验证样刊，选定首期上线，处理漏刊或错稿并把栏目交给下一位维护者。下列页面、文件与工作流路由均已在仓库中实现。[产品与体验评审](./brief-workflow-product) · [技术架构与完整示例](./brief-workflow-architecture)

## 迭代顺序

为控制交付风险，六阶段按**首批试点最小闭环**优先推进；自然语言编译、快照回放、快照更正稿、跨主版本切换、栏目复制与来源依赖反查属于**完整运营能力（阶段 2+）**，可在首批试点闭环稳定后再按需交付。

| 阶段 | 所属分档 | 依赖 | 可独立演示的结果 |
| --- | --- | --- | --- |
| 1 定义与投影 | 首批试点必交 | 仓库现有基础库 | 输入固定证据行，输出对象、裸数组或分组对象。阅读卡片能指回同一份公开字段，错误可定位 |
| 2 版本、发行与存储 | 首批试点必交（更正/跨主版切换归入完整运营） | 阶段 1 | 保存定义、选择公开首期、撤回、暂停/下架/删除未上线草稿各可独立演示。并发操作有确定结果，旧版契约可回看 |
| 3 搜索与执行 | 首批试点必交（自然语言编译与快照回放归入完整运营） | 阶段 1、2 | 用可控来源跑通公告和热榜两条链路，能区分零命中、覆盖不足和模型失败 |
| 4 调度与恢复 | 首批试点必交 | 阶段 2、3 | 两个实例只受理一次原期。重启可续跑，管理员能补原窗口，所有入口共用分桶日限额 |
| 5 管理后台、阅读页与读取 API | 首批试点必交（完整运营项按需解锁） | 后端契约在阶段 1 确定，联调依赖阶段 2 至 4 | 管理员用两模板与中文表单开栏，读者可见三态文案并查证、分享，接入方能识别延迟与空刊 |
| 6 试点上线 | 首批试点必交 | 前五阶段试点闭环验收通过 | 让读者辨认空刊、部分覆盖与延迟，让接手管理员演练阻塞处置、重试原期与撤回错稿（下期说明收口），再按需解锁完整运营能力并扩大范围 |

指标型输出不在上表六阶段内，列在文末「可选阶段」并标为待决策。

## 代码落点

| 位置 | 拟交付内容 | 现有接入点 |
| --- | --- | --- |
| `src/workflows/definition/` | 节点目录、Zod 定义、拓扑检查、字段投影、Schema 校验和摘要计算 | `src/admin/contracts.ts` 只导出可序列化的管理端类型 |
| `src/workflows/connectors/`、`src/workflows/execution/` | 搜索、官方原文、热榜、历史、模型客户端适配、证据快照、执行器 | `src/daily-brief/clients/`、`FetchHotDataTask`、`HotItemRepository`、`RuntimeSettingsService` |
| `src/workflows/workflows.module.ts`、`workflows.config.ts`、`workflow-dispatch.scheduler.ts` | 模块装配、功能门控、扫描器、工作进程生命周期 | `src/app.module.ts`、`src/task-schedules/`、`src/task-runs/` |
| `src/database/schemas/workflow-*.schema.ts` 和 `src/database/repositories/workflow-*.repository.ts` | 定义、版本、正式结果、证据、试跑、日额度账本六个集合和原子操作 | `src/database/database.module.ts`、`src/database/repositories/mongo-compatibility.spec.ts` |
| `src/admin/workflows/`、`src/workflows/feeds.controller.ts` | 草稿、试跑、执行、版本、计划和只读数据接口 | `src/admin/admin.module.ts`、`src/admin/auth/`、`src/admin/admin-exception.filter.ts` |
| `src/workflows/feed-reader.controller.ts`、`views/feeds*.hbs` | 公开栏目目录、阅读页、固定期次，和 API 共用发行、状态查询 | `src/x-posts/x-posts.controller.ts` 的公开页模式，`src/app.service.ts`、`views/home.hbs` 的首页入口，`src/admin/admin-http.ts` 的分路径 CORS |
| `apps/admin-web/src/pages/workflows/` | 栏目列表、模板、能力目录、编辑、读者预览、开栏、运行详情与接入地址 | `routes.tsx`、`router.tsx`、`api/admin.ts`、`useLeaveGuard`、`TaskSchedulePicker` |
| `test/workflows.e2e-spec.ts`（用例内联夹具） | 隔离数据库、受控时钟、供应商与模型替身、故障用例 | 复用 `test/x-posts.e2e-spec.ts` 装配测试模块及替换外部依赖的方式 |

```text
src/workflows/
  workflows.module.ts              # 按 WORKFLOWS_ENABLED 门控加载与导出
  workflows.config.ts              # 校验启动变量，捕获当次运行模型与连接快照
  workflow-dispatch.scheduler.ts   # 注册 workflow-dispatch（TaskSchedulesService）+ 进程内工作池
  feeds.controller.ts              # GET /api/feeds/:slug/v:major/{schema,latest,status}
  feed-reader.controller.ts        # GET /feeds 与 /feeds/:slug（SSR Handlebars）
  feed-no-store.interceptor.ts     # 全路径（含 404/503 异常分支）强制 Cache-Control: no-store
  feed-presentation.ts             # 共享的三态文案、10 分钟宽限与时区格式化视图模型
  definition/
    node-registry.ts               # 内置节点定义、参数 Zod Schema 与 UI 属性描述符
    compiler.ts                    # Kahn 拓扑排序、端口检查、字段可达性与哈希计算
    projector.ts                   # object/each/field/count/groupBy 解释器 + provenance 索引
    schema-validator.ts            # Ajv 8 Draft-07 Strict 白名单编译与 JSON Pointer 报错
  connectors/
    ssrf-http-client.ts            # IP 字面量拦截 + 自定义 dns.lookup Pinning + 手动重定向
    official-read.connector.ts     # cheerio 正文摘录、canonical URL 与发布时间解析
    search.connector.ts            # 复用 Tavily/DeepSeek 客户端，补充 AbortSignal 与诊断指标
    hot-history.connector.ts       # 复用 FetchHotDataTask 与 HotItemRepository.getFirstSeenByTimeRange
  execution/
    workflow-runner.service.ts     # 租约抢占、15s 心跳续租、AbortController 栅栏、节点执行循环
    quota-ledger.service.ts        # 按 UTC 日原子预留与回执幂等释放

apps/admin-web/src/pages/workflows/
  WorkflowsPage.tsx                # Hash 子路由入口（列表 / 新建 / 详情编辑 / 运行详情）
  WorkflowsListView.tsx            # 分级“需要处理”列表 + 来源依赖反查 + 模板创建入口
  WorkflowCreateView.tsx           # 内置模板选型、从已有版本复制与初始参数向导
  WorkflowDetailEditorView.tsx     # 栏目工作台、版本链、上线向导、交付地址与维护操作
  WorkflowRunDetailView.tsx        # 窗口/步骤明细、快照回放对比、重试/撤回/更正确认
  hooks/
    useWorkflowDraft.ts            # 基础阶段草稿状态与离开拦截（画布 T3 演进为 useWorkflowEditor.ts）
    useWorkflowRunPolling.ts       # 对齐 useAccountSync：Idempotency-Key + 202 轮询 + 卸载中断
  components/
    WorkflowSpecEditor.tsx         # 基础阶段节点与输出契约中文表单（画布 T4–T5 拆分为画布与属性面板组件）
    WorkflowReaderPreview.tsx      # 纯数据驱动卡片预览，点击字段联动高亮证据摘录
    WorkflowActionModals.tsx       # 暂停在途提示、下架重置高危二次确认、撤回与切换主版本弹窗

views/
  feeds-directory.hbs              # /feeds 公开目录
  feeds-detail.hbs                 # /feeds/:slug 与 ?issue= 固定分享页（含 OG Meta 与两标签展示）
  feeds-error.hbs                  # 404 通用撤回/不可读提示页
```

## 阶段 1 实现可执行的输出契约

1. 定义 `WorkflowSpecV1`、节点输入输出、字段绑定和 `RunContext`（纯类型放在 `src/workflows/workflow.types.ts` 并由 `src/admin/contracts.ts` 重导出，确保零运行时依赖）。根定义用 Zod 严格解析。节点使用注册表中的固定 `kind` 和实现版本。编译时拓扑排序并检查从输入到最终行集的可达性（为支持零模型调用的热榜摘要与分组计数，`rows.select` 接受 `rows | evidence` 且 `output.rows` 可直接引用 `evidence` 节点），对重复 ID、环、错误端口和未声明字段返回字段路径。
2. 在服务端显式声明 `ajv`（Ajv 8）和 `ajv-formats` 依赖（根包目前直接依赖 `zod`，`ajv` 仅存在于传递依赖中；修改根 `package.json` 后须按 `AGENTS.md` 依赖约束跑全套构建与测试）。采用 Draft-07 验证最终输出和管理员提供的样例，配置严格模式，关闭类型转换、自动填默认值和自动删字段。只注册用到的 `date-time` 和 `uri` 格式。白名单解析后才编译，限制节点数、字段数、Schema 大小和嵌套深度，例如首版上限 16 个步骤、64 个字段、6 层嵌套。
3. 用对象树解释 `object/each/field/count/groupBy`。`each` 将当前行绑定为 `row`，`evidence` 绑定为该行已验证的主证据。`groupBy` 的参数为 `{by,item}`，组内可读 `group.key`，`{"count":true}` 返回当前行集长度。读取路径、排序和计数均使用平台操作。解释器在生成输出对象的同时递归拼装 `provenance: Record<string, string[]>`（记录每个输出 JSON Pointer 对应的证据 `ref` 数组），校验器用 JSON Pointer 定位错误，例如 `/updates/0/publishedAt`。
4. 分开计算 `draftHash`、`schemaHash`、`semanticsHash` 和采集配置摘要。草稿摘要包含阅读映射。契约结构摘要忽略说明文字。机器字段的单位、计时含义和聚合粒度作为独立声明参与含义摘要。两种契约摘要任一有变就要求新主版本。采集摘要涵盖来源、参数、窗口及连接器版本。对象键规范排序，保留有意义的数组顺序。用零行校验 `onEmpty=publish` 的投影。
5. 为内置模板提供可断网使用的示例、中文字段名称和默认阅读映射。阅读模式支持对象内列表、根数组、分组中的条目，检查标题及经服务端绑定的原文链接，对读者预览和正式页使用同一渲染器。纯计数模板可选择 `api_only`。映射错误在对应字段显示“选择条目标题/原文链接”，预览只使用公开字段。

**验收**。将架构文档中的定义、示例响应和空响应固化为测试样本。两份响应通过同一 Schema。缺失 URL、出现私有调试字段、行数超限、日期错误时均失败。有值的字符串 `"5"` 不能通过整数契约。第二条工作流直接输出数组，再用同一批行测试按来源分组的计数。

热榜分组可以使用下面这份 `output.shape`。输入按首次出现顺序包含“甲、甲、乙”三行时，`total` 为 3，`groups` 中两组的 `total` 分别为 2 和 1。改变展示结构只需编辑投影和相应的公开 Schema。

```json
{
  "object": {
    "total": { "count": true },
    "groups": { "groupBy": {
      "by": "evidence.source",
      "item": { "object": {
        "source": { "field": "group.key" },
        "total": { "count": true }
      } }
    } }
  }
}
```

## 阶段 2 建立版本和结果的持久化边界

按架构文档建立六个集合（`workflows`、`workflow_versions`、`workflow_results`、`workflow_evidence`、`workflow_previews`、`workflow_quota_usage`）。索引准备完成后开放写入，功能关闭或 `ADMIN_MODE=off` 时跳过自动建集合和索引。正式运行和试跑分开保存。建立共享的对外期次查询，按当前公开周期、主版本发行批次、指定首期、完成时刻及撤回状态过滤。对外只投影公开内容与状态。管理端分页读取运行记录，按需读取调试明细。

| 仓储操作 | 条件与写入 | 冲突或中断后的行为 |
| --- | --- | --- |
| 保存草稿、计划或设置 | 对 `_id + editRevision` 条件更新并递增版本。改计划额外递增 `scheduleRevision` | 失配返回 `409 revision_conflict` 和当前版本，表单保留本地编辑 |
| 保存执行版本 | 验证草稿摘要，先写不可变版本，再按旧 `latestReleaseId` 和修订提交链头。私有或对外同主版可启用，已公开栏目的跨主版本保存为待切换 | 中断时检查链头。只有提交进版本链的定义可使用。候选首期显式指定 `releaseId`，已有计划继续使用 `activeReleaseId` |
| 首次上线、切换主版本 | 核对所选成功期与版本，按修订在栏目文档一次保存公开周期、批次首期、执行版本及本次确认的计划。跨主版同时关闭旧批次 | 校验失败保留原先服务。公开查询再次检查成功和撤回状态。旧批次关闭后才完成的任务始终保留在后台 |
| 撤回、下架、归档、删除草稿 | 撤回按期次条件写入一次内部原因、时间和操作者。下架使整个公开周期失效。归档在栏目文档同时关闭可见性、计划和新任务受理。删除草稿按 `_id + editRevision + 从未公开条件` 物理清理并释放 `slug` | 撤回后回到上一可读期，原固定链接 `404`。恢复栏目为私有且暂停。再次上线开启新周期，只纳入新选择的首期和后续符合条件的任务。对曾公开栏目调用删除返回 `409` |
| 手动正式入队 | 唯一键 `(workflowId, manual/请求键)`，保存请求摘要、当时的版本、窗口及发行批次 | 双击或网络重发得到同一 ID，复用键但参数不同返回 `409` |
| 完成正式任务 | 用 `runId + running + leaseToken + 有效期` 匹配，同一条更新设置结果、覆盖详情（含 `partialReasons`）、实际完成时间（`lastCheckedAt`）、版本、快照、用量及审计待补标记。`edition` 保存正文，`no_change` 只记已完成检查 | 条件失配的旧执行者丢弃本次结果。确认响应遗失时重读原记录 |
| 发行更正稿（完整运营能力） | 必须引用原期实际快照，先保存私有正式更正稿及 `payloadHash`。确认时匹配已阅内容、原公开批次和来源授权，写 `issuedAt` 并记录原期。已确认更正对原期建部分唯一索引 | 同一原期只确认一份直接更正。确认不再调用模型，旧期链接保持失效。批次关闭后才确认的样稿对外不可见 |
| 补任务中心审计 | 以 `taskKey = workflow/<id>`、`_id = runId`、终态 `status` 写 `task_runs`（严禁写 `running`），条件校验 `summary.attemptSeq < 当前 attemptSeq`（或不存在），成功后按相同序号清除待补标记 | 捕获 `11000` 冲突视为旧补写 no-op，不能覆盖新尝试。重试原期写入本轮 `startedAt` 防止被 30 天 TTL 误清。超出审计保留期的记录不再回填 |

回滚验证目标属于同一栏目的已保存版本链，复制定义并记录 `restoredFrom`，跨主版本仍需私下生成首期再切换。版本链、执行版本、读者实际可读期次分别展示。对抢占槽位、两个会话并发上线、撤回与上线交错、下架后旧任务迟到等情况使用 MongoDB 6.0 单机实例验证。

## 阶段 3 接通提示词、采集和执行器

**草稿生成。** 用当前模型连接将管理员输入、可用能力和可选示例转为 `{spec,scheduleSuggestion,issues}`。模型返回的节点、字段和参数再次走阶段 1 的编译器。给出中文范围摘要和逐项差异，标出哪些来自人工编辑。管理员可以只采纳“换关键词”，保留手调字段和计划。返回建议及原草稿摘要，另行保存。凭据缺失时可创建草稿、看静态示例。执行入口指明需要配置的连接。编译有独立单次上限，使用本栏目每日模型额度。

**搜索与热榜。** 搜索节点调用 `TavilySearchClient` 和 `DeepseekSearchClient` 的底层客户端，记录每个查询及备选的结果。供应商出错、响应无效、成功空、被缓存命中可区分。向现有客户端增添可选的第二个参数（`options?: { signal?: AbortSignal; maxResults?: number }`），内部使用 `AbortSignal.any` 合并任务总超时与单次超时，确保原 `search(query)` 单参调用方式继续通过现有测试。空数组只有在适配器能确认上游成功且确实零命中时才算正常空。记录因格式缺失过滤掉的上游条数。缓存键纳入供应商、连接器版本、查询及其约束，故障不得写成零命中缓存。若配置 `followUp`，零条允许的官网线索才触发一次定向补搜。来源禁用时，热榜节点返回带来源的原因。

**历史与实时采样。** 新增 `HotItemRepository.getFirstSeenByTimeRange`，按 `source` 及 `createdAt` 的 `$gt/$lte` 范围过滤，按 `createdAt`、`_id` 倒序并传入每来源 `limit`。`{source:1, createdAt:-1, _id:-1}` 索引**不在 `HotItemSchema` 无条件自动建索引**，而是仅在 `WORKFLOWS_ENABLED=true && ADMIN_MODE !== 'off'` 的工作流索引初始化阶段按需创建，避免未启用工作流的老部署在历史大表上被动建索引。既有 `getDataByTimeRange` 继续按 `timestamp` 服务旧调用方。严格历史窗口只接受时间可核实的记录。实时榜单显式采用 `sampling=live`，记录 `observedThrough`，与历史头部重复的链接按归并规则只保留一条。`sampling=window` 时抓取发生在 `asOf` 之后，条目的观测时间按窗口截止 `asOf` 归一，保证当前榜单进入 `(windowStart, asOf]` 窗口而不是被整体丢弃。

**官网识别。** `WORKFLOWS_OFFICIAL_SOURCES` 在启动配置中解析为 HTTPS 主机及路径前缀集合。官方原文节点基于 Node.js 内置 `node:https` 实现独立受限 HTTP 客户端（零新增 `undici` 依赖），校验 IP 字面量、自定义 `lookup` DNS Pinning（含 `0.0.0.0/8`、`::/128`、组播/保留段及 NAT64 等完整屏蔽清单）、TLS SNI、最多 3 跳手动重定向、响应类型及 2 MiB 流式截断，并使用仓库已有 `iconv-lite` 解码页面后再以 `cheerio` 提取正文摘录、公开标题、规范 URL 和发布时间，确认最终规范链接仍属于该策略。相同页面内存在相互冲突的发布时间时产生“时间待核验”结果。未知域名仅作为搜索线索。

**提取和计算。** 将外部材料作为带 `ref` 的数据输入，执行指令仅从发布定义读取。模型调用从 `RuntimeSettingsService` 捕获当次运行快照、复核 `OPENAI_API_BASE_URL` 同源约束并通过 `fetchOpenAi` 发送，且 **OpenAI SDK `maxRetries` 强制设为 `0`**，所有重试均经额度预留后由执行器控制。模型产生含 `primaryRef`、字段值及引用的中间行。服务端验证引用属于当前快照，按字段绑定回填链接及发布日期，执行排序、同产品归并和数量限制，再校验最终 JSON。模型适配器使用内部根对象容纳行，最终投影可以生成根数组。把修复次数、HTTP 重试与备选供应商都计入实际额度。

**执行与回放。** 注入时钟、供应商、存储和外呼预算。先在 `workflow_quota_usage` 分桶按 `${runId}:${attemptSeq}:${callSeq}` 幂等预留单次和栏目日额度，再按剩余时限发送。编译、实时试跑、历史回放、定时、手动和重试分别记账，按 UTC 日分桶共享计数，后台显示本地重置时间。快照记录可用来源、覆盖缺口（含 `partialReasons`）、采集策略摘要、时间窗和材料。保存后用有效租约提交指针。回放从同一材料重跑提取、投影并对照原始摘要、字段和出处。更换来源或窗口提示需要实时试跑，返回 `422 workflow_replay_incompatible`。已撤销授权的材料不能再送入模型。预览和回放均写 `workflow_previews` 私有结果。

**覆盖判定。** 为每个必查逻辑输入记录“可用、成功零命中、不可用”，另记候选的未核实数量和原因。所有必查输入可用、四条核实而一条缺日期时，`publish_verified` 仅发四条并标为部分覆盖。`retain_previous` 保留上期。任一必查输入整体不可用，或有缺口且合格条目为零，两种策略均保留上期。仅在来源完整、确认零命中且 `onEmpty=publish` 时生成契约约定的空刊。完整查询的展示数量上限单独记载。将公开原因概括为来源或时间核验缺口，后台可追到具体输入。

**验收。** 供应商 A 超时但其备选 B 成功时，该逻辑输入可用。模型编造引用、预算不足以完成必要提取、修复后仍无效时各有明确失败原因。回放时搜索和网页读取替身的调用计数为零，模型调用单独计量。计划按固定 24 小时和上一档两种窗口分别预览，执行器与预览使用同一个窗口函数。

## 阶段 4 接入任务中心和恢复流程

在 `src/task-runs/task.registry.ts` 登记 `workflow-dispatch`，在 `AdminTasksService` 增加一次调度分派。建议默认一分钟扫描，持有系统任务锁的扫描器只负责预留时刻和投递任务，随后释放锁。由 Nest 生命周期管理的工作进程在启动、定期唤醒和入队后消费持久化任务：先接管过期 `running` 租约，再出队 `queued`/`retry_wait` 并显式捕获 `E11000`（跳过已有运行中任务的栏目继续处理其他栏目）；在 `BeforeApplicationShutdown` 停止拉取新任务并优雅收尾在途任务。扫描、消费、过期租约回收和审计补写分别可在重启后恢复。

单个正式工作流的排队和有效租约以 `workflow_results` 为准。`TaskRunsService` 新增直接写终态审计的方法，使用 `workflow/<id>` 作为**审计键**（**严禁写 `running` 状态**），`trigger` 沿用现有 `cron | manual` 枚举，并在 `summary` 记录 `runKind`（`scheduled/manual/candidate/retry/correction`）、`workflowName`、`attemptSeq`、版本与结果统计。`src/admin/contracts.ts` 将 `AdminTaskRun.taskKey` 扩展为 `AdminTaskKey | \`workflow/${string}\``，`toAdminTaskRun()` 对工作流审计记录优先读取 `summary.workflowName` 作为 `taskLabel`；系统计划和分派 API 仍只接受注册的任务键。这样现有 `taskKey + running` 部分唯一索引继续保护扫描批次，`workflow_results` 的按工作流索引保护单次正式执行。列表读取要能解析旧任务记录。

| 中断位置 | 恢复动作 | 必须断言 |
| --- | --- | --- |
| 已写 `pendingSlot`，尚未入队 | 先重放预留中的固定版本、窗口与发行批次 | 成功入队后才推进 `nextRunAt`，私有期预留不能因后来公开自动发行 |
| 已入队，尚未确认预留 | 同一 `occurrenceKey` 执行幂等插入，再清除预留 | 仅一份正式任务，待执行窗口一致 |
| 预留后管理员暂停、改时区或发布 | 已受理的槽位执行固定版本，用 `scheduleRevision` 区分旧游标和新计划 | 清理预留不会覆盖管理员新计划，后续时刻使用新设置 |
| 工作进程失联，另一个实例接管 | 更换令牌，根据已保存快照和剩余额度执行。旧令牌的心跳、结果写入均失效 | 旧执行者迟到也不能覆盖正式结果 |
| 正式结果已提交，审计暂时不可用 | 恢复后按 `runId,attemptSeq` 补写终态摘要 | 对外发行过的成功期正常可读，任务中心保留该运行最新尝试，详情能查以前的尝试 |

定时任务按 `cron/<scheduledFor UTC>` 去重，试跑另用预览键。一次自动尝试的总时限覆盖内部退避和失联接管，用完额度或次数后写终态失败。管理员选择“重试原期”时以 `failed + expectedAttempt` 条件更新原记录，保留窗口、版本、批次及旧尝试摘要，递增 `attemptSeq`，给予新尝试自己的单次时限和额度。重复点击返回原受理结果，既有成功期不能原地改写。管理端显示触及的具体上限，以及原窗口重试和按当前时间立即出刊各会产生哪一期。

## 阶段 5 实现 API 和后台操作

管理端读接口使用 `AdminModeGuard` 和 `AdminSessionGuard`。写接口按现有任务中心顺序应用模式、Origin、会话、CSRF 四项校验。`AdminErrorCode` 增加 `workflow_${string}` 错误命名空间，并在 `src/admin/admin-exception.filter.ts` 补齐 `410` / `422` 默认错误映射，保留 `fieldErrors`、`currentRevision` 和 `Retry-After` 约定。跨工作流访问运行或快照时同时校验所属 `workflowId`。

| 页面 | 操作及反馈 |
| --- | --- |
| 栏目列表与能力目录 | “需要处理”分两级展示：**阻塞异常**（更新延迟/连续失败、必查来源失效或授权撤销、日额度耗尽、无可读期次）置顶带处理入口；**一般提醒**（快讯模板策略允许下的正常 `partial` 部分覆盖、额度接近上限）默认折叠，避免告警疲劳。每行显示对外期次、最近尝试和下次时间。完整运营阶段支持按来源反查受影响栏目 |
| 新建与编辑 | 内置模板（完整运营阶段支持从已保存版本复制）。默认显示用途、给谁看、所选来源、语义化字段和示例卡片，支持展开节点、类型、路径和 JSON。通过 `POST /schedule-preview` 展示前三个计划时刻、每个窗口和七天调用上限（禁用分钟级高频）。并发保存冲突保留编辑 |
| 试跑与回放 | 明示示例、实时、快照及可能用量，默认看读者卡片，接入方切到返回数据。仅 API 栏目默认看数据样例。点击字段看原文和摘录。改过草稿后给旧结果加版本提示 |
| 上线与交付 | 分别提供“保存执行版本”“生成首期”“上线栏目”。上线前核对读者预览、公开范围、首期（`reader_and_api` 空刊首期须预览并二次确认；`retain_previous` 无历史给三项明确分支）、计划开关及时间。已上线栏目可打开阅读页或复制版本化的 Schema、数据、状态地址、实际样例及三项非保证说明 |
| 运行、版本与维护 | 运行详情并列显示原窗口、实际完成时间、节点原因和用量。按情境组织原期重试、立即出刊、撤回一期、暂停、下架、归档和删除未上线草稿（完整运营阶段增加回滚定义与快照更正），对应操作显示受影响的期次和链接。列明用途、维护说明与最近变更时间（沿用单套共享凭据） |
| 读者目录、栏目、分享页 | 服务首页按条件链接 `/feeds`，目录卡片展示用途、更新承诺和实际期次。栏目页展示本期（含时区、至多两枚主标签+附注、AI 整理标识）、来源、最近十期（空刊轻标“无新增”）及分享本期入口。固定链接按原版本排版，沿用同一可见性判定 |

会话信息或能力查询向前端提供工作流功能是否可用。新功能关闭或 `ADMIN_MODE=off` 时，注册状态、任务中心列表、首页菜单和路由共同使用门控，避免概览读取一个尚未注册的任务。`workflows.config.ts` 读取启动配置和现有运行时模型设置，执行开始时固定模型名与允许的连接引用，发送请求时再次检查当前服务端目标策略。

### 前端页面、Hooks 与 SSR 渲染实现

1. **纯类型契约与接口封装**：在 `src/admin/contracts.ts` 扩展工作流纯类型（`WorkflowSummary`、`WorkflowSpecV1`、`WorkflowCapabilityItem`、`WorkflowPreviewResult` 等，`AdminSessionInfo` 增加可选 `workflowsEnabled?: true`、`AdminErrorCode` 增加 `workflow_${string}`、`AdminTaskRun.taskKey` 扩展支持 `workflow/${string}`）；`apps/admin-web/src/api/admin.ts` 复用现有带 Cookie + CSRF 头的请求封装新增工作流 API 调用。基础阶段 1–5 仅依赖 React 19、Ant Design 6、`dayjs`；画布一期改造按[工作流画布实施计划](#工作流画布实施计划)在 `apps/admin-web` 按路由懒加载引入 `@xyflow/react` 与 `@dagrejs/dagre`（仍不引入第三方路由或全局状态库）。
2. **路由分包与菜单门控**：在 `apps/admin-web/src/routes.tsx` 参照 `XPostsPage` 使用 `React.lazy` 懒加载工作流页面，注册 `#/workflows`、`#/workflows/new`、`#/workflows/:id`、`#/workflows/:id/runs/:runId`；只有 `session.workflowsEnabled === true` 时才向 `MENU_ITEMS` 注入导航项并在登录回跳白名单（`canResumeAfterLogin`）放行工作流路径。
3. **表单草稿与并发冲突流（`useWorkflowDraft`）**：参照 `useSettingsDraft.ts` 用 `useReducer` 维护草稿状态，在每次表单改动后记录本地 `isDirty` 并接入 `useLeaveGuard`；保存/编译/发布携带 `baseRevision`，收到 `409 revision_conflict` 时保留本地未提交表单并在弹窗展示 `currentRevision` 供合并或刷新。计划编辑复用 `TaskSchedulePicker`（增加可选 `allowedFrequencies` 属性禁用 `minutes` 频率，保持原任务中心默认行为不变），外包 IANA 时区选择器，并调用 `POST /api/admin/workflows/schedule-preview` 展示未来三档时刻、对应窗口与七天调用估算。
4. **试跑轮询与溯源高亮（`useWorkflowRunPolling`）**：参照 `useAccountSync.ts` 在提交试跑或“立即出刊”时生成 `crypto.randomUUID()` 作为 `Idempotency-Key`；试跑收到 `202` 后轮询 `GET /previews/{previewId}`，正式运行收到 `202` 后轮询 `GET /runs/{runId}`；组件卸载或切换草稿时通过 `AbortController` 终止轮询。预览区渲染 `WorkflowReaderPreview`（纯文本与已核验外链），点击条目字段时按 `provenance[jsonPointer]` 高亮右侧证据抽屉的原始摘录。
5. **高危动作二次确认组件（`WorkflowActionModals`）**：暂停自动更新时先检查是否存在进行中任务并给出提示；下架栏目弹窗强制列明“所有公开页、固定链接及旧版冻结地址将立即 404，再次上线不自动恢复历史”；撤回与更正操作记录必填内部原因与 `payloadHash`；未上线草稿删除弹窗提示释放 `slug`。
6. **公开阅读页与 CORS 暴露头**：`FeedReaderController` 参照 `XPostsController` 模式使用 `@Render('feeds-directory' | 'feeds-detail' | 'feeds-error')`，并与 `FeedsController` 一同挂接前置 `FeedNoStoreInterceptor`（同时覆盖异常分支的 `404`/`503`），保障全路径 `Cache-Control: no-store`；模板严格使用 Handlebars 默认双花括号 HTML 转义插值、禁止三花括号非转义输出，外链渲染前断言 `http:`/`https:` 协议；通过 `feed-presentation.ts` 按栏目 `timezone`（`Intl.DateTimeFormat`）与 10 分钟宽限期规则计算展示文案（至多两枚主标签 + 附注）与 `<meta property="og:*">` 分享头；`AppService.getHomeData()` 通过可选注入与 30 秒缓存 + 500ms 超时降级按条件注入首页“简报栏目”入口；`src/admin/admin-http.ts` 的 `installPathScopedCors` 为 `/api/feeds/` 正常响应下发 `Access-Control-Expose-Headers`。

**管理端联调顺序。** 以下请求共用已登录的测试会话和 CSRF 头。每次保存采用上一步返回的版本值。

| 操作 | 请求的关键字段 | 应观察到的变化 |
| --- | --- | --- |
| 新建、预览计划（可选编译） | `POST /api/admin/workflows` 传 `slug,name`，按需带 `templateId`（完整运营支持 `copyFromReleaseId`）。`POST /schedule-preview` 传 `plan,timezone,window`。完整运营阶段可对 `/{id}/compile` 传 `instruction,baseRevision` | 新栏目私有、暂停，固定示例可立即打开；计划预览返回未来三档时刻与窗口；未上线草稿可用 `DELETE /{id}?baseRevision=` 物理删除释放 `slug` |
| 保存、试跑 | `PATCH /{id}/draft` 传 `spec,baseRevision`。`POST /{id}/previews` 传 `draftHash,inputMode`，附唯一请求键 | 保存返回新修订和草稿摘要。试跑返回 `202` 与 `previewId`，通过 `GET /{id}/previews/{previewId}` 查询私有样例 |
| 保存执行版本、生成首期 | `POST /{id}/publish` 传 `baseRevision,draftHash,contractMajor`。`POST /{id}/runs` 附唯一请求键，待切换版本显式传 `releaseId` | 获取 `releaseId,releaseNo,activation,editRevision`。正式运行返回 `202`，成功后有可选的 `issueId`。本步完成后首期仍可私下审阅 |
| 上线、调整计划 | `PATCH /{id}/visibility` 传 `baseRevision,visible=true,releaseId,issueId,deliveryMode`，可同时确认 `schedule`。只改计划用 `PATCH /{id}/schedule` | 首期和受众一起生效，其他私有历史保持私有。展示未来三个时间与交付地址。新主版本通过此操作才替换旧版 |
| 漏刊、错稿、停办 | 失败期调用 `POST /{id}/runs/{runId}/retry` 传 `expectedAttempt` 和请求键。`.../withdraw` 传原因及请求键。完整运营阶段更正通过 `POST /{id}/runs` 传 `correctsIssueId,snapshotId`，对新运行以 `.../confirm-correction` 确认 `payloadHash`。归档及恢复调用 `PATCH /{id}/lifecycle` | 重试沿用原期。撤回可审计，原固定链接失效。更正稿经确认才发行，重放确认不会生成第二份内容。恢复归档后重新选择首期和计划 |

表中以 `/{id}` 开头的路径均相对于 `/api/admin/workflows`。示例工作日计划为 `{"frequency":"weekly","daysOfWeek":[1,2,3,4,5],"time":"08:30"}`，时区单独提交 `Asia/Shanghai`。管理端错误可区分无效定义及字段路径（`422`）、草稿冲突或幂等键冲突（`409`）、已过期快照（`410`）和存储不可用（`503`）。异步任务的采集或模型错误体现在运行记录上。

**公开查询验收。** `/schema` 公开该主版输出契约。`/latest` 按有效发行批次取最近可读期，精确比较 JSON 正文，包括裸数组、嵌套对象及合法空刊。`/status` 对同一期返回内容、覆盖（含 `partialReasons`）、更新三项状态、窗口及 `lastCheckedFor`/`lastCheckedAt`，故障细节留在后台。`latest` 的 `X-Feed-Issue` 与 `status.issueId` 可配对，跨域浏览器能读取此标识以及 `X-Feed-As-Of`、`X-Feed-Release`、`X-Feed-Coverage` 和实时采样时的 `X-Feed-Observed-Through`。在公开 feed 路径设 `Access-Control-Expose-Headers`，并校验 `200`/`204`/`404`/`503` 响应均携带 `Cache-Control: no-store`。测试真实浏览器的跨域 `fetch`、换刊重取、非法 `slug`/`major`/`issueId` 前置 404 和管理端同源策略。

## 可选阶段：指标型输出（待决策）

指标型输出不在首版六阶段和试点范围内，只有产品确认要做时才启动。完整设计见[产品复核的 §4.6](./brief-workflow-product-review)，架构扩展见[技术架构](./brief-workflow-architecture)。

建议顺序：

1. **私有 PoC（推荐独立模块）**：只读已监控 X 账号的本地 `x_posts`，24 小时窗口，逐条分类 + 计数/比例，`api_only`、不公开；跑两到四周，记录重复分类一致率、样本量和人工抽检吻合度。
2. **契约与执行**：落 `metricSpec`、公开契约、`/method` 和状态映射；走工作流扩展或独立模块，见下。
3. **读者与趋势**：需要阅读页时加指标卡、方法说明页和期次列表；否则保持 `api_only`。
4. **加权与多来源**：补互动字段或新适配器后再做权重、多市场。

### 工作项（对应 §4.6.2 / §4.6.3 / §4.6.4）

- **公开契约（§4.6.2）**：在定义层增加指标契约校验（Zod/Ajv），覆盖 `available`、`value`、`sample`、`formulaVersion`；补字符串数字、NaN、`0` 与缺省值的边界用例；`/method` 只投影对外口径，不返回账号 ID、权重明细或提示词。
- **指标定义（§4.6.3）**：`metricSpec` 进入发布版本并参与 `semanticsHash`；生成 `formulaVersion`；版本比较只允许同 `formulaVersion` 的 `change` 计算；公式、标签、单位、样本策略变化走新主版本。
- **执行链（§4.6.4）**：实现 `posts.read`（从 `x_posts` 按监控账号和 `publishedAt` 窗口读取，去重/截断）、`ai.extract` 标签提示词与引用校验、`metric.compute` 确定性算子；抽样先于模型调用，记录 `sample.truncated`；模型失败与有效标签不足按重试/失败语义处理。
- **审计**：结果存 `metricValue` / `sample` / `breakdown` / `formulaVersion` / `comparison`；证据快照存逐条标签、模型 ID、提示词版本；`TaskRunsService` 记录 `runId` 与尝试序号。
- **测试**：`metric.compute` 纯函数单测、公开契约测试、独立 e2e 夹具（见下表）。

### 代码落点

| 位置 | 拟交付内容 | 现有接入点 |
| --- | --- | --- |
| `src/workflows/metrics/` | `metricSpec`、白名单算子、取值/舍入、样本判定与缺失策略 | `definition/`、`execution/` |
| `src/workflows/connectors/posts.read` | 从 `x_posts` 读取监控账号帖子，窗口、去重、截断 | `src/x-posts/`、`DatabaseModule` |
| `src/workflows/execution/metric.compute` | 确定性聚合、`comparison`、审计字段 | 执行器、预算与快照 |
| `src/workflows/feeds.controller.ts` | `/method`、`/issues` | 现有公开读控制器 |
| `test/workflows-metric.e2e-spec.ts` | 固定夹具、受控时钟、模型替身 | 参考 `test/x-posts.e2e-spec.ts` 的装配方式 |

**独立模块备选（指标型输出不属于本次交付，若未来要做可考虑先走这里）：** `src/sentiment-index/`，包含 `sentiment_indexes` 集合（唯一 `{ indexDate, period }`）、仓储、AI 客户端、调度器、公开控制器；任务键 `sentiment-index`，通过 `TaskSchedulesService` 注册、`TaskRunsService` 记录；状态机沿用两类简报的 claim / generationId / 宽限超时 / 失败保留上期成功内容；手动生成默认关闭。配置复用 `X_POSTS_*` / `OPENAI_*`，新增开关按项目规则同步 `src/config/validation.schema.ts`、`.env.example`、`docs/reference/environment-variables.md`。

### 验收样本

| 场景 | 输入 | 预期 |
| --- | --- | --- |
| 正常指标 | 38 条帖子，固定标签分布 | `value` 与手算一致；同输入重复执行相同；精度符合 `metricSpec` |
| 样本截断 | 窗口内 120 条，`maxItems=40` | 固定种子抽样，`truncated=true`，值可复现，方法页可见 |
| 样本不足 | 12 条，`minSampleSize=20` | `retain_previous` 不发新期并显示原因；`publish_unavailable` 返回 `available=false`；不发布 0 |
| 数据质量 | 部分帖子缺 `publishedAt` / 标签非法 | 缺时间不计入样本、记覆盖缺口；非法标签重试后失败，错误进后台 |
| 口径变更 | 公式或标签集变化 | 新主版本；旧期次仍可读；跨版本不显示 `change` |
| 回放 | 同快照重算、改提示词重算 | 前者数值相同；后者只作为私有差异，不自动发布 |
| 公开契约 | 字符串数字、NaN、多字段、未声明字段 | 校验失败；公开响应无帖子正文/用户名 |
| 预算 | 单期模型调用 / 证据 / 时长上限 | 不超限；超限时截断或失败原因明确 |

### 文档与环境变量

产品文档的「指标型输出」小节、架构文档的「指标型输出扩展」小节与本阶段一起维护。新增配置必须有默认值并在 `validation.schema.ts`、`.env.example`、`docs/reference/environment-variables.md` 登记；公开接口上线时补 `docs/reference/api.md`；不改变既有每日简报、新闻简报和 `x-posts` 的 API 契约。

## 可复现的验收样本

固定计划截止时间为 `2026-12-01T08:30:00+08:00`，可控搜索响应、官方文档和模型输出都放在测试 fixture 中。以下数据均为虚构。CI 通过 Nest provider 注入替身，测试使用隔离数据库，官方域名与示例链接只作为 fixture 标识。

| 样本 | 输入或操作 | 预期结果 |
| --- | --- | --- |
| 公告有命中 | 同一产品两条公告分别在 11 月 30 日 09:00 和 10:00 发布，另有一条落在窗口左边界。三条均来自许可来源 | 返回架构文档里的单条 `updates` 样例，选 10:00 的公告。链接由服务端回填，左边界被排除 |
| 热榜按源汇总 | 甲来源有两条不同链接，乙来源有一条，历史库另含甲来源的重复链接 | 总数为 3，两个分组计数为 2 和 1。切换为裸数组投影可得到三条结构正确的记录 |
| 空结果与故障 | 先发布一条成功结果。下一期让必查输入全部超时，再让全部正常且确实零命中 | 故障后仍可读上一期及原截止时间。正常零命中那期才把 `latest` 推进为空结果 |
| 编辑与契约升级 | 两个客户端持相同 `baseRevision` 保存。改提示词，随后将 `updates` 由数组改成对象 | 首次并发只有一方成功。仅改提示词可继续用 `v1`，结构更改需新主版本。旧版仍按旧 Schema 验证 |
| 手动重复与并行 | 重发相同幂等键，两个实例同时扫描同一时刻，另有不同栏目同时到期 | 重发得到同一 ID，定时槽位只有一份结果，不同栏目可并行 |
| 回放与数据隔离 | 用同一快照修改摘要写法，然后分别使用过期快照、其他工作流的快照 | 正常回放私有可见且未发生检索。过期返回 `410`，跨栏目引用按资源不可见处理 |
| 权限及外呼边界 | 切换 off/read/manage，提交缺少 CSRF 的写请求，使用超出许可策略的来源 | 关闭时无工作流后台和扫描，read 实例只执行与提供已公开数据，manage 写入检查会话及 CSRF，超范围读取在发送前终止 |
| 时间和重启 | 在 UTC 进程中预览上海工作日 08:30，另覆盖有夏令时的 IANA 时区。暂停 48 小时后启动 | 上海样例的 UTC 时刻为 00:30。预览与实际出队时刻相符，补跑只涵盖约定时限内最近的到期档 |

## 从读者和管理员两端验收

测试时固定时钟、使用独立数据库和来源替身。每一行同时观察后台反馈、接口字段与**读者页面渲染结果**（包含状态文案、至多两枚主标签规则、时区标注与 CTA 链接），并按分档区分首批试点门槛与完整运营能力。

| 分档 | 任务 | 操作与通过条件 |
| --- | --- | --- |
| 首批试点必验 | 从零开一个栏目 | 移除搜索凭据。从模板用中文表单建私有草稿、查看中文字段和“示例数据”的卡片，外呼计数为零；可删除未上线草稿并释放 `slug`。补齐连接后实时试跑（走 `/previews/{previewId}`），修改草稿后旧试跑标为“对应上一版草稿”。所有预览永久不能充当上线首期 |
| 首批试点必验 | 选择首期，隔离内部历史 | 私下生成 A、B，再预留任务 C，只选 B 上线。C 在上线后才完成。目录、栏目最近十期、固定链接和数据接口均只可读 B。`reader_and_api` 选空刊作首期需先预览并二次确认；`retain_previous` 无历史提供明确三项分支。选择另一栏目的期次、试跑 ID、已撤回期或与版本不符的期次时，原公开状态保持有效 |
| 首批试点必验 | 阅读、查证、分享与页面级文案 | 从首页进入 `/feeds` 与 `/feeds/{slug}`：页面显式标出栏目时区、“AI 整理，请以原文为准”与每条“查看原文”链接，输出正确的 `<meta property="og:*">` 标题与摘要，适配移动端宽度。分享 `?issue=` 后出下一期，固定链接仍指向原期。过期快照不影响已发原文链接。改为纯计数并选 `api_only` 时，目录与阅读页返回 `404`，版本化 API 正常可读且符合契约 |
| 首批试点必验 | 区分“没发生”和“没查清” | 必查输入可用，四条有依据、一条缺日期。快讯模板得到四条、`coverage=partial` 与 `partialReasons=["missing_published_at"]`，**页面展示本期期次 + 部分覆盖附注（不占更新标签）**；严格策略保留上期。有覆盖缺口且零条合格，或一个必查输入整体失效，即使另一个有条目也保留上期。仅在完成检索且确实零命中时返回 `200 {"updates":[]}` 与 `empty,complete`，**页面展示“本期在所选来源中没有找到符合条件的更新”与“查看上一期”链接，且历史列表项轻标“无新增”** |
| 首批试点必验 | 核完无新增后沿用上期 | 配置 `onEmpty=retain_previous`。本档各来源正常且零命中。正文及 `issueId` 仍是前一期，`status` 返回本档 `lastCheckedFor`、实际完成时间 `lastCheckedAt`、`checkOutcome=no_change`、`updateState=current`，**页面展示“XX 档已检查（完成时间），无新增 · 当前展示上一期（含时区）”**。之后一档失败时页面切换为延迟提示 |
| 首批试点必验 | 兑现时间承诺与两标签优先级 | 上海工作日 08:30。12 月 7 日周一固定 24 小时窗口从 12 月 6 日 08:30 起；上一档窗口从 12 月 4 日 08:30 起。周六看到周五期仍为 `current`。周三 08:35 运行中为 `updating`（**页面显示“本期更新中，预计 10 分钟内完成”**），08:41 仍未交付或终态失败立即为 `delayed`（**页面显示“本期更新延迟 · 当前展示周二期”**，且可与上期部分覆盖附注共存、主标签总数 ≤ 2） |
| 首批试点必验 | 处理一期错稿与停办动作 | 撤回最新一期后固定链接立即 `404`（带 `Cache-Control: no-store` 且展示通用“该期内容已不可读”页与返回 `/feeds` 入口），栏目回到前一期。继续撤回最后一期，页面展示“暂无可读期次”，`latest` 返回 `204`、`status.contentState=none`。暂停计划保留已发内容并显示“自动更新已暂停”（在途任务触发二次提示）。下架后所有阅读与数据地址均 `404`，再上线不自动恢复历史。数据库中断返回 `503` |
| 首批试点必验 | 接手维护、成本与权限边界 | 从“需要处理”列表确认阻塞异常置顶、正常 `partial` 归入可折叠提醒；两个会话同时重试原期只新增一次尝试；重复点击立即出刊按幂等键去重。编译/试跑/正式执行共用 `workflow_quota_usage` 分桶日限额不超限，显示耗尽项及本地重置时间。归档后不可见，恢复后私有暂停 |
| 完整运营能力 | 自然语言编译与快照回放 | 用自然语言编译并仅采纳一项字段建议，保留人工设置与计划；用同一快照改提示词回放，验证搜索与官网抓取计数为零，后台并列展示字段差异与出处；过期快照返回 `410`，换来源回放返回 `422` |
| 完整运营能力 | 用原材料正式更正 | 撤回周一期，用其快照和修订规则生成私有更正稿，确认前仅后台可见。按 `payloadHash` 确认后公开正文逐字一致且确认阶段模型调用为零。新链接显示原窗口与更正时间，周二正常期仍为最新。跨期快照、已撤销授权或已换主版时禁止确认 |
| 完整运营能力 | 带着接入方升级（跨主版） | 保持 JSON 类型不变，将金额单位从元改成万元，须切主版。生成私有 v2 首期期间 v1 按原计划更新，v2 地址均为 `404`。选择 v2 首期切换后 v1 返回 `frozen`、迁移地址与页面“此版本已停止更新，前往新版”提示。旧队列迟到结果不会进入 v1 公开历史 |
| 完整运营能力 | 来源反查与复制交接 | 批准新官网后旧版本沿用原范围；撤销已用官网后后台反查受影响栏目。从已保存版本复制新栏目，新栏目私有暂停且历史、可见性与日额度与原栏目完全独立 |

功能实现后的本地检查使用独立测试实例。夹具将 `ai-tool-updates` 的一份正式成功期选为公开 `v1` 首期。依次检查契约、正文与期次头、公开状态和读者页。

```bash
curl -i http://127.0.0.1:6699/api/feeds/ai-tool-updates/v1/schema
curl -i http://127.0.0.1:6699/api/feeds/ai-tool-updates/v1/latest
curl -i http://127.0.0.1:6699/api/feeds/ai-tool-updates/v1/status
curl -i http://127.0.0.1:6699/feeds/ai-tool-updates
```

## 自动化验证与发布检查

定义与执行器单测覆盖节点类型、投影、引用绑定、空结果和预算。仓储集成测试在 MongoDB 6.0 验证唯一索引、租约抢占、进程崩溃后的重投递，以及旧记录的兼容读取。新增聚合操作时把仓储注册到现有 Mongo 兼容性用例。端到端测试用 `WORKFLOWS_TEST_MONGO_URI` 指向专用测试库，在 CI 配置该值，并确认工作流集成用例实际执行。

功能实现阶段执行以下检查。加入运行时依赖会涉及 workspace 锁文件，除了针对性测试，还需执行项目要求的构建、全量测试、打包和文档验证。

```bash
pnpm exec jest --runInBand src/workflows
pnpm exec jest --runInBand src/database/repositories/mongo-compatibility.spec.ts
pnpm run test:admin
pnpm run build
pnpm exec jest --runInBand
# e2e 必须显式给测试库；缺变量时 workflows / x-posts 用例整组 skip
WORKFLOWS_TEST_MONGO_URI=mongodb://127.0.0.1:27017 \
  X_POSTS_TEST_MONGO_URI=mongodb://127.0.0.1:27017 \
  pnpm run test:e2e --runInBand
pnpm run test:cli
pnpm run test:skill
pnpm run lint
pnpm run docs:build
npm pack --dry-run
```

CI（`.github/workflows/ci.yml`）用 job 级 env 把两个 `*_TEST_MONGO_URI` 指向 `mongo:6.0` service，并在 `pnpm exec jest` 之外单独跑 `test:e2e --runInBand` 与 `test:admin`；发布 workflow 在 build 后重复这些门禁再 `npm publish`。`pnpm run test:package` 会实际安装候选 tarball，校验 `views/feeds-*.hbs` 与 `WorkflowsPage-*.js` / `WorkflowCanvas-*.js` 分包资源是否在包内。

新增的两个启动变量一起更新 `src/config/validation.schema.ts`、`.env.example` 和 `docs/reference/environment-variables.md`。公开读接口上线时补 `docs/reference/api.md`，同步维护 Agent Skill 的 API 参考、使用及开发指南，写入口归管理后台。既有每日简报和新闻简报的 API 快照、失败保留旧成功、来源禁用及调度回归一起验证。

## 试点上线与回退

1. **部署兼容代码。** 所有实例先升级并保持 `WORKFLOWS_ENABLED=false`。在隔离环境启用功能，准备索引，检查没有重复键、错误的 TTL 或不兼容算子。向 `WORKFLOWS_OFFICIAL_SOURCES` 登记一组明确的公开公告来源，确认模型和搜索连接可用。
2. **私有试点。** 建立公告和热榜两个私有栏目。用有命中、完整零命中、部分覆盖、必查来源失败四种样本及一次回放核对内容、引用、结构、用量。生成私有正式样刊，核对任务中心和将来对外可见的内容。提供给初用者的测试任务和观察表见[产品与体验评审](./brief-workflow-product#试点如何检验这些判断)。
3. **小范围公开。** 确认所有读取实例支持该版本。管理员选取已验收的正式首期、阅读模式和计划后上线。让首次读者从首页找期次、识别延迟、打开原文。让接入方从不同来源的网页验证期次头和状态接口。记录首次上线耗时、按时出刊比例及抽查原文支持摘要的结果，连同待处理队列和实际用量判断是否扩大试点。
4. **按影响范围处置。** 一期错稿在首批试点先撤回该期并通过下一期说明收口（完整运营能力上线后再启用快照回放修正与更正期）。后续生成有系统性偏差时修订草稿并发布新执行版本（或回滚执行定义）。来源异常可暂停计划或恢复后补原期。需要关闭所有公开入口时下架栏目。模块级故障可关闭功能开关并滚动重启，保留 Mongo 数据。重新开启后已受理队列按原窗口、版本和原发行批次恢复，核对积压与是否仍有公开资格。

两条自定义栏目通过试点后，可将通用新闻简报的一个板块复制为私有模板，用相同输入对照引用、条数和耗时。每日简报的产业链、A 股映射及股票排行有专门的消费方，迁移前另做领域输出与历史查询的兼容验收。

## 工作流画布实施计划

本节对应[技术架构 · 工作流画布设计](./brief-workflow-architecture#工作流画布设计)的画布一期落地拆解，与基础工作流原阶段 1–6 分开编号为 **T1–T6**。各任务按“先锁死后端正确性边界、再搭纯前端图模型、最后接画布 UI 与全量回归”的依赖顺序推进，每一步均可独立构建与测试。**T1–T6 已全部完成**（提交与修正记录见文末[实施进度与问题记录](#实施进度与问题记录)），下表保留为交付范围与验收口径。

| 任务 | 依赖 | 核心交付物 | 可独立验证的结果 |
| --- | --- | --- | --- |
| **T1** 试跑不可变快照与采集收口 | 阶段 1–5 基线 | `workflow_previews` 定义与窗口快照、`fromPreviewId` 窗口对齐、编译器单 AI 校验、执行器采集出口归一化 | 排队或延后晋升期间修改草稿不会串改试跑定义、阅读映射和窗口；跳过 `evidence.select` 直连多搜索源不会产生 `ref` 碰撞、超窗漏网或超 40 条越界 |
| **T2** 编辑草稿、独立布局与管理接口 | T1 | `workflows` 编辑态与布局字段、容量与只读旧节点校验、`editor-draft` / `editor-layout` / `reset` / `validate` 接口及待修复草稿守卫 | 断连半成品可跨刷新恢复且自动拦截试跑与发布；仅移动节点不递增 `editRevision`、不刷新业务 `updatedAt`、不使试跑过期 |
| **T3** 图数据适配、拓扑操作与编辑器状态机 | T2 | `@xyflow/react` + `@dagrejs/dagre` 接入、`workflowGraphAdapter`、`workflowGraphOperations`、`useWorkflowEditor` | 四套内置模板往返转换零 `draftHash` 漂移；边上插入、删点留痕、自动排版保序、撤销重做与请求序号防覆盖通过纯函数与 Hook 单测 |
| **T4** 画布视图、节点卡片与连线交互 | T3 | 懒加载 `WorkflowCanvas`、左侧节点库、节点卡、带“+”自定义边、上下游过滤选择器、键盘与窄屏交互 | 拖拽与纯点击/键盘均可完成增删连插与自动排版；非工作流路由首屏包体积零增长 |
| **T5** 属性面板、字段引用选择与调试联动 | T2、T4 | `WorkflowNodeInspector`、`WorkflowOutputInspector`、动态上游字段选择器、校验与调试抽屉 | 断开上游或删改 AI 字段即时高亮失效引用；点击校验问题定位画布节点；自然语言编译建议作为单步撤销事务应用并保留已有节点坐标 |
| **T6** 存量兼容、端到端回归与打包验收 | T1–T5 | 工作台与新建页收口、画布 E2E 用例、全量构建/测试/文档/CLI 打包检查 | 无 `editor*` 字段的旧栏目免迁移打开并自动生成初始布局；全套 CI 检查与 `npm pack --dry-run` 零回归通过 |

### T1 试跑不可变快照与执行器采集收口

1. **预览集合快照扩展**：在 `src/database/schemas/workflow-preview.schema.ts` 与 `workflow-preview.repository.ts` 新增 `specSnapshotVersion`（固定 `1`）、`specSnapshot: WorkflowSpecV1`、`windowStart: Date`、`asOf: Date` 及可选 `usedModel: string | null`。严禁在集合中持久化含 `apiKey` 的运行时模型快照。
2. **试跑入队、消费、读取与晋升闭环**：
   - `AdminWorkflowsService.triggerPreview` 按“鉴权归属 → 幂等键查重 → 草稿与能力完整编译校验 → 写入快照”顺序执行：实时模式在受理时刻计算固定窗口或调用 `computeWorkflowWindow` 计算 `previous_slot` 窗口，回放模式沿用原证据快照的 `windowStart / asOf`，将规范化 `specSnapshot` 一并落盘。
   - `WorkflowRunnerService.executeClaimedPreview` 与 `AdminWorkflowsService.buildPreviewDto` 只读取 `preview.specSnapshot` 及其窗口和 `readerView`。历史无快照旧记录仅在 `draftHash` 精确匹配当前有效稿或已存版本时恢复定义；无法匹配的排队旧预览以 `workflow_preview_definition_unavailable` 结束，已完成旧预览仅返回原始 `payload` 而不套用最新 `readerView`。
   - `AdminWorkflowsService.triggerFormalRun` 的 `fromPreviewId` 分支优先读取 `preview.windowStart` 与 `preview.asOf`（继续校验 `preview.draftHash === version.draftHash`、当前官网授权与目标 `version.spec` 输出契约），不再以晋升请求当下的 `now` 重算窗口。
3. **编译器单 AI 约束与画布定位元数据**：在 `src/workflows/definition/compiler.ts` 增加一期全图至多 1 个 `ai.extract` 节点的显式检查（错误码 `dag_multiple_ai_extract`），并为 `WorkflowValidationIssue` 补充可选 `nodeId` / `edgeId`，使节点参数、缺失输入、不可达节点和端口不匹配可直接映射到画布元素。
4. **执行器采集出口统一归一化**：在 `src/workflows/execution/workflow-executor.service.ts` 采集循环结束、写 `workflow_evidence` 快照及进入 `runDownstreamPipeline` 之前，增加统一收口步骤——当上游末尾节点非 `evidence.select` 时，按 `spec.window.basis` 补做左开右闭时间窗过滤（`publishedAt` 取 `(windowStart, asOf]`，缺失记 `missing_published_at`；`observedAt` 取 `(windowStart, observedThrough ?? asOf]`），统一按 `spec.limits.maxEvidence ?? WORKFLOW_HARD_LIMITS.maxEvidence`（上限 40）截断并记 `candidate_budget_truncated`，最后将入选条目重排为全局唯一的 `E1..En`。

### T2 编辑草稿、独立布局存储与管理端接口

1. **共享纯类型与能力目录**：在 `src/workflows/workflow.types.ts` 定义并由 `src/admin/contracts.ts` 重导出 `WorkflowEditorDraft`（`output.rows: string | null`）、`WorkflowEditorLayout`、`WorkflowEditorStatus`（`ready | pending | conflict`），扩充 `AdminErrorResponse` 支持 `currentEditorRevision` 与 `currentLayoutRevision`。`GET /api/admin/workflows/capabilities` 增加 `editorFeatures.canvas`、节点分组（数据来源 / 内容处理 / AI）、各节点初始默认参数、一期全图约束（最多 16 个业务节点、最多 1 个 `ai.extract`）以及容量上限（草稿 64 KiB、布局 16 KiB、Schema 32 KiB）。
2. **栏目文档字段与无迁移 CAS 兼容**：在 `src/database/schemas/workflow.schema.ts` 与 `workflow.repository.ts` 增加 `editorDraft`、`editorRevision`、`editorBaseDraftHash`、`editorLayout`、`layoutRevision`、`layoutUpdatedAt`。旧文档缺省按 `0 / null` 解读，仓储条件更新在 `baseEditorRevision === 0` 或 `baseLayoutRevision === 0` 时同时匹配 `{ $in: [0, null] }` 与 `{ $exists: false }`。单独更新布局时使用 `{ timestamps: false }`，保证拖动节点不改变业务 `updatedAt`。
3. **半成品结构校验与只读旧节点保护**：实现 `validateEditorDraftStructure`——校验字节上限（超限返回 `413`）、根结构、窗口/预算边界、节点 ID 唯一及有限坐标/缩放值。对新增或修改的节点校验已知 `kind`、支持 `version` 与参数键白名单（允许必填值暂空，未知键返回 `400`）；对库内已有定义中遗留的未知 `kind` 或旧 `version` 节点，仅允许按相同 `id` 逐字原样保留或整节点删除，完整编译对此类节点返回 `valid: false` 阻止新试跑与发布。
4. **画布接口与待修复草稿守卫**：在 `AdminWorkflowsController` 与 `AdminWorkflowsService` 新增：
   - `PATCH /:id/editor-draft`：比较 `baseRevision + baseEditorRevision`（附带布局时一并比较 `baseLayoutRevision`）；完整编译通过时原子写入规范化 `draftSpec / draftHash` 并清空 `editorDraft / editorBaseDraftHash`（`draftHash` 变化才递增 `editRevision`，始终递增 `editorRevision`），未通过时写入 `editorDraft / editorBaseDraftHash`、递增 `editorRevision` 并返回 `200 + { valid: false, issues }`；移除已删除节点的孤立布局键。
   - `PATCH /:id/editor-layout`：比较 `baseEditorRevision + baseLayoutRevision`，仅接受当前图节点及 `__output__` 的布局键，只递增 `layoutRevision`。
   - `POST /:id/editor-draft/reset`：比较 `baseRevision + baseEditorRevision`，清空待修复草稿回到 `draftSpec`，保留仍存在节点的布局坐标。
   - `POST /:id/validate`：纯内存执行结构校验 + `compileWorkflowSpec`，返回 `200 + { valid, issues }`，零数据库写入、零外呼。
   - 存量入口协同：`PATCH /:id/draft`、`POST /:id/publish`、`POST /:id/rollback` 在 `editorDraft !== null` 时统一返回 `409 workflow_editor_draft_pending`；`POST /:id/compile` 允许在存在 `editorDraft` 时调用，支持可选 `baseEditorRevision` 并以 `editorDraft ?? draftSpec` 计算差异；`GET /:id` 返回三类修订号、`editorStatus` 及当前校验问题，且不在读接口隐式落盘自动布局。

### T3 纯前端图数据适配、拓扑操作与编辑器状态机

1. **依赖引入与锁文件验证**：在 `apps/admin-web/package.json` 引入兼容 React 19 与 Vite 7 的 `@xyflow/react` 和 `@dagrejs/dagre`，遵循 `AGENTS.md` 依赖版本约束检查 `pnpm-lock.yaml`（确认未破坏 `cron@4.4.0` 与 `@nestjs-modules/ioredis@2.0.2` 等根包约束）并验证前后端构建。
2. **无损双向图适配器（`workflowGraphAdapter.ts`）**：将 `WorkflowEditorDraft + WorkflowEditorLayout` 映射为画布节点与边（`output.rows` 映射为指向 `__output__` 的入边），反向导出时剥离选中、测量、拖拽与状态高亮等瞬态字段，严格保持原 `nodes` 与 `inputs` 数组顺序，确保现有四套模板（`hot-ai-brief`、`search-discovery`、`official-announcements`、`hot-list-digest`）往返转换后 `draftHash` 不变。封装 `@dagrejs/dagre` 自动排版函数，仅在节点缺少坐标或用户点击“自动整理”时计算坐标，绝不改动业务顺序。
3. **图编辑纯函数（`workflowGraphOperations.ts`）**：封装新增节点、直接连线校验（禁自连、重复连线、Kahn 环检测、端口类型不匹配、超出 `maxInputs`、超出 16 节点或单 `ai.extract` 限制）、边上插入节点 `A → N → B`（原位替换 `B.inputs` 对应槽位并保持其余输入相对顺序，违反全图约束时整步拒绝）、删除节点及影响分析（断开相关连线或置空 `output.rows`，保留 `coverage.requiredInputs` 与 `output.shape` 失效引用作为待修复项）。
4. **编辑器状态与并发 Hook（`useWorkflowEditor.ts`）**：统一管理 `draft`、`layout`、撤销/重做历史栈（单次拖拽结束、边上插入、AI 编译建议应用各记一步，连续文本输入防抖合并）、业务脏标记与布局脏标记、单飞保存队列（携带本地递增序号，旧响应只推进服务器修订基线而不回滚用户后续输入）、防抖 `POST /:id/validate`（按序号丢弃过期校验）、`409` 冲突提示与 `useLeaveGuard` 路由离开拦截。

### T4 画布核心视图与连线交互组件

1. **画布与节点/连线组件拆分**：在 `apps/admin-web/src/pages/workflows/` 下实现并按工作流路由懒加载 `WorkflowCanvas`、`WorkflowNodePalette`（可折叠分类节点库）、`WorkflowNodeCard`（图标、中文名、参数摘要、错误/警告文字+图标状态、未知版本只读锁标）、`WorkflowEdge`（悬浮及键盘聚焦展示“+”插入按钮）与 `WorkflowNodePicker`（端口拖出或边上插入共用的过滤菜单）。
2. **键盘可达性与窄屏适配**：提供不依赖拖拽的按钮添加、上下游连接与删除入口；画布快捷键在表单输入框聚焦时退让给原生文本编辑与撤销；窄屏自动将节点库与属性面板转为抽屉并提供列表辅助视图，画布在容器内平移缩放，禁止整页产生横向滚动条。
3. **顶部操作栏**：整合栏目名称、草稿状态标签（就绪 / 待修复 / 冲突 / 未保存）、撤销/重做、自动排版、保存草稿、立即校验、测试运行、保存执行版本与放弃待修复草稿入口。

### T5 节点属性面板、上游字段选择器与调试预览联动

1. **右侧属性与流程设置面板**：
   - `WorkflowNodeInspector`：依据能力目录 `uiSchema` 渲染中文表单；为热榜/历史来源多选、官网授权策略、`evidence.select.inputs` 来源优先级排序、`ai.extract` 提取字段表提供专用编辑组件；支持修改节点显示名（写入 `editorLayout.nodes[id].displayName`，保持业务 `id` 稳定）。
   - `WorkflowOutputInspector`：选中 `__output__` 时编辑交付方式（`reader_and_api` / `api_only`）、输出字段绑定、语义声明、阅读卡片映射及可折叠的高级 JSON Schema / Shape 视图。
   - 流程设置与计划：独立抽屉/面板编辑时间窗口、必查来源、空结果/部分覆盖容错策略及单次预算；执行计划继续复用 `TaskSchedulePicker`、IANA 时区选择器与 `schedule-preview`。
2. **上游字段选择器（`WorkflowFieldPicker`）**：根据当前图拓扑计算目标节点或 `__output__` 可达上游输出的 `row.*` 与 `evidence.*` 字段，以“节点显示名 → 中文字段名（类型）”呈现并写入标准引用路径；当上游断开、节点删除或字段改名/改类型时，立即标记失效引用。
3. **校验与调试抽屉（`WorkflowDebugDrawer`）**。从工具栏按需打开。测试运行时在画布显示进度，试跑结束后自动打开结果页签。
   - `WorkflowValidationPanel`：汇总前端即时约束与服务端 `validate` / `editor-draft` 返回的 `issues`，点击带 `nodeId` / `edgeId` 的问题自动平移视口、选中对应元素并打开右侧面板。
   - `WorkflowPreviewPanel`：分栏展示读者卡片预览（复用 `WorkflowReaderPreview` 点击摘要联动高亮证据）、返回 JSON、来源漏斗诊断与证据快照；严格绑定 `previewId / draftHash`，当存在待修复草稿或本地业务内容变更时显示“对应较早版本”，仅拖动布局不显示过期；自然语言编译确认后作为单次编辑事务写入画布，复用同名节点已有坐标并为新增节点补位；画布有未生效改动但触发正式出刊时弹窗提示本次使用已发布版本。
   - `WorkflowPreviewNodeData`：测试运行默认展示节点状态、用时、入参与出参。执行器的 `WorkflowPreviewTraceRecorder` 为私有试跑收集有界样本，轮询响应携带摘要，选中节点时加载对应详情。验收覆盖运行中读入参、完成后读出参、失败节点、回放跳过采集、旧记录兼容与管理会话鉴权。

### T6 存量兼容、端到端回归与打包验收

1. **页面收口与操作流贯通**。模板创建和版本复制后直接进入画布。工作台内的画布、列表、表单和 JSON 共享 `WorkflowEditorDraft`，切换时保留画布视口与待应用的 JSON 文本。试跑结果中提供免配额晋升入口（`fromPreviewId`），并接通上线向导、快照回放对比和撤回期快照更正稿。
2. **自动化测试矩阵**：
   - **后端单测与真库集成**：覆盖采集出口归一化（双 `web.search → official.read → ai.extract` 无 `evidence.select`）、`specSnapshot` 排队期间改稿隔离、`fromPreviewId` 固化窗口、`editorDraft` 半成品保存/晋升/重置、旧记录缺省 `0` 的首次 CAS 写入、布局更新不改 `updatedAt`、`413` 超限与只读旧节点防篡改。
   - **前端单测**：覆盖 `workflowGraphAdapter` 四模板往返零哈希变化、自动布局不改 `inputs` 顺序、`workflowGraphOperations` 连线验证与边上插入、`useWorkflowEditor` 撤销栈与异步保存序号竞态。
   - **端到端回归（`test/workflows.e2e-spec.ts`）**：在真实 MongoDB 6.0 下串联“旧栏目免迁移读取 → 保存未连完画布草稿 → 拦截试跑与发布（`409`）→ 修复保存自动解锁 → 入队试跑后立刻改画布 → 断言试跑与晋升首期仍使用原快照定义”。
3. **发布与打包检查**：执行[自动化验证与发布检查](#自动化验证与发布检查)全套命令及 `pnpm --filter @ttkit/admin-web run build`、`pnpm run pack:check`，确认工作流路由按需分包生效且 CLI npm 包体积与文件白名单不受影响。

## 实施进度与问题记录

| 阶段 | 状态 | 提交 | 实施中发现并修正的问题 |
| --- | --- | --- | --- |
| 阶段 1 定义与投影 | 已完成 | `2362781` | ① 纯热榜摘要/分组计数无需调用 `ai.extract`，放宽 `rows.select` 接受 `rows \| evidence` 且 `output.rows` 可直连 `evidence` 节点实现零 AI 直投；② 精确锁定 `pnpm-lock.yaml` 中已有的 `ajv@8.20.0` 与 `ajv-formats@3.0.1`，锁文件仅增 6 行未拉动无关依赖；③ 纯类型拆分至 `src/workflows/workflow.types.ts` 由 `src/admin/contracts.ts` 重导出，经 `admin-web` 构建验证零运行时依赖泄漏 |
| 阶段 2 版本、发行与存储 | 已完成 | `5d730a5` | ① Mongoose 7 对可空枚举字段（`deliveryMode`、`outcome`、`coverage`）需在 `enum` 显式包含 `null`，否则写 `null` 触发校验失败（已在真库 MongoDB 6.0.5 测试中捕获并修复）；② 已确认更正唯一索引的 `partialFilterExpression` 采用 `{ correctionConfirmedAt: { $type: 'date' } }` 规避 MongoDB 不支持 `$ne: null` 的限制；③ 六个集合均设 `autoCreate: false` / `autoIndex: false`，避免功能关闭时建库建索引 |
| 阶段 3 搜索与执行 | 已完成 | `a4d4cc2` | ① 仓库 `CacheService` 读写封装为 `CacheData<T>`（`{ data, updateTime }`），搜索连接器缓存已按该结构适配并保证故障不写空缓存；② 基于 `node:https` 零新增依赖完成 DNS Pinning + TLS SNI + 全量私网/保留/映射 IPv6/NAT64 拦截；③ `HotItemRepository` 首次发现索引改由工作流启用时按需建索引，不拖累未启用部署大表 |
| 阶段 4 调度与恢复 | 已完成 | `cc34043` | ① `AdminTasksService` 以 `@Optional()` 尾参注入 `WorkflowDispatchScheduler`，保持既有 6 参单测与关闭态门控零破坏；② 停机超 24 小时补跑截断在 `resolveSlotWithDowntimeCap` 落地并经 MongoDB 6.0.5 验证；③ 同步修正 `admin-tasks.service.spec.ts` 对新增 `workflow-dispatch` 任务键的类型收窄 |
| 阶段 5 管理后台、阅读页与读取 API | 已完成 | 本阶段提交 | ① `AppController.getHello()` 需保持同步，改为 `FeedsPublicService.hasPublicReaderFeedsSync()`（30s 缓存 + 500ms 超时降级）控制首页 `/feeds` 入口而不阻塞既有单测与渲染；② 联调与 E2E 中及时修正前端表单与模态框对 `node.params`（`sourcePolicy`/`providers`）、`CompileDraftResult` 及运行终态（`state='success'` / `outcome='edition'` / `validItemCount===0`）的契约偏差；③ `FeedNoStoreInterceptor` 前置设置 `Cache-Control: no-store` 覆盖 200/204/404，`installPathScopedCors` 仅为 `/api/feeds/*` 暴露 5 个 `X-Feed-*` 头，保持 `/api/admin/*` 严格同源；④ 体验与闭环升级：新增零白名单开箱可跑的 `hot-ai-brief`（热榜 AI 精选简报）内置模板、支持同契约试跑结果免配额晋升正式首期（`fromPreviewId`）、补齐 `resumeSnapshotId` 跳过采集恢复执行与回放 `diff` 对比、暴露证据摘录（`evidenceMap`）与节点漏斗诊断（`diagnostics`），并新增无需官网白名单的 `search-discovery`（搜索线索追踪）模板（`web.search` → 去重 → AI 提炼 → 排序，链接与时间来自搜索结果与收录时刻，不做官网原文抓取与发布时间核验），将后台升级为双栏编排试跑工作台与一站式上线向导 |
| 阶段 6 试点上线 | 未开始 | — | 阶段 1–5 研发与自动化测试闭环已就绪，待隔离环境与试点栏目上线演练 |
| 画布改造 T1 | 已完成 | `b8101c6` | ① `workflow_previews` 增加 `specSnapshotVersion / specSnapshot / windowStart / asOf / usedModel`，打通 `triggerPreview`（幂等优先）→ `WorkflowRunnerService` → `buildPreviewDto` → `fromPreviewId` 晋升全链路固化定义与窗口，并安全降级无快照旧预览；② 编译器补充 `dag_multiple_ai_extract` 与可选 `nodeId / edgeId` 画布定位；③ 执行器增加采集出口统一归一化，消除跳过 `evidence.select` 时的 `ref` 碰撞、时间窗漏过滤与 `limits.maxEvidence` 越界 |
| 画布改造 T2 | 已完成 | `b8101c6` | ① 扩充 `WorkflowEditorDraft / WorkflowEditorLayout / graphLimits / node category & defaultParams` 纯类型与能力目录；② 新增 `editor-draft.ts` 结构与容量校验器（64 KiB 草稿 / 16 KiB 布局 / 32 KiB Schema 413 限制、原型污染拦截与库内旧节点原样只读透传）；③ `WorkflowRepository` 落地无迁移兼容 `0/null` 的 `$and` 条件更新、`timestamps: false` 独立布局写入与 `editorDraft` 拦截；④ 落地 `editor-draft`、`editor-layout`、`editor-draft/reset`、`validate` 管理接口及 `compile` 协同，并补齐前端 API 客户端封装 |
| 画布改造 T3 | 已完成 | `b02fcc7` | ① 在 `apps/admin-web` 引入 `@xyflow/react@13.0.3` 与 `@dagrejs/dagre@3.1.4`，锁文件零侵扰根依赖（`cron@4.4.0` 与 `@nestjs-modules/ioredis@2.0.2` 保持不变）；② 实现无损双向图适配器 `workflowGraphAdapter.ts` 与 `@dagrejs/dagre` 自动补位排版（四套内置模板及分组计数变体往返零 `draftHash` 漂移，绝不重排 `nodes`/`inputs`）；③ 实现 `workflowGraphOperations.ts` 稳定 ID、Kahn 环检测、端口/容量校验、`A→N→B` 原位插入与删除影响分析；④ 实现 `workflowEditorState.ts` 与 `useWorkflowEditor.ts`（业务/布局双脏标记、`WorkflowSaveQueue` 单飞保存序号防回滚、防抖 `WorkflowValidateScheduler`、撤销/重做合并与路由离开拦截），并在 `apps/admin-web/test` 补齐确定性单测 |
| 画布改造 T4 | 已完成 | `caae77b` | ① 实现 `WorkflowCanvas`（按路由懒加载拆分独立 chunk）、`WorkflowNodePalette`（可折叠分类节点库 + 拖拽/点击双入口 + 16 节点/单 AI 上限禁用说明）、`WorkflowBusinessNodeCard` / `WorkflowOutputNodeCard`（图标/中文名/摘要/图标+文字状态/只读旧节点锁标/键盘快捷按钮）、`WorkflowEdge`（悬停与聚焦“+”插入及断开）与 `WorkflowNodePicker`（端口拖空白/追加/边插入统一过滤与键盘导航）；② 补齐 `WorkflowCanvasListAssist` 列表辅助视图与窄屏抽屉降级，画布内部平移防整页横向滚动，快捷键在表单控件聚焦时自动退让；③ 实现 `WorkflowCanvasToolbar` 统一状态与编辑操作入口并补充 T4 纯辅助单测 |
| 画布改造 T5 | 已完成 | `dcd869b` | ① 实现纯前端上游字段解析与即时校验器 `workflowFieldResolver.ts`（支持 `row.*` / `evidence.*` 推导、类型校验、失效引用捕获与标准列表输出绑定同步）；② 实现 `WorkflowFieldPicker`、`WorkflowNodeInspector`（覆盖 7 类节点专用表单、`evidence.select` 来源优先级排序、未知旧节点只读保护与显示名编辑）、`WorkflowOutputInspector`（交付方式、字段映射表、阅读卡片映射与高级 JSON 折叠视图）与 `WorkflowSettingsDrawer`（窗口/覆盖策略/预算 + `TaskSchedulePicker`/IANA 时区/触发槽位预览）；③ 实现 `WorkflowValidationPanel`（即时+服务端去重问题与一键定位节点）、`WorkflowPreviewPanel`（绑定 `draftHash` 区分业务过期与布局拖动、`WorkflowReaderPreview` 联动与 AI 辅助单事务应用）及 `WorkflowDebugDock`，并补齐 T5 单测 |
| 画布改造 T6 | 已完成 | 本阶段提交 | ① 抽出零 `@xyflow/react` 依赖的 `WorkflowKindIcon.tsx`，保证 Vite 构建将 `WorkflowCanvas` 与 `@xyflow/react` 拆分为独立异步 chunk；② 将 `WorkflowCreateView` 与 `WorkflowDetailEditorView` 全面接入 `useWorkflowEditor` + `LazyWorkflowCanvasWorkspace` + 属性面板 + 调试底座 + `WorkflowSettingsDrawer`，保留可折叠 `WorkflowSpecEditor` 辅助视图并打通试跑晋升与正式出刊前置提示；③ 在 `test/workflows.e2e-spec.ts` 补齐存量旧文档免迁移打开、半成品保存与 `409` 拦截、独立布局更新不改 `updatedAt`、修复解锁及排队改画布不漂移试跑/晋升快照的端到端回归用例 |
| 发版前 P0 修复 | 已完成 | 本次提交 | ① **热榜窗口采样空刊**：`hot.list` 在 `sampling=window` 时把 `observedAt` 归一为运行窗口截止 `asOf`（`windowAsOf`），执行晚于 `asOf` 不再丢弃全部条目，旗舰模板 `hot-ai-brief` / `hot-list-digest` 恢复出刊；② **官网抓取 100% 失败**：`ssrf-http-client` 的 DNS Pinning `lookup` 适配 Node 20+ `autoSelectFamily` 的 `{ all: true }` 回调契约（返回地址数组），修复 `ERR_INVALID_IP_ADDRESS`，`official.read` 恢复真实抓取；③ **管理端排期保存必 409**：`admin-web` 统一用 `editRevision` 构造 `PATCH /:id/schedule` 的 `baseRevision`（新增 `workflowSchedule.ts` 纯函数与测试），不再误用 `scheduleRevision`；④ **上一档档期扫描截断**：`findPreviousScheduledSlot` 改为按计划频率估算最大间隔后定位**真实上一档**并在几步内完成（hourly/monthly 不再返回 4–5 小时前或 `maxHours` 下界），`maxHours` 仅用于窗口夹紧与截断标记，公开 `/status` 的 `expectedFor` 与耗时（约 200–360ms → 毫秒级）同时修复；⑤ **契约类型交叉校验**：新增 `contract-consistency.ts`，编译期校验 shape ↔ JSON Schema ↔ `ai.extract` 字段类型、`evidence.publishedAt` 可空绑定（按 `requirePublishedAt` 判定）、必填字段生产与 readerView 字段类型/通配符路径，拒绝“编译通过但运行必然失败”的同主版修订。对应回归测试：`contract-consistency.spec.ts`、`ssrf-http-client.spec.ts`、`hot-history.connector.spec.ts`、`workflow-schedule-update.spec.ts` 及窗口/阅读状态/`hot.list` 执行器用例 |
