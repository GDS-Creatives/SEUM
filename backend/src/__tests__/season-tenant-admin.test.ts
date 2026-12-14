jest.mock('../services/seasonService', () => ({
  listSeasons: jest.fn(),
  createSeason: jest.fn(),
  updateSeason: jest.fn(),
  deleteSeason: jest.fn(),
}));

import {
  listTenantSeasons,
  createTenantSeason,
  updateTenantSeason,
  deleteTenantSeason,
} from '../controllers/seasonController';
import * as seasonService from '../services/seasonService';

const mockList = seasonService.listSeasons as jest.Mock;
const mockCreate = seasonService.createSeason as jest.Mock;
const mockUpdate = seasonService.updateSeason as jest.Mock;
const mockDelete = seasonService.deleteSeason as jest.Mock;

function fakeRes() {
  const res: any = { status: jest.fn(), json: jest.fn() };
  res.status.mockReturnValue(res);
  res.json.mockReturnValue(res);
  return res;
}

function fakeReq(params: any, body: any = {}, query: any = {}) {
  return { params, body, query, user: { tenantId: 'super-tenant', userId: 'admin-1', roles: ['super_admin'] } } as any;
}

beforeEach(() => {
  jest.resetAllMocks();
  mockList.mockResolvedValue({ data: [], meta: { total: 0, page: 1, pageSize: 50 } });
  mockCreate.mockResolvedValue({ id: 'season-1' });
  mockUpdate.mockResolvedValue({ id: 'season-1' });
  mockDelete.mockResolvedValue({ id: 'season-1' });
});

describe('C2 — Super Admin manages a company season set', () => {
  it('lists the seasons of the company in the URL, not the admin tenant', async () => {
    const res = fakeRes();
    await listTenantSeasons(fakeReq({ id: 'company-42' }, {}, { page: '1', pageSize: '50' }), res, jest.fn());

    expect(mockList).toHaveBeenCalledWith('company-42', { isActive: undefined, page: 1, pageSize: 50 });
    expect(res.json).toHaveBeenCalled();
  });

  it('creates a season inside the company from the URL', async () => {
    const res = fakeRes();
    await createTenantSeason(
      fakeReq({ id: 'company-42' }, { nameEn: 'Ramadan 2027', startDate: '2027-02-10', endDate: '2027-03-12' }),
      res,
      jest.fn(),
    );

    expect(mockCreate).toHaveBeenCalledWith('company-42', expect.objectContaining({
      nameEn: 'Ramadan 2027',
      startDate: '2027-02-10',
      endDate: '2027-03-12',
    }));
  });

  it('updates a season inside the company from the URL', async () => {
    const res = fakeRes();
    await updateTenantSeason(
      fakeReq({ id: 'company-42', seasonId: 'season-9' }, { priority: 5 }),
      res,
      jest.fn(),
    );

    expect(mockUpdate).toHaveBeenCalledWith('company-42', 'season-9', { priority: 5 });
  });

  it('deletes a season inside the company from the URL', async () => {
    const res = fakeRes();
    await deleteTenantSeason(fakeReq({ id: 'company-42', seasonId: 'season-9' }), res, jest.fn());

    expect(mockDelete).toHaveBeenCalledWith('company-42', 'season-9');
  });
});
