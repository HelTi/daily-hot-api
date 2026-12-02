# 自定义简报工作流技术架构

**设计提案 · 2026-12-02 · 面向后端、管理后台和数据接口使用方**

> [!NOTE]
> **提案状态 · 尚未实现（2026-12-02）**
> 本文所述 `WorkflowsModule`、`/feeds`、`/api/feeds/...` 与 `/api/admin/workflows/...` 均为规划设计，不代表当前仓库已上线接口。产品分档与基线决策见[产品与体验评审](./brief-workflow-product)，分阶段落地见[实施文档](./brief-workflow-implementation)。

管理员用任务描述（或模板中文表单）和可选的 JSON 样例定义简报，核对采集步骤和阅读样例，保存执行版本，再选择正式首期上线。读者通过栏目页阅读与查证，接入方用带版本的地址读取数据及更新状态。每次运行固定版本和窗口，新增栏目复用已登记的采集与计算能力。[产品与体验评审](./brief-workflow-product) · [实施文档](./brief-workflow-implementation)

## 首版交付场景

- **官方公告**。管理员输入“每个工作日上海时间 08:30，找过去 24 小时发布的 AI 开发工具更新，同一产品只留最新公告，最多五条，查完没有更新就返回空列表”。工作流主动搜索已登记的官网，返回含 `updates` 数组的对象。
- **热榜摘要**。管理员选择热榜和历史库，按来源收集候选，要求每条只返回标题和链接。该工作流可以直接返回数组，也可以配置按来源分组及计数。两个栏目共用执行器、后台页面和数据接口控制器。

管理员可以回放同一批证据来比较提示词。首版沿用 NestJS 进程、MongoDB 6.0 和现有 React 后台。Redis 命中可以减少搜索开销，正式执行权、发布状态和结果均以 MongoDB 为准。

## 现有系统的接入点

| 当前实现 | 工作流如何使用 |
| --- | --- |
| `src/daily-brief/daily-brief.service.ts` 和 `src/news-brief/news-brief.service.ts` 都从热榜或历史候选开始，再搜索补充材料 | 新增独立的网页搜索入口。两个既有模块继续服务各自的调用方，可用其中存下的 `rawInputItems` 和 `searchEvidence` 建回放样本 |
| `FetchHotDataTask.execute(source)` 检查来源配置并刷新。`HotItemRepository.getDataByTimeRange` 按 `timestamp` 查询并支持 `limit`，首次入库另存 `createdAt` | 热榜节点沿用来源启停、并发和历史写入规则。按首次发现时间筛选的工作流新增 `createdAt` 范围查询，把窗口及每来源上限下推到 MongoDB |
| `TavilySearchClient` 和 `DeepseekSearchClient` 已导出。`NewsBriefSearchService.search` 最终可能用同一个空数组表示零命中和供应商失败 | 工作流调用底层客户端，逐次记录成功、失败和命中数。`BriefSearchResult` 只有标题、URL、摘要和评分，公告发布时间由官方原文节点补齐 |
| `NewsBriefAiClient` 用候选编号回填来源。两个简报客户端的 `response_format` 使用 `json_object` | 采用证据编号，让服务端绑定链接和时间。列名、类型和最终 JSON 由每个已发布版本自己的契约校验 |
| `TaskSchedulesService` 管理固定任务，`TaskRunsService` 统一记录执行。X 同步任务已经按到期时间扫描对象 | 只新增一个系统调度任务。工作流自己的时间计划作为数据保存。复用任务中心的时间选择器、认证、审计和运行记录入口 |

## 开源参考与架构选型

工作流需求横跨「AI 编排引擎」「持久执行调度」和「多源资讯核验」三类问题。首版不直接引入外部重型编排平台（如独立部署 Dify / Temporal / n8n），而是将经过开源社区验证的模式收口进现有 NestJS + MongoDB 6.0 + Redis 单体进程中：

| 参考项目 | 解决的同类问题 | 本文借鉴的机制 | 首版有意舍弃的复杂度 |
| --- | --- | --- | --- |
| **Activepieces** (`activepieces/activepieces`) | 节点连接器生态、前端动态表单、草稿与发布版本隔离 | 服务端注册强类型节点能力清单与参数描述符（`paramsSchema`），管理端据此渲染中文表单；`editRevision` 草稿与不可变 `releaseId` 发布版本分离 | 独立沙箱代码执行器、第三方插件市场动态打包 |
| **Dify** (`langgenius/dify`) | LLM 工作流编排、调试预览、提示词与模型解耦 | 编排草稿试跑与对外应用隔离；单步输入输出追踪；模型结构化提取与契约校验闭环 | 首屏重型连线画布（管理后台优先模板表单，DAG 按需折叠检视） |
| **Mastra** (`mastra-ai/mastra`) 与 **n8n** | TypeScript 步级契约、执行历史抓取与节点重跑 | 用 Zod 强约束节点端口与中间行类型（`EvidenceSet` / `RowSet`）；保存执行期证据快照用于私有回放（Replay）与新旧结果对比 | 通用 Turing-complete 控制流（循环/任意脚本节点），首版保持有向无环图 |
| **Temporal / Trigger.dev / BullMQ** | 定时触发、多实例互斥、进程崩溃续跑与预算控制 | 借鉴检查点与持久化租约思想，但基于仓库已有 MongoDB 6.0 落地 `pendingSlot` 二阶段预留 + `leaseToken` 租约心跳，不强依赖 Redis 持久化或新增编排服务器 | 通用事件溯源（Event Sourcing）重放、长周期人工挂起等待 |
| **changedetection.io** / **RSSHub** | 官网变更监控、正文抽取、规范 URL 去重 | `<link rel="canonical">` 与查询参数清洗归一化；`cheerio` 正文去噪与发布时间识别；内容摘要去重 | 无头浏览器（Playwright）渲染重型 SPA（首版官网节点仅走受限静态 HTTP） |
| **TrendRadar** / **Karakeep** / **Folo** | 定时资讯简报、快照防失效、原文引用防幻觉 | 原始证据快照与对外成刊正文分离存储（快照 30 天过期不影响已发期次）；服务端按证据编号 `ref` 强制回填 `sourceUrl` 与 `publishedAt` | 全文长期网页归档库、向量检索知识库（RAG） |

## 组件与调用方向

```text
管理后台 ─→ 草稿编辑 / 提示词编译 ─→ 校验与试跑 ─→ 发布版本
                                                  │
定时扫描或手动执行 ─→ 持久化本次任务 ←───────────────┘
                         │
                         ▼
                 加载版本和数据窗口
                         │
            搜索 / 官方原文 / 热榜 / 历史库
                         │
                      证据快照 ────────→ 用新草稿回放
                         │
              字段提取、分组、投影与校验
                         │
                   提交正式结果 ─→ 对外期次 ─→ 阅读页 / 数据与状态 API
```

拟新增 `WorkflowsModule`，负责定义、连接器、执行器和调度。`AdminModule` 导入其应用服务，公开读取控制器只依赖结果查询。`DatabaseModule` 按项目惯例注册并导出仓储。`RuntimeSettingsModule`、`TaskSchedulesModule` 和 `TaskRunsModule` 保持基础模块的依赖方向。后台通过 `src/admin/contracts.ts` 共享纯类型。接口客户端、数据库模型和验证器只在服务端加载。

## 草稿、发布和契约版本

`workflowId` 是内部稳定标识，`slug` 是创建时确定的路径名（格式 `^[a-z0-9][a-z0-9-]{1,47}$`，禁止系统保留词如 `new`、`api`、`admin`、`feeds`、`latest`、`status`、`schema`、`method`、`issues`、`health`、`ready`，创建后不可修改）。新建或复制的栏目私有、计划暂停。从未上线公开过的私有草稿允许物理删除并释放 `slug`；一旦曾公开上线，仅允许下架或归档，其 `slug` 永久保留不可复用。模板带固定示例行和阅读映射，可免费预览排版。实时试跑和快照回放有独立的输入标识。编辑器先展示字段含义和出处，展开后可改类型、可空性及绑定。再次编译时按字段展示差异，由管理员选择应用。试跑摘要与当前 `draftHash` 不同便标注“对应上一版草稿”。

