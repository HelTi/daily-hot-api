# 网易云音乐榜单

## 功能概览

`netease-music` 源提供网易云音乐官方四大榜单（热歌榜、飙升榜、新歌榜、原创榜），支持通过 `type` 参数切换。接口返回项目统一热榜结构，条目包含歌曲名、歌手、HTTPS 专辑封面、专辑名/别名/时长摘要、更新时间及桌面/移动端播放链接。

## 关键文件

```text
src/host-lists/sources/netease-music.source.ts
src/host-lists/sources/netease-music.source.spec.ts
src/host-lists/sources/index.ts
```

`type` 已在 `HotListQueryDto` 与 `AdminHotListQueryDto` 白名单中，无需额外扩展 DTO。

## 榜单与数据来源

请求头统一携带 `Referer: https://music.163.com/`，无需登录或新增环境变量，默认截取前 50 首：

| `type` 参数 | 兼容 ID | 榜单名称 |
| --- | --- | --- |
| `hot`（默认） | `3778678` | 热歌榜 |
| `soaring` | `19723756` | 飙升榜 |
| `new` | `3779629` | 新歌榜 |
| `original` | `2884035` | 原创榜 |

1. **主接口**：`https://music.163.com/api/playlist/detail?id=<ID>`（返回完整 100–200 首曲目；不要换用未登录只返回 10 首的 `api/v6/playlist/detail`）。
   - 该接口在风控或限流时可能仍返回 HTTP 200（如 `code: -460`），因此代码会显式校验 `code === 200`。
2. **备用接口**：`https://music.163.com/discover/toplist?id=<ID>`，通过 `cheerio` 提取 `<textarea id="song-list-pre-data">` 中的 JSON 曲目列表。

## 数据映射

- `id`：歌曲数字 ID（同响应若重复则追加 `:${index}`）。
- `author`：多位歌手以 ` / ` 拼接（同时兼容主接口 `artists` 与备用字段 `ar`）。
- `cover`：对 `http://*.music.126.net` 域名自动升级为 `https://`，避免混合内容警告。
- `desc`：拼接 `专辑《名称》`、首条 `alias` 与格式化时长（`M:SS`）。
- `hot`：省略（网易云 `popularity` 字段对绝大部分上榜曲目均为 `100`，区分度低）。
- `url` / `mobileUrl`：`https://music.163.com/song?id=<id>` 与 `https://y.music.163.com/m/song?id=<id>`。

## 失败模式

- 主接口网络异常、返回非 `200` 的业务码或空曲目列表时，记录 warn 并回退至 `discover/toplist` HTML。
- 主备接口均失败或 HTML 中缺少合法曲目 JSON 时抛出错误；公共控制器 `/hot-lists/:source` 按既有约定捕获并返回空数组与 `message`。

## 验证

```bash
pnpm exec jest --runInBand src/host-lists/sources/index.spec.ts src/host-lists/sources/netease-music.source.spec.ts
pnpm exec eslint "src/**/*.ts"
pnpm run build
```

启动服务后可验证：

```bash
curl http://localhost:6689/hot-lists/all
curl 'http://localhost:6689/hot-lists/netease-music?limit=3'
curl 'http://localhost:6689/hot-lists/netease-music?type=soaring&limit=3'
curl 'http://localhost:6689/hot-lists/netease-music?type=original&limit=3'
```
