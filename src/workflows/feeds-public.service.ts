import {
  Injectable,
  NotFoundException,
  OnApplicationBootstrap,
  Optional,
  ServiceUnavailableException,
} from '@nestjs/common';
import {
  PublicWorkflowEdition,
  WorkflowResultRepository,
} from '../database/repositories/workflow-result.repository';
import { WorkflowVersionRepository } from '../database/repositories/workflow-version.repository';
import { WorkflowRepository } from '../database/repositories/workflow.repository';
import type {
  Workflow,
  WorkflowPublicationBatch,
} from '../database/schemas/workflow.schema';
import { HotListsService } from '../host-lists/hot-lists.service';
import { isValidWorkflowSlug, renderReaderView } from './definition';
import {
  PublicFeedStatusDto,
  ReaderStatusPresentation,
  computeFeedStatus,
  formatCardPublishedAt,
  formatScheduleSummary,
  formatTimeInTimezone,
  formatTimezoneLabel,
  presentReaderStatus,
} from './feed-presentation';
import type {
  WorkflowJsonSchema,
  WorkflowReaderCardItem,
  WorkflowReaderViewModel,
} from './workflow.types';
import { WorkflowsConfigService } from './workflows.config';

const HOME_FLAG_TTL_MS = 30_000;
const HOME_FLAG_TIMEOUT_MS = 500;
const VALID_ISSUE_ID_PATTERN = /^[a-zA-Z0-9_-]{8,64}$/;

export interface PublicDirectoryItem {
  slug: string;
  name: string;
  purpose: string;
  timezoneLabel: string;
  scheduleSummary: string;
  itemCount: number | null;
  latestHeadline: string;
  href: string;
}

export interface PublicReaderPageView {
  workflow: {
    slug: string;
    name: string;
    purpose: string;
    timezone: string;
    timezoneLabel: string;
    major: number;
  };
  status: PublicFeedStatusDto;
  presentation: ReaderStatusPresentation;
  cards: WorkflowReaderViewModel | null;
  issueId: string | null;
  isFixedIssue: boolean;
  shareUrl: string | null;
  previousIssueHref: string | null;
  recentIssues: Array<{
    issueId: string;
    label: string;
    isEmpty: boolean;
    isCurrent: boolean;
    href: string;
  }>;
  ogTitle: string;
  ogDescription: string;
}

@Injectable()
export class FeedsPublicService implements OnApplicationBootstrap {
  private hasPublicReaderCache = false;
  private cacheExpiresAt = 0;
  private refreshing = false;

  constructor(
    private readonly config: WorkflowsConfigService,
    private readonly workflows: WorkflowRepository,
    private readonly versions: WorkflowVersionRepository,
    private readonly results: WorkflowResultRepository,
    @Optional() private readonly hotListsService?: HotListsService,
  ) {}

  onApplicationBootstrap(): void {
    if (!this.config.active) return;
    void this.refreshPublicReaderFlag();
  }

  /**
   * 供首页 `AppService.getHomeData()` 同步读取：绝不阻塞首页渲染；
   * 缓存超过 30 秒时在后台非阻塞刷新（500ms 超时降级）。
   */
  hasPublicReaderFeedsSync(): boolean {
    if (!this.config.active) return false;
    if (Date.now() > this.cacheExpiresAt && !this.refreshing) {
      void this.refreshPublicReaderFlag();
    }
    return this.hasPublicReaderCache;
  }

  invalidateHomeDirectoryCache(): void {
    this.cacheExpiresAt = 0;
    if (this.config.active) {
      void this.refreshPublicReaderFlag();
    } else {
      this.hasPublicReaderCache = false;
    }
  }

  async refreshPublicReaderFlag(): Promise<boolean> {
    if (!this.config.active) {
      this.hasPublicReaderCache = false;
      return false;
    }
    if (this.refreshing) return this.hasPublicReaderCache;
    this.refreshing = true;
    let timer: NodeJS.Timeout | undefined;
    try {
      const exists = await Promise.race<boolean>([
        this.workflows.existsPublicReaderWorkflow(),
        new Promise<boolean>((resolve) => {
          timer = setTimeout(() => resolve(false), HOME_FLAG_TIMEOUT_MS);
        }),
      ]);
      this.hasPublicReaderCache = exists;
      this.cacheExpiresAt = Date.now() + HOME_FLAG_TTL_MS;
      return exists;
    } catch {
      this.hasPublicReaderCache = false;
      this.cacheExpiresAt = Date.now() + 5_000;
      return false;
    } finally {
      if (timer) clearTimeout(timer);
      this.refreshing = false;
    }
  }

