import {
  Body,
  Controller,
  Delete,
  Get,
  Headers,
  HttpCode,
  HttpStatus,
  Param,
  Patch,
  Post,
  Put,
  Query,
  UseFilters,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import {
  AdminExceptionFilter,
  AdminNoStoreInterceptor,
} from '../admin-exception.filter';
import {
  AdminCsrfGuard,
  AdminModeGuard,
  AdminOriginGuard,
  AdminSessionGuard,
} from '../auth/admin.guards';
import type { TaskSchedulePlan } from '../contracts';
import type {
  WorkflowDeliveryMode,
  WorkflowWindowSpec,
} from '../../workflows/workflow.types';
import { AdminWorkflowsService } from './admin-workflows.service';

@Controller('api/admin/workflows')
@UseFilters(AdminExceptionFilter)
@UseInterceptors(AdminNoStoreInterceptor)
export class AdminWorkflowsController {
  constructor(private readonly service: AdminWorkflowsService) {}

  @Get('capabilities')
  @UseGuards(AdminModeGuard, AdminSessionGuard)
  getCapabilities() {
    return this.service.getCapabilities();
  }

  @Get('official-sources')
  @UseGuards(AdminModeGuard, AdminSessionGuard)
  listOfficialSources() {
    return this.service.listOfficialSources();
  }

  @Put('official-sources/:policy')
  @HttpCode(HttpStatus.OK)
  @UseGuards(
    AdminModeGuard,
    AdminOriginGuard,
    AdminSessionGuard,
    AdminCsrfGuard,
  )
  upsertOfficialSource(
    @Param('policy') policy: string,
    @Body()
    body: {
      prefixes?: unknown;
      description?: unknown;
    },
  ) {
    return this.service.upsertOfficialSource(policy, body, 'admin');
  }

  @Delete('official-sources/:policy')
  @HttpCode(HttpStatus.OK)
  @UseGuards(
    AdminModeGuard,
    AdminOriginGuard,
    AdminSessionGuard,
    AdminCsrfGuard,
  )
  deleteOfficialSource(@Param('policy') policy: string) {
    return this.service.deleteOfficialSource(policy);
  }

  @Post('schedule-preview')
  @HttpCode(HttpStatus.OK)
  @UseGuards(
    AdminModeGuard,
    AdminOriginGuard,
    AdminSessionGuard,
    AdminCsrfGuard,
  )
  previewSchedule(
    @Body()
    body: {
      plan: TaskSchedulePlan;
      timezone: string;
      window: WorkflowWindowSpec;
    },
  ) {
    return this.service.previewSchedule(body);
  }

  @Get()
  @UseGuards(AdminModeGuard, AdminSessionGuard)
  list(
    @Query('includeArchived') includeArchived?: string,
    @Query('sourceDependency') sourceDependency?: string,
  ) {
    return this.service.listWorkflows({
      includeArchived: includeArchived === 'true',
      sourceDependency: sourceDependency?.trim() || undefined,
    });
  }

  @Post()
  @HttpCode(HttpStatus.CREATED)
  @UseGuards(
    AdminModeGuard,
    AdminOriginGuard,
    AdminSessionGuard,
    AdminCsrfGuard,
  )
  create(
    @Body()
    body: {
      slug: string;
      name: string;
      purpose?: string;
      maintenanceNote?: string;
      templateId?: string;
      copyFromReleaseId?: string;
      timezone?: string;
    },
  ) {
    return this.service.createWorkflow(body, 'admin');
  }

  @Get(':id')
  @UseGuards(AdminModeGuard, AdminSessionGuard)
  detail(@Param('id') id: string) {
    return this.service.getWorkflowDetail(id);
  }

  @Delete(':id')
  @HttpCode(HttpStatus.NO_CONTENT)
  @UseGuards(
    AdminModeGuard,
    AdminOriginGuard,
    AdminSessionGuard,
    AdminCsrfGuard,
  )
  removeDraft(
    @Param('id') id: string,
    @Query('baseRevision') baseRevisionRaw: string,
  ) {
    return this.service.deleteDraft(id, Number(baseRevisionRaw));
  }

  @Patch(':id/settings')
  @UseGuards(
    AdminModeGuard,
    AdminOriginGuard,
    AdminSessionGuard,
    AdminCsrfGuard,
  )
  updateSettings(
    @Param('id') id: string,
    @Body()
    body: {
      baseRevision: number;
      name?: string;
      purpose?: string;
      maintenanceNote?: string;
      dailyLimits?: {
        searchCalls: number;
        articleReads: number;
        modelCalls: number;
      };
    },
  ) {
    return this.service.updateSettings(id, body, 'admin');
  }

  @Patch(':id/draft')
  @UseGuards(
    AdminModeGuard,
    AdminOriginGuard,
    AdminSessionGuard,
    AdminCsrfGuard,
  )
  saveDraft(
    @Param('id') id: string,
    @Body() body: { baseRevision: number; spec: unknown },
  ) {
    return this.service.saveDraft(id, body, 'admin');
  }

  @Patch(':id/editor-draft')
  @UseGuards(
    AdminModeGuard,
    AdminOriginGuard,
    AdminSessionGuard,
    AdminCsrfGuard,
  )
  saveEditorDraft(
    @Param('id') id: string,
    @Body()
    body: {
      baseRevision: number;
      baseEditorRevision: number;
      draft: unknown;
      layout?: { baseLayoutRevision: number; value: unknown };
    },
  ) {
    return this.service.saveEditorDraft(id, body, 'admin');
  }

  @Patch(':id/editor-layout')
  @UseGuards(
    AdminModeGuard,
    AdminOriginGuard,
    AdminSessionGuard,
    AdminCsrfGuard,
  )
  saveEditorLayout(
    @Param('id') id: string,
    @Body()
    body: {
      baseEditorRevision: number;
      baseLayoutRevision: number;
      layout: unknown;
    },
  ) {
    return this.service.saveEditorLayout(id, body);
  }

  @Post(':id/editor-draft/reset')
  @HttpCode(HttpStatus.OK)
  @UseGuards(
    AdminModeGuard,
    AdminOriginGuard,
    AdminSessionGuard,
    AdminCsrfGuard,
  )
  resetEditorDraft(
    @Param('id') id: string,
    @Body() body: { baseRevision: number; baseEditorRevision: number },
  ) {
    return this.service.resetEditorDraft(id, body, 'admin');
  }

  @Post(':id/validate')
  @HttpCode(HttpStatus.OK)
  @UseGuards(
    AdminModeGuard,
    AdminOriginGuard,
    AdminSessionGuard,
    AdminCsrfGuard,
  )
  validateDraft(@Param('id') id: string, @Body() body: { draft: unknown }) {
    return this.service.validateDraft(id, body);
  }

  @Post(':id/compile')
  @HttpCode(HttpStatus.OK)
  @UseGuards(
    AdminModeGuard,
    AdminOriginGuard,
    AdminSessionGuard,
    AdminCsrfGuard,
  )
  compile(
    @Param('id') id: string,
    @Body()
    body: {
      instruction: string;
      baseRevision: number;
      baseEditorRevision?: number;
      sampleJson?: unknown;
    },
  ) {
    return this.service.compileNaturalLanguage(id, body);
  }

  @Post(':id/assist-node')
  @HttpCode(HttpStatus.OK)
  @UseGuards(
    AdminModeGuard,
    AdminOriginGuard,
    AdminSessionGuard,
    AdminCsrfGuard,
  )
  assistNode(
    @Param('id') id: string,
    @Body()
    body: {
      nodeKind: 'ai.extract' | 'web.search';
      prompt: string;
      currentParams: Record<string, unknown>;
      targets?: {
        fields?: boolean;
        instruction?: boolean;
      };
      context?: {
        upstreamQueries?: string[];
        outputMode?: 'list' | 'single_object';
      };
    },
  ) {
    return this.service.assistNodeParams(id, body);
  }

  @Post(':id/previews')
  @HttpCode(HttpStatus.ACCEPTED)
  @UseGuards(
    AdminModeGuard,
    AdminOriginGuard,
    AdminSessionGuard,
    AdminCsrfGuard,
  )
  createPreview(
    @Param('id') id: string,
    @Body()
    body: {
      draftHash: string;
      inputMode: 'live' | 'replay';
      snapshotId?: string;
    },
    @Headers('idempotency-key') idempotencyKey = '',
  ) {
    return this.service.triggerPreview(id, body, idempotencyKey, 'admin');
  }

  @Get(':id/previews/:previewId')
  @UseGuards(AdminModeGuard, AdminSessionGuard)
  getPreview(@Param('id') id: string, @Param('previewId') previewId: string) {
    return this.service.getPreview(id, previewId);
  }

  @Get(':id/previews/:previewId/nodes/:nodeId')
  @UseGuards(AdminModeGuard, AdminSessionGuard)
  getPreviewNode(
    @Param('id') id: string,
    @Param('previewId') previewId: string,
    @Param('nodeId') nodeId: string,
  ) {
    return this.service.getPreviewNode(id, previewId, nodeId);
  }

  @Post(':id/publish')
  @HttpCode(HttpStatus.OK)
  @UseGuards(
    AdminModeGuard,
    AdminOriginGuard,
    AdminSessionGuard,
    AdminCsrfGuard,
  )
  publish(
    @Param('id') id: string,
    @Body()
    body: { baseRevision: number; draftHash: string; contractMajor: number },
  ) {
    return this.service.publishVersion(id, body, 'admin');
  }

  @Get(':id/versions')
  @UseGuards(AdminModeGuard, AdminSessionGuard)
  listVersions(@Param('id') id: string) {
    return this.service.listVersions(id);
  }

  @Post(':id/rollback')
  @HttpCode(HttpStatus.OK)
  @UseGuards(
    AdminModeGuard,
    AdminOriginGuard,
    AdminSessionGuard,
    AdminCsrfGuard,
  )
  rollback(
    @Param('id') id: string,
    @Body() body: { baseRevision: number; targetReleaseId: string },
  ) {
    return this.service.rollbackVersion(id, body, 'admin');
  }

  @Patch(':id/visibility')
  @UseGuards(
    AdminModeGuard,
    AdminOriginGuard,
    AdminSessionGuard,
    AdminCsrfGuard,
  )
  updateVisibility(
    @Param('id') id: string,
    @Body()
    body: {
      baseRevision: number;
      visible: boolean;
      releaseId?: string;
      issueId?: string;
      deliveryMode?: WorkflowDeliveryMode;
      schedule?: {
        enabled: boolean;
        plan: TaskSchedulePlan | null;
        timezone: string;
      };
    },
  ) {
    return this.service.updateVisibility(id, body, 'admin');
  }

  @Patch(':id/schedule')
  @UseGuards(
    AdminModeGuard,
    AdminOriginGuard,
    AdminSessionGuard,
    AdminCsrfGuard,
  )
  updateSchedule(
    @Param('id') id: string,
    @Body()
    body: {
      baseRevision: number;
      enabled: boolean;
      plan: TaskSchedulePlan | null;
      timezone: string;
    },
  ) {
    return this.service.updateSchedule(id, body, 'admin');
  }

  @Patch(':id/lifecycle')
  @UseGuards(
    AdminModeGuard,
    AdminOriginGuard,
    AdminSessionGuard,
    AdminCsrfGuard,
  )
  updateLifecycle(
    @Param('id') id: string,
    @Body() body: { baseRevision: number; action: 'archive' | 'restore' },
  ) {
    return this.service.updateLifecycle(id, body, 'admin');
  }

  @Post(':id/runs')
  @HttpCode(HttpStatus.ACCEPTED)
  @UseGuards(
    AdminModeGuard,
    AdminOriginGuard,
    AdminSessionGuard,
    AdminCsrfGuard,
  )
  createRun(
    @Param('id') id: string,
    @Body()
    body: {
      releaseId?: string;
      correctsIssueId?: string;
      snapshotId?: string;
      fromPreviewId?: string;
    },
    @Headers('idempotency-key') idempotencyKey = '',
  ) {
    return this.service.triggerFormalRun(id, body, idempotencyKey, 'admin');
  }

  @Get(':id/runs')
  @UseGuards(AdminModeGuard, AdminSessionGuard)
  listRuns(
    @Param('id') id: string,
    @Query('page') page?: string,
    @Query('limit') limit?: string,
  ) {
    return this.service.listRuns(id, {
      page: page ? Number(page) : undefined,
      limit: limit ? Number(limit) : undefined,
    });
  }

  @Get(':id/runs/:runId')
  @UseGuards(AdminModeGuard, AdminSessionGuard)
  getRun(@Param('id') id: string, @Param('runId') runId: string) {
    return this.service.getRunDetail(id, runId);
  }

  @Post(':id/runs/:runId/retry')
  @HttpCode(HttpStatus.ACCEPTED)
  @UseGuards(
    AdminModeGuard,
    AdminOriginGuard,
    AdminSessionGuard,
    AdminCsrfGuard,
  )
  retryRun(
    @Param('id') id: string,
    @Param('runId') runId: string,
    @Body() body: { expectedAttempt: number; reason?: string },
    @Headers('idempotency-key') idempotencyKey = '',
  ) {
    return this.service.retryRun(id, runId, body, idempotencyKey, 'admin');
  }

  @Post(':id/runs/:runId/withdraw')
  @HttpCode(HttpStatus.OK)
  @UseGuards(
    AdminModeGuard,
    AdminOriginGuard,
    AdminSessionGuard,
    AdminCsrfGuard,
  )
  withdrawRun(
    @Param('id') id: string,
    @Param('runId') runId: string,
    @Body() body: { reason: string },
  ) {
    return this.service.withdrawRun(id, runId, body, 'admin');
  }

  @Post(':id/runs/:runId/confirm-correction')
  @HttpCode(HttpStatus.OK)
  @UseGuards(
    AdminModeGuard,
    AdminOriginGuard,
    AdminSessionGuard,
    AdminCsrfGuard,
  )
  confirmCorrection(
    @Param('id') id: string,
    @Param('runId') runId: string,
    @Body() body: { payloadHash: string },
  ) {
    return this.service.confirmCorrection(id, runId, body, 'admin');
  }
}
