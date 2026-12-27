import { Module } from '@nestjs/common';
import { DailyBriefModule } from '../daily-brief/daily-brief.module';
import { DatabaseModule } from '../database/database.module';
import { HotListsModule } from '../host-lists/hot-lists.module';
import { MonitorEventsModule } from '../monitor-events/monitor-events.module';
import { NotificationsModule } from '../notifications/notifications.module';
import { RuntimeSettingsModule } from '../runtime-settings/runtime-settings.module';
import { MonitorsAiClient } from './monitors.ai.client';
import { MonitorsConfigService } from './monitors.config';
import { MonitorsDryRunService } from './monitors.dry-run.service';
import { MonitorsIngestService } from './monitors.ingest.service';
import { MonitorsSearchService } from './monitors.search.service';
import { MonitorsWorkerService } from './monitors.worker.service';

@Module({
  imports: [
    DatabaseModule,
    HotListsModule,
    DailyBriefModule,
    NotificationsModule,
    RuntimeSettingsModule,
    MonitorEventsModule,
  ],
  providers: [
    MonitorsConfigService,
    MonitorsSearchService,
    MonitorsAiClient,
    MonitorsWorkerService,
    MonitorsIngestService,
    MonitorsDryRunService,
  ],
  exports: [
    MonitorsConfigService,
    MonitorsSearchService,
    MonitorsAiClient,
    MonitorsWorkerService,
    MonitorsIngestService,
    MonitorsDryRunService,
  ],
})
export class MonitorsModule {}
