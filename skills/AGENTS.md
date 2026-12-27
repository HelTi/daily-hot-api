# Agent Skill 维护约定

本文件覆盖 `skills/daily-hot-api/`、`test/skill/` 与 `evals/daily-hot-api/`。刻意放在 `skills/` 而非 `skills/daily-hot-api/`，避免 `npx skills add` 把维护者约定打包分发给终端用户。详细说明见 `docs/guide/agent-skill.md`、`docs/development/agent-skill.md`。

## 定位与核心不变量

- Skill 只读包装已发布的 `@ttkit/daily-hot-api` CLI，不修改 `src/` 业务代码，也不调用 `POST /api/briefs/generate`、`DELETE` 或 `scheduler/*` 写接口；`stop` 只停自己启动的实例。
- **`CLI_PIN` 与升级时机**：`skills/daily-hot-api/scripts/lib/cli.mjs` 的 `CLI_PIN` 与 `skills/daily-hot-api/SKILL.md` 的 `metadata.cli-version` 声明最低兼容 CLI 版本；本地 CLI >= 该版本时复用，否则 npx 使用该精确版本，**禁止 `@latest`**。发版后**必须先**执行 `npm view @ttkit/daily-hot-api version --registry=https://registry.npmjs.org/` 确认新版本已通过 staged 2FA 审批且可安装后再升级（提前改会导致所有用户 npx 失败）；需同步的位置清单见 `docs/guide/cli.md`。
- **`.started-by-skill` 生命周期**：在 CLI 确认进程已启动后、健康检查之前写入；**只有 CLI `stop` 返回 0 才删除**。健康检查失败或 `stop` 失败都必须保留标记，否则该实例将无法被停止。
- **探测与 `os.tmpdir()` 红线**：先用标记里的 `baseUrl` 请求 `/health`（命中则不 spawn CLI）；`detectCli()` 进程内缓存；`ensure` 发现旧 skill 实例不健康时先 stop 再启动新实例。`runCommand` 默认在 `os.tmpdir()` 中执行 CLI，**不要改成继承 cwd**——在包含同名 bin 的项目目录中，npx 会无视 `@<version>` 直接执行本地命令，导致 `CLI_PIN` 被静默绕过。
- **隔离实例**：自动启动时写入 `HOST=127.0.0.1`（仅回环），使用最小配置（不开简报、不连 Mongo、状态目录 `~/.daily-hot-api-skill`），不读取用户 cwd `.env`。
- **参数校验与退出码**：`--param` 的 key 允许字母开头的字母/数字/`_`/`-`（含驼峰如 `pageSize`）；所有用法校验必须在 `ensureService()` 之前完成，避免用法错误先等待 npx 下载。退出码为 `0/2/3/4/5`（`5` = 未运行，不同于 CLI 的 `3`），改动脚本时同步 `references/api.md` 与 `SKILL.md`。
- **Frontmatter 与触发评测**：`SKILL.md` 必须 < 500 行，frontmatter 只允许官方 6 字段（`name/description/license/compatibility/metadata/allowed-tools`），`name` 与目录名一致；`description` 用「60+」勿写死来源数。修改 `description` 后必须重跑触发评测（CI 跑 `--dry-run`，发布前用 catalog + 至少一个真实宿主达标）。
- **来源同步**：新增或删除热榜源必须同步 `skills/daily-hot-api/references/sources.md`（Skill CI 对比注册表强校验，不一致直接失败）。

## 联动与验证

- 修改 API 行为、热榜来源或 CLI 选项时同步更新 `skills/daily-hot-api/references/`、`docs/guide/agent-skill.md`、`docs/development/agent-skill.md` 与 `test/skill/`。
- 验证命令：

```bash
pnpm run test:skill
node evals/daily-hot-api/run-trigger-eval.mjs --dry-run
agentskills validate skills/daily-hot-api
npx -y skills@1.7.4 add . --list
```
