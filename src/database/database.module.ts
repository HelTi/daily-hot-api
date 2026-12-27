import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { ConfigService } from '@nestjs/config';
import { DEFAULT_MONGODB_URI } from '../deployment-settings/deployment-settings.registry';
import { HotItem, HotItemSchema } from './schemas/hot-item.schema';
import { DailyBrief, DailyBriefSchema } from './schemas/daily-brief.schema';
import { NewsBrief, NewsBriefSchema } from './schemas/news-brief.schema';
import {
  SourceConfig,
  SourceConfigSchema,
} from './schemas/source-config.schema';
import { TaskRun, TaskRunSchema } from './schemas/task-run.schema';
import {
  TaskSchedule,
  TaskScheduleSchema,
} from './schemas/task-schedule.schema';
import {
  RuntimeSettings,
  RuntimeSettingsSchema,
} from './schemas/runtime-settings.schema';
import {
  AdminSession,
  AdminSessionSchema,
} from './schemas/admin-session.schema';
import {
  AdminLoginWindow,
  AdminLoginWindowSchema,
} from './schemas/admin-login-window.schema';
import { DailyBriefRepository } from './repositories/daily-brief.repository';
import { NewsBriefRepository } from './repositories/news-brief.repository';
import { HotItemRepository } from './repositories/hot-item.repository';
import { SourceConfigRepository } from './repositories/source-config.repository';
import { TaskRunRepository } from './repositories/task-run.repository';
import { TaskScheduleRepository } from './repositories/task-schedule.repository';
import { RuntimeSettingsRepository } from './repositories/runtime-settings.repository';
import { AdminSessionRepository } from './repositories/admin-session.repository';
import { AdminLoginWindowRepository } from './repositories/admin-login-window.repository';
import {
  XPostAccount,
  XPostAccountSchema,
} from './schemas/x-post-account.schema';
import { XPost, XPostSchema } from './schemas/x-post.schema';
import {
  XPostUsageDay,
  XPostUsageDaySchema,
} from './schemas/x-post-usage-day.schema';
import { XPostAccountRepository } from './repositories/x-post-account.repository';
import { XPostRepository } from './repositories/x-post.repository';
import { XPostUsageRepository } from './repositories/x-post-usage.repository';
import { Workflow, WorkflowSchema } from './schemas/workflow.schema';
import {
  WorkflowVersion,
  WorkflowVersionSchema,
} from './schemas/workflow-version.schema';
import {
  WorkflowResult,
  WorkflowResultSchema,
} from './schemas/workflow-result.schema';
import {
  WorkflowEvidence,
  WorkflowEvidenceSchema,
} from './schemas/workflow-evidence.schema';
import {
  WorkflowPreview,
  WorkflowPreviewSchema,
} from './schemas/workflow-preview.schema';
import {
  WorkflowQuotaUsage,
  WorkflowQuotaUsageSchema,
} from './schemas/workflow-quota-usage.schema';
import {
  WorkflowOfficialSource,
  WorkflowOfficialSourceSchema,
} from './schemas/workflow-official-source.schema';
import { WorkflowRepository } from './repositories/workflow.repository';
import { WorkflowVersionRepository } from './repositories/workflow-version.repository';
import { WorkflowResultRepository } from './repositories/workflow-result.repository';
import { WorkflowEvidenceRepository } from './repositories/workflow-evidence.repository';
import { WorkflowPreviewRepository } from './repositories/workflow-preview.repository';
import { WorkflowQuotaUsageRepository } from './repositories/workflow-quota-usage.repository';
import { WorkflowOfficialSourceRepository } from './repositories/workflow-official-source.repository';
import { CustomTask, CustomTaskSchema } from './schemas/custom-task.schema';
import {
  CustomTaskRun,
  CustomTaskRunSchema,
} from './schemas/custom-task-run.schema';
import { CustomTaskRepository } from './repositories/custom-task.repository';
import { CustomTaskRunRepository } from './repositories/custom-task-run.repository';
import { MonitorRule, MonitorRuleSchema } from './schemas/monitor-rule.schema';
import {
  MonitorSettings,
  MonitorSettingsSchema,
} from './schemas/monitor-settings.schema';
import {
  MonitorCandidate,
  MonitorCandidateSchema,
} from './schemas/monitor-candidate.schema';
import { MonitorHit, MonitorHitSchema } from './schemas/monitor-hit.schema';
import {
  MonitorDispatch,
  MonitorDispatchSchema,
} from './schemas/monitor-dispatch.schema';
import {
  MonitorQuotaUsage,
  MonitorQuotaUsageSchema,
} from './schemas/monitor-quota-usage.schema';
import { MonitorRuleRepository } from './repositories/monitor-rule.repository';
import { MonitorSettingsRepository } from './repositories/monitor-settings.repository';
import { MonitorCandidateRepository } from './repositories/monitor-candidate.repository';
import { MonitorHitRepository } from './repositories/monitor-hit.repository';
import { MonitorDispatchRepository } from './repositories/monitor-dispatch.repository';
import { MonitorQuotaUsageRepository } from './repositories/monitor-quota-usage.repository';

