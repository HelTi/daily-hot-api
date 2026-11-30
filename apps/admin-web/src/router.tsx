import { useSyncExternalStore, type MouseEvent, type ReactNode } from 'react';

/**
 * 极简 hash 路由。
 *
 * 服务端只在 `/admin/` 提供静态入口，不会为前端路由做 history 回退，所以页面
 * 切换全部走 `#/login`、`#/settings`、`#/history`。这里不引第三方路由库：
 * 订阅 hashchange 就足够，并且同一份 URL 在开发与生产下表现一致。
 */

const listeners = new Set<() => void>();
let hashchangeBound = false;

/** 把 `#/settings`、`#settings`、`/settings?x=1` 统一成 `/settings`。 */
function normalizeLocation(input: string): string {
  const raw = input.replace(/^#/, '').trim();
  return raw.startsWith('/') ? raw : `/${raw}`;
}

function currentLocation(): string {
  return normalizeLocation(window.location.hash);
}

function currentPath(): string {
  return currentLocation().split('?', 1)[0] || '/';
}

function notify(): void {
  for (const listener of [...listeners]) listener();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  if (!hashchangeBound) {
    window.addEventListener('hashchange', notify);
    hashchangeBound = true;
  }
  return () => {
    listeners.delete(listener);
  };
}

/** 当前 hash 路由路径（不含查询串），如 `/settings`。 */
export function useRoute(): string {
  return useSyncExternalStore(subscribe, currentPath, currentPath);
}

/** 完整 hash 路由，用于筛选条件与返回链接。 */
export function useRouteLocation(): string {
  return useSyncExternalStore(subscribe, currentLocation, currentLocation);
}

export function routeQuery(location: string): URLSearchParams {
  const start = location.indexOf('?');
  return new URLSearchParams(start < 0 ? '' : location.slice(start + 1));
}

/** 命令式跳转；会写入浏览器历史，刷新后仍停留在同一页面。 */
export function navigate(to: string): void {
  const target = normalizeLocation(to);
  const nextHash = `#${target}`;
  if (window.location.hash === nextHash) {
    notify();
    return;
  }
  window.location.hash = nextHash;
}

interface LinkProps {
  to: string;
  className?: string;
  current?: boolean;
  onClick?: (event: MouseEvent<HTMLAnchorElement>) => void;
  children: ReactNode;
}

/** 站内链接；点击走 hash 跳转，保留浏览器默认的「新标签打开」行为。 */
export function Link({ to, className, current, onClick, children }: LinkProps) {
  const href = `#${normalizeLocation(to)}`;
  return (
    <a
      href={href}
      className={className}
      aria-current={current ? 'page' : undefined}
      onClick={(event) => {
        onClick?.(event);
        if (event.defaultPrevented) return;
        if (
          event.button !== 0 ||
          event.metaKey ||
          event.ctrlKey ||
          event.shiftKey ||
          event.altKey
        ) {
          return;
        }
        event.preventDefault();
        navigate(to);
      }}
    >
      {children}
    </a>
  );
}
