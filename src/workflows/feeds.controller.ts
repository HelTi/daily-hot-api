import {
  Controller,
  Get,
  HttpStatus,
  Param,
  Res,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import type { Response } from 'express';
import {
  FeedNoStoreInterceptor,
  WorkflowsActiveGuard,
} from './feed-no-store.interceptor';
import { FeedsPublicService } from './feeds-public.service';

@Controller('api/feeds/:slug')
@UseGuards(WorkflowsActiveGuard)
@UseInterceptors(FeedNoStoreInterceptor)
export class FeedsController {
  constructor(private readonly feeds: FeedsPublicService) {}

  @Get('v:major/schema')
  getSchema(@Param('slug') slug: string, @Param('major') major: string) {
    return this.feeds.getPublicSchema(slug, major);
  }

  @Get('v:major/latest')
  async getLatest(
    @Param('slug') slug: string,
    @Param('major') major: string,
    @Res({ passthrough: true }) response: Response,
  ) {
    const { edition } = await this.feeds.getPublicLatest(slug, major);
    if (!edition) {
      response.status(HttpStatus.NO_CONTENT);
      return;
    }

    response.setHeader('X-Feed-Issue', edition._id);
    response.setHeader('X-Feed-As-Of', edition.asOf.toISOString());
    response.setHeader('X-Feed-Release', edition.releaseId);
    if (edition.coverage) {
      response.setHeader('X-Feed-Coverage', edition.coverage);
    }
    if (edition.observedThrough) {
      response.setHeader(
        'X-Feed-Observed-Through',
        edition.observedThrough.toISOString(),
      );
    }
    return edition.payload;
  }

  @Get('v:major/status')
  getStatus(@Param('slug') slug: string, @Param('major') major: string) {
    return this.feeds.getPublicStatus(slug, major);
  }
}
