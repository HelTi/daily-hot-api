export interface XPostAccountInfo {
  username: string;
  displayName: string;
  avatarUrl: string | null;
}

export interface XPostMedia {
  kind: 'image' | 'video';
  previewUrl: string;
}

/** 被引用帖作者的公开资料快照。 */
export interface XPostQuoteAuthor {
  username: string;
  displayName: string;
  avatarUrl: string | null;
}

/**
 * 被引用帖的内容快照，抓取时随引用帖一起存档。
 *
 * `author` 为 null 表示供应商没有返回作者资料；被引用帖被删除或仅返回
 * ID 时整个 `quote` 为 null，此时只有 `quoteUrl` 可用。
 */
export interface XPostQuote {
  tweetId: string;
  url: string;
  author: XPostQuoteAuthor | null;
  text: string;
  media: XPostMedia[];
}

export interface XPostItem {
  tweetId: string;
  type: 'original' | 'quote';
  text: string;
  publishedAt: string;
  url: string;
  quoteUrl: string | null;
  quote: XPostQuote | null;
  media: XPostMedia[];
}

export type XPostsSyncStatus = 'pending' | 'ready' | 'delayed' | 'paused';

export interface XPostsPage {
  account: XPostAccountInfo;
  sync: {
    status: XPostsSyncStatus;
    lastSuccessAt: string | null;
  };
  items: XPostItem[];
  nextCursor: string | null;
}

export interface XPostAccountsPage {
  items: XPostAccountInfo[];
  nextCursor: string | null;
}
