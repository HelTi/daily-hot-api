# CLI 与 npm 发布约定

本文件覆盖 `src/cli/`、`bin/daily-hot-api.js` 及 `@ttkit/daily-hot-api` 打包发布逻辑。完整使用说明见 `docs/guide/cli.md`。

## 包与发布约束

- 包名固定为 scoped `@ttkit/daily-hot-api`（与 npm 已有 `dailyhotapi` 冲突，**不要改回非 scoped**）；命令名 `daily-hot-api`。
- `package.json` 的 `files` 白名单必须保留 `bin/ dist/ views/ .env.example`（缺 `views/` 会导致全局安装后 `/` 渲染失败）；`main: dist/main.js`；`prepublishOnly` 自动执行 `pnpm run build`；`publishConfig.access: public`、`registry: https://registry.npmjs.org/`。
- 发布走 Trusted Publishing：`.github/workflows/publish.yml` 通过 GitHub Actions OIDC 发布（Trusted Publisher：`HelTi` / `daily-hot-api` / `publish.yml`），本地 token 发布仍可用。若新版本进入 npm staged 队列，需维护者在 npmjs.com 的 Staged Packages 用 2FA 审批。
- 不要在本文件写死当前版本号；版本以 `package.json` 和 npmjs 为准。

## 行为不变量

- `daily-hot-api`（无参数）等价 `start`，前台就地复用 `bootstrap()`；`start -d` 通过 `bin/daily-hot-api.js` 派生 detached 子进程，父进程轮询状态文件与 `/health`（最多 60 秒）后退出。
- `stop/status/restart` 依赖状态目录（默认 `~/.daily-hot-api`，`DAILY_HOT_API_HOME` / `--home` 可覆盖）中的 `daily-hot-api.json`；`logs` 只读 `<home>/logs/daily-hot-api.log`，不依赖状态文件。
- **PID 校验红线**：`processLooksLikeService(pid, { entry })` 只匹配状态文件记录的 `entry` 与包内 `bin/`、`dist/` 入口路径。**不要把裸包名加回 markers**——仓库目录、状态目录、日志路径均含 `daily-hot-api`，会误判其他进程。`ps` 不可用（Windows、受限沙箱）时退化为「存活即信任」。PID 存活但确认非本服务时，`stop`/`status` 保留状态文件并提示 `--force`；仅在进程已退出或状态文件损坏时自动清理。
- `restart` 在旧实例停止失败时直接中止，不会继续启动新进程。
- 后台日志超过 10 MB 时在下一次 `start -d` 打开日志前轮转为 `.log.1` ~ `.log.3`（运行期子进程继承 fd，无法换文件）；`logs --clear` 原地清空；前台模式输出到终端，不写日志文件。
- 配置优先级：`--config` > `DAILY_HOT_API_ENV_FILE` > `<cwd>/.env` > `<home>/.env`；端口：`--port` > `PORT` > `6689`；地址：`--host` > `HOST` > `0.0.0.0`。
- **`ADMIN_MODE` 例外**：在 CLI 启动路径只认选定的配置文件（缺省或留空即 `off`），不继承父进程导出的同名变量，防止运维 shell 的 `ADMIN_MODE=manage` 泄漏进 Agent Skill 的最小实例。直接 `node dist/main` 启动时仍按正常优先级。
- 绑定具体地址时，端口检查与 `/health` 探测必须使用 `probeHost()` 换算出的地址，否则会产生假阴性。
- **禁止使用 `--env-file`**：Node.js 24 会抢先解析该参数（即使在脚本路径之后），文件不存在时直接以退出码 9 失败。帮助与文档统一使用 `--config`（args 解析器保留 `--env-file` 兼容别名）。
- `/health` 判定必须校验响应体形状（`status` + `checks`），避免端口被其他服务占用时误判健康。
- `src/main.ts` 导出 `bootstrap()` 与 `resolveViewsDir()`，仅在 `require.main === module` 时自启；`app.listen(port, host)` 使用 `HOST`；模板目录优先从包根 `views/` 解析，`cwd/views` 兜底。
- 退出码：`0` 成功、`1` 运行错误、`2` 用法错误、`3` `status` 未运行。

## 联动与验证

- 修改 CLI 选项或行为时同步 `docs/guide/cli.md`、`src/cli/help.ts`；修改 `PORT` / `HOST` 默认值时还要同步 `src/cli/paths.ts` 与 `src/cli/env.ts`。
- 验证命令（涉及 CLI 或打包）：

```bash
pnpm run build && pnpm exec eslint "src/**/*.ts" && pnpm test && pnpm run test:cli && pnpm run pack:check && pnpm run test:package
```

- 手动生命周期验证须使用隔离状态目录与空闲端口（如 `DAILY_HOT_API_HOME=/tmp/dha-home`、`--port 6791`），避免影响开发者本机实例。
