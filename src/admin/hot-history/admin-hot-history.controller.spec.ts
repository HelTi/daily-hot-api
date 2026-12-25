import { GUARDS_METADATA } from '@nestjs/common/constants';
import { AdminModeGuard, AdminSessionGuard } from '../auth/admin.guards';
import { AdminHotHistoryController } from './admin-hot-history.controller';

describe('AdminHotHistoryController', () => {
  const historyService = {
    searchHistory: jest.fn(),
    getSources: jest.fn(),
  };

  const controller = new AdminHotHistoryController(historyService as never);

  beforeEach(() => {
    historyService.searchHistory.mockReset();
    historyService.getSources.mockReset();
  });

  it('delegates searchHistory to HistoryService', async () => {
    const query = {
      page: 1,
      limit: 20,
      sortBy: 'timestamp',
      sortOrder: 'desc' as const,
      source: 'zhihu',
      keyword: 'AI',
    };
    const response = {
      data: [],
      total: 0,
      page: 1,
      limit: 20,
      totalPages: 0,
    };
    historyService.searchHistory.mockResolvedValueOnce(response);

    await expect(controller.searchHistory(query)).resolves.toBe(response);
    expect(historyService.searchHistory).toHaveBeenCalledWith(query);
  });

  it('delegates getSources to HistoryService', async () => {
    const sources = ['zhihu', 'weibo'];
    historyService.getSources.mockResolvedValueOnce(sources);

    await expect(controller.getSources()).resolves.toBe(sources);
    expect(historyService.getSources).toHaveBeenCalledTimes(1);
  });

  it('protects both endpoints with AdminModeGuard and AdminSessionGuard', () => {
    const readGuards = (method: 'searchHistory' | 'getSources'): unknown => {
      const descriptor = Object.getOwnPropertyDescriptor(
        AdminHotHistoryController.prototype,
        method,
      );
      return Reflect.getMetadata(
        GUARDS_METADATA,
        descriptor?.value as object,
      ) as unknown;
    };

    expect(readGuards('searchHistory')).toEqual([
      AdminModeGuard,
      AdminSessionGuard,
    ]);
    expect(readGuards('getSources')).toEqual([
      AdminModeGuard,
      AdminSessionGuard,
    ]);
  });
});
