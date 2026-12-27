export interface HeroPulseItem {
  rank: string;
  title: string;
  meta: string;
  tag: string;
  summary: string;
}

export interface HeroPulseTab {
  id: string;
  label: string;
  endpoint: string;
  sourceLabel: string;
  accent: string;
  items: HeroPulseItem[];
}

export interface HeroCommandItem {
  id: string;
  label: string;
  display: string;
  copyText: string;
}

export interface HeroTile {
  id: string;
  title: string;
  label: string;
  caption: string;
  icon: 'sources' | 'brief' | 'workflow' | 'admin' | 'cli' | 'skill';
  tint: string;
  tintDark: string;
  side: string;
  edge: string;
  ink: string;
  href: string;
  positionClass: string;
  delay: string;
  floatDuration: string;
}

export interface GalleryCard {
  id: string;
  title: string;
  subtitle: string;
  description: string;
  image: string;
  alt: string;
  href: string;
  linkText: string;
  badge: string;
  tint: string;
  ink: string;
  tintDark: string;
  inkDark: string;
}

export interface EcosystemTab {
  id: string;
  label: string;
  kicker: string;
  title: string;
  summary: string;
  detail: string;
  primaryImage: string;
  primaryAlt: string;
  secondaryImage: string;
  secondaryAlt: string;
  badges: string[];
  href: string;
  linkText: string;
}

export interface AccessMode {
  id: string;
  title: string;
  badge: string;
  description: string;
  href: string;
}

export interface CapabilityItem {
  title: string;
  description: string;
}

export interface PlatformChip {
  name: string;
  id: string;
  color: string;
}

export interface DeployTab {
  id: string;
  label: string;
  badge: string;
  description: string;
  code: string;
  hint: string;
  docHref: string;
  docLabel: string;
}

export interface QuickLinkCard {
  title: string;
  subtitle: string;
  badge: string;
  href: string;
}

export const GITHUB_REPO_URL = 'https://github.com/HelTi/daily-hot-api';
export const NPM_PACKAGE_URL = 'https://www.npmjs.com/package/@ttkit/daily-hot-api';

