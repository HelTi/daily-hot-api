import { Module } from '@nestjs/common';
import { CacheModule } from '../cache/cache.module';
import { DailyBriefModule } from '../daily-brief/daily-brief.module';
import { DatabaseModule } from '../database/database.module';
import { HotListsModule } from '../host-lists/hot-lists.module';
import { RuntimeSettingsModule } from '../runtime-settings/runtime-settings.module';
import { SchedulerModule } from '../scheduler/scheduler.module';
import { TaskRunsModule } from '../task-runs/task-runs.module';
import { TaskSchedulesModule } from '../task-schedules/task-schedules.module';
import { HotHistoryConnector } from './connectors/hot-history.connector';
import { OfficialReadConnector } from './connectors/official-read.connector';
import { WorkflowSearchConnector } from './connectors/search.connector';
import { SsrfHttpClient } from './connectors/ssrf-http-client';
import { AiWorkflowClient } from './execution/ai-workflow.client';
import { QuotaLedgerService } from './execution/quota-ledger.service';
import { WorkflowExecutorService } from './execution/workflow-executor.service';
import { WorkflowRunnerService } from './execution/workflow-runner.service';
import {
  FeedNoStoreInterceptor,
  WorkflowsActiveGuard,
} from './feed-no-store.interceptor';
import { FeedReaderController } from './feed-reader.controller';
import { FeedsPublicService } from './feeds-public.service';
import { FeedsController } from './feeds.controller';
import { WorkflowPersistenceService } from './persistence/workflow-persistence.service';
import { WorkflowDispatchScheduler } from './workflow-dispatch.scheduler';
import { WorkflowsConfigService } from './workflows.config';

@Module({
  imports: [
    DatabaseModule,
    CacheModule,
    HotListsModule,
    RuntimeSettingsModule,
    TaskRunsModule,
    TaskSchedulesModule,
    DailyBriefModule,
    SchedulerModule,
  ],
  controllers: [FeedsController, FeedReaderController],
  providers: [
    WorkflowsConfigService,
    WorkflowPersistenceService,
    SsrfHttpClient,
    OfficialReadConnector,
    WorkflowSearchConnector,
    HotHistoryConnector,
    QuotaLedgerService,
    AiWorkflowClient,
    WorkflowExecutorService,
    WorkflowRunnerService,
    WorkflowDispatchScheduler,
    FeedsPublicService,
    WorkflowsActiveGuard,
    FeedNoStoreInterceptor,
  ],
  exports: [
    WorkflowsConfigService,
    WorkflowPersistenceService,
    QuotaLedgerService,
    AiWorkflowClient,
    WorkflowExecutorService,
    WorkflowRunnerService,
    WorkflowDispatchScheduler,
    FeedsPublicService,
  ],
})
export class WorkflowsModule {}