| 标识 | 解决的问题 |
| --- | --- |
| `editRevision` 与 `draftHash` | 编辑、计划、可见性和发布以 `baseRevision` 比较并写入。试跑记录所用草稿的摘要。另一位管理员先保存时返回 `409` 和当前版本 |
| `releaseId` 与 `releaseNo` | 保存执行版本产生不可变定义，包含节点版本、已选来源及权限范围、字段绑定、阅读映射、预算和模型选择策略。`latestReleaseId` 指向已保存版本链头，`activeReleaseId` 指向日常执行使用的版本 |
| `contractMajor`、`schemaHash` 和 `semanticsHash` | 固定输出结构及机器字段的业务含义。增删字段、修改约束、金额单位、时间含义或声明的聚合粒度都需新主版本。编辑器对这些声明逐项比较，普通说明、提示词和搜索排序可在同一主版本修订 |

保存执行版本先写带 `parentReleaseId` 的不可变文档，再用 `editRevision` 和旧链头有条件地提交新链头。私有栏目的版本和已公开栏目的同主版修订可同时启用。对外栏目跨主版本时，新版本进入“待切换”，现有计划继续使用旧 `activeReleaseId`。管理员可指定待切换版本私下生成正式样刊。选定成功样刊上线时，以一次条件写入切换执行版本、对外主版本及相应计划，并冻结旧主版本的更新。回滚定义产生递增修订，跨主版本回滚同样先验证样刊。单期错稿由撤回操作处理。

每个曾发行的主版本固定一组结构与含义摘要。复用该版本号时同时核对两项摘要，重新启用要开新的发行批次。对已上线栏目的同主版修订，保存执行版本前明确提示将影响下一期，并可先私下试跑。普通保存草稿只改变编辑内容。

**首次公开和历史隔离。** 对外状态保存当前公开周期、已开放主版本及其发行批次。上线请求明确指定 `releaseId,issueId,deliveryMode`，服务端核对成功样刊属于本栏目、目标版本且可发行。新批次记下该首期及开始时刻。所选首期的 `issuedAt` 取本次对外发行时间，`asOf` 仍取原数据截止时间。从此只有选中的首期，以及在该公开批次受理并成功出刊的正式运行能对外读取。私有样刊、试跑和在切换前被预留的任务保留原来身份。关闭批次时固定截止时刻，此后完成的旧任务供后台查看。跨主版切换沿用同一公开周期，旧版已发行期次继续可读。

下架使整个公开周期失效。重新上线开启新周期，由管理员再选首期。撤回只设置该期的 `withdrawnAt`、内部原因及操作者，撤回状态优先于任何批次引用。归档在同一写入中设为私有、关闭计划并停止受理新执行，已受理任务可收尾。恢复后处于私有、暂停状态。

## 工作流定义与编译

提示词编译器只能从节点目录选择节点。输入包括管理员描述、可用节点及字段说明、允许的来源和预算。输出是可编辑的有向无环图、字段投影和 Schema，执行计划的时间建议单独返回。编译完成仅产生草稿建议。发布时由服务端重新检查节点 ID 唯一、依赖可达且无环、输入输出类型匹配、所有字段有绑定、连接器已配置、资源开销有界。

| 节点 | 输入 → 输出 | 运行语义 |
| --- | --- | --- |
| `web.search` | 查询词 → 候选证据 | 可以直接从任务主题起步。按配置尝试供应商。可声明 `followUp`，仅在首轮未发现允许的官网时按主题和官网域名补搜一轮，生成查询词和搜索分别计入模型及搜索预算 |
| `official.read` | 候选证据 → 带元数据的证据 | 只读取被所选官网策略覆盖的文档，提取正文摘录、规范链接和可验证的发布时间 |
| `hot.list`、`history.read` | 来源、窗口 → 候选证据 | 分别刷新热榜、查询历史。按来源保留成功、禁用或失败状态，同次执行合并重复读取 |
| `evidence.select` | 一份或多份证据 → 证据集 | 归一化链接、去重、按声明的时间字段过滤，限制交给模型的数量。来源或发布时间规则可解释 |
| `ai.extract` | 证据集 → 带引用的行 | 只生成声明的字段、主证据编号及引用。校验中间行结构，并验证引用属于本次证据集 |
| `rows.select` | 行 → 行 | 按固定字段排序、归并、截断。例如同一产品按公告发布时间取最新，时间相同按规范链接排序 |

指标型输出所需的 `posts.read` 与 `metric.compute` 不在首版节点目录内，见「指标型输出扩展（待决策）」。

以下是官方公告示例的完整执行定义。`tool-official` 代表运维登记的官网集合。执行计划单独保存为每周一至五 08:30、`Asia/Shanghai`。节点间的边由 `inputs` 声明。

```json
{
  "formatVersion": 1,
  "window": { "hours": 24, "basis": "publishedAt" },
  "coverage": {
    "requiredInputs": ["search", "official"],
    "onEmpty": "publish",
    "onIncomplete": "publish_verified"
  },
  "limits": { "searchCalls": 4, "articleReads": 8, "modelCalls": 2, "deadlineMs": 180000 },
  "nodes": [
    { "id": "search", "kind": "web.search", "inputs": [], "params": {
      "queries": ["AI 开发工具 官方 发布 更新"], "providers": ["tavily", "deepseek"]
    } },
    { "id": "official", "kind": "official.read", "inputs": ["search"], "params": {
      "sourcePolicy": "tool-official", "requirePublishedAt": true, "maxCandidates": 8
    } },
    { "id": "selected", "kind": "evidence.select", "inputs": ["official"], "params": {
      "dedupeBy": "canonicalUrl", "maxItems": 20
    } },
    { "id": "rows", "kind": "ai.extract", "inputs": ["selected"], "params": {
      "fields": { "product": "string", "change": "string" },
      "instruction": "提取产品名称并用一句中文说明本次更新。"
    } },
    { "id": "final", "kind": "rows.select", "inputs": ["rows"], "params": {
      "orderBy": "evidence.publishedAt", "descending": true, "distinctBy": "row.product", "take": 5
    } }
  ],
  "output": {
    "rows": "final",
    "readerView": {
      "layout": "list", "items": "/updates", "title": "product",
      "summary": "change", "publishedAt": "publishedAt", "sourceUrl": "sourceUrl"
    },
    "shape": { "object": { "updates": { "each": { "object": {
      "product": { "field": "row.product" },
      "change": { "field": "row.change" },
      "publishedAt": { "field": "evidence.publishedAt" },
      "sourceUrl": { "field": "evidence.canonicalUrl" }
    } } } } },
    "schema": {
      "type": "object", "additionalProperties": false, "required": ["updates"],
      "properties": { "updates": {
        "type": "array", "maxItems": 5, "items": {
          "type": "object", "additionalProperties": false,
          "required": ["product", "change", "publishedAt", "sourceUrl"],
          "properties": {
            "product": { "type": "string", "minLength": 1 },
            "change": { "type": "string", "minLength": 1, "maxLength": 160 },
            "publishedAt": { "type": "string", "format": "date-time" },
            "sourceUrl": { "type": "string", "format": "uri" }
          }
        }
      } }
    }
  }
}
```

投影中的 `object` 构建具名属性，`each` 遍历当前行集，`field` 只能绑定已声明的行字段、证据元数据或分组键。`count` 对当前行集计数，`groupBy` 按指定标量建组后对组内行再做投影。按输入次序稳定分组，计数针对最终保留的行。根节点可直接是 `each`，因此 API 也能返回裸数组。字段路径由选择器生成，服务端按许可路径逐段解析。