export const heroPulseTabs: HeroPulseTab[] = [
  {
    id: 'zhihu',
    label: '知乎',
    endpoint: 'GET /hot-lists/zhihu?limit=3',
    sourceLabel: '知乎热榜 · 实时',
    accent: '#4a6cf7',
    items: [
      {
        rank: '01',
        title: '开源模型推理框架效率翻倍，本地部署门槛再降',
        meta: '1,284 万热度',
        tag: 'AI 工程',
        summary: '量化算子与 KV Cache 调度优化带来显著吞吐提升，消费级显卡亦可流畅运行。',
      },
      {
        rank: '02',
        title: '多 Agent 协作工作流进入日常研发管线',
        meta: '862 万热度',
        tag: '开发者',
        summary: '团队开始将热点采集、证据核验与结构化提炼拆解为可审计的自动化节点。',
      },
      {
        rank: '03',
        title: '自托管信息仪表盘为什么重新成为热门选择？',
        meta: '619 万热度',
        tag: '效率',
        summary: '掌控数据源、历史归档与推送策略，让信息流回归安静可控的节奏。',
      },
    ],
  },
  {
    id: 'cls',
    label: '财联社',
    endpoint: 'GET /hot-lists/cls?limit=3',
    sourceLabel: '财联社头条 · 财经',
    accent: '#e85d3f',
    items: [
      {
        rank: '01',
        title: '云厂商上调算力基础设施年度资本开支预期',
        meta: '头条快讯',
        tag: '算力链',
        summary: '推理需求加速放量，带动高速互联、液冷与服务器电源环节景气回升。',
      },
      {
        rank: '02',
        title: '先进封装与测试设备订单能见度持续提升',
        meta: '产业动态',
        tag: '半导体',
        summary: '多家头部厂商披露新签合同增长，国产替代主线保持稳健推进。',
      },
      {
        rank: '03',
        title: '机构关注智能终端与端侧 AI 换机周期兑现',
        meta: '市场焦点',
        tag: '消费电子',
        summary: '端侧模型与多模态交互成为旗舰新品核心卖点，驱动配件升级。',
      },
    ],
  },
  {
    id: 'monitor',
    label: '智能监控',
    endpoint: 'RULE · 马斯克 SpaceX 动态',
    sourceLabel: '智能监控 · AI 命中',
    accent: '#2f856d',
    items: [
      {
        rank: '01',
        title: '星舰新一轮轨道级试飞进入发射窗口准备',
        meta: 'X 帖子 · 高紧急',
        tag: 'AI 命中',
        summary: '已自动调用 Tavily 补充 FAA 通告与隔热瓦迭代背景，附 2 条参考链接。',
      },
      {
        rank: '02',
        title: '央行释放逆周期调节与流动性支持信号',
        meta: '财联社 · 15m 合并',
        tag: '快讯预警',
        summary: '关键词粗筛后经批量 AI 判定命中，自动生成顶部动态总览合并发信。',
      },
      {
        rank: '03',
        title: '跨零点静音时段：非紧急命中顺延为晨间汇总',
        meta: '23:00–07:30',
        tag: '静音保护',
        summary: '支持管理后台在线一键启停与历史数据只读试跑，无需改 .env 或重启。',
      },
    ],
  },
  {
    id: 'brief',
    label: 'AI 简报',
    endpoint: 'GET /api/briefs/latest',
    sourceLabel: 'AI 每日简报 · 结构化',
    accent: '#7c5cbf',
    items: [
      {
        rank: 'AI',
        title: '今日主线：推理降本推动应用端与算力端共振',
        meta: '含 12 组检索证据',
        tag: '产业摘要',
        summary: '综合财联社、华尔街见闻与金十数据，自动去重并关联核心产业环节。',
      },
      {
        rank: '02',
        title: '数据覆盖：已按设定时区完成多平台增量入库',
        meta: 'MongoDB 归档',
        tag: '可追溯',
        summary: '保留首次收录快照、引用编号与原始链接，支持按日期与关键词回溯。',
      },
      {
        rank: '03',
        title: '多渠道推送：邮箱、飞书、钉钉与 Telegram 就绪',
        meta: '自动调度',
        tag: '交付',
        summary: '成功或失败均按策略分发通知，支持手动试跑与定时任务审计记录。',
      },
    ],
  },
];

export const heroCommands: HeroCommandItem[] = [
  {
    id: 'cli',
    label: 'CLI',
    display: 'npx @ttkit/daily-hot-api start',
    copyText: 'npx @ttkit/daily-hot-api start',
  },
  {
    id: 'skill',
    label: 'Agent Skill',
    display: 'npx skills add HelTi/daily-hot-api --skill daily-hot-api -g',
    copyText: 'npx skills add HelTi/daily-hot-api --skill daily-hot-api -g',
  },
  {
    id: 'docker',
    label: 'Docker',
    display: 'docker pull ttkit/daily-hot-api:latest',
    copyText: 'docker pull ttkit/daily-hot-api:latest',
  },
];

