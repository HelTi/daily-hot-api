import { HttpException } from '@nestjs/common';

export class XPostsError extends HttpException {
  constructor(
    readonly code: string,
    message: string,
    status: number,
    readonly retryAt?: Date,
  ) {
    super(
      {
        code,
        message,
        ...(retryAt && {
          retryAfterSeconds: Math.max(
            1,
            Math.ceil((retryAt.getTime() - Date.now()) / 1000),
          ),
        }),
      },
      status,
    );
  }
}

export function xPostsStorageUnavailable() {
  return new XPostsError('x_storage_unavailable', 'X 帖子存储暂不可用', 503);
}