@Module({
  imports: [
    MongooseModule.forRootAsync({
      useFactory: (configService: ConfigService) => ({
        uri: configService.get<string>('MONGODB_URI') || DEFAULT_MONGODB_URI,
        lazyConnection: true,
        retryAttempts: 3,
        retryDelay: 2000,
        serverSelectionTimeoutMS: 5000,
        connectTimeoutMS: 5000,
        socketTimeoutMS: 10000,
        connectionFactory: (connection) => {
          connection.on('error', (error) => {
            console.warn('MongoDB连接错误，但服务继续运行:', error.message);
          });
          connection.on('disconnected', () => {
            console.warn('MongoDB连接断开，但服务继续运行');
          });
          // eslint-disable-next-line @typescript-eslint/no-unsafe-return
          return connection;
        },
      }),
      inject: [ConfigService],
    }),
    MongooseModule.forFeature([
      { name: HotItem.name, schema: HotItemSchema },
      { name: DailyBrief.name, schema: DailyBriefSchema },
      { name: NewsBrief.name, schema: NewsBriefSchema },
      { name: SourceConfig.name, schema: SourceConfigSchema },
      { name: RuntimeSettings.name, schema: RuntimeSettingsSchema },
      { name: AdminSession.name, schema: AdminSessionSchema },
      { name: AdminLoginWindow.name, schema: AdminLoginWindowSchema },
      { name: TaskRun.name, schema: TaskRunSchema },
      { name: TaskSchedule.name, schema: TaskScheduleSchema },
      { name: XPostAccount.name, schema: XPostAccountSchema },
      { name: XPost.name, schema: XPostSchema },
      { name: XPostUsageDay.name, schema: XPostUsageDaySchema },
      { name: Workflow.name, schema: WorkflowSchema },
      { name: WorkflowVersion.name, schema: WorkflowVersionSchema },
      { name: WorkflowResult.name, schema: WorkflowResultSchema },
      { name: WorkflowEvidence.name, schema: WorkflowEvidenceSchema },
      { name: WorkflowPreview.name, schema: WorkflowPreviewSchema },
      { name: WorkflowQuotaUsage.name, schema: WorkflowQuotaUsageSchema },
      {
        name: WorkflowOfficialSource.name,
        schema: WorkflowOfficialSourceSchema,
      },
      { name: CustomTask.name, schema: CustomTaskSchema },
      { name: CustomTaskRun.name, schema: CustomTaskRunSchema },
      { name: MonitorRule.name, schema: MonitorRuleSchema },
      { name: MonitorSettings.name, schema: MonitorSettingsSchema },
      { name: MonitorCandidate.name, schema: MonitorCandidateSchema },
      { name: MonitorHit.name, schema: MonitorHitSchema },
      { name: MonitorDispatch.name, schema: MonitorDispatchSchema },
      { name: MonitorQuotaUsage.name, schema: MonitorQuotaUsageSchema },
    ]),
  ],
  providers: [
    HotItemRepository,
    DailyBriefRepository,
    NewsBriefRepository,
    SourceConfigRepository,
    RuntimeSettingsRepository,
    AdminSessionRepository,
    AdminLoginWindowRepository,
    TaskRunRepository,
    TaskScheduleRepository,
    XPostAccountRepository,
    XPostRepository,
    XPostUsageRepository,
    WorkflowRepository,
    WorkflowVersionRepository,
    WorkflowResultRepository,
    WorkflowEvidenceRepository,
    WorkflowPreviewRepository,
    WorkflowQuotaUsageRepository,
    WorkflowOfficialSourceRepository,
    CustomTaskRepository,
    CustomTaskRunRepository,
    MonitorRuleRepository,
    MonitorSettingsRepository,
    MonitorCandidateRepository,
    MonitorHitRepository,
    MonitorDispatchRepository,
    MonitorQuotaUsageRepository,
  ],
  exports: [
    HotItemRepository,
    DailyBriefRepository,
    NewsBriefRepository,
    SourceConfigRepository,
    RuntimeSettingsRepository,
    AdminSessionRepository,
    AdminLoginWindowRepository,
    TaskRunRepository,
    TaskScheduleRepository,
    XPostAccountRepository,
    XPostRepository,
    XPostUsageRepository,
    WorkflowRepository,
    WorkflowVersionRepository,
    WorkflowResultRepository,
    WorkflowEvidenceRepository,
    WorkflowPreviewRepository,
    WorkflowQuotaUsageRepository,
    WorkflowOfficialSourceRepository,
    CustomTaskRepository,
    CustomTaskRunRepository,
    MonitorRuleRepository,
    MonitorSettingsRepository,
    MonitorCandidateRepository,
    MonitorHitRepository,
    MonitorDispatchRepository,
    MonitorQuotaUsageRepository,
  ],
})
export class DatabaseModule {}
