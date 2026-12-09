# 管理后台 Dashboard（总览页）设计文档

> [!NOTE]
> **Phase 1 与 Phase 2 均已落地实施（2026-12-09）**
> 后端 BFF 聚合端点（`GET /api/admin/dashboard` 与 `GET /api/admin/dashboard/ingestion`）、前端总览页（L0–L3、纯 SVG 微可视化、自适应静默轮询与跨页下钻联动）均已完成并随单测与构建验证通过。
> **实现与维护入口**：当前实现细节与维护要点见[管理后台与运行时配置](/development/admin-console)的「1.12 总览（Dashboard）」与「1.11 热点历史」小节；本文末尾的[第 7 节](#_7-实施落地与维护索引)汇总关键文件、接口缓存、测试命令与截图；面向使用者的说明见[管理后台使用指南](/guide/admin-console)。

本文定义 `daily-hot-api` 管理后台（`/admin/`）新增首页「总览（Dashboard）」的产品定位、信息架构、视觉品味规范、交互细节与后端 BFF 聚合架构，作为前后端实施与后续维护的设计基线。

---

## 1. 背景与定位

当前管理后台登录后默认落点是「运行时配置（`/settings`）」。随着系统演化出**热榜聚合与历史库、定时任务中心、AI 财经每日简报、多板块通用新闻简报、X 帖子监控、自定义简报工作流、启动层部署配置**七大功能面，管理员每次巡检都必须依次点开 4–5 个页面，才能在脑中拼出三个最基本问题的答案：

1. **现在一切正常吗？**（服务、MongoDB/Redis、运行时快照、待重启部署变更、是否有任务/工作流/X 账号告警）
2. **今天该产出的内容都准时出刊了吗？**（财经简报、4 个新闻板块、自定义工作流栏目、X 帖子同步）
3. **后台这台采集与生产机器运转得稳不稳？**（60+ 热榜源的入库脉搏、定时任务近期是偶发抖动还是连续失败、AI/SocialData 额度还剩多少）

Dashboard 的唯一职责，就是**在打开后台的 5 秒内回答上述三个问题，并为每一条异常提供一步直达的处置入口**。

### 1.1 设计哲学：Calm Editorial Mission Control（克制的编辑部总控台）

`daily-hot-api` 本质上是一台 24/7 运转的**内容聚合与 AI 编辑部引擎**，面向单管理员或精干运维团队。它的总览页应当像一块高精度的机械仪表或编辑部值班台，而不是花哨的 BI 大屏。我们遵循四条核心原则：

- **异常浮出，常态克制（Exception-First, Calm by Default）**：一切正常时页面保持低饱和度与清爽留白，不挂刺眼的满屏绿色庆功横幅；一旦出现阻塞或降级，问题自动浮现到第一视觉焦点。
- **高信噪比，拒绝虚荣数字（Signal over Vanity）**：优先呈现**带时间窗口、带分母对照、可指导行动**的指标（如 `58 / 64 活跃源`、`近 24h 新增 3,482 条`、`今日出刊 5 / 6`），而非脱离语境的累计大数字。
- **微可视化优先，零重型图表依赖（Micro-Visualizations）**：用纯 SVG 与 CSS 绘制信息密度更高的微图表（14 次执行心跳竖条、24h/7d 细柱脉搏图、7 日 Sparkline、3px 细轨配额条），**不引入 ECharts / Chart.js 等重型库**，既保持视觉克制，也避免拖大 npm 发布包体积与 `pnpm-lock.yaml` 波动。
- **按能力无痕伸缩（Capability-Aware Layout）**：严格尊重 `xPostsEnabled`、`workflowsEnabled` 等模块门控；未启用的模块在页面上**完全不渲染**，绝不留灰蒙蒙的「未开启 / 暂无数据」空壳卡片。

### 1.2 明确不做什么（Anti-Goals）

| 不做什么 | 原因 |
| --- | --- |
| 不做深色赛博风或彩虹色 KPI 卡片墙 | 与现有浅冷灰 Ant Design 6 后台割裂，视觉疲劳且喧宾夺主 |
| 不在首页放一键触发 AI 简报的裸按钮 | 简报任务消耗 AI 与搜索配额，首页只做观察与安全分流，手动触发统一收口到「定时任务」页 |
| 不复制任务记录完整分页表或设置表单 | 避免首页沦为其他页面的杂物拼贴，每张卡片只呈现摘要与下钻链接 |
| 不为了「好看」伪造实时 QPS 或未落库指标 | 所有数字必须严格源自现有集合、内存快照或进程真实状态，零虚构 |

---

## 2. 信息架构：应该展示什么

页面自上而下组织为 **四层叙事结构**，严格按「判断健康 → 处理异常 → 审视今日产出 → 洞察系统脉搏」的认知动线排布。

### 2.1 L0：态势顶栏（Vital Header）

不再只是干瘪的「Dashboard」标题，而是以一行极简的**系统态势宣言**作为开场：

- **左侧**：
  - 页面标题：`总览`
  - **动态态势一句通**：配一枚 `8px` 状态圆点（正常为静默翡翠绿 `#10b981`，有提醒为琥珀 `#f59e0b`，有阻塞为玫瑰红 `#ef4444`；仅存在 `running` 任务或异常时带极克制的呼吸光晕）：
    - 全健康：`系统运行平稳 · 全部 4 项已启用调度正常，今日内容按时更新`
    - 有提醒：`运行正常，有 2 项提醒待关注 · Redis 已降级为内存缓存、1 个工作流存在部分覆盖`
    - 有阻塞：`有 2 项阻塞需处理 · 财经每日简报执行失败、SocialData 接口处于限流冷却期`
- **右侧**：
  - **数据新鲜度微标**：`更新于 13:45:12`（hover 展示服务端时区与是否命中短缓存）
  - **刷新按钮**：轻量图标按钮，点击强制绕过短缓存重新聚合（`?refresh=1`）
  - **快捷导航下拉（「前往…」）**：低存在感幽灵按钮，收敛高频入口（定时任务、热点历史、运行时配置；按门控追加「新建简报栏目」「X 监控配置」）。

### 2.2 L1：待处理事项（Needs Attention — 条件浮现，健康时零占位）

> **关键设计决定**：当 `attentionItems.length === 0` 时，本区**不渲染任何 DOM**，让首屏直接聚焦核心指标与今日产出。

当以下 6 类真实运维信号任意一条命中时，以紧凑的左描边卡片条浮现在 KPI 指标带上方，按 `blocking`（红）> `warning`（琥珀）排序，默认最多展开 4 条（超出可折叠展开），每条包含「一句话事实 + 发生时间 + 直达动作按钮」：

| 级别 | 触发条件 | 展示示例 | 直达路径 |
| --- | --- | --- | --- |
| `blocking` | `task_runs` 中任意已启用系统任务的最近一次终态为 `failed`（含 stale 自动回收） | `每日简报最近一次执行失败（12:04）：AI 返回空主题列表` | `/tasks?taskKey=daily-brief` |
| `blocking` | 工作流存在 `attentionLevel === 'blocking'` 的栏目（仅 `workflowsEnabled`） | `2 个简报工作流栏目处于阻塞状态（AI 工具周报、政策速递）` | `/workflows` |
| `blocking` | SocialData 处于熔断冷却期 `blockedUntil > now`（仅 `xPostsEnabled`） | `X 帖子抓取已触发供应商限流（429），预计 14:20 恢复` | `/x-posts/config` |
| `warning` | `deployment.requiresRestart === true` | `部署配置已保存新覆盖（MongoDB / Redis），重启进程后生效` | `/deployment` |
| `warning` | Redis 不可达（已降级内存缓存）或 `runtimeSettings.state !== 'ready'` | `Redis 暂不可达，热榜缓存已自动降级为进程内缓存` | `/deployment` |
| `warning` | X 监控账号存在 `availability === 'review_required'` 或日额度 ≥ 90%；工作流存在 `attentionLevel === 'notice'`；或已启用热榜源中滞后比例 ≥ 25% | `3 个 X 监控账号需人工复核；8 个已启用热榜源超过 2 倍间隔未更新` | 对应模块页 |

### 2.3 L2：核心脉搏指标带（4 张高信噪比 KPI 卡）

严格锁定 **4 列等宽卡片**（桌面 4 列 / 平板 2×2 / 移动 1 列），永不因为新模块叠加成 5、6 个挤压方块。每张卡遵守统一的视觉语法：**左上角标签（12px 灰）+ 中部大号等宽主数（28px / 600 / tabular-nums）+ 底部语境副标与极简视觉锚点**，整卡支持点击下钻：

1. **近 24h 热榜入库**（点击 → `/hot-history`）
   - 主数：`3,482`（单位 `条`）
   - 语境副标：较前 24h 增减（如 `+11.4% vs 前日`）· `累计 142.8k`
   - 右下角微视觉：7 日新增趋势纯 SVG 折线（Sparkline，`64×22px`）
2. **热榜来源活跃度**（点击 → 滚动定位至下方「滞后与异常源」Tab）
   - 主数：`58 / 64`（近 24h 有写入的启用源 / 当前启用源总数）
   - 语境副标：若有停用源注 `另有 3 源已禁用`；否则显示最近一次全量抓取时间与耗时
   - 底部微视觉：3px 极细比例条（活跃占比）
3. **今日内容产出**（点击 → 滚动定位至「今日内容产出板」）
   - 主数：`5 / 6`（今日已成功产出数 / 今日计划应产出总数：财经简报 0–1 + 已启用新闻板块 N + 今日已到期或有计划的上线工作流栏目 M）
   - 语境副标：精准拆解缺口，例如 `财经 1/1 · 新闻 4/4 · 工作流 1 待调度`
4. **调度执行健康度（24h）**（点击 → `/tasks`）
   - 主数：`97.9%`（附次级分式 `47 / 48`）
   - 语境副标：若当前有任务运行，显示蓝色微标 `1 项执行中`；否则显示 `近 24h 零失败` 或 `最近失败 3 小时前`

### 2.4 L3：主体内容区（8 : 4 非对称编辑部双栏）

打破呆板的四宫格均分，采用 **左侧 8 栏（业务叙事与遥测） + 右侧 4 栏（系统底座、护栏与动态）** 的黄金比例。

#### 左栏（主叙事区，从上到下 3 个模块）

##### 模块 A：今日内容产出板（Content Production Board）

`daily-hot-api` 的核心价值是内容交付，这是整个后台唯一将四条内容产线并置检视的窗口。采用**极简分组行式清单**，按启停动态呈现：

- **财经每日简报（Daily Brief）**
  - 一行展示：`[日期 2026-12-09]` · `[状态标签：已出刊 / 生成中 / 失败 / 待调度]` · `[10 个主题]` · `[模型名 deepseek-v4-flash]` · `[完成时间 12:03]`
  - 下方一行淡灰色单行截断预览 `analysis.summary`（最多 1 行省略，hover 显示完整摘要），让管理员不用点开 JSON 就能确认今天 AI 写得像不像人话。
- **通用新闻简报（News Brief）**
  - 按 `NEWS_BRIEF_CATEGORIES` 顺序渲染紧凑**板块状态胶囊网格**（如 `财经 · 8条`、`综合 · 8条`、`科技 · 8条`、`体育 · 缺失`）。
  - 每个胶囊左侧带语义状态点（绿 `success` / 蓝脉动 `generating` / 红 `failed` / 灰 `missing`），hover 浮现标题、生成时间或失败原因。
- **自定义简报工作流（Workflows — 仅 `workflowsEnabled === true` 显示）**
  - 展示已上线/阻塞栏目精简列表（最多 5 行，排序规则：`blocking` 置顶 → `notice` → 最近出刊倒序）：
    `栏目名 + v1 徽标` | `最新期次时间与状态（正常 / 无新增 / 部分覆盖 / 失败）` | `公开入口外链（/feeds/:slug，仅 reader_and_api）` | `详情 →`
  - 底部提供 `查看全部 N 个栏目 →` 跳转 `/workflows`。
- **X 帖子归档（仅 `xPostsEnabled === true` 显示）**
  - 单行摘要条：`监控中 12 个账号（10 公开 · 1 待复核） · 今日新增 47 条帖子 · 最近同步 3 分钟前` + `浏览帖子 →` 链接。

##### 模块 B：定时任务心跳矩阵（Scheduler Heartbeat Matrix）

这是整个 Dashboard **最具辨识度与品味**的组件：不搬运 `TasksPage` 的完整表格，而是仿照现代 SRE Status Page，将每个定时任务浓缩为一条**可读的历史脉搏**：

```text
热榜抓取        自动 · 每 30 分钟     ▮▮▮▮▮▮▮▮▮▮▮▮▮▮   耗时 42s · 8 分钟前     下次 22 分钟后
每日简报        自动 · 每日 12:00     ▮▮▮▮▮▮▮▮▮▮▮▯▮▮   耗时 1m18s · 1 小时前   下次 明日 12:00
新闻简报        自动 · 每日 08:30     ▮▮▮▮▮▮▮▮▮▮▮▮▮▮   耗时 2m05s · 5 小时前   下次 明日 08:30
X 帖子同步      自动 · 每 1 分钟      ▮▮▮▮▮▮▮▮▮▮▮▮▮▮   耗时 1.2s · 刚刚        下次 1 分钟内
自定义简报调度  已停用                ▮▮▮▮▮▮▮▮▮▮▮▮▮▮   耗时 0.4s · 2 天前      —
```

- **14 格执行心跳条（`<HeartbeatStrip />`）**：从左到右按时间升序排列该任务最近 14 次 `task_runs` 记录（不足 14 次左侧补淡灰空槽），绿块=`success`、红块=`failed`、蓝脉冲块=`running`。管理员一眼就能分辨某任务是「长期稳定」「昨晚偶发抖动」还是「连续多轮崩盘」。
- **交互**：
  - Hover 任意一块竖条，Popover 展示该次执行的精确开始时间、触发方式（自动/手动）、耗时、`summary` 关键数字或 `error` 摘要。
  - 点击任务行直接跳转 `/tasks?taskKey=<key>`。
  - 严格按任务门控动态展示 3 / 4 / 5 行（绝不写死任务数量）。

##### 模块 C：热榜采集遥测（Ingestion Telemetry）

聚焦 60+ 热榜源的采集质量与异常发现，卡片右上角提供轻量分段切换 `近 24 小时` | `近 7 天`：

- **上半部：纯 SVG 采集脉搏柱图（`<IngestionPulseChart />`）**
  - 24h 模式：24 根细圆角柱（每小时新增去重入库数）；7d 模式：7 根宽柱（每日入库数）。
  - 视觉克制：默认统一柔和 Slate 蓝 `#93c5fd`，Hover 柱体亮起品牌蓝 `#2563eb` 并浮现干净的无边框悬浮提示（时段 + 精准入库条数）；无多余横纵网格线，仅保留顶部/中部两条极淡虚线参考线和首尾时间刻度。
- **下半部：来源活跃双视角（迷你标签切换：`Top 写入源` / `滞后与异常源 (N)`）**
  - **Top 写入源**：展示当前窗口入库量前 8 的热榜源，横向细条展示相对占比，显示中文名（来自 `HotListsService` 元数据）、写入条数与 `lastFetchAt` 相对时间；点击任意来源直接跳转 `/hot-history?source=<name>`。
  - **滞后与异常源**：自动筛选 `enabled === true` 且满足以下任一条件的来源——① `lastFetchAt` 超过 `max(2 * interval, 120)` 分钟未刷新，或 ② 近 24h 入库为 0 条。若有异常源，Tab 标题自带琥珀色数字徽标；全部正常时呈现一句清爽提示「全部已启用来源均在计划周期内正常更新」。

#### 右栏（系统底座与护栏区，从上到下 3 个模块）

##### 模块 D：基础设施与运行时态势（System & Runtime）

采用精致的**键值列表（Key-Value Spec Sheet）**排版，将 `GET /health`、`GET /ready`、`RuntimeSettingsService` 与 `AdminDeploymentSettingsService` 的真实状态汇总于一处：

- **进程与时区**：运行时间（如 `14 天 6 小时`）· 服务端时区（`Asia/Shanghai`）· Node 版本
- **进程内存**：`Heap 148 / 256 MB` + 3px 细轨进度条
- **MongoDB**：状态点（已连接 / 断开）+ 脱敏地址预览（复用 `maskMongoUri`，仅主机与库名）
- **Redis 缓存**：状态点（在线 / 内存降级）+ 当前生效 `CACHE_TTL`（如 `1800s`）
- **运行时配置**：版本 `v7` · `3 项后台覆盖` · 15s 同步正常（若 `deployment.requiresRestart`，同行右侧点亮琥珀链接「部署待重启 →」）
- **AI 与搜索通道**（只展示配置就绪度，**严禁返回真实密钥**）：
  - 当前生效模型：`deepseek-v4-flash`（等宽字体截断）
  - 通道徽章行：`OpenAI ✓` · `Tavily ✓` · `DeepSeek Search ○`（绿勾已配置 / 灰圈未配置）

##### 模块 E：外部额度与成本护栏（Quotas & Guardrails — 按需渲染）

> 当 `xPostsEnabled !== true && workflowsEnabled !== true` 时，本模块**完全隐藏**。

- **SocialData（X 帖子日配额，仅 `xPostsEnabled`）**
  - 细轨进度条：`今日请求 42 / 200`（≥80% 转琥珀，≥95% 或熔断转红）
  - 辅助指标行：`返回 186 贴 · 预估 $0.08 · 距离重置 10h 15m`
  - 熔断态：直接出现柔和红底提示条，标注 `blockCode` 与 `blockedUntil`
- **工作流 UTC 日额度汇总（仅 `workflowsEnabled`）**
  - 三行紧凑细轨，汇总当日（UTC）所有活跃工作流消耗与总额度占比：
    - `搜索调用` · `原文读取` · `模型调用`
  - 若存在单栏目任一项日额度消耗 ≥ 70%，在下方列出 Top 2 额度最紧张的栏目（栏目名 + 最高消耗项百分比），点击直达栏目详情。

##### 模块 F：近期后台动态（Recent Activity）

紧凑时间线（最多 5 条），合并两种真正值得回溯的人工操作，不把高频自动 Cron 刷进这里污染视线：

1. **运行时配置变更**（来自 `runtime_settings.changes`）：`admin 修改了 AI_MODEL、BRIEF_SOURCES · 2 小时前`（点击 → `/history`）
2. **管理员手动任务触发**（来自 `task_runs` 中 `trigger = 'manual'`）：`admin 手动触发 热榜抓取 · 成功（42s）· 5 小时前`（点击 → `/tasks`）

---

## 3. 视觉设计系统与品味细则（如何展示）

### 3.1 家族一致性与精致化微调

严格沿用 `apps/admin-web/src/main.tsx` 现有的 Ant Design 6 主题基线（`colorPrimary: #2563eb`、`colorBgLayout: #f5f7fa`、`borderRadius: 8`），在 Dashboard 专用样式（`styles.css` 中 `.dashboard-*` 命名空间）里通过克制的排版细节拉开质感：

| 视觉维度 | 规范细则 |
| --- | --- |
| **色彩纪律** | 画布 `#f5f7fa`，卡片底 `#ffffff`，卡片 1px 细描边 `#e6ebf2`（取代厚重阴影，仅 hover 可点击卡片时给极轻的 `0 4px 12px rgba(15, 23, 42, 0.04)` 与 `#cbd5e1` 边框提亮）。90% 以上面积为 Slate 中性灰阶（`#0f172a` / `#334155` / `#64748b` / `#94a3b8`）。 |
| **语义色克制** | 成功 `#10b981`（浅底 `#ecfdf5`）、警告 `#d97706`（浅底 `#fffbeb`）、阻塞 `#dc2626`（浅底 `#fef2f2`）、进行中 `#2563eb`（浅底 `#eff6ff`）。**禁止**在 KPI 卡片上使用彩色全底背景或大块彩色图标方框。 |
| **数字排版** | 所有计数、百分比、耗时、时间戳、配额比值强制 `font-variant-numeric: tabular-nums`；关键主数 `28px / 600 / letter-spacing: -0.02em / line-height: 1.2`。 |
| **信息留白** | 内容区最大宽 `1440px` 居中（宽屏防拉伸失衡）；区块间 `16px`，卡片内边距 `18px 20px`；标题栏与正文之间保持清晰层级，不滥用嵌套 Card。 |
| **微交互** | 所有可点击下钻行（任务行、工作流行、来源行）统一右侧隐现轻箭头 `→` 与 `#f8fafc` 悬浮底色；过渡时长统一 `150ms ease`。 |

### 3.2 桌面端与响应式布局线框

```text
┌──────────────────────────────────────────────────────────────────────────────┐
│ 总览   ● 系统运行平稳 · 全部 4 项已启用调度正常     更新于 13:45 [刷新] [前往 ▾] │  ← L0 态势顶栏
├──────────────────────────────────────────────────────────────────────────────┤
│ [! 仅存在异常时渲染] 待处理事项（2）                                            │  ← L1 条件浮现
│  ● 部署配置已保存新覆盖，重启进程后生效                             [查看配置 →] │
│  ● 1 个简报工作流栏目处于阻塞状态：AI 工具周报（日额度耗尽）         [前往处理 →] │
├──────────────────┬──────────────────┬──────────────────┬─────────────────────┤
│ 近 24h 热榜入库  │ 热榜来源活跃度    │ 今日内容产出      │ 调度执行健康度(24h)  │  ← L2 4 栏 KPI
│ 3,482 条   ▁▂▃▅▆ │ 58 / 64          │ 5 / 6            │ 97.9%   47/48       │
│ +11.4% · 累计142k│ ━━━━━━━━━━━░░ 91%│ 财经1/1·新闻4/4  │ ● 1 项执行中        │
├───────────────────────────────────────────────────┬──────────────────────────┤
│ [左主栏 8fr]                                       │ [右副栏 4fr]              │  ← L3 非对称双栏
│                                                   │                          │
│ ┌─ 今日内容产出板 ──────────────────────────────┐ │ ┌─ 基础设施与运行时 ────┐ │
│ │ 财经每日简报  [已出刊] 10主题 · deepseek · 12:03│ │ │ 进程运行   14天 6小时   │ │
│ │   摘要首句单行预览…                            │ │ │ 内存占用   148/256 MB  │ │
│ │ 新闻简报  [●财经 8] [●综合 8] [●科技 8] [●体育 7]│ │ │ MongoDB    ● 已连接    │ │
│ │ 工作流栏目 (若启用)                             │ │ │ Redis      ● 正常·1800s│ │
│ │   AI 工具周报 v1   今日08:30 · 正常   [阅读↗]  │ │ │ 运行时配置 v7 · 3覆盖   │ │
│ │ X 帖子 (若启用)  12账号 · 今日+47贴 · 3分钟前  │ │ │ AI / 搜索  OpenAI✓ Tav✓│ │
│ └───────────────────────────────────────────────┘ │ └────────────────────────┘ │
│                                                   │                          │
│ ┌─ 定时任务心跳矩阵 ─────────────── [任务中心 →] ┐ │ ┌─ 外部额度与护栏 ──────┐ │
│ │ 热榜抓取   自动·30m  ▮▮▮▮▮▮▮▮▮▮▮▮▮▮ 42s  22m后 │ │ │ (仅启用 X/工作流显示)  │ │
│ │ 每日简报   自动·12h  ▮▮▮▮▮▮▮▮▮▮▯▮▮▮ 1m18 明日  │ │ │ SocialData   42 / 200  │ │
│ │ 新闻简报   自动·08h  ▮▮▮▮▮▮▮▮▮▮▮▮▮▮ 2m05 明日  │ │ │ ━━━━━━━━░░░░░░  $0.08  │ │
│ │ X 帖子同步 自动·1m   ▮▮▮▮▮▮▮▮▮▮▮▮▮▮ 1.2s 1m内  │ │ │ 工作流今日(UTC) 汇总    │ │
│ └───────────────────────────────────────────────┘ │ │ 搜索 14/60 · 模型 5/30 │ │
│                                                   │ └────────────────────────┘ │
│ ┌─ 热榜采集遥测 ─────────────── [24 小时 | 7 天] ┐ │                          │
│ │  ▁▂▄▆█▇▅▃▂▁▂▃▅▆▇█▆▅▄▃▂▃▄▅   (纯 SVG 脉冲柱图)  │ │ ┌─ 近期后台动态 ────────┐ │
│ │                                                │ │ │ • admin 修改 AI_MODEL │ │
│ │  [Top 写入源]  [滞后与异常源 (2)]               │ │ │   2 小时前             │ │
│ │  微博热搜  ━━━━━━━━━━━━━━  312 条 · 4分钟前 →  │ │ │ • 手动触发 热榜抓取    │ │
│ │  财联社    ━━━━━━━━━━━━    268 条 · 4分钟前 →  │ │ │   成功 42s · 5 小时前  │ │
│ └───────────────────────────────────────────────┘ │ └────────────────────────┘ │
└───────────────────────────────────────────────────┴──────────────────────────┘
```

**响应式断点（Container Query / Media Query）：**

- `>= 1200px`：KPI 4 列，L3 为 `minmax(0, 8fr) minmax(300px, 4fr)` 双栏。
- `768px – 1199px`：KPI 2×2，L3 折叠为单栏（顺序：今日产出 → 定时任务心跳 → 基础设施与额度 → 热榜采集遥测 → 近期动态）。
- `< 768px`：KPI 2×2（主数微缩至 `22px`），任务心跳条缩减为最近 10 次并隐藏「下次执行」列，内边距沿用 `.admin-compact-content`（`12px`）。

### 3.3 三款零依赖自研微可视化组件

全部置于 `apps/admin-web/src/pages/dashboard/components/`，无任何外部图表库依赖：

1. **`<HeartbeatStrip runs={runs} slots={14} />`**
   - 渲染 14 根 `width: 5px; height: 22px; border-radius: 2px; gap: 3px` 的弹性竖条，自带键盘聚焦与 `antd Popover` 详情浮层，附 `aria-label` 无障碍朗读（如「2026-12-09 12:00 自动执行 成功 耗时 1 分 18 秒」）。
2. **`<IngestionPulseChart buckets={buckets} range={range} />`**
   - 纯 `<svg viewBox="0 0 600 128">` 自适应容器宽度；每根柱子设置 `rx="2"`，底部齐平，顶部预留 16px 呼吸空间；鼠标移动命中透明宽热区 `<rect>`（避免细柱难以悬停），通过 React 状态驱动极简 Tooltip。
3. **`<HairlineMeter value={used} max={limit} status="normal|warning|danger" />`**
   - `height: 4px; border-radius: 999px; background: #e2e8f0` 轨道 + 语义色平滑过渡填充条，支持熔断态斜纹/红色高亮。

### 3.4 状态处理：加载、空态与局部降级

- **首次加载**：使用与最终布局严格等高的 Ant Design `<Skeleton>` 占位卡片（4 个 KPI 骨架 + 左右栏骨架），避免加载完成后的视觉跳动（CLS）。
- **空库新部署（冷启动）**：当刚部署好还没跑过热榜抓取或简报时，不显示一堆冷冰冰的 `0` 与报错红字，而是以温和引导态呈现（如在采集遥测区提示「尚未采集历史热榜，前往定时任务开启或手动执行一次热榜抓取 →」）。
- **局部降级（Partial Degradation）**：单个子区块数据拉取失败时，仅在该卡片内部显示一行轻量 `Alert`（带局部重试按钮），绝不让单点故障导致整页白屏。

---

## 4. 导航、路由与交互联动

### 4.1 侧边栏与默认着陆页调整

- `apps/admin-web/src/routes.tsx`：
  - 新增路由常量 `DASHBOARD_PATH = '/dashboard'`，页面标题「总览」。
  - `BASE_MENU_ITEMS` 第一项插入 `{ key: '/dashboard', icon: <DashboardOutlined />, label: '总览' }`。
  - **登录后默认着陆页与兜底重定向**从 `/settings` 调整为 `/dashboard`；`canResumeAfterLogin` 补入 `'/dashboard'`，确保未登录访问深链（如 `/tasks`、`/workflows/:id`）登录后依然回到目标页。
  - `DashboardPage` 采用 `React.lazy()` 懒加载，不影响登录页首包加载速度。

### 4.2 跨页下钻联动（轻量增强）

为让 Dashboard 的点击下钻形成真正闭环，建议配合两处极小的现有页面增强：

1. **热点历史页（`/hot-history?source=<name>`）**：`HotHistoryPage` 读取 URL query 中的 `source` 作为初始筛选值，点击 Dashboard 任意来源直接看到该源最新历史记录。
2. **定时任务页（`/tasks?taskKey=<key>`）**：放宽 `routes.tsx` 中现有的 `taskKey` 白名单（当前仅识别 `x-posts-sync`），允许传入全部合法 `AdminTaskKey`，实现从 Dashboard 任务心跳行精准定位到该任务的执行记录。

### 4.3 刷新与静默轮询策略

- 首次进入拉取 `GET /api/admin/dashboard`。
- 切换采集遥测时间窗（`24h` ↔ `7d`）时，**仅请求轻量接口 `GET /api/admin/dashboard/ingestion?range=7d`**，不重刷整页。
- **自适应静默轮询**：
  - 当响应中存在任意 `running` 定时任务时，每 **10 秒** 静默刷新一次；
  - 全部空闲时，每 **60 秒** 静默刷新一次；
  - 监听 `document.visibilitychange`：标签页切到后台立即暂停定时器，重新激活且距上次更新超 15 秒时立刻补拉一次；
  - 静默刷新失败时**保留页面上已有数据**，仅在顶栏新鲜度旁显示温和的琥珀提示「自动刷新失败，点击重试」，不清空视图。

---

## 5. 后端 BFF 聚合架构与 API 契约

### 5.1 为什么采用服务端聚合（BFF）而非前端并发拼接口

如果前端直接并发调用 `/health`、`/ready`、`/api/admin/tasks`、`/api/admin/tasks/runs`、`/api/admin/settings`、`/api/admin/settings/history`、`/api/admin/deployment-settings`、`/api/admin/workflows`、`/api/admin/x-posts/accounts`、`/api/briefs/:date`、`/api/news-briefs/digest`、`/api/history/stats`：

1. 浏览器将瞬间发出 **12+ 个 HTTP 请求**，触发明显瀑布流与渲染闪烁；
2. 多个接口返回大量首页不需要的明细字段（如设置页全部 17 项选项表、工作流完整草稿哈希、热榜 64 源全量历史统计）；
3. 公开接口（如 `/api/briefs/:date`、`/api/history/stats`）不受管理端同源鉴权封装，未来网关收紧策略时易耦合；
4. 无法在服务端做统一短缓存与 `hotitems` 24h/7d 时间桶聚合。

因此，在 `src/admin/dashboard/` 下新增专用聚合层：

```text
src/admin/dashboard/
  admin-dashboard.controller.ts   # GET /api/admin/dashboard & /dashboard/ingestion
  admin-dashboard.service.ts      # 并行聚合、短缓存、降级隔离、异常汇总引擎
  admin-dashboard.service.spec.ts
```

### 5.2 接口清单与安全基线

全部路由沿用管理后台**只读鉴权链**：`AdminModeGuard` → `AdminSessionGuard`，响应自动附带 `Cache-Control: no-store`，不下发任何 CORS 头。

| 方法与路径 | 查询参数 | 语义与缓存策略 |
| --- | --- | --- |
| `GET /api/admin/dashboard` | `refresh?: '1'` | 返回完整总览快照（含默认 `24h` 采集遥测）。进程内缓存 **15 秒** + in-flight coalescing；传 `refresh=1` 绕过读缓存并刷新缓存。 |
| `GET /api/admin/dashboard/ingestion` | `range: '24h' \| '7d'`、`refresh?: '1'` | 单独返回指定时间窗的采集脉搏柱图与来源分布。按 `range` 分别缓存 **30 秒**。 |

**安全与脱敏硬约束**：

- 绝不下发 `OPENAI_API_KEY`、`TAVILY_API_KEY`、`DEEPSEEK_SEARCH_API_KEY`、`SOCIALDATA_API_KEY`、`REDIS_PASSWORD` 或原始 `MONGODB_URI`；只返回布尔值 `configured: boolean` 或 `maskMongoUri()` 脱敏结果。
- `AdminDashboardService` 通过 `@Optional()` 注入 `WorkflowDispatchScheduler` 与工作流仓储/服务，仅在 `workflowsEnabled` 时访问工作流集合，**绝不在工作流关闭时触碰 `autoCreate: false` 的 6 张工作流集合**。

### 5.3 核心 TypeScript 契约草案（归属 `src/admin/contracts.ts`）

纯类型定义，零运行时依赖，供前后端共用：

> **说明**：以下契约是设计稿草案，最终字段以 `src/admin/contracts.ts` 的 Dashboard 区段为准（实施时补充了 `DashboardOverallStatus`、`DashboardXPostsSummarySnapshot`、`DashboardTaskPulseRun`、`schedulePlan` / `cronExpression` 等字段，部分字段为可选）。维护契约时以代码为准并同步前端 `import type`，不要以本节草案为字段事实源。

```ts
export type DashboardSectionStatus = 'ok' | 'degraded';

export interface DashboardAttentionItem {
  id: string;
  level: 'blocking' | 'warning';
  category:
    | 'deployment'
    | 'infra'
    | 'task'
    | 'workflow'
    | 'x-posts'
    | 'sources';
  title: string;
  detail: string;
  occurredAt?: string;
  actionLabel: string;
  /** 站内 hash 路由，如 `/tasks?taskKey=daily-brief`。 */
  actionRoute: string;
}

export interface DashboardKpiSummary {
  hotItems24h: {
    count: number;
    previousCount: number;
    deltaPercent: number | null;
    totalCount: number;
    /** 最近 7 天每日入库量，用于 Sparkline。 */
    sparkline7d: number[];
  };
  sourcesHealth: {
    active24h: number;
    enabledCount: number;
    disabledCount: number;
    staleCount: number;
    lastFetchAt: string | null;
    lastFetchDurationMs: number | null;
  };
  contentToday: {
    delivered: number;
    expected: number;
    breakdown: string;
  };
  taskReliability24h: {
    successCount: number;
    totalCount: number;
    successRate: number | null;
    runningCount: number;
    lastFailureAt: string | null;
  };
}

export interface DashboardDailyBriefSnapshot {
  date: string;
  status: 'success' | 'generating' | 'failed' | 'missing';
  topicCount: number;
  summaryPreview: string | null;
  model: string | null;
  updatedAt: string | null;
  error: string | null;
}

export interface DashboardNewsBriefCategorySnapshot {
  category: string;
  label: string;
  status: 'success' | 'generating' | 'failed' | 'missing';
  itemCount: number;
  title: string | null;
  updatedAt: string | null;
  error: string | null;
}

export interface DashboardWorkflowItemSnapshot {
  id: string;
  slug: string;
  name: string;
  activeMajor: number | null;
  deliveryMode: WorkflowDeliveryMode | null;
  attentionLevel: AdminWorkflowAttentionLevel;
  attentionReason: string | null;
  latestRunState: string | null;
  latestIssueAsOf: string | null;
  visible: boolean;
}

export interface DashboardTaskPulseItem {
  key: AdminTaskKey;
  label: string;
  enabled: boolean;
  scheduleEnabled: boolean;
  running: boolean;
  scheduleText: string | null;
  nextRunAt: string | null;
  /** 最近最多 14 次执行，按时间升序（左旧右新）。 */
  recentRuns: Array<{
    id: string;
    status: AdminTaskRunStatus;
    trigger: AdminTaskRunTrigger;
    startedAt: string;
    durationMs?: number;
    error?: string;
    summaryPreview?: string;
  }>;
}

export interface DashboardIngestionResponse {
  range: '24h' | '7d';
  generatedAt: string;
  status: DashboardSectionStatus;
  error?: string;
  buckets: Array<{
    startAt: string;
    endAt: string;
    label: string;
    count: number;
  }>;
  topSources: Array<{
    source: string;
    title: string;
    count: number;
    lastFetchAt: string | null;
  }>;
  staleSources: Array<{
    source: string;
    title: string;
    intervalMinutes: number;
    lastFetchAt: string | null;
    count24h: number;
    reason: 'overdue' | 'empty_24h';
  }>;
}

export interface DashboardSystemHealth {
  uptimeSeconds: number;
  nodeVersion: string;
  serverTimezone: string;
  memory: {
    heapUsedBytes: number;
    heapTotalBytes: number;
  };
  mongodb: {
    connected: boolean;
    targetPreview: string;
  };
  redis: {
    connected: boolean;
    mode: 'redis' | 'memory-fallback';
    defaultCacheTtlSeconds: number;
  };
  runtimeSettings: {
    state: 'pending' | 'ready' | 'unavailable' | 'incompatible';
    revision: number;
    overrideCount: number;
    lastSuccessAt: string | null;
    requiresRestart: boolean;
  };
  providers: {
    aiModel: string;
    openaiConfigured: boolean;
    tavilyConfigured: boolean;
    deepseekSearchConfigured: boolean;
    socialDataConfigured: boolean;
  };
}

export interface DashboardQuotasSnapshot {
  xPosts?: AdminXPostProviderState['usage'] & {
    providerConfigured: boolean;
    monitoredAccounts: number;
    reviewRequiredAccounts: number;
    todayPostsCount: number;
    lastSyncAt: string | null;
  };
  workflows?: {
    dateUtc: string;
    resetsAt: string;
    totals: {
      searchUsed: number;
      searchLimit: number;
      articleReadUsed: number;
      articleReadLimit: number;
      modelUsed: number;
      modelLimit: number;
    };
    tightWorkflows: Array<{
      id: string;
      name: string;
      highestKind: 'search' | 'articleRead' | 'model';
      used: number;
      limit: number;
    }>;
  };
}

export interface DashboardActivityItem {
  id: string;
  kind: 'setting_change' | 'manual_task_run';
  at: string;
  actor: string;
  title: string;
  detail?: string;
  status?: AdminTaskRunStatus;
  route: string;
}

export interface AdminDashboardResponse {
  generatedAt: string;
  serverTimezone: string;
  overallStatus: 'healthy' | 'warning' | 'blocking';
  headline: string;
  attention: DashboardAttentionItem[];
  kpi: DashboardKpiSummary;
  content: {
    status: DashboardSectionStatus;
    error?: string;
    dailyBrief: DashboardDailyBriefSnapshot;
    newsBrief: {
      date: string;
      categories: DashboardNewsBriefCategorySnapshot[];
    };
    workflows?: {
      totalCount: number;
      publishedCount: number;
      blockingCount: number;
      items: DashboardWorkflowItemSnapshot[];
    };
  };
  tasks: {
    status: DashboardSectionStatus;
    error?: string;
    items: DashboardTaskPulseItem[];
  };
  ingestion: DashboardIngestionResponse;
  system: DashboardSystemHealth;
  quotas: DashboardQuotasSnapshot;
  recentActivity: DashboardActivityItem[];
}
```

### 5.4 数据源映射、MongoDB 6.0 兼容性与性能护栏

Dashboard 绝对不能拖慢线上热榜与简报业务，每项查询均需严格命中已有索引，并在 `AdminDashboardService` 中通过 `Promise.allSettled` 并行执行：

| 聚合子域 | 查询目标与复用入口 | 命中索引 / 性能保障 |
| --- | --- | --- |
| **热榜 24h/7d 脉冲与 Top 源** | `HotItemRepository` 新增 `getIngestionTelemetry(range)` | 先 `$match: { timestamp: { $gte: startMs } }` 精确命中已有 `{ timestamp: -1 }` 索引，再 `$facet` 同时出时间桶（`$dateToString` + `$toDate` 或整点取整）与按 `source` 分组 Top 8。所有聚合操作符必须纳入并通过 `src/database/repositories/mongo-compatibility.spec.ts` 校验。 |
| **热榜历史总量与 7 日 Sparkline** | `estimatedDocumentCount()`（或复用 `HotItemRepository.getStats()` 30s 缓存）+ 7 日聚合缓存 | 避免每次请求对百万级 `hotitems` 做全表 `countDocuments()`；Sparkline 与 7d 桶共用 60 秒内存缓存。 |
| **来源活跃与滞后诊断** | `SourceConfigRepository.findAll()` + `HotListsService.getAllSourcesWithMetadata()` + 24h 源计数 Map | `source_configs` 仅 ~60–70 行，内存 O(N) 关联，耗时 < 2ms。 |
| **定时任务脉搏与 24h 成功率** | `AdminTasksService.getTasks()` + `TaskRunRepository` 新增 `findRecentByTaskKeys(keys, 14)` 与 `summarizeWindow(since)` | 分别命中 `{ taskKey: 1, startedAt: -1 }` 与 `{ startedAt: -1 }` 索引；每个任务仅取前 14 条 `lean()` 文档，不拉大段 `summary` 原文。 |
| **今日财经 / 新闻简报** | `DailyBriefRepository.findByDate(today, 'daily')` + `NewsBriefRepository.findByDate(...)`（按启用板块循环点查） | 分别命中唯一索引 `{ briefDate: 1, period: 1 }` 与 `{ briefDate: 1, period: 1, category: 1 }`，并沿用 `publicProjection` 排除 `rawInputItems` 与 `searchEvidence`。 |
| **工作流与 UTC 日额度** | 仅 `workflowsEnabled` 时查 `WorkflowRepository`（摘要投影）+ `WorkflowQuotaUsageRepository`（按 `dateUtc` 范围查） | 工作流关闭时零查询；启用时仅读取未归档栏目摘要与当日额度分桶。 |
| **X 帖子额度与账号健康** | 仅 `xPostsEnabled` 时查 `XPostUsageRepository.findDay()` + `XPostAccountRepository` 聚合计数（带 `removedAt: null`） | 遵守软删除不变量：全部监控账号统计必须带 `removedAt: null`。 |
| **基础设施、配置与近期动态** | `CacheService.ping()`（加 1.5s 超时保护防 Redis 卡顿拖慢整页）、`RuntimeSettingsService.getStatus()`、`AdminDeploymentSettingsService.get()`、`RuntimeSettingsRepository.listHistory(5)` | 除 Redis ping（1.5s 超时）外全部为内存读取或单文档点查。 |

> **关键性能细节**：`CacheService.ping()` 若在 Redis 断连重连阶段可能挂起数秒，Dashboard 聚合层必须对其包一层 `Promise.race(..., 1500ms)`，超时即判定为 `redis.connected = false`（降级态），确保 Dashboard 接口 P95 响应稳定在 **< 300ms**。

---

## 6. 实施路线与验收清单

### 6.1 分两阶段交付

| 阶段 | 范围 | 核心产出 |
| --- | --- | --- |
| **Phase 1：总览核心闭环（MVP）** | 后端 `AdminDashboardModule/Controller/Service` + `contracts.ts` 契约 + 前端 L0/L1/L2 + 今日内容产出板 + 定时任务心跳矩阵（`<HeartbeatStrip />`）+ 基础设施与运行时卡片 + 路由切为默认首页 | 管理员登录后 5 秒内掌握全站健康、异常待办、今日简报与 14 次任务脉搏；零新增前端依赖 |
| **Phase 2：采集遥测、配额护栏与交互打磨** | `GET /api/admin/dashboard/ingestion` + `<IngestionPulseChart />`（24h/7d 切换）+ 滞后源诊断 + 外部额度护栏（X 帖子 / 工作流）+ 近期后台动态 + `/hot-history?source=` 与 `/tasks?taskKey=` 下钻联动 | 形成完整的采集质量监控与成本护栏闭环，补齐移动端适配与单元测试 |

### 6.2 验收标准

1. **视觉与体验验收**：
   - 全健康状态下，L1 待处理区不占位，首屏（1440×900）完整呈现 L0 + 4 张 KPI 卡 + 今日内容产出板 + 任务心跳矩阵 + 基础设施卡；
   - 人为制造「部署配置待重启」「某任务失败」「Redis 断连」三类故障时，L1 待处理区准确浮现且按钮可一步跳转对应处理页；
   - 关闭 `X_POSTS_ENABLED` 与 `WORKFLOWS_ENABLED` 时，页面无空洞占位或失效路由链接；开启后对应区块自动无缝呈现；
   - 切换后台标签页后轮询暂停，切回正常恢复；任一子查询抛错时仅该卡片局部降级，整页仍可用。
2. **工程与安全验收**：
   - `GET /api/admin/dashboard` 未登录返回 `401`，`ADMIN_MODE=off` 返回 `404`，响应带 `Cache-Control: no-store` 且无 CORS 头，响应体不含任何真实 API Key 或 Mongo/Redis 凭据；
   - `pnpm exec jest src/database/repositories/mongo-compatibility.spec.ts` 通过（确认新增聚合管道 100% 兼容 MongoDB 6.0）；
   - `pnpm run build`、`pnpm exec eslint "src/**/*.ts"`、`pnpm test`、`pnpm run test:admin`、`pnpm run pack:check` 全部通过，且前端新增代码打包体积增长 < 15 KB（gzip）。

---

## 7. 实施落地与维护索引

前面 1–6 节保留为设计基线与验收依据；本节是落地后的**实现索引**，日常维护、排障和改字段时从这里进入。当前实现与维护要点的完整说明见[管理后台与运行时配置](/development/admin-console)的「1.12 总览（Dashboard）」与「1.11 热点历史」小节。

### 7.1 关键文件

| 位置 | 作用 |
| --- | --- |
| `src/admin/dashboard/admin-dashboard.controller.ts` | `GET /api/admin/dashboard` 与 `GET /api/admin/dashboard/ingestion`；`AdminModeGuard` → `AdminSessionGuard` 只读鉴权、`AdminNoStoreInterceptor`；非法 `range` 返回 `400 invalid_request` |
| `src/admin/dashboard/admin-dashboard.service.ts` | 只读 BFF 聚合：`Promise.allSettled` 分区降级、15 秒 / 30 秒进程内缓存与 in-flight 合并、`refresh=1` 绕过读缓存、Redis ping 1.5 秒超时、模块门控与安全脱敏 |
| `src/admin/dashboard/admin-dashboard.service.spec.ts` | Jest 单测：缓存与 refresh、分区降级、模块门控（不查禁用集合）、密钥不泄露、24h/7d 遥测与滞后来源、工作流 UTC 额度、近期动态 |
| `src/admin/contracts.ts` | Dashboard 契约的**最终版本**：`AdminDashboardResponse` / `DashboardOverallStatus` / `DashboardKpiSummary` / `DashboardIngestionResponse` / `DashboardSystemHealth` / `DashboardQuotasSnapshot` 等；前端只能 `import type` 引用 |
| `src/database/repositories/hot-item.repository.ts` | `getIngestionTelemetry(range)`（24h 24 桶 / 7d 7 桶 + Top 源）、`getRecentIngestionSummary()`（24h / 前 24h / 7 日 sparkline + `estimatedDocumentCount()` 总量），均带 30 秒缓存 |
| `src/database/repositories/task-run.repository.ts`、`src/task-runs/task-runs.service.ts` | `findRecentByTaskKeys()`（每任务最近 14 条心跳）与 `summarizeWindow()`（近 24h 成功率、running 数、最近失败时间） |
| `src/database/repositories/workflow-quota-usage.repository.ts`、`workflow.repository.ts` | `findByWorkflowIdsAndDate()` 按 UTC 日读取栏目额度；仅在 `workflowsEnabled` 时经 `WorkflowRepository.listAdmin()` 读取未归档栏目，绝不触碰 6 个 `autoCreate: false` 集合 |
| `src/database/repositories/x-post-account.repository.ts`、`src/x-posts/x-posts.service.ts` | `getDashboardStats()`（监控账号统计带 `removedAt: null`）与 `getDashboardSummary()`；仅在 `xPostsEnabled` 时调用 |
| `apps/admin-web/src/pages/dashboard/` | `DashboardPage.tsx`（L0–L3、自适应轮询、下钻）、`dashboardHelpers.ts`（纯函数格式化 / 微图表几何计算）、`components/` 下 `HeartbeatStrip.tsx` / `IngestionPulseChart.tsx` / `HairlineMeter.tsx` / `Sparkline.tsx` |
| `apps/admin-web/src/pages/hot-history/`、`apps/admin-web/src/api/hotHistory.ts` | 下钻目标热点历史页（`?source=` 深链、`timestamp` 无效回退 `createdAt`、每页 20/50/100）与历史查询客户端 |
| `apps/admin-web/src/routes.tsx` | `/dashboard` 默认路由与登录落地、`/hot-history` 路由及 `?source=` / `?taskKey=` 下钻参数解析 |
| `docs/public/images/admin/dashboard.png`、`docs/public/images/admin/hot-history.png` | 后台总览与热点历史截图（见 7.5） |

### 7.2 接口与缓存

| 方法与路径 | 认证 | 缓存 / 备注 |
| --- | --- | --- |
| `GET /api/admin/dashboard` | 管理会话 Cookie（只读） | 进程内 **15 秒** + in-flight 合并；`refresh=1`（也接受 `true`）绕过读缓存重新聚合并透传刷新子缓存 |
| `GET /api/admin/dashboard/ingestion?range=24h\|7d` | 管理会话 Cookie（只读） | 按 `range` 分别缓存 **30 秒**；`range` 缺省 `24h`，其它值 `400 invalid_request` |

两个接口都返回 `Cache-Control: no-store`、不返回 CORS 头，响应体不含真实密钥 / 原始 Mongo、Redis 连接串。数据库侧 `getIngestionTelemetry` / `getRecentIngestionSummary` 另有 30 秒缓存，会被 `refresh=1` 一并绕过。接口冒烟步骤见[管理后台与运行时配置](/development/admin-console)第 10.10 节。

### 7.3 前端交互

- 登录后默认落地 `/admin/#/dashboard`，未知 hash 路由兜底重定向到总览；`/hot-history`、`/tasks?taskKey=` 等深链在登录后可恢复。
- 首次拉 `GET /api/admin/dashboard`；切换采集窗口（`24h` ↔ `7d`）只调 `/dashboard/ingestion`，不重刷整页。
- 自适应静默轮询：有任务 `running` 时 10 秒，全部空闲时 60 秒；`visibilitychange` 切后台暂停，切回且距上次更新超过 15 秒时补拉一次；静默刷新失败保留旧数据，只给温和提示。
- 下钻：任务心跳 → `/tasks?taskKey=<key>`，采集 Top / 滞后来源 → `/hot-history?source=<source>`，其余处置入口由后端 `attention[].actionRoute` 下发。
- 关闭 `X_POSTS_ENABLED` / 工作流时对应区块不渲染，也不产生失效路由。

### 7.4 测试与验证

```bash
# 后端 Dashboard 单测（缓存 / 降级 / 门控 / 脱敏 / 遥测 / 额度 / 近期动态）
# 以及 hotitems 新聚合管道的 MongoDB 6.0 兼容检查
pnpm exec jest src/admin/dashboard src/database/repositories/mongo-compatibility.spec.ts

# 前端纯函数单测（dashboardHelpers、hot-history 时间回退）
pnpm run test:admin

# 构建（服务端 + 管理后台静态资源）
pnpm run build

# VitePress 构建（死链与侧栏校验，发布前必跑）
pnpm run docs:build
```

单测文件：`src/admin/dashboard/admin-dashboard.service.spec.ts`、`apps/admin-web/test/dashboardHelpers.spec.ts`、`apps/admin-web/test/hot-history-time.spec.ts`、`src/database/repositories/mongo-compatibility.spec.ts`。

### 7.5 截图

![管理后台总览](/images/admin/dashboard.png)

总览：`docs/public/images/admin/dashboard.png`

![热点历史](/images/admin/hot-history.png)

热点历史：`docs/public/images/admin/hot-history.png`

### 7.6 相关文档

- 用户向说明：[管理后台使用指南](/guide/admin-console)、[历史热点](/guide/history)
- 维护文档：[管理后台与运行时配置](/development/admin-console)（1.11 热点历史、1.12 总览）
- 设计基线：本文（1–6 节）；5.3 节契约草案与最终 `src/admin/contracts.ts` 有差异时以代码为准
- 数据库与聚合兼容：[数据库与缓存](/development/database-and-cache)
