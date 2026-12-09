import { getHotHistoryTime } from '../src/pages/hot-history/hotHistoryTime';

describe('getHotHistoryTime', () => {
  const createdAt = '2026-01-25T04:00:07.644Z';

  it('优先使用有效的热点时间', () => {
    const date = new Date('2026-01-25T03:00:00.000Z');
    expect(getHotHistoryTime({ timestamp: date.getTime(), createdAt })).toEqual(
      {
        date,
        fromCreatedAt: false,
      },
    );
  });

  it.each([Number('7599134239472226000'), undefined, null, 0])(
    '旧记录的热点时间为 %s 时使用入库时间',
    (timestamp) => {
      expect(getHotHistoryTime({ timestamp, createdAt })).toEqual({
        date: new Date(createdAt),
        fromCreatedAt: true,
      });
    },
  );

  it('两个时间都不可用时返回空值', () => {
    expect(
      getHotHistoryTime({ timestamp: null, createdAt: 'invalid' }),
    ).toBeUndefined();
  });
});
