import { defineConfig } from 'vitepress';

export default defineConfig({
  lang: 'zh-CN',
  title: 'Daily Hot API',
  description: '每日热榜聚合、历史热点、AI 简报与智能监控 API 文档',
  base: '/daily-hot-api/',
  lastUpdated: true,
  head: [
    ['meta', { name: 'theme-color', content: '#e85d3f' }],
    ['meta', { name: 'referrer', content: 'no-referrer-when-downgrade' }],
    ['link', { rel: 'icon', type: 'image/png', href: '/daily-hot-api/logo.png' }],
  ],
  themeConfig: {
    logo: '/logo.png',
    nav: [
      { text: '使用指南', link: '/guide/getting-started' },
      { text: 'API 参考', link: '/reference/api' },
      { text: '开发指南', link: '/development/architecture' },
      { text: '部署运维', link: '/operations/docker' },
    ],
    sidebar: {
      '/guide/': [
        {
          text: '开始使用',
          items: [
            { text: '快速开始', link: '/guide/getting-started' },
            { text: '环境配置', link: '/guide/configuration' },
            { text: '命令行工具', link: '/guide/cli' },
            { text: 'Agent Skill', link: '/guide/agent-skill' },
            { text: '获取热榜', link: '/guide/hot-lists' },
          ],
        },
        {
          text: '功能指南',
          items: [
            { text: '历史热点', link: '/guide/history' },
            { text: '定时任务', link: '/guide/scheduler' },
            { text: '管理后台', link: '/guide/admin-console' },
            { text: 'AI 每日简报', link: '/guide/daily-brief' },
            { text: '通用新闻简报', link: '/guide/news-brief' },
            { text: '自定义简报工作流', link: '/guide/brief-workflow' },
            { text: '智能监控', link: '/guide/monitors' },
          ],
        },
      ],
      '/reference/': [
        {
          text: '参考',
          items: [
            { text: 'API 接口', link: '/reference/api' },
            { text: '环境变量', link: '/reference/environment-variables' },
            { text: '数据结构', link: '/reference/data-structures' },
          ],
        },
      ],
      '/development/': [
        {
          text: '开发指南',
          items: [
            { text: '系统架构', link: '/development/architecture' },
            { text: '管理后台设计', link: '/development/admin-console-design' },
            {
              text: '管理后台 Dashboard 设计',
              link: '/development/admin-dashboard-design',
            },
            { text: '管理后台与运行时配置', link: '/development/admin-console' },
            { text: '本地开发', link: '/development/local-development' },
            { text: '添加热榜源', link: '/development/add-hot-source' },
            { text: '数据库与缓存', link: '/development/database-and-cache' },
            { text: '调度器实现', link: '/development/scheduler' },
            { text: 'Agent Skill 维护', link: '/development/agent-skill' },
            {
              text: '每日简报前端接入',
              link: '/development/daily-brief-frontend',
            },
            {
              text: '新闻简报前端接入',
              link: '/development/news-brief-frontend',
            },
            {
              text: '自定义简报工作流产品与体验评审',
              link: '/development/brief-workflow-product',
            },
            {
              text: '自定义简报工作流技术架构',
              link: '/development/brief-workflow-architecture',
            },
            {
              text: '自定义简报工作流实施与验收',
              link: '/development/brief-workflow-implementation',
            },
            {
              text: '自定义简报工作流产品复核',
              link: '/development/brief-workflow-product-review',
            },
            { text: 'X 帖子模块设计', link: '/development/x-posts-design' },
            { text: '智能监控模块', link: '/development/monitors' },
            { text: '消息通知模块', link: '/development/notifications' },
            { text: '自定义定时任务', link: '/development/custom-tasks' },
            {
              text: '架构评审与优化建议',
              link: '/development/architecture-review',
            },
          ],
        },
        {
          text: '数据源维护',
          items: [
            {
              text: 'App Store 榜单',
              link: '/development/sources/app-store',
            },
            {
              text: '东方财富热股排行',
              link: '/development/sources/eastmoney-stock',
            },
            {
              text: 'Google Trends',
              link: '/development/sources/google-trends',
            },
            {
              text: 'Hugging Face',
              link: '/development/sources/huggingface',
            },
            { text: '京东热销总榜', link: '/development/sources/jd' },
            {
              text: '猫眼实时票房榜',
              link: '/development/sources/maoyan',
            },
            {
              text: '网易云音乐榜单',
              link: '/development/sources/netease-music',
            },
            {
              text: 'QQ 音乐榜单',
              link: '/development/sources/qq-music',
            },
          ],
        },
      ],
      '/operations/': [
        {
          text: '部署运维',
          items: [
            { text: 'Docker 部署', link: '/operations/docker' },
            { text: 'PM2 部署', link: '/operations/pm2' },
            { text: '数据卷与备份', link: '/operations/volumes' },
            { text: '故障排查', link: '/operations/troubleshooting' },
          ],
        },
      ],
    },
    socialLinks: [
      { icon: 'github', link: 'https://github.com/HelTi/daily-hot-api' },
    ],
    search: {
      provider: 'local',
      options: {
        translations: {
          button: { buttonText: '搜索文档', buttonAriaLabel: '搜索文档' },
          modal: {
            noResultsText: '没有找到相关结果',
            resetButtonTitle: '清除查询',
            footer: {
              selectText: '选择',
              navigateText: '切换',
              closeText: '关闭',
            },
          },
        },
      },
    },
    editLink: {
      pattern:
        'https://github.com/HelTi/daily-hot-api/edit/main/docs/:path',
      text: '在 GitHub 上编辑此页',
    },
    lastUpdated: {
      text: '最后更新于',
      formatOptions: {
        dateStyle: 'medium',
        timeStyle: 'short',
      },
    },
    docFooter: {
      prev: '上一篇',
      next: '下一篇',
    },
    outline: {
      level: [2, 3],
      label: '本页目录',
    },
    returnToTopLabel: '返回顶部',
    sidebarMenuLabel: '菜单',
    darkModeSwitchLabel: '主题',
    lightModeSwitchTitle: '切换到浅色模式',
    darkModeSwitchTitle: '切换到深色模式',
    footer: {
      message: '仅供技术研究与开发测试使用',
      copyright: 'Released under the MIT License',
    },
  },
});
