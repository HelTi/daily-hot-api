import {
  OFFICIAL_ANNOUNCEMENTS_SPEC,
  computeWorkflowHashes,
} from '../../workflows/definition';
import { WorkflowPersistenceService } from './workflow-persistence.service';

function buildWorkflow() {
  const hashes = computeWorkflowHashes(OFFICIAL_ANNOUNCEMENTS_SPEC);
  return {
    _id: 'wf-1',
    editRevision: 2,
    editorRevision: 0,
    layoutRevision: 0,
    editorDraft: null,
    draftHash: hashes.draftHash,
    draftSpec: OFFICIAL_ANNOUNCEMENTS_SPEC,
    publication: {
      visible: false,
      cycleId: null,
      deliveryMode: null,
      activeMajor: null,
      batches: [],
    },
    latestReleaseId: null,
    activeReleaseId: null,
    archivedAt: null,
    majorContracts: {},
  };
}

function createService() {
  const workflows = {
    findById: jest.fn().mockResolvedValue(buildWorkflow()),
    commitReleaseHead: jest.fn(),
  };
  const versions = {
    createImmutable: jest.fn(),
    findLatestReleaseNo: jest.fn().mockResolvedValue(0),
    deleteById: jest.fn().mockResolvedValue(undefined),
    findByWorkflowAndId: jest.fn(),
  };
  const service = new WorkflowPersistenceService(
    workflows as never,
    versions as never,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
  );
  return { service, workflows, versions };
}

describe('WorkflowPersistenceService 版本写入原子性', () => {
  it('并发分配同 releaseNo 触发唯一索引时返回 409 revision_conflict，而不是 503', async () => {
    const { service, versions } = createService();
    versions.createImmutable.mockRejectedValue({
      code: 11000,
      name: 'MongoServerError',
    });

    const result = await service.saveReleaseVersion({
      workflowId: 'wf-1',
      baseRevision: 2,
      draftHash: computeWorkflowHashes(OFFICIAL_ANNOUNCEMENTS_SPEC).draftHash,
      contractMajor: 1,
      actor: 'admin',
    });

    expect(result).toMatchObject({ ok: false, code: 'revision_conflict' });
    expect(versions.deleteById).not.toHaveBeenCalled();
  });

  it('版本写入成功但提交链头冲突时删除孤儿版本', async () => {
    const { service, workflows, versions } = createService();
    versions.createImmutable.mockResolvedValue({ _id: 'orphan-release' });
    workflows.commitReleaseHead.mockResolvedValue({
      ok: false,
      reason: 'revision_conflict',
      currentRevision: 3,
      currentEditorRevision: 0,
      currentLayoutRevision: 0,
    });

    const result = await service.saveReleaseVersion({
      workflowId: 'wf-1',
      baseRevision: 2,
      draftHash: computeWorkflowHashes(OFFICIAL_ANNOUNCEMENTS_SPEC).draftHash,
      contractMajor: 1,
      actor: 'admin',
    });

    expect(result).toMatchObject({ ok: false, code: 'revision_conflict' });
    expect(versions.deleteById).toHaveBeenCalledWith('orphan-release');
  });

  it('回滚写入成功后提交链头冲突同样清理孤儿版本', async () => {
    const { service, workflows, versions } = createService();
    versions.findByWorkflowAndId.mockResolvedValue({
      _id: 'target-release',
      contractMajor: 1,
      spec: OFFICIAL_ANNOUNCEMENTS_SPEC,
      draftHash: 'd',
      schemaHash: 's',
      semanticsHash: 'm',
      acquisitionHash: 'a',
      nodeDependencies: [],
      sourceDependencies: [],
    });
    versions.createImmutable.mockResolvedValue({ _id: 'orphan-rollback' });
    workflows.commitReleaseHead.mockResolvedValue({
      ok: false,
      reason: 'revision_conflict',
      currentRevision: 3,
      currentEditorRevision: 0,
      currentLayoutRevision: 0,
    });

    const result = await service.rollbackVersion({
      workflowId: 'wf-1',
      baseRevision: 2,
      targetReleaseId: 'target-release',
      actor: 'admin',
    });

    expect(result).toMatchObject({ ok: false, code: 'revision_conflict' });
    expect(versions.deleteById).toHaveBeenCalledWith('orphan-rollback');
  });
});
