# 获取热榜

所有热榜来源通过同一组接口访问。服务启动时会自动发现已注册的数据源。

## 查看可用来源

```http
GET /hot-lists/all
```

```bash
curl http://localhost:6689/hot-lists/all
```

响应中的 `name` 是后续请求使用的来源 ID：

```json
{
  "code": 200,
  "count": 2,
  "routes": [
    { "name": "zhihu", "title": "知乎", "path": "/zhihu" },
    { "name": "bilibili", "title": "哔哩哔哩", "path": "/bilibili" }
  ]
}
```

## 获取指定来源

```http
GET /hot-lists/:source
```

```bash
curl 'http://localhost:6689/hot-lists/zhihu?limit=10'
```

通用查询参数：

| 参数 | 类型 | 说明 |
| --- | --- | --- |
| `limit` | string/number | 限制返回条数 |
| `noCache` | boolean | 为 `true` 时请求刷新数据；受 `NOT_ALLOWED_REFRESH_SOURCE` 限制 |
| `rss` | boolean | 为 `true` 时返回 RSS XML |
| `type` | string | 部分来源支持的榜单类别 |

不同来源还可能声明额外参数，可查看响应中的 `params` 字段。

当前支持的来源特定查询参数包括：纽约时报 `area`、Google Trends `geo`、App Store `geo`、历史上的今天 `month/day`、气象预警 `province`、虎扑 `page/pageSize/cursor`、米游社 `game`。这些参数按字符串传入；未知参数会被全局校验拒绝并返回 400。新增来源参数时需同步扩展 `HotListQueryDto`。

- `nytimes` 默认读取中文网 RSS，传 `area=global` 可读取全球版国际新闻 RSS。
- `google-trends` 读取 Google Trends 官方 RSS，默认 `geo=US`；支持两位 ISO 国家/地区代码（如 `US`/`HK`/`TW`/`JP`/`KR`/`SG`/`GB` 等，也兼容用 `type` 传入）。条目的 `url` 优先取关联新闻链接，缺失或重复时回退到 Google Trends 搜索趋势页，并将 `ht:approx_traffic` 解析为热度值。
- `app-store` 读取 Apple iTunes RSS 排行榜（默认 `type=free`、`geo=CN`），支持 `type=free|paid|grossing`（免费榜/付费榜/畅销榜）及两位 ISO 国家/地区代码（`CN`/`US`/`HK`/`TW`/`JP` 等）。`free`/`paid` 在 iTunes 接口失败时回退至 Apple Marketing Tools RSS；条目按榜单顺序返回，省略 `hot`。
- `huggingface` 读取 Hugging Face 官方公开 API，支持 `type=models|spaces|papers`（默认 `models`）：分别返回 Trending Models（`likes`、下载量、参数量与任务标签）、Trending Spaces（`likes`、分类、SDK 与简介）与 Daily Papers（`upvotes`、机构或作者与摘要）。
- `maoyan` 读取猫眼专业版实时票房榜（`type=box|split`，默认综合票房 `box`，`split` 为分账票房），主接口失败时自动回退至 `getBoxList`；`hot` 为换算后的实时票房金额（元）。
- `netease-music` 读取网易云音乐官方排行榜（`type=hot|soaring|new|original`，默认热歌榜 `hot`），主接口为 `api/playlist/detail`，失败时自动回退至 `discover/toplist` 页面内嵌数据；条目按榜单顺序返回，省略 `hot`。
- `qq-music` 读取 QQ 音乐巅峰榜（`type=hot|soaring|new|popular`，默认热歌榜 `hot`），主接口为 `musicu.fcg`（`GetDetail`），失败时自动回退至 `fcg_v8_toplist_cp.fcg`；飙升榜与流行指数榜会在 `hot` 中保留涨幅百分比。
- `producthunt` 读取官方 Atom 订阅，响应的 `type` 为 `Feed`。条目按订阅顺序返回，订阅未提供 `hot`。
- `linuxdo` 依次尝试官方周榜 JSON 和 RSS。两个入口都失败时，按镜像的订阅顺序返回 `热门话题（社区镜像）`，有订阅生成时间时将其用作 `updateTime`。两份 RSS 均省略 `hot`。遇到官方接口限流会返回错误信息。[Linux.do 社区 RSS 镜像](https://linuxdorss.longpink.com/)

典型 JSON 响应：

```json
{
  "code": 200,
  "name": "zhihu",
  "title": "知乎",
  "type": "热榜",
  "total": 10,
  "fromCache": true,
  "updateTime": "2026-07-19T06:00:00.000Z",
  "data": [
    {
      "id": "123",
      "title": "热点标题",
      "desc": "可选摘要",
      "hot": 123456,
      "url": "https://example.com/item/123",
      "mobileUrl": "https://example.com/item/123"
    }
  ]
}
```

## RSS 输出

单次请求 RSS：

```bash
curl 'http://localhost:6689/hot-lists/zhihu?rss=true'
```

也可以设置 `RSS_MODE=true`，让所有热榜请求默认返回 RSS。RSS 响应的 `Content-Type` 为 `application/xml; charset=utf-8`。

## 缓存行为

来源实现可以使用 Redis/内存缓存降低上游请求频率。请求 `noCache=true` 会尝试绕过缓存，但以下来源不会允许客户端强制刷新：

```dotenv
NOT_ALLOWED_REFRESH_SOURCE=github,bilibili
```

即使上游请求失败，统一服务通常也会返回空 `data` 和错误 `message`，避免单个来源故障影响其他接口。调用方应同时检查 `data`、`total` 和可选的 `message` 字段。
