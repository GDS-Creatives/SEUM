import { query, queryOne } from '../db';

jest.mock('../db', () => ({
  query: jest.fn(),
  queryOne: jest.fn(),
}));

const mockQ = query as jest.Mock;
const mockQ1 = queryOne as jest.Mock;
const TID = 'tenant-1';

const { createSeason, listSeasons, getSeason, updateSeason, deleteSeason } = require('../services/seasonService');

beforeEach(() => {
  jest.resetAllMocks();
  mockQ.mockResolvedValue([]);
  mockQ1.mockResolvedValue(null);
});

describe('seasonService', () => {
  it('creates a season', async () => {
    // First queryOne: no existing season (null)
    mockQ1.mockResolvedValueOnce(null);
    // Second queryOne: INSERT RETURNING the created season
    mockQ1.mockResolvedValueOnce({ id: 's-1', tenant_id: TID, name: 'Winter 2026', start_date: '2026-12-01', end_date: '2027-02-28', is_active: true, created_at: '2026-11-27', updated_at: '2026-11-27' });

    const result = await createSeason(TID, { name: 'Winter 2026', startDate: '2026-12-01', endDate: '2027-02-28' });

    expect(result.name).toBe('Winter 2026');
    expect(result.startDate).toBe('2026-12-01');
  });

  it('rejects duplicate season name', async () => {
    mockQ1.mockResolvedValueOnce({ id: 's-1' });

    await expect(createSeason(TID, { name: 'Winter 2026', startDate: '2026-12-01', endDate: '2027-02-28' }))
      .rejects.toMatchObject({ statusCode: 409 });
  });

  it('lists seasons', async () => {
    mockQ1.mockResolvedValueOnce({ count: '1' });
    mockQ.mockResolvedValueOnce([{ id: 's-1', tenant_id: TID, name: 'Winter 2026', start_date: '2026-12-01', end_date: '2027-02-28', is_active: true, created_at: '2026-11-27', updated_at: '2026-11-27' }]);

    const result = await listSeasons(TID, { page: 1, pageSize: 10 });

    expect(result.data).toHaveLength(1);
    expect(result.meta.total).toBe(1);
  });

  it('gets a season by id', async () => {
    mockQ1.mockResolvedValueOnce({ id: 's-1', tenant_id: TID, name: 'Winter 2026', start_date: '2026-12-01', end_date: '2027-02-28', is_active: true, created_at: '2026-11-27', updated_at: '2026-11-27' });

    const result = await getSeason(TID, 's-1');

    expect(result.id).toBe('s-1');
    expect(result.name).toBe('Winter 2026');
  });

  it('updates a season', async () => {
    mockQ1.mockResolvedValueOnce({ id: 's-1' }); // existing check
    mockQ1.mockResolvedValueOnce({ id: 's-1', tenant_id: TID, name: 'Winter 2026 Updated', start_date: '2026-12-01', end_date: '2027-02-28', is_active: true, created_at: '2026-11-27', updated_at: '2026-11-28' });

    const result = await updateSeason(TID, 's-1', { name: 'Winter 2026 Updated' });

    expect(result.name).toBe('Winter 2026 Updated');
  });

  it('deletes a season', async () => {
    mockQ1.mockResolvedValueOnce({ id: 's-1' });
    mockQ.mockResolvedValue(undefined);

    const result = await deleteSeason(TID, 's-1');

    expect(result.id).toBe('s-1');
  });
});