export const heroTiles: HeroTile[] = [
  {
    id: 'sources',
    title: '69 Sources',
    label: '多源热榜',
    caption: '覆盖综合、科技、财经、娱乐与国际平台，统一接口返回。',
    icon: 'sources',
    tint: '#e7eeff',
    tintDark: '#232e4d',
    side: '#c8d5f5',
    edge: '#aebee8',
    ink: '#3f58a8',
    href: '#platforms',
    positionClass: 'tile-sources',
    delay: '0s',
    floatDuration: '6.2s',
  },
  {
    id: 'brief',
    title: 'AI Brief',
    label: 'AI 简报',
    caption: '支持产业每日简报、多板块新闻简报与单条热点 AI 解读。',
    icon: 'brief',
    tint: '#fff0e8',
    tintDark: '#3f2820',
    side: '#f3d0bd',
    edge: '#e4b79e',
    ink: '#c9532b',
    href: '/guide/daily-brief',
    positionClass: 'tile-brief',
    delay: '-1.3s',
    floatDuration: '6.8s',
  },
  {
    id: 'workflow',
    title: 'Workflow',
    label: '简报工作流',
    caption: '7 类节点画布编排，自动交付 /feeds 阅读页与版本化 JSON API。',
    icon: 'workflow',
    tint: '#e2f2f5',
    tintDark: '#1b353c',
    side: '#bedce3',
    edge: '#a1cad3',
    ink: '#2d6878',
    href: '/guide/brief-workflow',
    positionClass: 'tile-workflow',
    delay: '-2.6s',
    floatDuration: '7.2s',
  },
  {
    id: 'admin',
    title: 'Admin UI',
    label: '管理后台',
    caption: '总览健康态势、31 项运行时热更新配置、在线启停智能监控与 5 大通知渠道。',
    icon: 'admin',
    tint: '#efeaf9',
    tintDark: '#2d2445',
    side: '#d6caee',
    edge: '#c0b0e0',
    ink: '#634d96',
    href: '/guide/admin-console',
    positionClass: 'tile-admin',
    delay: '-0.8s',
    floatDuration: '6.5s',
  },
  {
    id: 'cli',
    title: 'CLI',
    label: '命令行',
    caption: '全局安装 @ttkit/daily-hot-api，一条命令启停与管理后台进程。',
    icon: 'cli',
    tint: '#e2f3eb',
    tintDark: '#1a362a',
    side: '#bedfce',
    edge: '#9ecbb7',
    ink: '#2f6d54',
    href: '/guide/cli',
    positionClass: 'tile-cli',
    delay: '-3.1s',
    floatDuration: '5.9s',
  },
  {
    id: 'skill',
    title: 'Skill',
    label: 'Agent Skill',
    caption: '内置标准 Skill，直接接入 Claude Code、Codex 与 Cursor。',
    icon: 'skill',
    tint: '#fbf1d7',
    tintDark: '#3c3119',
    side: '#ead8ad',
    edge: '#d9c38c',
    ink: '#8b6423',
    href: '/guide/agent-skill',
    positionClass: 'tile-skill',
    delay: '-2.1s',
    floatDuration: '7.0s',
  },
];

