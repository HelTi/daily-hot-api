import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { ConfigType } from '../config/validation.schema';

@Injectable()
export class XPostsConfigService {
  constructor(private readonly config: ConfigService<ConfigType, true>) {}

  get enabled() {
    return this.config.get('X_POSTS_ENABLED', { infer: true });
  }

  get apiKey() {
    return this.config.get('SOCIALDATA_API_KEY', { infer: true });
  }

  get timeoutMs() {
    return this.config.get('SOCIALDATA_TIMEOUT_MS', { infer: true });
  }

  get dailyRequestLimit() {
    return this.config.get('X_POSTS_DAILY_REQUEST_LIMIT', { infer: true });
  }
}
