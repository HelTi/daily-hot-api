# Hugging Face

## 功能概览

`huggingface` 源提供 Hugging Face 官方三大热门榜单：Trending Models、Trending Spaces 与 Daily Papers，通过 `type` 参数切换，返回项目统一热榜结构。

## 关键文件

```text
src/host-lists/sources/huggingface.source.ts
src/host-lists/sources/huggingface.source.spec.ts
src/host-lists/sources/index.ts
```

`type` 已在 `HotListQueryDto` 与 `AdminHotListQueryDto` 白名单中，无需额外扩展 DTO。

## 数据来源

全部使用 Hugging Face 官方公开 JSON API，无需登录、Token 或新增环境变量，请求通过项目统一的 `HttpClientService` 发起：

| 榜单（`type`） | 别名 | 上游接口 |
| --- | --- | --- |
| `models`（默认） | `model` | `https://huggingface.co/api/trending?type=model&limit=20` |
| `spaces` | `space` | `https://huggingface.co/api/trending?type=space&limit=20` |
| `papers` | `paper`、`daily-papers`、`daily_papers` | `https://huggingface.co/api/daily_papers?limit=30` |

> 注意：`https://huggingface.co/api/trending` 服务端硬限制 `limit <= 20`（传 `30` 会返回 HTTP 400），因此模型与 Spaces 固定请求 20 条。

## 数据映射

- **Trending Models (`models`)**：
  - `id`：`model:<repoId>`
  - `title`：`<repoId>`
  - `author`：`authorData.fullname` → `author` → repo 所有者
  - `cover`：`authorData.avatarUrl`（以 `/` 开头的相对路径自动补全 `https://huggingface.co`）
  - `hot`：`likes`
  - `desc`：拼接 `pipeline_tag`、参数量（如 `29.8B 参数`）和下载量
  - `timestamp`：`lastModified` → `createdAt`
  - `url` / `mobileUrl`：`https://huggingface.co/<repoId>`
- **Trending Spaces (`spaces`)**：
  - `id`：`space:<repoId>`
  - `title`：`title` → `<repoId>`
  - `author` / `cover` / `hot` / `timestamp`：同上
  - `desc`：`[ai_category · sdk]` 前缀 + `shortDescription`（回退 `ai_short_description`，截断至 200 字符）
  - `url` / `mobileUrl`：`https://huggingface.co/spaces/<repoId>`
- **Daily Papers (`papers`)**：
  - `id`：`paper:<paperId>`
  - `title`：`title` → `paper.title`
  - `author`：`organization.fullname/name` → `paper.organization.fullname/name` → 前 3 位作者（超过 3 位附 `et al.`）
  - `cover`：`thumbnail`
  - `hot`：`paper.upvotes`
  - `desc`：`paper.ai_summary` → `summary` → `paper.summary`（截断至 240 字符）
  - `timestamp`：`publishedAt` → `paper.publishedAt` → `paper.submittedOnDailyAt`
  - `url` / `mobileUrl`：`https://huggingface.co/papers/<paperId>`

## 失败模式

- 上游响应结构不符合预期（如 `recentlyTrending` 或数组缺失）时抛出 `Invalid Hugging Face API response`。
- 过滤后无有效条目时抛出 `No valid entries in Hugging Face response`。
- 网络/超时/4xx/5xx 由 `HttpClientService` 抛出并交由调度器或公共控制器处理。

## 验证

```bash
pnpm exec jest --runInBand src/host-lists/sources/index.spec.ts src/host-lists/sources/huggingface.source.spec.ts
pnpm exec eslint "src/**/*.ts"
pnpm run build
```

启动服务后可验证：

```bash
curl http://localhost:6689/hot-lists/all
curl 'http://localhost:6689/hot-lists/huggingface?limit=3'
curl 'http://localhost:6689/hot-lists/huggingface?type=spaces&limit=3'
curl 'http://localhost:6689/hot-lists/huggingface?type=papers&limit=3'
```