  parseSlugAndMajor(
    slug: string,
    majorRaw: string,
  ): { slug: string; major: number } {
    if (!isValidWorkflowSlug(slug)) {
      throw new NotFoundException('Not Found');
    }
    if (!/^[1-9]\d?$/.test(majorRaw)) {
      throw new NotFoundException('Not Found');
    }
    return { slug, major: Number(majorRaw) };
  }

  async getPublicSchema(
    slug: string,
    majorRaw: string,
  ): Promise<WorkflowJsonSchema> {
    const { major } = this.parseSlugAndMajor(slug, majorRaw);
    const { batch } = await this.requirePublicWorkflowAndBatch(slug, major);
    const version = await this.withStorage(() =>
      this.versions.findById(batch.releaseId),
    );
    if (!version) throw new NotFoundException('Not Found');
    return version.spec.output.schema;
  }

  async getPublicLatest(
    slug: string,
    majorRaw: string,
  ): Promise<{ edition: PublicWorkflowEdition | null }> {
    const { major } = this.parseSlugAndMajor(slug, majorRaw);
    const { workflow } = await this.requirePublicWorkflowAndBatch(slug, major);
    const edition = await this.withStorage(() =>
      this.results.findLatestPublicEdition(workflow, major),
    );
    return { edition };
  }

  async getPublicStatus(
    slug: string,
    majorRaw: string,
    now: Date = new Date(),
  ): Promise<PublicFeedStatusDto> {
    const { major } = this.parseSlugAndMajor(slug, majorRaw);
    const { workflow, batch } = await this.requirePublicWorkflowAndBatch(
      slug,
      major,
    );
    const [latestEdition, latestCheck, latestFailedCheck] =
      await this.withStorage(() =>
        Promise.all([
          this.results.findLatestPublicEdition(workflow, major),
          this.results.findLatestPublicCheck(workflow, major),
          this.results.findLatestFailedCheck(workflow, major),
        ]),
      );

    return computeFeedStatus({
      workflow,
      major,
      batch,
      latestEdition,
      latestCheck,
      latestFailedCheck,
      now,
    });
  }

  async listPublicDirectory(): Promise<PublicDirectoryItem[]> {
    const list = await this.withStorage(() =>
      this.workflows.listPublicReaderWorkflows(),
    );

    return Promise.all(
      list.map(async (wf) => {
        const major = wf.publication.activeMajor ?? 1;
        const latest = await this.results.findLatestPublicEdition(wf, major);
        const tzLabel = formatTimezoneLabel(wf.timezone || 'Asia/Shanghai');
        const latestHeadline = latest?.asOf
          ? `${formatTimeInTimezone(latest.asOf, wf.timezone || 'Asia/Shanghai')} 期（${tzLabel}）`
          : '暂无可读期次';
        return {
          slug: wf.slug,
          name: wf.name,
          purpose: wf.purpose || '定时生成的结构化资讯简报',
          timezoneLabel: tzLabel,
          scheduleSummary: formatScheduleSummary(
            wf.schedulePlan,
            wf.scheduleEnabled,
          ),
          itemCount: latest ? latest.validItemCount : null,
          latestHeadline,
          href: `/feeds/${wf.slug}`,
        };
      }),
    );
  }