export const galleryCards: GalleryCard[] = [
  {
    id: 'hot-live',
    title: '实时热点与 AI 解读',
    subtitle: '69 个平台快速切换 · 收藏筛选 · 单条深度解读',
    description: '支持子分类、强刷与关键词检索；配置模型密钥后可为任意热点生成带检索证据的解读，自动缓存 6 小时。',
    image: '/images/admin/hot-live.png',
    alt: '实时热点与 AI 解读管理界面',
    href: '/guide/hot-lists',
    linkText: '获取热榜指南',
    badge: '实时热榜',
    tint: '#e3eafb',
    ink: '#3e5694',
    tintDark: '#1f2842',
    inkDark: '#9cb5f5',
  },
  {
    id: 'workflow-canvas',
    title: '自定义简报工作流画布',
    subtitle: '7 类节点可视化编排 · 即时校验 · 实时试跑',
    description: '把网页搜索、官网核验、站内热榜、历史快照、筛选、AI 提炼与行投影串联成可版本化的自动化流水线。',
    image: '/images/workflows/workflow-canvas.png',
    alt: '自定义简报工作流画布编辑器',
    href: '/guide/brief-workflow',
    linkText: '了解工作流',
    badge: '工作流',
    tint: '#dceef2',
    ink: '#316070',
    tintDark: '#1b3138',
    inkDark: '#87cadb',
  },
  {
    id: 'monitors',
    title: 'AI 智能监控与联网预警',
    subtitle: 'X 帖子 + 热榜双源 · 命中联网补背景 · 合并邮件与静音时段',
    description: '用自然语言定义监控条件，经内存粗筛与批量 AI 判定后按需联网补充背景；支持历史试跑预览与管理后台在线一键启停。',
    image: '/images/admin/monitors-rules.png',
    alt: 'AI 智能监控规则与运行概览界面',
    href: '/guide/monitors',
    linkText: '查看智能监控指南',
    badge: '智能监控',
    tint: '#dff3eb',
    ink: '#246952',
    tintDark: '#17332a',
    inkDark: '#82d9b8',
  },
  {
    id: 'dashboard',
    title: '服务总览 Dashboard',
    subtitle: '健康态势 · 今日产出 · 采集遥测 · 额度护栏',
    description: '登录后直达全局视角，实时掌握热榜入库、活跃来源、调度心跳、基础设施状态与待处理事项一键下钻。',
    image: '/images/admin/dashboard.png',
    alt: '管理后台服务总览仪表盘',
    href: '/guide/admin-console',
    linkText: '打开管理后台',
    badge: '总览监控',
    tint: '#f9eadf',
    ink: '#9a4e2c',
    tintDark: '#36231a',
    inkDark: '#f2ac8b',
  },
  {
    id: 'workflow-reader',
    title: '公开阅读页与版本化 API',
    subtitle: '/feeds/{slug} · 不可变期次 · JSON Schema v1',
    description: '每个上线栏目同时面向人与程序交付：干净的阅读页、固定期次链接与带覆盖状态头的只读 JSON API。',
    image: '/images/workflows/workflow-reader.png',
    alt: '自定义简报公开阅读页',
    href: '/guide/brief-workflow',
    linkText: '查看交付契约',
    badge: '公开交付',
    tint: '#ebe5f8',
    ink: '#644f94',
    tintDark: '#272038',
    inkDark: '#c0aee8',
  },
  {
    id: 'hot-history',
    title: '热点历史检索与手动抓取',
    subtitle: 'MongoDB 首次快照归档 · 多条件分页排序',
    description: '按关键词、来源与日期范围精准回溯已存热榜，支持一键提交手动抓取并与定时任务共用执行审计记录。',
    image: '/images/admin/hot-history.png',
    alt: '热点历史检索与手动抓取页面',
    href: '/guide/history',
    linkText: '查询历史指南',
    badge: '历史归档',
    tint: '#e6eedb',
    ink: '#4b6639',
    tintDark: '#222d1b',
    inkDark: '#a9cc8e',
  },
  {
    id: 'tasks-custom',
    title: '私人定时任务与多渠道推送',
    subtitle: '私有上下文 · 去重记忆 · 双源行情 · 自动简报',
    description: '为个人定制每日 AI 报告，支持近几天主题去重、上期摘要连续跟踪，并按计划并行推送至选定通知渠道。',
    image: '/images/admin/tasks-custom.png',
    alt: '自定义定时任务配置列表',
    href: '/guide/scheduler',
    linkText: '管理定时任务',
    badge: '智能调度',
    tint: '#f7e4ec',
    ink: '#8f4f70',
    tintDark: '#36202b',
    inkDark: '#e4a3c3',
  },
  {
    id: 'x-posts',
    title: 'X 帖子监控与增量归档',
    subtitle: '本地只读存档 · 引用帖快照 · 日额度护栏',
    description: '按公开账号独立间隔增量拉取帖子并存入 MongoDB，访客端零供应商额度消耗，账号异常自动暂停复核。',
    image: '/images/admin/x-posts-archive.png',
    alt: 'X 帖子监控与本地存档浏览页',
    href: '/development/x-posts-design',
    linkText: '查看设计说明',
    badge: 'X 监控',
    tint: '#dff0e8',
    ink: '#386557',
    tintDark: '#1b312a',
    inkDark: '#8ecbb5',
  },
];

