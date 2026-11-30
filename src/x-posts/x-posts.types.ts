export interface XPostAccountInfo {
  username: string;
  displayName: string;
  avatarUrl: string | null;
}

export interface XPostMedia {
  kind: 'image' | 'video';
  previewUrl: string;
}

export interface XPostItem {
  tweetId: string;
  type: 'original' | 'quote';
  text: string;
  publishedAt: string;
  url: string;
  quoteUrl: string | null;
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