  async getReaderDetailPage(
    slug: string,
    issueId?: string,
    now: Date = new Date(),
  ): Promise<PublicReaderPageView | null> {
    if (!isValidWorkflowSlug(slug)) return null;
    if (issueId !== undefined && !VALID_ISSUE_ID_PATTERN.test(issueId)) {
      return null;
    }

    const workflow = await this.withStorage(() =>
      this.workflows.findBySlug(slug),
    );
    if (
      !workflow ||
      workflow.archivedAt ||
      !workflow.publication.visible ||
      workflow.publication.deliveryMode !== 'reader_and_api' ||
      workflow.publication.activeMajor === null
    ) {
      return null;
    }

    const activeMajor = workflow.publication.activeMajor;
    const activeBatch = this.findLatestBatchForMajor(workflow, activeMajor);
    if (!activeBatch) return null;

    let targetEdition: PublicWorkflowEdition | null = null;
    let displayMajor = activeMajor;
    let displayBatch = activeBatch;
    const isFixedIssue = Boolean(issueId);

    if (issueId) {
      targetEdition = await this.withStorage(() =>
        this.results.findPublicEditionByIssueId(workflow, issueId),
      );
      if (!targetEdition) return null;
      displayMajor = targetEdition.contractMajor;
      const matchedBatch = this.findLatestBatchForMajor(workflow, displayMajor);
      if (!matchedBatch) return null;
      displayBatch = matchedBatch;
    } else {
      targetEdition = await this.withStorage(() =>
        this.results.findLatestPublicEdition(workflow, activeMajor),
      );
    }

    const [latestCheck, latestFailedCheck, recentRaw, editionVersion] =
      await this.withStorage(() =>
        Promise.all([
          this.results.findLatestPublicCheck(workflow, displayMajor),
          this.results.findLatestFailedCheck(workflow, displayMajor),
          this.results.listRecentPublicEditions(workflow, activeMajor, 10),
          targetEdition
            ? this.versions.findById(targetEdition.releaseId)
            : Promise.resolve(null),
        ]),
      );

    const status = computeFeedStatus({
      workflow,
      major: displayMajor,
      batch: displayBatch,
      latestEdition: targetEdition,
      latestCheck,
      latestFailedCheck,
      now,
    });
    const presentation = presentReaderStatus(status, { isFixedIssue });

    const timezone = workflow.timezone || 'Asia/Shanghai';
    let cards: WorkflowReaderViewModel | null = null;
    if (targetEdition && editionVersion?.spec.output.readerView) {
      const rawCards = renderReaderView(
        editionVersion.spec.output.readerView,
        targetEdition.payload,
      );
      const formatCardItem = (
        item: WorkflowReaderCardItem,
      ): WorkflowReaderCardItem => ({
        ...item,
        ...(item.sourceName
          ? {
              sourceName:
                this.hotListsService?.getSourceTitle(item.sourceName) ??
                item.sourceName,
            }
          : {}),
        ...(item.publishedAt
          ? { publishedAt: formatCardPublishedAt(item.publishedAt, timezone) }
          : {}),
      });

      cards =
        rawCards.layout === 'list'
          ? {
              layout: 'list',
              items: rawCards.items.map(formatCardItem),
            }
          : {
              layout: 'grouped',
              groups: rawCards.groups.map((group) => ({
                title:
                  this.hotListsService?.getSourceTitle(group.title) ??
                  group.title,
                items: group.items.map(formatCardItem),
              })),
            };
    }
    const recentIssues = recentRaw.map((item) => ({
      issueId: item._id,
      label: formatTimeInTimezone(item.asOf, timezone),
      isEmpty: item.validItemCount === 0,
      isCurrent: targetEdition?._id === item._id,
      href: `/feeds/${workflow.slug}?issue=${encodeURIComponent(item._id)}`,
    }));

    const currentIdx = targetEdition
      ? recentRaw.findIndex((i) => i._id === targetEdition._id)
      : -1;
    const prevIssue =
      currentIdx >= 0 && currentIdx + 1 < recentRaw.length
        ? recentRaw[currentIdx + 1]
        : null;

    const shareUrl = targetEdition
      ? `/feeds/${workflow.slug}?issue=${encodeURIComponent(targetEdition._id)}`
      : null;

    const ogTitle = targetEdition
      ? `${workflow.name} · ${formatTimeInTimezone(targetEdition.asOf, timezone)} 期`
      : workflow.name;
    const ogDescription =
      workflow.purpose || presentation.headline || 'AI 整理的结构化资讯简报';

    return {
      workflow: {
        slug: workflow.slug,
        name: workflow.name,
        purpose: workflow.purpose,
        timezone,
        timezoneLabel: formatTimezoneLabel(timezone),
        major: displayMajor,
      },
      status,
      presentation,
      cards,
      issueId: targetEdition?._id ?? null,
      isFixedIssue,
      shareUrl,
      previousIssueHref: prevIssue
        ? `/feeds/${workflow.slug}?issue=${encodeURIComponent(prevIssue._id)}`
        : null,
      recentIssues,
      ogTitle,
      ogDescription,
    };
  }

  private findLatestBatchForMajor(
    workflow: Workflow,
    major: number,
  ): WorkflowPublicationBatch | null {
    const matches = workflow.publication.batches.filter(
      (b) => b.major === major,
    );
    return matches.length > 0 ? matches[matches.length - 1] : null;
  }

  private async requirePublicWorkflowAndBatch(
    slug: string,
    major: number,
  ): Promise<{ workflow: Workflow; batch: WorkflowPublicationBatch }> {
    const workflow = await this.withStorage(() =>
      this.workflows.findBySlug(slug),
    );
    if (
      !workflow ||
      workflow.archivedAt ||
      !workflow.publication.visible ||
      !workflow.publication.cycleId
    ) {
      throw new NotFoundException('Not Found');
    }
    const batch = this.findLatestBatchForMajor(workflow, major);
    if (!batch) {
      throw new NotFoundException('Not Found');
    }
    return { workflow, batch };
  }

  private async withStorage<T>(op: () => Promise<T>): Promise<T> {
    try {
      return await op();
    } catch (error) {
      if (error instanceof NotFoundException) throw error;
      throw new ServiceUnavailableException('简报存储暂不可用，请稍后重试');
    }
  }
}