export const ecosystemTabs: EcosystemTab[] = [
  {
    id: 'workflow',
    label: '工作流与公开交付',
    kicker: 'WORKFLOW · READER · JSON API',
    title: '一条流水线，同时交付给人阅读与程序调用。',
    summary: '多栏目并行编排，已发布期次不可变且支持撤回。',
    detail: '内置 4 套开箱模板（热榜 AI 精选、搜索线索追踪、官方公告核验、纯数据聚合），校验通过后即刻发布公开阅读页与版本化 API。',
    primaryImage: '/images/workflows/workflow-canvas.png',
    primaryAlt: '工作流画布主视图',
    secondaryImage: '/images/workflows/workflow-reader.png',
    secondaryAlt: '工作流公开阅读页副视图',
    badges: ['7 类画布节点', '/feeds/{slug}', 'JSON Schema v1'],
    href: '/guide/brief-workflow',
    linkText: '阅读工作流文档',
  },
  {
    id: 'monitors',
    label: 'AI 智能监控',
    kicker: 'MONITORS · AI FILTER · WEB ENRICH',
    title: 'X 帖子与热榜双源监听，命中即联网补背景并合并推送。',
    summary: '零成本预筛 + 批量 AI 语义判定，管理后台在线一键启停，无需改 .env 或重启。',
    detail: '内置 3 套监控模板与历史数据只读试跑；命中后按需调用 Tavily / DeepSeek 补充事件背景，支持按规则短窗合并邮件与跨零点静音时段夜间汇总。',
    primaryImage: '/images/admin/monitors-rules.png',
    primaryAlt: '智能监控规则列表主视图',
    secondaryImage: '/images/admin/monitors-hits.png',
    secondaryAlt: '智能监控命中与联网背景详情副视图',
    badges: ['X 帖子 + 热榜双源', '命中联网补背景', '合并邮件 · 静音时段'],
    href: '/guide/monitors',
    linkText: '阅读智能监控指南',
  },
  {
    id: 'config',
    label: '热更新与通知矩阵',
    kicker: 'SETTINGS · NOTIFICATIONS',
    title: '不改 .env、不重启服务，在线调整全部核心策略。',
    summary: '7 大分组 31 项运行时配置，密钥只写不读并支持变更审计。',
    detail: '邮箱 SMTP、飞书、钉钉、Telegram 与自定义 Webhook 五大通知渠道支持卡片式管理、逐渠道连通性测试与内置 SSRF 防护。',
    primaryImage: '/images/admin/settings-notifications.png',
    primaryAlt: '消息通知与运行时配置界面',
    secondaryImage: '/images/admin/dashboard.png',
    secondaryAlt: '服务总览仪表盘副视图',
    badges: ['31 项热更新配置', '5 大通知渠道', 'SSRF 防护'],
    href: '/guide/admin-console',
    linkText: '查看管理后台文档',
  },
  {
    id: 'observability',
    label: '漏斗追溯与历史归档',
    kicker: 'TRACE · EVIDENCE · HISTORY',
    title: '每一条 AI 提炼结论，都可回溯到原始证据与节点。',
    summary: '记录节点产出漏斗、原始引用、Token 用量与执行耗时。',
    detail: '结合 MongoDB 首次快照归档与任务中心审计日志，无论是热榜抓取、每日简报还是工作流试跑，都清晰可查。',
    primaryImage: '/images/workflows/workflow-run.png',
    primaryAlt: '工作流运行详情与节点漏斗',
    secondaryImage: '/images/admin/hot-history.png',
    secondaryAlt: '热点历史检索副视图',
    badges: ['节点漏斗诊断', '证据引用校验', 'MongoDB 归档'],
    href: '/guide/history',
    linkText: '查看历史与追溯',
  },
];

