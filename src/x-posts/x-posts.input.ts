import { BadRequestException } from '@nestjs/common';

export const X_USERNAME = /^[A-Za-z0-9_]{1,15}$/;
export const X_ID = /^[1-9][0-9]{0,19}$/;
export const DEFAULT_SYNC_INTERVAL = 30;
export const MIN_SYNC_INTERVAL = 15;
export const MAX_SYNC_INTERVAL = 1440;

const profileHosts = new Set([
  'x.com',
  'www.x.com',
  'twitter.com',
  'www.twitter.com',
]);

export function normalizeXUsername(input: string): string {
  const value = input.trim();
  const username = /^https?:\/\//i.test(value)
    ? fromProfileUrl(value)
    : value.replace(/^@/, '');
  if (!username || !X_USERNAME.test(username)) {
    throw new BadRequestException('请输入 X 用户名、@用户名或账号主页链接');
  }
  return username.toLowerCase();
}

function fromProfileUrl(value: string): string | undefined {
  try {
    const url = new URL(value);
    if (
      profileHosts.has(url.hostname) &&
      !url.username &&
      !url.password &&
      !url.port
    ) {
      return /^\/([^/]+)\/?$/.exec(url.pathname)?.[1];
    }
  } catch {
    return undefined;
  }
}

export function requireXId(input: string): string {
  if (!X_ID.test(input)) throw new BadRequestException('账号 ID 无效');
  return input;
}
