# Admin Web 前端约定

本文件覆盖 `apps/admin-web/`（私有 React 19 + antd 6 + `@ant-design/icons` + Vite 工作区，构建产物由 `scripts/copy-admin.mjs` 复制到 `dist/admin-web/`）。设计参考见 `docs/development/admin-console-design.md` 与 `docs/development/admin-dashboard-design.md`。

## 核心不变量

- 路由采用自写 hash 路由（`apps/admin-web/src/router.tsx`），**不要引入 `react-router`**。
- 引用服务端契约时，**只允许 `import type`** 引入 `src/admin/contracts.ts`，禁止带入任何服务端运行时依赖。
- **门控与动态渲染**：简报工作流菜单与路由仅在会话 `workflowsEnabled === true` 时挂载；任务中心任务列表按服务端响应渲染，不要写死任务数量。
- 正常用户流禁止请求 `includeDebug=true`；密钥类配置按只写不读处理，不要假设接口会回显原值。
- 表单提交写请求须携带 JSON 请求体与 CSRF 头（遵循现有 API client 封装），冲突（`409`）按 `currentRevision` 提示用户刷新。

## 验证

```bash
pnpm run test:admin
pnpm run build:admin
pnpm run lint
```

- `pnpm run test:admin` 运行纯前端 Jest 用例（工作流画布辅助函数、排期 revision 等），不依赖 MongoDB。
