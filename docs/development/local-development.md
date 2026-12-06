# 本地开发

## 准备环境

源码开发使用 Node.js 24 和根目录 `package.json` 指定的 pnpm 版本。工作区包括根目录的 NestJS 服务端和 `apps/admin-web` 中的私有 React + Vite 应用。

```bash
corepack enable pnpm
pnpm install --frozen-lockfile
cp .env.example .env
```

开发时建议关闭自动任务：

```dotenv
SCHEDULER_AUTO_START=false
BRIEF_ENABLED=false
```

## 管理后台开发

管理后台是 `apps/admin-web` 里的私有 React + Vite 应用，开发时前后端分两个进程；生产构建时前端产物会复制到服务端的 `dist/admin-web/`。在根目录 `.env` 里启用管理模式：

```dotenv
ADMIN_MODE=manage
ADMIN_USERNAME=admin
ADMIN_PASSWORD=<至少 16 个字符的本地开发密码>
ADMIN_ORIGIN=http://127.0.0.1:5173
# 生成方式：openssl rand -base64 48 | tr '+/' '-_' | tr -d '='
ADMIN_SESSION_SECRET=<生成结果>
```

两个终端同时运行：

```bash
# 终端 1：NestJS，默认监听 6689
pnpm run dev

# 终端 2：Vite 开发服务器
pnpm run dev:admin
```

浏览器访问 `http://127.0.0.1:5173/admin/#/login`。开发服务器固定 `127.0.0.1:5173`、`strictPort: true`、`base: '/admin/'`，并把 `/api/admin` 代理到 `http://127.0.0.1:6689`。代理会保留浏览器发来的 `Origin`，所以 `ADMIN_ORIGIN` 必须与地址栏完全一致；不要混用 `localhost` 和 `127.0.0.1`，否则写请求会因 Origin 不匹配返回 403。

**端口不一致时**：Nest 默认 6689，如果 `.env` 把 `PORT` 改成了别的（例如 6688），Vite 的代理目标要同步：

```bash
ADMIN_API_TARGET=http://127.0.0.1:6688 pnpm run dev:admin
```

代理目标只从进程环境变量读取，不读仓库根 `.env`（那是含密钥的服务端配置）。

**不启 Vite、直接访问 Nest** 也可以：静态资源在 `manage` 模式下由 Nest 自己托管，此时 `ADMIN_ORIGIN` 必须写成你地址栏里的地址，例如访问 `http://localhost:6688/admin/#/login` 就配 `ADMIN_ORIGIN=http://localhost:6688`。改完 `.env` 要重启服务（`nest --watch` 不监听 `.env`）。

调试验证生产构建形态时，先 `pnpm run build`（构建前端并复制到 `dist/admin-web/`），再用 `ADMIN_ORIGIN=http://127.0.0.1:6689 pnpm run start:prod` 启动，访问 `http://127.0.0.1:6689/admin/`。

前端通过 `apps/admin-web/tsconfig.json` 的 `@contracts` 别名引用 `src/admin/contracts.ts`，只能 `import type`；`contracts.ts` 不允许引入任何运行时依赖。接口契约、字段范围与校验以 `src/admin/contracts.ts` 和 `src/runtime-settings/settings.registry.ts` 为准，前端不重复实现。

## 常用命令

| 命令 | 用途 |
| --- | --- |
| `pnpm run dev` | 监听源码并启动 NestJS |
| `pnpm run dev:admin` | 单独启动管理前端开发服务器，访问 `http://127.0.0.1:5173/admin/` |
| `pnpm run build:server` / `pnpm run build:admin` | 独立构建服务端或前端 |
| `pnpm run build` | 构建两个包并将前端静态资源复制到 `dist/admin-web/` |
| `pnpm run test:package` | 构建后在临时目录用 npm 全局安装打包结果，验证 CLI 和 Skill 的真实调用 |
| `pnpm run start:prod` | 运行已构建的生产代码 |
| `pnpm exec eslint "src/**/*.ts"` | 检查业务源码 |
| `pnpm test` | 运行 Jest 单元测试 |
| `pnpm run test:e2e` | 运行端到端测试（workflows 与 x-posts 用例需要 `WORKFLOWS_TEST_MONGO_URI` / `X_POSTS_TEST_MONGO_URI` 指向可用 MongoDB，缺变量时整组 skip） |
| `pnpm run test:admin` | 运行 `apps/admin-web` 的纯前端 Jest 用例（工作流画布辅助函数、排期 revision 等），不需要 MongoDB |
| `pnpm run docs:dev` | 启动 VitePress 文档开发服务 |
| `pnpm run docs:build` | 构建静态文档 |
| `pnpm run docs:preview` | 预览文档构建产物 |

`pnpm run lint` 检查服务端、测试和前端。

## 推荐验证顺序

修改服务源码后：

```bash
pnpm run build
pnpm exec eslint "src/**/*.ts"
pnpm run test:admin
```

需要跑真实数据库的端到端测试时，先启动或指向一个 MongoDB 6.0 实例：

```bash
WORKFLOWS_TEST_MONGO_URI=mongodb://127.0.0.1:27017 X_POSTS_TEST_MONGO_URI=mongodb://127.0.0.1:27017 \
  pnpm run test:e2e --runInBand
```

`WORKFLOWS_TEST_MONGO_URI` 缺失时 `test/workflows.e2e-spec.ts` 会整组 skip（不是失败），CI 通过 job 级 env 指向 `mongo:6.0` service。

修改文档后：

```bash
pnpm run docs:build
pnpm run docs:preview
```

修改路由或每日简报后，可在其他端口做临时验证，避免占用现有服务端口：

```bash
PORT=6699 BRIEF_ENABLED=false pnpm run start:prod
```

另一个终端执行：

```bash
curl http://localhost:6699/health
curl http://localhost:6699/api/briefs/config
```

## 代码组织约定

- 控制器负责 HTTP 参数和返回格式，业务逻辑放在 Service。
- MongoDB 操作放在 Repository，不要在控制器直接访问 Model。
- 新环境变量同步更新配置加载、配置校验、`.env.example` 和文档。
- 新功能应更新 `docs/` 中对应页面；没有合适页面时再创建聚焦的新文档。
- 前端接口默认不返回体积较大的调试字段。
- 不在日志、测试快照或文档中写入真实 API Key。

## 文档开发

VitePress 直接以 `docs/` 为内容根目录：

```bash
pnpm run docs:dev
```

导航和侧边栏配置位于 `docs/.vitepress/config.mts`。新增页面后应同时把它加入适当的侧边栏分组，并确保内部链接使用以 `/` 开头的文档路由。

GitHub Pages 项目地址使用子路径 `/daily-hot-api/`。不要删除 VitePress 的 `base` 配置，否则线上静态资源会出现 404。
