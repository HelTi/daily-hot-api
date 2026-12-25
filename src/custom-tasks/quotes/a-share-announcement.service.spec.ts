import { AShareAnnouncementService } from './a-share-announcement.service';
import { parseAShareSymbol } from './a-share-symbol';

describe('AShareAnnouncementService', () => {
  it('fetches, filters recent announcements, enforces per-stock cap, and degrades safely on error', async () => {
    const httpGet = jest.fn().mockResolvedValue({
      data: {
        data: {
          list: [
            {
              title: '乐鑫科技：2026年业绩预告',
              notice_date: '2026-12-25 00:00:00',
              art_code: 'AN20261225001',
              codes: [{ stock_code: '688018', short_name: '乐鑫科技' }],
              columns: [{ column_name: '业绩预告' }],
            },
            {
              title: '乐鑫科技：回购股份进展公告',
              notice_date: '2026-12-24 00:00:00',
              art_code: 'AN20261224002',
              codes: [{ stock_code: '688018', short_name: '乐鑫科技' }],
              columns: [{ column_name: '股份回购' }],
            },
            {
              title: '乐鑫科技：超出单股上限的公告',
              notice_date: '2026-12-24 00:00:00',
              art_code: 'AN20261224003',
              codes: [{ stock_code: '688018', short_name: '乐鑫科技' }],
            },
            {
              title: '过期的旧公告',
              notice_date: '2026-12-10 00:00:00',
              art_code: 'AN20261210001',
              codes: [{ stock_code: '688018', short_name: '乐鑫科技' }],
            },
            {
              title: '非持仓股公告',
              notice_date: '2026-12-25 00:00:00',
              art_code: 'AN20261225999',
              codes: [{ stock_code: '600519', short_name: '贵州茅台' }],
            },
          ],
        },
      },
    });

    const service = new AShareAnnouncementService({ get: httpGet } as never);
    const items = await service.fetchRecentAnnouncements(
      [parseAShareSymbol('688018')!],
      '2026-12-25',
      { lookbackDays: 2, maxPerStock: 2, maxTotal: 10 },
    );

    expect(items).toHaveLength(2);
    expect(items[0]).toEqual({
      symbol: 'SH688018',
      code: '688018',
      stockName: '乐鑫科技',
      title: '乐鑫科技：2026年业绩预告',
      publishedAt: '2026-12-25',
      category: '业绩预告',
      url: 'https://data.eastmoney.com/notices/detail/688018/AN20261225001.html',
      source: 'eastmoney',
    });
    expect(items[1].publishedAt).toBe('2026-12-24');

    const failing = new AShareAnnouncementService({
      get: jest.fn().mockRejectedValue(new Error('network error')),
    } as never);
    await expect(
      failing.fetchRecentAnnouncements(
        [parseAShareSymbol('688018')!],
        '2026-12-25',
      ),
    ).resolves.toEqual([]);
  });
});
