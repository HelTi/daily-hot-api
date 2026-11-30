import { CanActivate, Injectable } from '@nestjs/common';
import { XPostsService } from './x-posts.service';

@Injectable()
export class XPostsEnabledGuard implements CanActivate {
  constructor(private readonly service: XPostsService) {}

  canActivate(): boolean {
    this.service.assertEnabled();
    return true;
  }
}
