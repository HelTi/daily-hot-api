# 热榜唯一索引迁移

`HotItem` 没有显式指定集合名，Mongoose 当前使用 **`hotitems`**，不是旧文档中的 `hot_items`。新代码依靠 `{ source: 1, url: 1 }` 唯一索引避免并发重复入库。现有库必须先检查重复数据，再部署含唯一索引的新版本。

旧库上已经存在同名的非唯一 `source_1_url_1` 索引，Mongoose 启动时建唯一索引会报 `An existing index has the same name as the requested index` 并放弃，集合仍然没有唯一约束。应用启动时会读一次实际索引状态，未就绪时输出告警：

```text
WARN [HotItemRepository] hotitems 的 {source,url} 不是唯一索引，并发抓取仍可能写入重复历史记录。请按 docs/operations/hot-item-index-migration.md 清理重复数据并重建 source_1_url_1 唯一索引。
```

看到这条告警说明去重只靠应用内的批次内去重，跨实例和跨批次的并发写入仍可能产生重复记录，需要执行下面的迁移。索引就绪时对应的日志是 `hotitems 的 {source,url} 唯一索引已就绪`。

## 迁移顺序

1. 在目标数据库确认集合名和索引：`db.getCollectionNames()`、`db.hotitems.getIndexes()`。验证 `MONGODB_URI` 指向目标环境。
2. 用宿主机上的 MongoDB Database Tools 备份 `hotitems`，并在隔离数据库做一次恢复验证。例如：`mongodump --uri "$MONGODB_URI" --collection=hotitems --archive=hotitems.archive.gz --gzip`。备份方式见[数据卷与备份](/operations/volumes)。
3. 暂停热点与简报调度，阻断手动抓取和生成入口，等待在途任务结束；最稳妥的做法是停止应用实例。迁移期间所有写入者都必须停下。
4. 先只读检查：`mongosh "$MONGODB_URI" --file scripts/hot-item-unique-index.js`。核对输出的重复组数与冗余文档数。
5. 确认备份后执行：`HOT_ITEM_MIGRATION_APPLY=1 mongosh "$MONGODB_URI" --file scripts/hot-item-unique-index.js`。脚本按 `timestamp`、`createdAt`、`_id` 降序保留每组一条，删除其余记录，并将旧的非唯一同名索引替换为唯一索引。
6. 再次检查 `db.hotitems.getIndexes()` 中 `source_1_url_1` 的 `unique: true`，然后部署新应用并恢复入口。确认启动日志里是 `唯一索引已就绪` 而不是告警，再用同一来源和 URL 连续抓取两次，确认只增加一条历史记录。

脚本默认是只读模式；本仓库不会自动对线上数据执行第 5 步。若建索引失败，保持写入暂停，检查是否仍有重复或缺少 `source/url` 的记录。若需恢复数据，先停止所有写入者，再从已验证的备份恢复；不要直接在正在写入的集合上覆盖恢复。

## 启用自定义简报工作流时新增的索引

启用自定义简报工作流（`WORKFLOWS_ENABLED=true` 且 `ADMIN_MODE=read|manage`）后，工作流的历史节点需要按**首次入库时间**查询热点，因此会在既有 `hotitems` 上按需创建另一个索引：

```js
db.hotitems.createIndex(
  { source: 1, createdAt: -1, _id: -1 },
  { name: 'workflow_source_createdAt_desc' },
)
```

它与 `{ source: 1, url: 1 }` 唯一索引互不影响，不需要数据迁移，但生产环境仍需注意：

- **建索引耗时**：大表上是全量扫描，可能持续数分钟到数十分钟并占用 IO；建议在低峰期首次启用工作流，或提前在从库/维护窗口手工创建同名索引。索引已存在时重复创建是空操作。
- **权限**：执行应用连接的 MongoDB 账号需要该集合的 `createIndex` 权限。只有 `readWrite` 而无建索引权限时，索引初始化会失败；应用会在下一轮扫描时重试并打印 `工作流索引初始化失败，将在下一轮重试`，期间工作流扫描与试跑会被跳过（公开读取不受影响）。
- **失败重试**：索引未就绪不会阻塞其它功能，也不会自动删除数据；修复权限/连接后无需重启，`WorkflowRunnerService` 会在下一轮扫描前重试初始化。
- **关闭功能不会删索引**：`WORKFLOWS_ENABLED=false` 只是不再按需创建，已经建好的索引保留（可手工删除）。未启用工作流的老部署不会被隐式建这个索引。
- **验证**：

```bash
mongosh "$MONGODB_URI" --eval 'db.hotitems.getIndexes().filter(i => i.name === "workflow_source_createdAt_desc")'
```
