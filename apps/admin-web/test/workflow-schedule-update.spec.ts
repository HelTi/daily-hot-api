import { buildWorkflowScheduleUpdate } from '../src/pages/workflows/utils/workflowSchedule';

describe('buildWorkflowScheduleUpdate', () => {
  it('baseRevision 使用服务端 CAS 的 editRevision，而不是 scheduleRevision', () => {
    // 创建后 editRevision=0 起递增、scheduleRevision 亦独立递增，二者不会相等；
    // 若这里误用 scheduleRevision，所有排期保存都会 409。
    const body = buildWorkflowScheduleUpdate(
      { editRevision: 7 },
      {
        enabled: true,
        plan: { frequency: 'daily', time: '08:30' },
        timezone: 'Asia/Shanghai',
      },
    );

    expect(body).toEqual({
      baseRevision: 7,
      enabled: true,
      plan: { frequency: 'daily', time: '08:30' },
      timezone: 'Asia/Shanghai',
    });
  });

  it('暂停自动更新时同样沿用 editRevision 并清空计划', () => {
    const body = buildWorkflowScheduleUpdate(
      { editRevision: 12 },
      { enabled: false, plan: null, timezone: 'UTC' },
    );

    expect(body.baseRevision).toBe(12);
    expect(body.enabled).toBe(false);
    expect(body.plan).toBeNull();
    expect(body.timezone).toBe('UTC');
  });

  it('不修改传入的计划对象（避免共享引用被请求体序列化前的副作用污染）', () => {
    const plan = { frequency: 'weekly' as const, daysOfWeek: [1, 3, 5], time: '09:00' };
    const body = buildWorkflowScheduleUpdate(
      { editRevision: 3 },
      { enabled: true, plan, timezone: 'Asia/Shanghai' },
    );

    expect(body.plan).toBe(plan);
    expect(plan).toEqual({ frequency: 'weekly', daysOfWeek: [1, 3, 5], time: '09:00' });
  });
});