export const accessModes: AccessMode[] = [
  {
    id: 'api',
    title: 'REST API & RSS',
    badge: 'HTTP · JSON',
    description: '统一接口返回实时热榜、历史检索、两类 AI 简报与版本化 /api/feeds，支持按来源输出 RSS 订阅。',
    href: '/reference/api',
  },
  {
    id: 'cli',
    title: '全局 CLI 工具',
    badge: 'npm · CLI',
    description: '发布包 @ttkit/daily-hot-api，内置 start / stop / status / restart / logs，零配置拉起前台或后台服务。',
    href: '/guide/cli',
  },
  {
    id: 'skill',
    title: 'Agent Skill',
    badge: 'Claude · Codex',
    description: '符合 Agent Skills 规范，一行命令装入 Claude Code、Codex、Cursor，在对话中直查热点与简报。',
    href: '/guide/agent-skill',
  },
  {
    id: 'docker',
    title: 'Docker & PM2',
    badge: 'Node 24 · 自托管',
    description: '官方镜像与 Compose 编排即拉即用，Redis 缺失自动降级内存缓存，数据与配置完全掌握在自己手中。',
    href: '/operations/docker',
  },
];

export const capabilities: CapabilityItem[] = [
  {
    title: '双轨 AI 简报与工作流',
    description: 'AI 每日简报聚焦产业与 A 股关联；通用新闻简报覆盖四大板块，并可通过画布工作流自定义公开栏目。',
  },
  {
    title: 'AI 智能监控与联网预警',
    description: '监听 X 帖子与热榜快讯新内容，内存粗筛 + 批量 AI 判定 + 命中联网补背景，支持合并邮件与跨零点静音汇总。',
  },
  {
    title: '7 组 31 项热更新与审计',
    description: '支持在线启停智能监控与调整业务策略，「继承启动值 / 后台覆盖」带乐观锁保护与完整变更审计。',
  },
  {
    title: '多渠道推送与插件化扩展',
    description: '支持邮箱、飞书、钉钉、Telegram 与 Webhook 并行推送，基于 @HotSource 装饰器快速扩展新平台。',
  },
];

export const platformRows: PlatformChip[][] = [
  [
    { name: '知乎', id: 'zhihu', color: '#4a6cf7' },
    { name: '微博', id: 'weibo', color: '#e85d3f' },
    { name: '百度', id: 'baidu', color: '#3b6fe8' },
    { name: '哔哩哔哩', id: 'bilibili', color: '#e96d9a' },
    { name: '抖音', id: 'douyin', color: '#364152' },
    { name: '今日头条', id: 'toutiao', color: '#d94f33' },
    { name: '腾讯新闻', id: 'qq-news', color: '#3e7bd6' },
    { name: '澎湃新闻', id: 'thepaper', color: '#5c6b82' },
    { name: '百度贴吧', id: 'tieba', color: '#5072e5' },
    { name: '虎扑', id: 'hupu', color: '#c84b4b' },
    { name: '网易新闻', id: 'netease-news', color: '#d14334' },
    { name: '快手', id: 'kuaishou', color: '#f07b3f' },
  ],
  [
    { name: 'GitHub', id: 'github', color: '#2f3640' },
    { name: 'Hacker News', id: 'hackernews', color: '#e86f2c' },
    { name: 'Hugging Face', id: 'huggingface', color: '#d49a2a' },
    { name: 'Product Hunt', id: 'producthunt', color: '#da552f' },
    { name: '36氪', id: '36kr', color: '#3f6fd8' },
    { name: '掘金', id: 'juejin', color: '#2b80ff' },
    { name: 'V2EX', id: 'v2ex', color: '#526074' },
    { name: 'IT之家', id: 'ithome', color: '#c94035' },
    { name: '少数派', id: 'sspai', color: '#d64541' },
    { name: 'HelloGitHub', id: 'hellogithub', color: '#3474d6' },
    { name: 'Linux.do', id: 'linuxdo', color: '#475569' },
    { name: '极客公园', id: 'geekpark', color: '#2f856d' },
  ],
  [
    { name: '财联社', id: 'cls', color: '#d94f33' },
    { name: '华尔街见闻', id: 'wallstreet', color: '#3566a8' },
    { name: '金十数据', id: 'jin10', color: '#2c6ed5' },
    { name: '同花顺财经', id: 'tonghuashun', color: '#cc4438' },
    { name: '东方财富热股', id: 'eastmoney-stock', color: '#e07a2f' },
    { name: '第一财经', id: 'yicai', color: '#2b5f9e' },
    { name: 'Google Trends', id: 'google-trends', color: '#4285f4' },
    { name: 'App Store', id: 'app-store', color: '#2b7de9' },
    { name: '猫眼实时票房', id: 'maoyan', color: '#d93f3b' },
    { name: '网易云音乐', id: 'netease-music', color: '#d43c33' },
    { name: 'QQ 音乐', id: 'qq-music', color: '#28a768' },
    { name: '豆瓣电影', id: 'douban-movie', color: '#3a8c57' },
  ],
];

