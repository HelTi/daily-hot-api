# Google Trends

## 功能概览

`google-trends` 源提供 Google 每日搜索趋势榜，数据来自 Google Trends 官方公开 RSS。接口返回项目统一热榜结构，支持通过 `geo` 参数切换国家/地区，条目包含热搜词、近似搜索流量、相关新闻摘要、来源媒体、封面图、发布时间与唯一链接。

## 关键文件

```text
src/host-lists/sources/google-trends.source.ts
src/host-lists/sources/google-trends.source.spec.ts
src/host-lists/sources/index.ts
src/host-lists/dto/hot-list.dto.ts
src/admin/dto/hot-list.dto.ts
```

## 数据来源

官方公开 RSS 地址：

```text
https://trends.google.com/trending/rss?geo=<GEO>
```

该源不需要登录、API Key 或新增环境变量，请求通过项目统一的 `HttpClientService` 发起，默认超时遵循运行时配置 `REQUEST_TIMEOUT`。

## 参数

- `geo`（可选）：两位大写 ISO 3166-1 alpha-2 国家/地区代码，不区分大小写输入并自动转为大写；缺省或非法时回退为 `US`。
- 也兼容通过 `type` 传入国家/地区代码（当 `geo` 缺失或为空时生效）。
- 响应 `params.geo` 预设常用地区（`US`、`HK`、`TW`、`JP`、`KR`、`SG`、`GB`、`DE`、`FR`、`CA`、`AU`、`IN`），但任何合法的两位字母代码均可直接查询。`params.type.type` 保持为空对象，管理后台会自动隐藏空的 `type` 下拉框，只展示 `geo` 地区选择器。

## XML 到 `HotListItem` 的映射

使用 `cheerio.load(xml, { xml: true })` 解析 `rss > channel > item` 及其 `ht:` 命名空间字段：

| `HotListItem` 字段 | 来源与规则 |
| --- | --- |
| `id` | `${geo}:${title}`；同一响应若重复则追加 `:${index}` |
| `title` | `<title>` |
| `url` / `mobileUrl` | **不使用 `<item><link>`**（Google Trends RSS 中所有条目的 `<link>` 都指向同一 RSS URL，会导致 MongoDB `{ source: 1, url: 1 }` 唯一索引冲突且打开原 XML）。改为取首个合法（`http:`/`https:`）且本轮未使用的 `<ht:news_item_url>`；无可用链接或全部重复时回退到 `https://trends.google.com/trends/explore?q=<title>&geo=<GEO>` |
| `desc` | 优先取匹配新闻条目的 `ht:news_item_title` 与 `ht:news_item_snippet`（不相同且均非空时用 ` — ` 拼接），否则回退 `<description>` |
| `author` | 优先取匹配新闻条目的 `ht:news_item_source`，否则回退 `<ht:picture_source>` |
| `cover` | 优先取合法的 `<ht:picture>`，否则回退匹配新闻条目的 `<ht:news_item_picture>` |
| `hot` | 解析 `<ht:approx_traffic>`（如 `500+` → `500`、`20,000+` → `20000`、`2M+` → `2000000`、`100K+` → `100000`）；无法解析为数值的非空文本原样保留，空值省略 |
| `timestamp` | `Date.parse(<pubDate>)` 毫秒时间戳，非法则省略 |

## 失败模式

- 上游返回非 XML/HTML、空响应或缺少 `rss > channel` 时，抛出 `Invalid Google Trends RSS response`。
- XML 合法但没有任何带非空标题的条目时，抛出 `No valid entries in Google Trends RSS`。
- 网络/超时/4xx/5xx 由 `HttpClientService` 抛出并保留给调度器与重试逻辑；公共控制器 `/hot-lists/:source` 按既有约定捕获并返回空数组与 `message`。

## 验证

```bash
pnpm exec jest --runInBand src/host-lists/sources/index.spec.ts src/host-lists/sources/google-trends.source.spec.ts src/host-lists/dto/hot-list.dto.spec.ts
pnpm exec eslint "src/**/*.ts"
pnpm run build
```

启动服务后可验证：

```bash
curl http://localhost:6689/hot-lists/all
curl 'http://localhost:6689/hot-lists/google-trends?limit=3'
curl 'http://localhost:6689/hot-lists/google-trends?geo=HK&limit=3'
```