公开契约采用 JSON Schema Draft-07 的受限子集，支持对象、数组、标量、可空类型、必填、枚举、长度、数量和数值边界。对象显式设置 `additionalProperties: false`。服务端用 Ajv 8 严格模式按 `schemaHash` 编译复用，显式注册 `uri` 和 `date-time` 格式，保留传入的原始类型。只开放本地确定的关键字和格式。模型的 JSON 模式用于生成中间行，最终以绑定后整份响应的校验结果为准。[JSON Schema Draft-07](https://json-schema.org/draft-07) · [Ajv 对 JSON Schema 的支持](https://ajv.js.org/json-schema.html) · [DeepSeek JSON Output](https://api-docs.deepseek.com/zh-cn/guides/json_mode/)

`readerView` 独立于公开 JSON 契约。`items` 是公开正文中条目数组的 JSON Pointer，空指针表示根数组，其他字段指向条目中公开的属性。分组列表另绑定分组数组、组名和组内条目。服务端检查标题可读、原文链接来自核验的来源绑定，按出刊版本的映射渲染卡片。聚合值或任意嵌套结构可选择 `api_only`。只有选择 `reader_and_api` 才需要有效阅读映射。读者页由已发行的公开字段渲染，证据 TTL 到期也能打开原文。

### 节点注册表与执行运行时

参考 Activepieces 的强类型节点清单与 Mastra 的步级契约思路，后端执行器不直接解释动态脚本，而是围绕注册表中的纯 TypeScript 节点定义运行：

```ts
export type WorkflowPortType = 'evidence' | 'rows';

export interface WorkflowNodeDefinition<TParams = unknown> {
  kind: string;
  version: number;
  label: string;
  inputPorts: WorkflowPortType[];   // 例如 ['evidence']，源节点为 []
  outputPort: WorkflowPortType;
  paramsSchema: z.ZodType<TParams>;
  // 供管理后台表单渲染的中文属性描述（分组、控件类型、单位、默认值）
  uiSchema: NodeParamDescriptor[];
  execute(ctx: NodeExecutionContext<TParams>, inputs: StepArtifact[]): Promise<StepArtifact>;
}
```

1. **拓扑编译与静态检验（Save / Publish 阶段）**：采用 Kahn 算法对 `nodes` 做拓扑排序，检查节点 ID 唯一性、环路、`inputs` 端口类型匹配（例如 `rows` 不能回流接入仅接受 `evidence` 的 `official.read` 或 `ai.extract`；为支持零 AI 调用的纯热榜摘要与按来源分组计数，`rows.select` 接受 `rows` 或 `evidence` 端口且 `output.rows` 可直接引用 `evidence.select` 等证据节点）、到 `output.rows` 的可达性，以及 `output.shape` 中所有 `field` 路径是否已被上游 `ai.extract` 或 `evidence` 元数据声明。若开启自然语言编译（`POST /compile`），大模型仅产出结构化草稿 JSON，必须原样通过同一静态编译器后才可保存。
2. **截止时间、运行时模型快照与并发信号透传**：执行开始前从 `RuntimeSettingsService` 捕获当次运行的模型配置快照（复用 `OPENAI_API_KEY`、`OPENAI_API_BASE_URL`、`AI_MODEL`、`AI_TIMEOUT_MS`、`TAVILY_*`、`DEEPSEEK_SEARCH_*`，不新增密钥环境变量），发出模型请求前复核 `OPENAI_API_BASE_URL` 同源约束并通过 `fetchOpenAi`（`redirect: 'error'`）发送；**OpenAI SDK 的 `maxRetries` 强制设为 `0`**，所有重试均经工作流预算账本预留后由执行器统一驱动，防止 SDK 静默绕过单次与日额度限制。每次任务抢占时生成绑定 `deadlineMs` 的根 `AbortController`，向 `TavilySearchClient`、`DeepseekSearchClient`（补可选 `options?: { signal?: AbortSignal; maxResults?: number }`）及模型请求传递 `AbortSignal.any([runSignal, AbortSignal.timeout(perCallMs)])`，避免某次超时拖垮整轮租约。
3. **证据回填与溯源索引构建**：执行 `ai.extract` 时，上游证据被编码为 `E1..En` 文本块注入提示词（显式隔离系统指令与外部摘录）。模型输出 `{ rows: [{ primaryRef, refs, fields }] }` 后，执行器在服务端校验每条 `ref` 均属于本次输入证据集，并由 `output.shape` 投影器同步生成 `provenance: Record<string, string[]>`（例如 `{"/updates/0/change": ["E3"], "/updates/0/sourceUrl": ["E3"]}`）。随后对序列化 JSON 执行一次 Ajv 8 Strict 校验；若失败且剩余 `modelCalls` 预算充足，则仅携带 Ajv 返回的 `instancePath` 与错误原因执行一次结构修复重试，仍失败则置 `output_invalid`。

## 证据、时间窗口与空结果

每条证据含 `ref`、来源标识、规范 URL、标题、受限长度摘录、`observedAt` 和可空的 `publishedAt`，并记录时间来自哪种元数据。`observedAt` 是系统实际看见材料的时间。历史记录的 `timestamp` 可能由首次入库时间回填，只能按已知语义使用。公告节点识别来源提供的原始发布时间，优先使用登记适配器的结构化元数据。来源缺少可信时间时标记为无法核验。官网先按允许的来源、搜索排名和规范链接去重选出最多 `maxCandidates` 条，再检查该名单的覆盖。运行详情展示候选总数、截断数和实际检查数。

固定窗口为 `(asOf − lookback, asOf]`。定时任务以计划时刻为 `asOf`，立即出刊以受理时刻为准。另一种可选定义 `{"mode":"previous_slot","initialHours":24,"maxHours":96,"basis":"publishedAt"}` 取同一有效计划中严格早于 `asOf` 的上一档为左界。首档、换计划后的首档或无可用计划时使用 `initialHours`。最大回看长度受 `maxHours` 限制，若被截短则记录覆盖缺口。计划预览用同一算法展示未来三档。周一至周五按星期匹配，界面明确显示所用时区。错过的计划与实际执行区分记录。晚到的搜索也保留真实采集时间。要求“截至 08:30 已观察到”的栏目用 `history.read` 按首次入库的 `createdAt` 查历史。缺少可靠时间的旧记录计入质量统计。

要求“当次榜单加上近 24 小时历史”的栏目可显式开启 `hot.list` 的 `sampling=live`。历史分支使用上述窗口，实时分支以实际抓取时刻采样。输出按规范链接去重，同时记录 `observedThrough`。编辑器在采用实时采样时显示这项差异，补跑期间也能看见真实的采样时间。

| 情况 | 官方公告示例的处理 |
| --- | --- |
| 计划中的查询和核验已完成，范围内没有匹配 | `onEmpty=publish` 发行 `{"updates":[]}`。上游搜索成功零命中时，下游原文节点以“没有待核验条目”完成。`onEmpty=retain_previous` 则记 `success/outcome=no_change`，保存查完的档期，继续展示上期并显示“已检查，无新增” |
| 搜索供应商互为备选 | 分别记录成功空、成功有数据、超时或不可用。任一备选成功即可满足该搜索输入。若要求两个独立来源都覆盖，应配置两个必查输入 |
| 任一必查逻辑输入整体不可用，或覆盖有缺口且没有合格条目 | `coverage_incomplete`，保留上一期。未核实的空结果不能成为零命中简报 |
| 各必查输入可用，有合格条目，但部分入选候选缺日期、可选来源失败或预算提前截断应检查的范围 | `onIncomplete=publish_verified` 时只发已核实条目，记 `coverage=partial` 并给出公开的概括性原因。`retain_previous` 时整期回退。“官方公告”模板默认发布已核实条目，“热榜摘要”模板默认要求选定来源查全。管理员可按栏目承诺选择。正常执行约定的 Top N 输出上限属于展示规则 |
| 存在有效材料，但模型给出空白、无效引用或结构错误 | 仅对可修复的提取错误携带字段路径重试一次。修复仍失败记为 `output_invalid`。模型丢失全部输入行不能触发“正常零命中” |

模型使用本次材料的编号引用事实。提取器检查每个主引用及字段引用，在服务端绑定 URL、时间，并保留“输出 JSON Pointer → 证据编号”的索引。管理员点击一条摘要能看到原文摘录，机器校验负责证明引用存在、字段和时间规则成立。摘要是否准确表达原意可通过样本回放和人工抽查检验。

## 存储模型与发布一致性

| 集合 | 权威数据与保留方式 | 关键索引 |
| --- | --- | --- |
| `workflows` | 身份、用途及维护说明、草稿、编辑修订、版本链头和执行版本、计划、`nextRunAt`、`pendingSlot` 与每日限额上限配置。公开周期记录当前主版本、发行批次、首期及开闭时刻。归档状态独立于草稿（不含高频递增的当日用量回执，避免写放大与跨日翻转竞态） | 唯一 `slug`，到期扫描 `(scheduleEnabled, nextRunAt)`，待投递项索引和公开目录检索 |
| `workflow_versions` | 不可变定义、阅读映射、来源和节点依赖、`schemaHash`、`semanticsHash`、操作者及父版本。历史结果按自己的 `releaseId` 解读 | `_id=releaseId`，`(workflowId, parentReleaseId)`，按依赖定位使用方 |
| `workflow_results` | 正式运行的窗口、租约、受理时的发行批次、覆盖摘要、有效条目数、`payload` 和撤回记录。稳定 `issueId` 可使用本条 ID。成功结果持久保留，公开读取还须满足发行与可见条件 | 唯一 `(workflowId, occurrenceKey)`，部分唯一 `workflowId` 仅限 `state=running`，出队 `(state, availableAt)`，公开查询按栏目、主版本、批次、状态和 `asOf,_id` 倒序建立索引 |
| `workflow_evidence` | 有界证据快照、来源执行情况和回放所需摘录。按运行及采集尝试独立存储，正式结果引用接受的快照 | `_id=snapshotId`，`workflowId`，`expiresAt` 的 TTL，建议 30 天 |
| `workflow_previews` | 私有试跑或回放任务的草稿快照、状态、结果和差异。与正式运行物理隔离，建议七天后过期 | `(workflowId, requestKey)` 唯一，`expiresAt` 的 TTL |
| `workflow_quota_usage` | 按栏目与 UTC 自然日分桶的每日调用账本（`searchUsed`、`articleReadUsed`、`modelUsed` 与有界幂等回执列表 `receipts`），天然隔离跨日翻转并避免污染 `workflows` 主文档 | 唯一 `(workflowId, dateUtc)`，`expiresAt` 的 TTL，建议 14 天 |
| 现有 `task_runs` | 系统扫描（`workflow-dispatch`）照常走 `startRun/finishRun`。单栏目工作流终态以 `taskKey = workflow/<id>`、`_id = runId` 直接写终态（**严禁写 `running` 状态**，不触发 `taskKey + running` 唯一锁），`trigger` 沿用现有 `cron \| manual` 枚举，细分类型（`scheduled/manual/candidate/retry/correction`）与 `attemptSeq`、`workflowName` 记在 `summary` 中 | 沿用 `startedAt` 的 30 天 TTL。补写条件校验 `summary.attemptSeq < 当前 attemptSeq`（捕获 `11000` 当作幂等 no-op），重试原期取本轮尝试的 `startedAt` 防止被 TTL 立即清理 |

正式结果的 `state` 和 `payload` 由同一条有条件的写入一起生效。这样读者不会看到一半的结果，单机 MongoDB 也能承载。持久化成功后再写诊断日志。待补写标记随终态一起提交，后台按 `runId,attemptSeq` 幂等补齐 `task_runs`。原始材料默认只供管理端访问。快照到期后仍可读取已发行的输出及其数据截止时间。[MongoDB 单文档原子写入](https://www.mongodb.com/docs/manual/core/write-operations-atomicity/)

## 调度、执行和进程恢复

系统键 `workflow-dispatch` 通过 `TaskSchedulesService` 登记，建议每分钟扫描一次。每个栏目的计划独立保存在 `workflows`。使用现有 `compileSchedulePlan` 和 `computeNextRunAt(expression, timezone, from)`，工作流显式保存 IANA 时区，库存时刻统一为 UTC。为防止高频计划打爆外呼额度，工作流仅开放 `daily`、`weekly`、`monthly` 与 `hours`（间隔 ≥ 1 小时）频率，**禁用 `minutes` 分钟级计划**。预览和实际调度执行相同的时区与窗口计算。全服务停机后，默认只补最近 24 小时内最后一个到期时刻，记录略过的区间。启用新计划从保存后的首个未来时刻开始。

1. **预留时刻。** 扫描器以启用状态、当前计划修订、`nextRunAt`、执行版本、当前发行批次和空的 `pendingSlot` 为写入条件，将 `scheduledFor`、实际窗口、`releaseId`、`contractMajor`、发行批次及下一时刻写入预留。私有任务的发行批次为空。先恢复已有预留，再扫描新的到期项。
2. **投递后推进。** 对 `workflow_results` 执行 `$setOnInsert`，定时去重键为 `cron/<UTC计划时刻>`。确认该任务已持久化后清除预留并推进游标。如果管理员此时改了计划，只清除匹配的预留，沿用新计划算出的游标。预留已经成功便按其固定版本执行，包括随后暂停计划的情况。
3. **抢占执行。** 工作进程以条件更新取得 `queued` 或到期的 `retry_wait` 记录，设置 `running`、租约令牌、过期时间和尝试次数。每份工作流同时至多有一个正式执行，其他栏目可并行。建议租约 60 秒、心跳 15 秒。超时接管时更换令牌，所有续租、预算预留、检查点和终态提交都检验令牌及租约有效期。
4. **恢复或结束。** 短暂网络故障在剩余预算内退避重试。首次抢占时固定总截止时间，跨接管累计尝试和用量。已完成采集并提交快照指针时，可以从同一材料恢复。供应商收到请求后进程崩溃可能产生重复计费，计费预留和调用上限覆盖这种情况。命中过期令牌的写入放弃，正式结果最多提交一次。
5. **手动与预览。** “立即出刊”以 `manual/<Idempotency-Key>` 去重，固定受理时的执行版本。明确选定的待切换版本可在同一队列生成私有正式样刊。相同键和请求返回原 `runId`，不同请求复用键返回 `409`。预览写私有存储。暂停自动计划后仍可手动运行，归档后停止受理。
6. **重试原期。** 只允许对 `failed` 的正式运行操作，用原 `runId,releaseId,window,occurrenceKey` 和发行批次排队。管理员可先看窗口和新尝试的最大开销。以幂等键及上次尝试序号做条件更新，记录原因和尝试明细。新尝试有自己的执行截止时间和单次预算，计入当日总额。审计按递增尝试序号更新同一运行，旧的补写不能覆盖新的终态。成功和已撤回的期次只能通过新一期更正。
7. **按原材料发更正。** 对当前公开主版已撤回的一期，可提交 `correctsIssueId,snapshotId`。核对原期归属、当前公开周期、快照确属原期且有效、来源授权和采集配置兼容性，用当前生效的同主版定义及原窗口生成一份私有正式更正稿。管理员读过后按 `runId,payloadHash` 确认，服务端复核发行批次、记录 `issuedAt` 并原样发行，确认时模型调用为零。每个原期最多确认一份直接更正，可对更正期再次执行撤回流程。新 `issueId` 标记更正时间，原链接失效。快照过期或不再授权时显示原因，并提供“按当前窗口出新一期”。

正式运行的主路径为 `queued → running → success / failed`，可恢复故障走 `running → retry_wait → running`。成功出刊记 `outcome=edition`，完整核查后依策略保留上期记 `no_change`，后者仅用于更新“最后检查”，不能充当首期或 `latest` 正文。`latest` 在对应主版本所有符合当前公开周期、发行批次和撤回条件的 `edition` 中按 `asOf`、`_id` 倒序取值。冻结批次只接受关闭时已经成功的期次。较老窗口的补跑或更正不能挤掉更新一期。

### 租约抢占、心跳与每日额度原子账本

参考 Temporal/Trigger.dev 的持久执行语义并贴合仓库现有的单机 MongoDB 6.0 约束（不额外引入 Redis 队列持久化状态），工作进程采用以下并发安全机制：

1. **进程内工作池与优雅停机**：由 Nest `OnApplicationBootstrap` 启动轻量轮询循环（默认 5 秒唤醒，并在手动触发/入队后立即通知），通过进程内信号量限制并发（默认最多 2 个正式运行 + 1 个私有试跑）。在 `BeforeApplicationShutdown` 阶段停止拉取新任务，对在途任务触发短宽限（如 10 秒）收尾或通过 `AbortController` 主动释放并回退为可立即接管状态，避免滚动发版时必须空等 60 秒租约超时。
2. **两阶段互斥抢占与 `E11000` 冲突处理**：工作池先尝试接管过期租约——以 `{ state: 'running', leaseExpiresAt: { $lte: now } }` 条件原位 `findOneAndUpdate` 更换 `leaseToken = randomUUID()`、`leaseExpiresAt = now + 60_000` 并递增 `attemptSeq`（原位更新不触发唯一索引冲突）。随后再出队 `state: 'queued'` 或 `state: 'retry_wait' && availableAt <= now` 的候选记录，尝试原子转为 `state: 'running'`；若命中 `workflow_results` 的 `{ workflowId: 1 }` 部分唯一索引冲突（`E11000`），说明该栏目已有另一条运行中任务，**显式捕获并跳过该栏目继续扫描其他栏目**，严禁把 `E11000` 当作致命异常或依赖先读后写的非原子判断。
3. **心跳与失联栅栏（Fencing）**：工作进程每 15 秒以 `{ _id: runId, state: 'running', leaseToken }` 条件刷新 `leaseExpiresAt`；若更新返回 `null`（租约已被接管或任务被中止），立即触发本地 `AbortController.abort()` 中断下游 HTTP/模型请求，严禁继续写入检查点或终态。
4. **分桶式每日额度条件预留（`workflow_quota_usage`）**：每次外呼前先确保当天分桶 `{ workflowId, dateUtc }` 存在（幂等 `updateOne(..., { $setOnInsert: { searchUsed: 0, articleReadUsed: 0, modelUsed: 0, receipts: [], expiresAt } }, { upsert: true })`，并发首次创建撞 `11000` 自动忽略），再以 `{ workflowId, dateUtc, receipts: { $ne: receiptKey }, [usedField]: { $lt: dailyLimit } }` 条件执行 `$inc` 与 `$push`（`receiptKey = "${runId}:${attemptSeq}:${callSeq}"`）；若未命中则检查 `receiptKey` 是否已存在——已存在视为幂等重入直接放行，否则返回当日额度耗尽。仅在服务端确认请求根本未发出时按 `receiptKey` 幂等 `$inc: -1` 并 `$pull` 回退，网络超时等未知状态计入已耗额度。所有操作纯单文档原子更新，完全兼容 MongoDB 6.0 单机实例。

## 管理与读取接口

以下路径为拟新增契约。管理接口使用现有错误体 `{code,message,fieldErrors?,currentRevision?}`。写入、编译和试跑沿用 manage 模式、Origin、会话与 CSRF 校验。请求里传连接器别名，供应商密钥始终由服务端解析。

| 管理入口，公共前缀 `/api/admin/workflows` | 主要输入与结果 |
| --- | --- |
| `POST /`、`GET /`、`GET /{id}`、`DELETE /{id}` | 用模板或指定栏目的已保存版本创建私有、暂停的新栏目，返回 `201`。复制定义、阅读映射，要求确认新名称、`slug` 和可用来源。列表支持“需要处理（分阻塞/提醒两级）”和依赖筛选。详情给出对外期次、最近尝试、用途及维护说明。`DELETE /{id}` 仅允许删除**从未公开上线过的私有草稿**（需传 `baseRevision`）并释放 `slug`；已公开过的栏目返回 `409` 提示改用归档 |
| `GET /capabilities`、`POST /schedule-preview`、`PATCH /{id}/settings` | 能力目录注明来源可用性、正文与时间能力、计费单位、节点版本和依赖它的栏目。`POST /schedule-preview` 接收 `{ plan, timezone, window }`，用与调度器相同的计算器返回未来 3 个执行时刻、对应数据窗口及 7 天计划档数估算。设置按 `baseRevision` 更新用途、维护说明与每日调用限额 |
| `POST /{id}/compile`、`PATCH /{id}/draft` | 编译返回建议定义、计划建议、字段差异和问题。保存提交 `baseRevision` 与定义，返回新修订及 `draftHash` |
| `POST /{id}/previews`、`GET /{id}/previews/{previewId}` | 提交 `draftHash`、`inputMode=live\|replay`（回放附 `snapshotId`），按 `Idempotency-Key` 去重返回 `202` 和私有 `previewId`。通过 `GET /{id}/previews/{previewId}` 轮询私有结果（读 `workflow_previews`，与正式 `runs` 物理隔离，彻底杜绝预览 ID 混入正式撤回/重试/上线链路）。固定模板示例在编辑器本地展示 |
| `POST /{id}/publish`、`GET /{id}/versions`、`POST /{id}/rollback` | 保存执行版本提交 `baseRevision,draftHash,contractMajor`，返回 `releaseId,releaseNo,activation,editRevision`。`activation` 可为 `active` 或 `candidate`。回滚提交 `baseRevision,targetReleaseId`，沿用相同的启用规则 |
| `PATCH /{id}/visibility` | 首次上线或切换主版本传 `baseRevision,visible=true,releaseId,issueId,deliveryMode`，可一并送入确认过的计划。首期须为目标版本成功且未撤回的正式结果。错误的样刊返回字段提示，保留原有对外状态。`visible=false` 下架整个栏目 |
| `PATCH /{id}/schedule`、`PATCH /{id}/lifecycle` | 按修订单独保存启停、计划（禁用 `minutes` 频率）和 IANA 时区。归档及恢复使用独立生命周期操作，并记录操作者 |
| `POST /{id}/runs`、`GET /{id}/runs`、`GET /{id}/runs/{runId}` | 立即出刊使用 `Idempotency-Key`，返回 `202`。可显式指定待切换的 `releaseId` 生成私有正式样刊，或以 `correctsIssueId,snapshotId` 为已撤回期生成更正。列表可按模式、状态分页，详情展示窗口、步骤、证据、原因及用量（仅读 `workflow_results`） |
| `POST /{id}/runs/{runId}/retry`、`POST /{id}/runs/{runId}/withdraw` | 前者提交幂等键、`expectedAttempt`，重试失败的原期。后者对成功期次写入一次撤回标记、原因及操作者，同一请求重发返回原结果，撤回与重试均可审计 |
| `POST /{id}/runs/{runId}/confirm-correction` | 提交 `payloadHash` 及幂等键确认已审阅的更正稿。仅已确认且 `issuedAt` 落在有效批次内的更正可对外读取。通过按 `workflowId,correctsIssueId` 对已确认更正的部分唯一索引处理并发确认 |

## 读者页面和公开状态

服务首页在有公开阅读栏目时显示“简报栏目”。读取该入口失败时首页保留现有内容，模块关闭时跳过栏目查询。`GET /feeds` 只列出选择 `reader_and_api` 的当前公开栏目，卡片展示用途、计划和最近可读期次。`GET /feeds/{slug}` 展示当前主版最新一期和最近十个可读期次，顺序与 `latest` 相同。`GET /feeds/{slug}?issue={issueId}` 按该期自己的版本和映射渲染，分享链接即使换刊仍指向原期。公开周期内可读的旧版期次可通过固定链接打开。撤回期、错误归属、已下架及仅 API 栏目的阅读链接返回 `404`。摘要显示整理方式和原文入口。不可读固定链接仅提供通用的返回目录入口。

| 数据地址，前缀 `/api/feeds/{slug}/v{major}` | 供接入方使用的语义 |
| --- | --- |
| `GET /schema` | 返回该公开主版本约定的 JSON Schema。交付页同时给出字段含义、单位及来自已发行期次的样例 |
| `GET /latest` | `200` 正文严格等于契约定义的 JSON，包括合法空刊。主版本已公开且所有可读期次均已撤回时返回 `204`。尚未上线的栏目或主版本、私有及已下架的资源均返回 `404`，存储暂不可用返回 `503` |
| `GET /status` | 返回对外期次 `issueId,windowStart,asOf,issuedAt,observedThrough`，以及 `contentState,coverage,partialReasons,updateState,expectedFor,nextExpectedAt,timezone`。附已查来源的公开名称与脱敏的部分覆盖原因枚举（`missing_published_at \| optional_source_unavailable \| candidate_budget_truncated`）。“已检查，无新增”通过 `lastCheckedFor`（档期窗口截止时间）、`lastCheckedAt`（实际检查完成时间）与 `checkOutcome` 表达。冻结版可附已公开新版地址。暂无期次时，相应 ID、时间和覆盖度为 `null` |

状态从三项分别计算。`contentState=items|empty|none` 表示最新可读期次有内容、成功零命中或没有可读期次，按核实条目数判断，适用于聚合输出。`coverage=complete|partial` 描述所读期次的核验范围，部分覆盖时通过 `partialReasons` 给出概括性原因枚举。`updateState` 单独描述该主版本的更新，允许“上期部分覆盖，本期更新延迟”同时出现。`lastCheckedFor` 是最近一次成功完成约定检查的窗口截止时间，`lastCheckedAt` 是该次检查实际完成的 UTC 时间，附 `checkOutcome=edition|no_change`，尚无记录时三者为空。公开接口进入查询前对 `slug`（严格正则）、`major`（`1..99` 正整数）与 `issueId`（合法 ID 格式）做前置校验，非法参数直接返回 `404` 不穿透数据库，查询层显式投影白名单字段防止泄露内部撤回原因、调试错误或快照摘录。页面和接口共用同一查询服务，只使用当前公开周期相应批次的检查与发行记录。

| 更新状态 | 计算依据 |
| --- | --- |
| `frozen`、`paused` | 已冻结的旧主版优先显示 `frozen`。当前主版关闭自动计划显示 `paused`，已有期次可继续读取 |
| `current` | 已发行的窗口覆盖最近一个应执行时刻、该档在本批次按策略核完并保留上期，或启用计划后首档尚未到达。`expectedFor` 为最近应执行的时刻，`nextExpectedAt` 从有效计划按时区计算。周末没有计划就不会仅因相隔一天提示延迟 |
| `updating`、`delayed` | 到期且尚未完成此档交付，首版建议给十分钟宽限，宽限内显示正在更新。该档已确认失败则立即显示延迟，到达宽限终点仍未交付也显示延迟。补跑成功后重新计算。主动撤回后按剩余可读期次和同一计划重算 |

例如上海时间周三 12 月 2 日 08:41，系统仍只发行了周二 08:30 的完整一期。此时 `issueId` 和 `asOf` 均指向周二，`coverage=complete`，`expectedFor` 指向周三，`updateState=delayed`。读者页同时展示周二的标题和周三的延迟提示。暂停计划后不再承诺下次出刊时间。冻结版本可附新版地址。

`latest` 的 `200` 响应发送 `X-Feed-Issue`、`X-Feed-As-Of`、`X-Feed-Release` 和 `X-Feed-Coverage`。含实时采样时另发 `X-Feed-Observed-Through`。浏览器跨域读取这些元数据需要在公开 feed 路径明确配置 `Access-Control-Expose-Headers`。客户端将 `X-Feed-Issue` 和 `status.issueId` 配对，换刊造成不一致时重新取一次。所有阅读页和公开 API 均按当前可见性读取并发送 `Cache-Control: no-store`，管理端继续沿用同源策略。[Fetch 的 CORS 响应头](https://fetch.spec.whatwg.org/#http-responses)

官方公告的成功响应样例使用虚构数据。相同契约在正常零命中时返回 `{"updates":[]}`。

```json
{
  "updates": [{
    "product": "示例工具",
    "change": "新增批量导出功能",
    "publishedAt": "2026-11-30T10:00:00+08:00",
    "sourceUrl": "https://releases.example.org/notes/2-1"
  }]
}
```

## 前端实现架构（管理后台与读者页）

前端实现分为**管理后台 SPA（`apps/admin-web`）**和**公开阅读页（SSR Handlebars）**两条独立链路，完全复用仓库现有构建、鉴权与分路径 CORS 机制，不新增额外前端路由库或客户端状态框架。

### 管理后台（`apps/admin-web`）

沿用现有的 React 19 + Ant Design 6 + Vite 7 技术栈，以及自研的 `useSyncExternalStore` Hash 路由（`apps/admin-web/src/router.tsx`）。通过 `@contracts` 路径别名仅以 `import type` 引入 `src/admin/contracts.ts` 中的纯类型定义，防止服务端依赖打入浏览器包。

1. **按需代码分包与菜单门控**：参考 `routes.tsx` 中 `XPostsPage` 的懒加载方式，工作流页面整体通过 `React.lazy` 挂载在 `#/workflows`、`#/workflows/new`、`#/workflows/:id` 等 Hash 路径下。`AdminSessionInfo` 返回 `workflowsEnabled` 标记，`false` 时不渲染侧边栏入口与路由。
2. **模板优先的双模式编辑器（借鉴 Activepieces 属性表单）**：
   - **默认表单模式**：基于服务端 `GET /api/admin/workflows/capabilities` 返回的节点参数描述符渲染中文表单（来源选择器、回看窗口、去重与缺失策略、`readerView` 语义字段绑定）。时间计划复用任务中心现有的 `TaskSchedulePicker` 组件（为其增加可选 `allowedFrequencies` 属性以禁用 `minutes` 分钟级高频，保持原任务中心默认行为不变），外包独立的 IANA 时区选择器，并通过 `POST /api/admin/workflows/schedule-preview` 获取未来三档时刻、窗口及 7 天档数估算。
   - **按需展开的专业检视模式**：将节点步骤列表（只读或高级编辑 DAG）、JSON Schema 约束和 `output.shape` 投影折叠在抽屉/页签中，避免非技术管理员首屏面对 `string`/`uri`/JSON Pointer 概念。
3. **草稿版本与离开拦截（对齐 `useSettingsDraft`）**：封装 `useWorkflowDraft` Hook，使用 `useReducer` 管理 `serverSnapshot`、`localSpec`、`editRevision`、`draftHash` 与 `conflict` 状态；接入全局 `LeaveGuardProvider`（`useLeaveGuard.tsx`），未保存切换路由时弹出 AntD `Modal.confirm`。提交遇到 `409 revision_conflict` 时保留本地修改，弹出最新修订差异并允许合并或重载。
4. **异步试跑轮询与证据联动（对齐 `useAccountSync`）**：封装 `useWorkflowRunPolling`，点击试跑或立即出刊前在客户端生成 `crypto.randomUUID()` 作为 `Idempotency-Key`；试跑收到 `202` 后轮询 `GET /previews/{previewId}`，正式出刊收到 `202` 后轮询 `GET /runs/{runId}`，并在页面销毁时用 `AbortController` 清理定时器。当编辑修改导致当前 `draftHash` 变化时，旧试跑面板立即出现“对应上一版草稿”警告。
5. **安全的读者卡片预览与溯源高亮**：编辑页的“读者预览”与正式读者页共享同一套状态展示规则（最多两枚主标签 + 附注），所有字段严格按纯文本或已核验链接渲染（不执行自定义 HTML/Markdown 任意脚本）。点击预览卡片的某段摘要时，前端根据后端随结果返回的 `provenance[jsonPointer]` 索引定位并高亮右侧证据快照面板中的对应摘录与官方出处。

### 公开阅读页与跨域接入（SSR Handlebars）

沿用仓库 `XPostsController` + `views/x-posts.hbs` 的服务端渲染模式，保障零 JS 首屏可读性、搜索引擎/聊天分享预览友好及包体积可控：

1. **首页按条件挂载（非阻塞降级）**：仓库现有 `AppService.getHomeData()` 为同步方法且在无 MongoDB 模式下运行。因此首页改为可选注入工作流只读摘要服务，仅在 `WORKFLOWS_ENABLED=true` 且 `ADMIN_MODE !== 'off'` 时读取“是否存在公开 `reader_and_api` 栏目”的进程内短 TTL 缓存（30 秒，上线/下架时主动失效），并配 500ms 短超时；任何超时或读取失败均静默降级隐藏入口，不拖慢或阻断热榜首页。
2. **模板划分、防 XSS 与共享视图模型**：新增 `views/feeds-directory.hbs`（公开目录 `/feeds`）、`views/feeds-detail.hbs`（栏目主页 `/feeds/{slug}` 及固定分享页 `?issue={issueId}`）和 `views/feeds-error.hbs`（通用 `404` 撤回/不可读提示页，不泄露内部原因）。模板严格使用 Handlebars 默认双花括号 HTML 转义插值，**严禁使用三花括号非转义输出**；`sourceUrl` 渲染前再次断言协议为 `http:`/`https:` 杜绝 `javascript:`/`data:` 注入。服务端共享同一个 `presentIssueStatus` 视图模型映射函数，在渲染前用 `Intl.DateTimeFormat('zh-CN', { timeZone: channel.timezone, ... })` 格式化栏目时区时间，并生成移动端响应式栅格与 `<meta property="og:*">` 分享摘要。
3. **全路径 `no-store` 与 CORS 暴露头**：公开控制器不单独依赖 `@Header('Cache-Control', 'no-store')`（NestJS 抛出 `404`/`503` 异常时不会应用该装饰器），而是挂接前置 `FeedNoStoreInterceptor`（与 `AdminNoStoreInterceptor` 同理）并在异常路径同样写入 `Cache-Control: no-store`，防止浏览器或 CDN 缓存已撤回期次或错误态。在 `src/admin/admin-http.ts` 的 `installPathScopedCors` 中，针对 `/api/feeds/` 正常响应显式追加 `Access-Control-Expose-Headers: X-Feed-Issue, X-Feed-As-Of, X-Feed-Release, X-Feed-Coverage, X-Feed-Observed-Through`，确保浏览器端跨域 `fetch` 可配对期次与状态。

## 指标型输出扩展（待决策）

首版契约与节点只表达「逐条 + 计数/分组」，不表达由一组条目派生的指标。若后续要做「帖子分类 → 情绪指数」这类栏目，按本节扩展；完整契约示例、字段表和验收见[产品复核的 §4.6](./brief-workflow-product-review)。该扩展不在首版范围，节点目录、投影和阅读模板保持现状。

### 公开契约

指标期次的 `payload` 是指标对象。恒有 `metricId`、`metricName`、`window`、`sample`、`computedAt`、`formulaVersion`；可用时另有 `available=true`、`value`（有限数值）、`unit`、`direction`、`valueRange`、`breakdown`、可选 `comparison`；不可用时 `available=false` + `unavailableReason`（`insufficient_sample | no_data | source_unavailable | output_invalid`），`value` 缺省。

```json
{
  "metricId": "x-stock-sentiment",
  "metricName": "X 舆情情绪指数",
  "unit": "score",
  "direction": "higher_is_bullish",
  "available": true,
  "value": 18.4,
  "valueRange": { "min": -100, "max": 100 },
  "window": { "start": "2026-12-01T00:30:00+08:00", "end": "2026-12-02T00:30:00+08:00", "basis": "publishedAt" },
  "sample": { "size": 38, "method": "uniform_hash", "truncated": false, "classified": 38 },
  "breakdown": { "positive": 14, "neutral": 17, "negative": 7 },
  "computedAt": "2026-12-02T00:31:12+08:00",
  "formulaVersion": "sentiment-mean-v1",
  "comparison": { "previousIssueId": "694f...", "comparable": true, "change": 6.1 },
  "notes": "只反映已监控账号的公开帖子，不代表市场预测。"
}
```

硬规则：`0` 是合法指标值，禁止用来表示无数据；禁止字符串数字、NaN、Infinity；精度由服务端按 `metricSpec` 取整；公开响应不含帖子正文、用户名、模型标识。数值字段走现有 Draft-07 受限子集（`number` + 边界，`additionalProperties: false`）。

### 指标定义（metricSpec）

`workflow_versions` 在执行版本中冻结 `metricSpec`：`metricId`、`labelSet` / `scoreMap`、`formula`（白名单算子 + `normalize`）、`sample`（`windowBasis`、`maxItems`、`sampling`、`minSampleSize`、`minClassifiedRatio`）、`missingPolicy`（`retain_previous | publish_unavailable | fail`）、`sourceScope`、`formulaVersion`、`notes`。

```json
{
  "metricId": "x-stock-sentiment",
  "name": "X 舆情情绪指数",
  "unit": "score",
  "direction": "higher_is_bullish",
  "labelSet": ["positive", "neutral", "negative"],
  "scoreMap": { "positive": 1, "neutral": 0, "negative": -1 },
  "formula": {
    "op": "mean",
    "input": "row.sentiment",
    "normalize": { "scale": 100, "clamp": [-100, 100], "precision": 1 }
  },
  "sample": {
    "windowBasis": "publishedAt",
    "maxItems": 40,
    "sampling": "uniform_hash",
    "minSampleSize": 20,
    "minClassifiedRatio": 0.9
  },
  "missingPolicy": "retain_previous",
  "comparison": { "enabled": true, "requireSameFormula": true },
  "sourceScope": ["x-account:openai", "x-account:anthropic"],
  "notes": "只反映已监控账号的公开帖子；样本不足时不发布。",
  "formulaVersion": "sentiment-mean-v1"
}
```

| 字段组 | 变更后果 |
| --- | --- |
| `metricId` | 发布后不可改 |
| `name` / `unit` / `direction` | 单位、方向、值域属语义，需新主版本 |
| `labelSet` / `scoreMap` | 改分类含义需新主版本 |
| `formula.op` / `input` / `weight` / `normalize` | 改公式、权重或值域需新主版本，并递增 `formulaVersion` |
| `sample.windowBasis` | 改时间含义需新主版本 |
| `sample.maxItems` / `sampling` / `minSampleSize` / `minClassifiedRatio` | 影响值与「是否发布」，建议新主版本 |
| `missingPolicy` | 改变读者可见行为，需新主版本 |
| `sourceScope` | 口径变化需新主版本；只加备用来源且口径相同可同主版新版本 |
| `comparison` / `notes` | 展示逻辑与说明文字，可同主版调整 |

公式、标签、单位、时间含义、样本策略或来源范围的变化都按新主版本处理；只改说明文字、排版可以同主版修订。旧期次按自己的 `formulaVersion` 解读，冻结后不重算；公开结果不跨 `formulaVersion` 比较。

### 节点与执行

节点目录新增两个待决策节点（不在首版目录内）：

- `posts.read`：输入已登记来源范围（例如 X 监控账号）、窗口、上限；输出候选证据（正文摘录、规范链接、`publishedAt`、`observedAt`、来源）。X 走本地 `x_posts`，不新增外呼；其他平台属于新适配器。去重、过滤和截断要记录。
- `metric.compute`：输入已打标行集 + `metricSpec`，纯函数输出 `value`、`breakdown`、`sample`、`formulaVersion`、`comparison`。先按 `scoreMap` 把标签映射成分值，再执行白名单算子（`ratio | mean | weighted_mean | normalize`），不执行任意表达式；新增算子要升级节点版本。

执行链为 `posts.read → evidence.select → ai.extract（逐条标签）→ metric.compute → output.shape`。模型只输出 `sentiment` 标签（来自 `labelSet`）和可选理由，不接受模型直接给聚合值；服务端校验引用属于本次证据集，有效标签占比低于 `minClassifiedRatio` 时重试一次。抽样在打标前完成（建议 `uniform_hash`，种子取 `asOf`），并受现有 3 次模型调用 / 40 条证据 / 180 秒预算约束；`sample.truncated` 必须公开。`x_posts` 目前没有点赞/转发/阅读数，v1 先做不加权。

### 状态、存储与预算

- `contentState`：可用指标期次为 `items`；发布不可用期为 `empty`；无可读期次为 `none`。
- `coverage`：仍表示来源核验范围；样本截断是另一个维度，放在 `sample.truncated`。
- `checkOutcome`：增加 `insufficient_sample`（检查完成但样本不足）；`updateState` 不变。
- `missingPolicy`：默认 `retain_previous`；不得把 `0` 或上期值静默当成新期值。
- `workflow_results`：增加 `metricValue`、`sample`、`breakdown`、`formulaVersion`、`comparison`；证据快照存逐条标签、模型 ID、提示词版本、样本清单（受 1 MiB 上限）。30 天快照到期后，已发布数值仍可读。
- 预算与栏目日额度沿用现有规则，不需要新集合。

### 公开接口（新增，待决策）

- `GET /api/feeds/{slug}/v{major}/method`：返回对外口径（标签定义、公式说明、样本规则、限制），不返回内部账号 ID、权重明细或提示词。
- `GET /api/feeds/{slug}/v{major}/issues?limit=&before=`：期次列表，用于趋势；只投影公开的 `issueId`、`asOf`、`value`、`sample`、`formulaVersion`，沿用现有可见性判定。

两个接口都是只读，`Cache-Control: no-store` 策略不变。若暂不做趋势，可以先不提供 `/issues`。

### 安全与合规

`/method` 只发布对外口径；公开响应不暴露帖子正文与用户名；来源必须符合平台条款；对外使用「舆情 / 情绪指标」而非预测、目标价或买卖建议，公开前做合规确认。指标型栏目不能由工作流输出投资建议。

## 能力边界、回放与运维

**部署和权限。** 拟新增启动配置 `WORKFLOWS_ENABLED=false` 和 `WORKFLOWS_OFFICIAL_SOURCES={}`。后者是“策略名 → 允许的 HTTPS 站点及路径前缀”映射，例如 `{"tool-official":["https://releases.example.org/notes/"]}`。工作流依赖 MongoDB 与运行时模型配置，其生效边界由 `WORKFLOWS_ENABLED` 与 `ADMIN_MODE` 共同决定：

| `WORKFLOWS_ENABLED` | `ADMIN_MODE` | 索引与 `workflow-dispatch` | 公开 `/feeds` 与 `/api/feeds/*` | 管理端 `/api/admin/workflows/*` 与菜单 |
| --- | --- | --- | --- | --- |
| `false` | 任意（`off/read/manage`） | 跳过建索引与调度注册 | 全部 `404`，首页不查库不显示入口 | 隐藏菜单，接口 `404` |
| `true` | `off` | 跳过建索引与调度注册（启动打印 warn 提示需 `read/manage` 与 MongoDB） | 全部 `404`，首页不显示入口 | 隐藏菜单，接口 `404` |
| `true` | `read` | 建索引、参与定时扫描与工作池消费 | 开放已公开栏目阅读页与版本化 API | 隐藏菜单，接口 `404` |
| `true` | `manage` | 建索引、参与定时扫描与工作池消费 | 开放已公开栏目阅读页与版本化 API | 完整开放编辑、试跑、发布与维护 |

依赖运行时设置的执行在快照就绪后开始。撤下公开可见性独立于暂停调度。

**外部访问与 SSRF 防护链。** 参考 changedetection.io 的静态正文/元数据抽取经验及 Node.js SSRF 防御最佳实践，官方原文连接器（`official.read`）基于 **Node.js 内置 `node:https`** 实现独立、无 Cookie/鉴权头的 HTTP 客户端（零新增 `undici` 依赖，原生支持自定义 DNS `lookup`、TLS SNI、流式中断与 `AbortSignal`）并逐层拦截：
1. **策略与字面量前置校验**：核验协议仅为 `https:`、端口为默认 `443`、主机与路径前缀落在 `WORKFLOWS_OFFICIAL_SOURCES` 策略内；先用 `net.isIP(hostname)` 拒绝所有 IP 字面量，防止绕过 DNS 解析钩子。
2. **自定义 DNS Pinning 与 TLS SNI 绑定**：向 `https.request` 注入自定义 `lookup`（`all: true`）并显式固定 TLS `servername: hostname`（保持证书主机名校验），对解析出的全部 IPv4/IPv6 地址逐一拒绝回环（`127.0.0.0/8`、`::1`）、当前网络/未指定地址（`0.0.0.0/8`、`::/128`）、私网（`10/8`、`172.16/12`、`192.168/16`、`fc00::/7`）、链路本地/云元数据（`169.254.0.0/16`、`fe80::/10`）、CGNAT（`100.64.0.0/10`）、组播/保留段（`224.0.0.0/4`、`240.0.0.0/4`、`ff00::/8`）及 IPv4 映射/转换 IPv6（`::ffff:0:0/96`、`64:ff9b::/96`），杜绝 DNS Rebinding 窗口。
3. **手动重定向逐跳核验**：沿用 `openai-fetch.ts` 禁止自动跳转的思路，手动处理 `301/302/303/307/308`（最多 3 跳），每跳解析 `Location` 后重跑策略与 IP 校验；最终 `<link rel="canonical">` 归一化时亦须确认仍属同策略。
4. **流式限流、编码解码与抽取**：响应流按字节上限（如单页 2 MiB、只接受 `text/html` / `application/xhtml+xml` / `application/atom+xml` / `application/rss+xml`）提前销毁连接；借助仓库已有的 `iconv-lite` 按 `Content-Type` 或 `<meta charset>` 解码中文页面（兼容 UTF-8 / GBK / GB18030），再由 `cheerio` 提取正文摘录及发布时间（JSON-LD `datePublished` / `<meta>` / `<time datetime>`）。证据正文以数据传入模型，可调用的工具、目标和预算只从已发布定义及服务端策略取得。Schema、投影和查询参数都经白名单解释。日志只保存脱敏的摘要与错误，公开接口只投影契约字段。

**资源预算。** 建议首版平台硬上限为每次正式运行 6 次搜索请求、12 次原文读取、3 次模型调用、40 条证据、180 秒执行时间。草稿可以收紧这些值。供应商备选、定向补搜、重试与格式修复统一消耗相应额度。每次外呼前持久化预留并按剩余时限发出请求。建议每个进程同时运行两份正式任务、一份试跑。原文流式限量，每份快照上限 1 MiB，公开 JSON 上限 256 KiB。执行记录展示实际调用数、模型标识、供应商报告的 token 用量、缓存命中和耗时。

**日常用量。** 每个栏目的每日搜索、原文、模型额度覆盖提示词编译、实时试跑、回放的模型调用、手动及定时正式执行，也包含重试。免费模板预览无需外呼。按实际请求发出日的 UTC 自然日在 `workflow_quota_usage` 分桶重置，界面换算成本地时间。每次尝试以唯一的幂等回执键（`${runId}:${attemptSeq}:${callSeq}`）在当日分桶中条件预留，和单次预算都成功后才外呼。结果未知的已发调用占用额度，服务端明确未发出的预留可按回执键幂等释放。多实例共用同一分桶。后台分开显示当天剩余、重置时刻及未来七天按计划档数乘以单次上限的估算。

**来源维护和扩展。** 管理员从能力目录选择已登记的热榜、官网范围和节点版本。保存执行版本时固化所选主机及路径范围，执行时取它和当前授权的交集。运维扩充许可来源后由管理员在草稿中主动选用。撤销权限立即作用于外呼和证据回放，受影响版本列入“需要处理”。已经对外的错稿可按期撤回。接入新协议由开发者提供版本化节点、输入输出、能力说明、固定样本、计费及失败语义。目录按节点与来源反查执行中及待切换的栏目，便于维护者判断升级影响。

**回放与定位。** 试跑分实时与回放。回放固定 `asOf`、输入覆盖状态、证据 ID 和摘录，只重跑下游提取与投影。后台并列显示旧值、新值、JSON Pointer 和出处。回放仍可能产生模型调用与不同的文字表述。来源、时间口径或采集策略发生变化时提示改用实时试跑。快照到期返回 `410`，输入不相容返回 `422`。运行列表可由 `runId` 跳到失败节点，按待执行时长、最近成功数据年龄、必查来源失败率和校验失败次数监测运行质量。
