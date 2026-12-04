import {
  type CompiledWorkflowSpec,
  WORKFLOW_OUTPUT_NODE_ID,
} from '../definition';
import type {
  WorkflowPreviewTrace,
  WorkflowStepArtifact,
  WorkflowTraceDetails,
  WorkflowTraceSample,
  WorkflowTraceStatus,
  WorkflowTraceStep,
} from '../workflow.types';

export const WORKFLOW_TRACE_SAMPLE_BYTES = 16 * 1024;

export interface WorkflowTraceUpstream {
  nodeId: string;
  artifact: WorkflowStepArtifact;
}

export interface WorkflowTraceUpdate {
  steps: WorkflowTraceStep[];
  details?: { nodeId: string; value: WorkflowTraceDetails };
}

function sample(
  value: unknown,
  limit = WORKFLOW_TRACE_SAMPLE_BYTES,
): WorkflowTraceSample {
  const json = JSON.stringify(value, null, 2) ?? 'null';
  const bytes = Buffer.from(json);
  if (bytes.length <= limit) return { json, truncated: false };
  const prefix = bytes
    .subarray(0, limit - Buffer.byteLength('…'))
    .toString('utf8')
    .replace(/\uFFFD$/, '');
  return { json: `${prefix}…`, truncated: true };
}

/** 每次私有试跑独立收集。进度写入按顺序尝试，最终节点数据随试跑结果一并写入。 */
export class WorkflowPreviewTraceRecorder {
  private readonly steps = new Map<string, WorkflowTraceStep>();
  private readonly details = new Map<string, WorkflowTraceDetails>();
  private readonly startedAt = new Map<string, number>();
  private progress = Promise.resolve();
  private closed = false;

  constructor(
    private readonly now: () => Date,
    private readonly onProgress: (update: WorkflowTraceUpdate) => Promise<void>,
  ) {}

  plan(compiled: CompiledWorkflowSpec): void {
    const nodeKinds = new Map(
      compiled.spec.nodes.map((node) => [node.id, node.kind]),
    );
    for (const nodeId of [
      ...compiled.executionOrder,
      WORKFLOW_OUTPUT_NODE_ID,
    ]) {
      this.steps.set(nodeId, {
        nodeId,
        kind: nodeKinds.get(nodeId) ?? 'output',
        status: 'pending',
        attempt: 0,
        inputCount: null,
        outputCount: null,
        durationMs: null,
      });
    }
    this.publish();
  }

  reuseAcquisition(): void {
    for (const [nodeId, step] of this.steps) {
      if (
        step.kind === 'ai.extract' ||
        step.kind === 'rows.select' ||
        step.kind === 'output'
      )
        continue;
      this.steps.set(nodeId, {
        ...step,
        status: 'skipped',
        message: '快照回放复用了原采集结果',
      });
    }
    this.publish();
  }

  begin(
    nodeId: string,
    params: unknown,
    upstream: WorkflowTraceUpstream[] = [],
    attempt = 1,
  ): void {
    const step = this.steps.get(nodeId);
    if (!step) return;
    const budgetPerInput = Math.floor(
      WORKFLOW_TRACE_SAMPLE_BYTES / Math.max(1, upstream.length),
    );
    const inputs = upstream.map(({ nodeId: upstreamId, artifact }) => {
      const items =
        artifact.port === 'evidence' ? artifact.items : artifact.rows;
      return {
        nodeId: upstreamId,
        port: artifact.port,
        count: items.length,
        sample: sample(
          artifact.port === 'rows'
            ? { rows: artifact.rows, evidenceByRef: artifact.evidenceByRef }
            : items,
          budgetPerInput,
        ),
      };
    });
    this.startedAt.set(nodeId, this.now().getTime());
    this.steps.set(nodeId, {
      nodeId,
      kind: step.kind,
      status: 'running',
      attempt,
      inputCount: inputs.reduce((total, input) => total + input.count, 0),
      outputCount: null,
      durationMs: null,
    });
    const value: WorkflowTraceDetails = {
      input: { params: sample(params), upstream: inputs },
      output: null,
    };
    this.details.set(nodeId, value);
    this.publish({ nodeId, value });
  }

  end(
    nodeId: string,
    status: Extract<WorkflowTraceStatus, 'ok' | 'empty' | 'partial' | 'failed'>,
    output?: { data: unknown; count: number | null },
    message?: string,
  ): void {
    const step = this.steps.get(nodeId);
    const details = this.details.get(nodeId);
    if (!step || !details) return;
    this.steps.set(nodeId, {
      ...step,
      status,
      outputCount: output?.count ?? null,
      durationMs: this.duration(nodeId),
      ...(message ? { message } : {}),
    });
    const value = {
      ...details,
      output: output ? sample(output.data) : null,
    };
    this.details.set(nodeId, value);
    this.publish({ nodeId, value });
  }

  finish(): WorkflowPreviewTrace {
    this.closed = true;
    const steps = [...this.steps.values()].map((step): WorkflowTraceStep => {
      if (step.status === 'running') {
        return {
          ...step,
          status: 'failed',
          durationMs: this.duration(step.nodeId),
          message: '节点执行中断，请查看本次试跑错误',
        };
      }
      if (step.status === 'pending') {
        return {
          ...step,
          status: 'skipped',
          message: '本次试跑未执行此节点',
        };
      }
      return step;
    });
    return { steps, data: Object.fromEntries(this.details) };
  }

  private duration(nodeId: string): number | null {
    const start = this.startedAt.get(nodeId);
    return start === undefined
      ? null
      : Math.max(0, this.now().getTime() - start);
  }

  private publish(details?: WorkflowTraceUpdate['details']): void {
    const update = { steps: [...this.steps.values()], details };
    this.progress = this.progress
      .then(async () => {
        if (!this.closed) await this.onProgress(update);
      })
      .catch(() => undefined);
  }
}
