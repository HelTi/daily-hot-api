# QQ 音乐榜单

## 功能概览

`qq-music` 源提供 QQ 音乐巅峰榜四大核心榜单（热歌榜、飙升榜、新歌榜、流行指数榜），支持通过 `type` 参数切换。接口返回项目统一热榜结构，条目包含歌曲名、歌手、专辑封面、专辑名/副标题/时长摘要、涨幅（飙升榜与流行指数榜）及桌面/移动端播放链接。

## 关键文件

```text
src/host-lists/sources/qq-music.source.ts
src/host-lists/sources/qq-music.source.spec.ts
src/host-lists/sources/index.ts
```

`type` 已在 `HotListQueryDto` 与 `AdminHotListQueryDto` 白名单中，无需额外扩展 DTO。

## 榜单与数据来源

请求头统一携带 `Referer: https://y.qq.com/`，无需登录或新增环境变量，默认返回前 50 首：

| `type` 参数 | 兼容 `topId` | 榜单名称 |
| --- | --- | --- |
| `hot`（默认） | `26` | 热歌榜 |
| `soaring` | `62` | 飙升榜 |
| `new` | `27` | 新歌榜 |
| `popular` | `4` | 流行指数榜 |

1. **主接口（POST JSON）**：`https://u.y.qq.com/cgi-bin/musicu.fcg`
   - 调用 `musicToplist.ToplistInfoServer.GetDetail`（`param: { topId, offset: 0, num: 50 }`）。
   - 同时校验顶层 `code === 0` 与 `detail.code === 0`。
2. **备用接口（GET JSON）**：`https://c.y.qq.com/v8/fcg-bin/fcg_v8_toplist_cp.fcg`
   - 主接口异常、返回非 0 业务码或空列表时自动回退。

## 数据映射

- `id`：优先使用 `songmid`，缺失时回退数字 `songid`（同响应重复则追加 `:${index}`）。
- `author`：多位歌手以 ` / ` 拼接。
- `cover`：优先取主接口 `cover`（`http://y.gtimg.cn` 自动升级为 `https://`），否则由 `albummid` 拼接 300×300 封面 URL。
- `desc`：拼接 `专辑《名称》`、副标题（或备用接口 `albumdesc`）与时长（`interval` 单位为**秒**，格式化为 `M:SS`）。
- `hot`：仅主接口中 `rankType === 6` 且 `rankValue` 非空时（如飙升榜 `81%`、流行指数榜 `149%`）写入涨幅百分比，其余榜单省略 `hot`。
- `url` / `mobileUrl`：`https://y.qq.com/n/ryqq/songDetail/<mid>` 与 `https://i.y.qq.com/v8/playsong.html?songmid=<mid>`。

## 失败模式

- 主接口网络异常、返回非 0 业务码或无有效曲目时记录 warn 并回退至 `fcg_v8_toplist_cp.fcg`。
- 主备接口均失败或返回空列表时抛出错误；公共控制器 `/hot-lists/:source` 按既有约定捕获并返回空数组与 `message`。

## 验证

```bash
pnpm exec jest --runInBand src/host-lists/sources/index.spec.ts src/host-lists/sources/qq-music.source.spec.ts
pnpm exec eslint "src/**/*.ts"
pnpm run build
```

启动服务后可验证：

```bash
curl http://localhost:6689/hot-lists/all
curl 'http://localhost:6689/hot-lists/qq-music?limit=3'
curl 'http://localhost:6689/hot-lists/qq-music?type=soaring&limit=3'
curl 'http://localhost:6689/hot-lists/qq-music?type=popular&limit=3'
```
