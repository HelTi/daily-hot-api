---
layout: home

hero:
  name: Daily Hot API
  text: 每日热榜聚合与智能简报服务
  tagline: 聚合多平台热点，保存历史数据，并通过 AI 生成每日产业简报。
  image:
    src: /logo.png
    alt: Daily Hot API
  actions:
    - theme: brand
      text: 快速开始
      link: /guide/getting-started
    - theme: alt
      text: 查看 API
      link: /reference/api

features:
  - icon: 🔥
    title: 多源热榜聚合
    details: 通过统一接口读取知乎、微博、B 站、财经媒体等多个来源的实时热榜。
    link: /guide/hot-lists
    linkText: 获取热榜
  - icon: 🗂️
    title: 历史热点
    details: 定时将热点保存到 MongoDB，支持关键词、来源、日期范围、分页和排序查询。
    link: /guide/history
    linkText: 查询历史
  - icon: 🤖
    title: AI 每日简报
    details: 使用可配置的 Tavily 或 DeepSeek 搜索补充证据，通过 OpenAI 兼容接口生成结构化产业与 A 股关联分析。
    link: /guide/daily-brief
    linkText: 生成简报
  - icon: 📰
    title: 通用新闻简报
    details: 按财经、综合新闻、科技、体育板块生成统一结构的新闻简报，支持多板块聚合读取与历史分页查询，可选搜索增强（默认关闭）。与 AI 每日简报并列，不做产业链和股票关联。
    link: /guide/news-brief
    linkText: 查看新闻简报
  - icon: 🧭
    title: 自定义简报工作流
    details: 用内置模板与可视化画布编排「取数 → 筛选 → AI 提炼 → 投影」，按栏目自己的计划生成结构化简报，并交付公开阅读页（/feeds）与版本化 JSON API（/api/feeds）；默认关闭，需要 MongoDB 与 ADMIN_MODE=read|manage。
    link: /guide/brief-workflow
    linkText: 了解工作流
  - icon: ⏱️
    title: 动态调度与通知
    details: 在管理后台为热榜抓取、两类简报、X 帖子扫描与工作流调度设置自动执行计划和成功/失败消息推送（指定渠道、是否含手动触发）；支持多渠道（邮箱、飞书、钉钉、Telegram、Webhook）并行推送与私人 AI 自定义定时任务。
    link: /guide/scheduler
    linkText: 管理任务
  - icon: 🧩
    title: 可扩展数据源
    details: 基于 NestJS DiscoveryService 和装饰器自动发现数据源，新增来源保持统一模式。
    link: /development/add-hot-source
    linkText: 添加数据源
  - icon: 🐳
    title: 灵活部署
    details: 支持本地、PM2 与 Docker Compose，Redis 和 MongoDB 可随服务一起运行。
    link: /operations/docker
    linkText: 部署服务
  - icon: 🛠️
    title: 管理后台
    details: 登录后默认进入「总览」：健康态势、待处理事项、今日产出、采集遥测与额度护栏；按 6 大分组调整 30 个运行时配置（含 X 帖子、共用模型接口地址与 API Key、5 大消息通知渠道，密钥与 Webhook 地址只写不读）并支持逐渠道测试；提供「实时热点」（含 AI 解读）、「热点历史」检索与手动抓取、「自定义任务」私人 AI 报告；MongoDB / Redis 连接参数通过「部署配置」管理（重启生效）。需要 MongoDB，默认关闭。
    link: /guide/admin-console
    linkText: 打开管理后台
  - icon: 🖥️
    title: 命令行工具
    details: 已发布 npm 包 @ttkit/daily-hot-api，全局安装后可用 daily-hot-api 命令在前台或后台启动服务，并用 stop/status/logs 管理进程。
    link: /guide/cli
    linkText: 使用 CLI
---

## 从这里开始

第一次使用，请先阅读[快速开始](/guide/getting-started)并完成环境配置。已经运行服务时，可以直接查看[API 接口参考](/reference/api)。

如果你准备贡献新的热榜来源或修改核心模块，从[系统架构](/development/architecture)开始会更高效。