export const deployTabs: DeployTab[] = [
  {
    id: 'cli',
    label: 'CLI 命令行',
    badge: '@ttkit/daily-hot-api',
    description: '无需克隆仓库，直接通过 npm 或 npx 在前台或后台启动热榜 API 服务。',
    code: `npm install -g @ttkit/daily-hot-api

# 前台启动（默认端口 6689）
daily-hot-api

# 后台运行与进程管理
daily-hot-api start -d
daily-hot-api status
daily-hot-api logs -f`,
    hint: '环境要求：Node.js >= 24。状态与日志默认存于 ~/.daily-hot-api。',
    docHref: '/guide/cli',
    docLabel: '查看 CLI 完整文档',
  },
  {
    id: 'skill',
    label: 'Agent Skill',
    badge: 'Claude · Codex · Cursor',
    description: '将热榜、历史与只读简报能力直接安装给你的编程或个人 AI Agent。',
    code: `# 用户级安装（所有项目可用）
npx skills add HelTi/daily-hot-api --skill daily-hot-api -g

# 安装后即可直接对话提问：
# "今天微博、知乎、GitHub 都有什么热点？各取前 10 条。"`,
    hint: '默认自动拉起零配置本地隔离实例，无需提前配置 API Key。',
    docHref: '/guide/agent-skill',
    docLabel: '查看 Agent Skill 文档',
  },
  {
    id: 'docker',
    label: 'Docker 容器',
    badge: 'ttkit/daily-hot-api',
    description: '生产镜像内置 NODE_ENV=production，传入 MONGODB_URI 即可一键启动。',
    code: `docker pull ttkit/daily-hot-api:latest

docker run --restart always -p 6689:6689 -d \\
  -e MONGODB_URI=mongodb://<mongo-host>:27017/daily-hot-api \\
  ttkit/daily-hot-api:latest`,
    hint: '可配合 Redis 与 MongoDB 组成完整数据归档与管理后台环境。',
    docHref: '/operations/docker',
    docLabel: '查看 Docker 部署文档',
  },
  {
    id: 'source',
    label: '源码本地开发',
    badge: 'NestJS 11 + React',
    description: '拉取仓库即可本地调试服务端、管理后台与文档站。',
    code: `git clone https://github.com/HelTi/daily-hot-api.git
cd daily-hot-api
corepack enable pnpm && pnpm install --frozen-lockfile
cp .env.example .env

pnpm run dev        # 服务端开发模式
pnpm run dev:admin  # 管理后台（另开终端）`,
    hint: '生产构建执行 pnpm run build && pnpm run start:prod。',
    docHref: '/guide/getting-started',
    docLabel: '查看快速开始指南',
  },
];

export const quickLinks: QuickLinkCard[] = [
  {
    title: '快速开始',
    subtitle: '完成环境配置并启动你的首个热榜服务',
    badge: 'GUIDE',
    href: '/guide/getting-started',
  },
  {
    title: '自定义简报工作流',
    subtitle: '画布编排、试跑校验与公开 Feed 上线',
    badge: 'WORKFLOW',
    href: '/guide/brief-workflow',
  },
  {
    title: 'AI 智能监控',
    subtitle: '双源 AI 条件过滤、联网补背景与邮件合并预警',
    badge: 'MONITOR',
    href: '/guide/monitors',
  },
  {
    title: 'Docker 部署运维',
    subtitle: '容器编排、数据卷备份与故障排查手册',
    badge: 'OPS',
    href: '/operations/docker',
  },
];
