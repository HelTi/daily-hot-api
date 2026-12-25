# 猫眼实时票房榜

## 功能概览

`maoyan` 源提供猫眼专业版实时电影票房榜，支持通过 `type` 切换综合票房与分账票房口径。接口返回项目统一热榜结构，条目包含影片名称、上映天数、实时票房（`hot`，单位为元）、票房占比、排片占比、上座率（主接口）与累计票房摘要。

## 关键文件

```text
src/host-lists/sources/maoyan.source.ts
src/host-lists/sources/maoyan.source.spec.ts
src/host-lists/sources/index.ts
```

`type` 已在 `HotListQueryDto` 与 `AdminHotListQueryDto` 白名单中，无需额外扩展 DTO。

## 数据来源

全部使用猫眼专业版公开 JSON 接口，请求头携带 `Referer: https://piaofang.maoyan.com/dashboard`，无需登录或新增环境变量：

1. **主接口**（截取前 50 条）：

   ```text
   https://piaofang.maoyan.com/dashboard-ajax/movie
   ```

2. **备用接口**（主接口异常或为空时自动回退）：

   ```text
   https://piaofang.maoyan.com/getBoxList?date=1&isSplit=<true|false>
   ```

   > 注意：猫眼 `getBoxList` 的 `isSplit` 参数语义为 `isSplit=true` 返回综合票房、`isSplit=false` 返回分账票房，切勿反转。

## 参数与数据映射

- `type`（可选）：`box`（综合票房，默认；兼容 `comprehensive`）或 `split`（分账票房，按 `splitBox` 降序排列）；非法值回退为 `box`。
- **票房换算与字体混淆容错**：
  - 主接口 `box` / `splitBox` 单位为分（1/100 元），统一除以 100 四舍五入为元作为 `hot`。若 `boxSplitUnit.num` 非纯数字（例如猫眼重新启用 WOFF 字体混淆），会自动从整型 `yuan` 格式化为可读的 `元 / 万 / 亿` 标签。
  - 备用接口 `boxDesc` 单位为万元，按 `× 10000` 换算为元作为 `hot`。
- **跳转链接**：`url` 使用 `https://www.maoyan.com/films/<movieId>`，`mobileUrl` 使用 `https://m.maoyan.com/asgard/movie/<movieId>`（不使用会重定向到登录页的 `piaofang.maoyan.com/movie/<id>`）。
- `author`：`releaseInfo`（如 `上映10天`）。
- `timestamp`：`updateInfo.updateTimestamp`（毫秒时间戳）。

## 失败模式

- 主接口响应结构异常或无有效影片条目时记录 warn 并回退至 `getBoxList`。
- 主备接口均失败或返回空列表时抛出错误；公共控制器 `/hot-lists/:source` 按既有约定捕获并返回空数组与 `message`。

## 验证

```bash
pnpm exec jest --runInBand src/host-lists/sources/index.spec.ts src/host-lists/sources/maoyan.source.spec.ts
pnpm exec eslint "src/**/*.ts"
pnpm run build
```

启动服务后可验证：

```bash
curl http://localhost:6689/hot-lists/all
curl 'http://localhost:6689/hot-lists/maoyan?limit=3'
curl 'http://localhost:6689/hot-lists/maoyan?type=split&limit=3'
```
