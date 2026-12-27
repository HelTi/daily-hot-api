import { Injectable, Logger } from '@nestjs/common';
import type { XPost } from '../database/schemas/x-post.schema';
import type { HotListItem } from '../host-lists/interfaces/hot-list.interface';

export interface MonitorIngestedHotItem extends HotListItem {
  timestamp: number;
  createdAt: Date;
}

export interface MonitorIngestHotItemsEvent {
  source: string;
  sourceTitle: string;
  items: MonitorIngestedHotItem[];
  fetchedAt: Date;
}

export interface MonitorIngestXPostsAccountInfo {
  id: string;
  username: string;
  displayName: string;
}

export interface MonitorIngestXPostsEvent {
  account: MonitorIngestXPostsAccountInfo;
  posts: XPost[];
  fetchedAt: Date;
}

export interface MonitorIngestListener {
  /** 可选动态开关；返回 false 时忽略该监听器，避免功能关闭时产生额外开销。 */
  isActive?(): boolean;
  onHotItems?(event: MonitorIngestHotItemsEvent): void | Promise<void>;
  onXPosts?(event: MonitorIngestXPostsEvent): void | Promise<void>;
}

/**
 * 零外部业务依赖的采集事件桥。
 *
 * `DailyBriefModule` 依赖 `SchedulerModule`，因此 `SchedulerModule` 和
 * `XPostsModule` 绝不能直接导入 `MonitorsModule`。通过这个叶子单例向监控模块
 * 推送「本轮真正新入库」的条目，并隔离所有监听器异常避免拖垮抓取任务。
 */
@Injectable()
export class MonitorIngestBus {
  private readonly logger = new Logger(MonitorIngestBus.name);
  private readonly listeners = new Set<MonitorIngestListener>();

  registerListener(listener: MonitorIngestListener): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  hasListeners(): boolean {
    for (const listener of this.listeners) {
      if (!listener.isActive || listener.isActive()) return true;
    }
    return false;
  }

  emitHotItems(event: MonitorIngestHotItemsEvent): void {
    if (event.items.length === 0 || this.listeners.size === 0) return;
    for (const listener of [...this.listeners]) {
      if (!listener.onHotItems) continue;
      if (listener.isActive && !listener.isActive()) continue;
      try {
        const res = listener.onHotItems(event);
        if (res instanceof Promise) {
          void res.catch((error) => {
            this.logger.warn(
              `监控热榜事件处理失败：${error instanceof Error ? error.message : String(error)}`,
            );
          });
        }
      } catch (error) {
        this.logger.warn(
          `监控热榜事件回调异常：${error instanceof Error ? error.message : String(error)}`,
        );
      }
    }
  }

  emitXPosts(event: MonitorIngestXPostsEvent): void {
    if (event.posts.length === 0 || this.listeners.size === 0) return;
    for (const listener of [...this.listeners]) {
      if (!listener.onXPosts) continue;
      if (listener.isActive && !listener.isActive()) continue;
      try {
        const res = listener.onXPosts(event);
        if (res instanceof Promise) {
          void res.catch((error) => {
            this.logger.warn(
              `监控 X 帖子事件处理失败：${error instanceof Error ? error.message : String(error)}`,
            );
          });
        }
      } catch (error) {
        this.logger.warn(
          `监控 X 帖子事件回调异常：${error instanceof Error ? error.message : String(error)}`,
        );
      }
    }
  }
}
