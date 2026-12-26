# App Store 榜单

## 功能概览

`app-store` 源提供 Apple App Store 免费榜、付费榜与畅销榜，支持通过 `type` 切换榜单类型、通过 `geo` 切换国家/地区。接口返回项目统一热榜结构，条目按官方榜单顺序排列，包含应用名、开发者、图标、分类/价格/简介摘要、发布时间及规范化的 App Store 链接。

## 关键文件

```text
src/host-lists/sources/app-store.source.ts
src/host-lists/sources/app-store.source.spec.ts
src/host-lists/sources/index.ts
```

`type` 与 `geo` 均已在 `src/host-lists/dto/hot-list.dto.ts` 与 `src/admin/dto/hot-list.dto.ts` 白名单中，无需额外扩展 DTO。

## 数据来源

1. **主接口（Apple iTunes RSS JSON）**——支持全部三种榜单（`free` / `paid` / `grossing`）：

   ```text
   https://itunes.apple.com/{country}/rss/{chart}/limit=50/json
   ```

   其中 `{chart}` 为 `topfreeapplications`、`toppaidapplications` 或 `topgrossingapplications`。

2. **备用接口（Apple Marketing Tools RSS JSON）**——仅在主接口失败且为 `free` 或 `paid` 时自动回退：

   ```text
   https://rss.marketingtools.apple.com/api/v2/{country}/apps/{chart}/50/apps.json
   ```

   其中 `{chart}` 为 `top-free` 或 `top-paid`（该接口不提供畅销榜，返回 404）。

该源不需要登录、API Key 或新增环境变量，请求通过项目统一的 `HttpClientService` 发起，默认超时遵循运行时配置 `REQUEST_TIMEOUT`。

## 参数

- `type`（可选）：`free`（免费榜，默认）、`paid`（付费榜）、`grossing`（畅销榜）；非法值回退为 `free`。
- `geo`（可选）：两位 ISO 3166-1 alpha-2 国家/地区代码，自动转为大写；缺省或非法时回退为 `CN`。响应 `params.geo` 预设 `CN`、`US`、`HK`、`TW`、`JP`、`KR`、`SG`、`GB`、`DE`、`FR`、`CA`、`AU`，任意合法两位代码均可直接查询。

## 数据映射

- `id`：`${geo}:${appId || title}`（同响应若重复则追加 `:${index}`）。
- `url` / `mobileUrl`：针对 `apps.apple.com` 链接移除 `?uo=2` 查询参数，保证主备接口输出一致的规范链接，避免 MongoDB `{ source: 1, url: 1 }` 重复。
- `desc`：
  - 主接口：将分类与付费价格（仅 `amount > 0`）组成 `[分类 · 价格]` 前缀，后接空白折叠并截断至 160 字符的简介。
  - 备用接口：`genres` 名称用 ` / ` 拼接。
- `cover`：主接口取 `im:image` 最后一项（100×100）；备用接口取 `artworkUrl100`。
- `hot`：官方榜单不返回数值热度，因此省略该字段。
- iTunes JSON 在 `limit=1` 或缺少预览图时会将 `feed.entry` / `entry.link` 返回为单对象而非数组，解析逻辑已统一做数组归一化。

## 失败模式

- `free` / `paid` 主接口异常或返回空条目时记录 warn 并自动回退到 Marketing Tools；两者均失败或为空则抛出错误。
- `grossing` 仅使用 iTunes 接口，失败或为空时直接抛出错误。
- 公共控制器 `/hot-lists/:source` 按既有约定捕获异常并返回空数组与 `message`。

## 验证

```bash
pnpm exec jest --runInBand src/host-lists/sources/index.spec.ts src/host-lists/sources/app-store.source.spec.ts
pnpm exec eslint "src/**/*.ts"
pnpm run build
```

启动服务后可验证：

```bash
curl http://localhost:6689/hot-lists/all
curl 'http://localhost:6689/hot-lists/app-store?limit=3'
curl 'http://localhost:6689/hot-lists/app-store?type=paid&limit=3'
curl 'http://localhost:6689/hot-lists/app-store?type=grossing&geo=US&limit=3'
```
