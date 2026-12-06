import { Injectable } from '@nestjs/common';
import {
  WorkflowQuotaUsageRepository,
  workflowQuotaUtcWindow,
} from '../../database/repositories/workflow-quota-usage.repository';
import type { WorkflowQuotaKind } from '../../database/schemas/workflow-quota-usage.schema';
import type { WorkflowDailyLimits } from '../../database/schemas/workflow.schema';
import type { WorkflowLimitsSpec } from '../workflow.types';

export interface RunBudgetTracker {
  searchCalls: number;
  articleReads: number;
  modelCalls: number;
  reserve(
    kind: WorkflowQuotaKind,
    callSeq: number,
  ): Promise<
    | { allowed: true; release: () => Promise<void> }
    | {
        allowed: false;
        scope: 'run_limit' | 'daily_limit';
        kind: WorkflowQuotaKind;
        resetsAt?: Date;
      }
  >;
}

const DAILY_LIMIT_FIELD: Record<WorkflowQuotaKind, keyof WorkflowDailyLimits> =
  {
    search: 'searchCalls',
    articleRead: 'articleReads',
    model: 'modelCalls',
  };

const RUN_LIMIT_FIELD: Record<
  WorkflowQuotaKind,
  'searchCalls' | 'articleReads' | 'modelCalls'
> = {
  search: 'searchCalls',
  articleRead: 'articleReads',
  model: 'modelCalls',
};

@Injectable()
export class QuotaLedgerService {
  constructor(private readonly quotaRepo: WorkflowQuotaUsageRepository) {}

  createRunBudget(input: {
    workflowId: string;
    runId: string;
    attemptSeq: number;
    runLimits: WorkflowLimitsSpec;
    dailyLimits: WorkflowDailyLimits;
    now: () => Date;
  }): RunBudgetTracker {
    const tracker: RunBudgetTracker = {
      searchCalls: 0,
      articleReads: 0,
      modelCalls: 0,
      reserve: async (kind, callSeq) => {
        const runField = RUN_LIMIT_FIELD[kind];
        const runMax = input.runLimits[runField];
        if (tracker[runField] >= runMax) {
          return { allowed: false, scope: 'run_limit', kind };
        }

        const now = input.now();
        const dailyMax = input.dailyLimits[DAILY_LIMIT_FIELD[kind]];
        const receiptKey = `${input.runId}:${input.attemptSeq}:${kind}:${callSeq}`;

        const dailyRes = await this.quotaRepo.reserve({
          workflowId: input.workflowId,
          kind,
          limit: dailyMax,
          receiptKey,
          now,
        });

        if (!dailyRes.ok) {
          return {
            allowed: false,
            scope: 'daily_limit',
            kind,
            resetsAt: dailyRes.resetsAt,
          };
        }

        tracker[runField] += 1;
        const { dateUtc } = workflowQuotaUtcWindow(now);
        let released = false;

        return {
          allowed: true,
          release: async () => {
            if (released) return;
            released = true;
            const didRelease = await this.quotaRepo.release({
              workflowId: input.workflowId,
              kind,
              dateUtc,
              receiptKey,
            });
            if (didRelease && tracker[runField] > 0) {
              tracker[runField] -= 1;
            }
          },
        };
      },
    };

    return tracker;
  }
}
