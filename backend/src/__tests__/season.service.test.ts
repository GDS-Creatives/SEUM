import { query, queryOne } from '../db';

jest.mock('../db', () => ({
  query: jest.fn(),
  queryOne: jest.fn(),
}));

const mockQ = query as jest.Mock;
const mockQ1 = queryOne as jest.Mock;
const TID = 'tenant-1';

const { createSeason, listSeasons, getSeason, updateSeason, deleteSeason, findSeasonForDate } = require('../services/seasonService');

const liveSeason = (over: Record<string, any> = {}) => ({
  id: 's-1',
  tenant_id: TID,
  name_en: 'Winter 2027',
  name_ar: 'شتاء 2027',
  start_date: '2027-01-01',
  end_date: '2027-02-28',
  is_recurring: false,
  hijri_start: null,
  hijri_end: null,
  priority: 0,
  is_active: true,
  created_at: '2026-12-11',
  updated_at: '2026-12-11',
  ...over,
});

beforeEach(() => {
  jest.resetAllMocks();
  mockQ.mockResolvedValue([]);
  mockQ1.mockResolvedValue(null);
});

describe('seasonService (deployed bilingual schema)', () => {
  it('creates a season using name_en/name_ar and no deleted_at column', async () => {
    mockQ1.mockResolvedValueOnce(null); // duplicate check
    mockQ1.mockResolvedValueOnce(liveSeason());

    const result = await createSeason(TID, {
      nameEn: 'Winter 2027',
      nameAr: 'شتاء 2027',
      startDate: '2027-01-01',
      endDate: '2027-02-28',
    });

    expect(result).toMatchObject({
      name: 'Winter 2027',
      nameEn: 'Winter 2027',
      nameAr: 'شتاء 2027',
      startDate: '2027-01-01',
      endDate: '2027-02-28',
      isRecurring: false,
      priority: 0,
    });
    const insertSql = mockQ1.mock.calls[1][0];
    expect(insertSql).toContain('name_en');
    expect(insertSql).toContain('name_ar');
    expect(insertSql).not.toContain('deleted_at');
  });

  it('supports the legacy name alias and allows the same name in another year', async () => {
    mockQ1.mockResolvedValueOnce(null);
    mockQ1.mockResolvedValueOnce(liveSeason({ start_date: '2028-01-01', end_date: '2028-02-28' }));

    const result = await createSeason(TID, {
      name: 'Winter 2027',
      startDate: '2028-01-01',
      endDate: '2028-02-28',
    });

    expect(mockQ1.mock.calls[0][1]).toEqual([TID, 'Winter 2027', '2028-01-01', '2028-02-28']);
    expect(result.startDate).toBe('2028-01-01');
  });

  it('rejects a duplicate name for the same dates', async () => {
    mockQ1.mockResolvedValueOnce({ id: 's-1' });

    await expect(createSeason(TID, {
      nameEn: 'Winter 2027', startDate: '2027-01-01', endDate: '2027-02-28',
    })).rejects.toMatchObject({ statusCode: 409 });
  });

  it('rejects an end date before the start date without querying the database', async () => {
    await expect(createSeason(TID, {
      nameEn: 'Invalid', startDate: '2027-03-01', endDate: '2027-02-01',
    })).rejects.toMatchObject({ statusCode: 422 });
    expect(mockQ1).not.toHaveBeenCalled();
  });

  it('lists and maps live name_en/name_ar rows', async () => {
    mockQ1.mockResolvedValueOnce({ count: '1' });
    mockQ.mockResolvedValueOnce([liveSeason()]);

    const result = await listSeasons(TID, { page: 1, pageSize: 10 });

    expect(result.data).toHaveLength(1);
    expect(result.data[0]).toMatchObject({ name: 'Winter 2027', nameEn: 'Winter 2027', nameAr: 'شتاء 2027' });
    expect(result.meta.total).toBe(1);
  });

  it('gets a season by id', async () => {
    mockQ1.mockResolvedValueOnce(liveSeason());

    const result = await getSeason(TID, 's-1');

    expect(result.id).toBe('s-1');
    expect(result.name).toBe('Winter 2027');
  });

  it('updates a season and checks duplicate dates excluding itself', async () => {
    mockQ1.mockResolvedValueOnce(liveSeason()); // existing
    mockQ1.mockResolvedValueOnce(null); // duplicate check
    mockQ1.mockResolvedValueOnce(liveSeason({ name_en: 'Winter Updated' })); // final SELECT

    const result = await updateSeason(TID, 's-1', { nameEn: 'Winter Updated' });

    expect(result.nameEn).toBe('Winter Updated');
    expect(mockQ1.mock.calls[1][1]).toEqual([TID, 'Winter Updated', '2027-01-01', '2027-02-28', 's-1']);
    expect(mockQ.mock.calls[0][0]).toContain('name_en = $1');
  });

  it('deletes a season with a hard delete compatible with ON DELETE SET NULL', async () => {
    mockQ1.mockResolvedValueOnce({ id: 's-1' });
    mockQ.mockResolvedValue(undefined);

    const result = await deleteSeason(TID, 's-1');

    expect(result.id).toBe('s-1');
    expect(mockQ.mock.calls[0][0]).toContain('DELETE FROM seasons');
  });

  it('resolves the season from a date by priority (B6)', async () => {
    mockQ1.mockResolvedValueOnce(liveSeason({ id: 's-ramadan', name_en: 'Ramadan', priority: 10 }));

    const result = await findSeasonForDate(TID, '2027-02-20');

    expect(result).toMatchObject({ id: 's-ramadan', nameEn: 'Ramadan' });
    expect(mockQ1.mock.calls[0][0]).toContain('start_date <= $2::date');
    expect(mockQ1.mock.calls[0][0]).toContain('end_date >= $2::date');
    expect(mockQ1.mock.calls[0][0]).toContain('ORDER BY priority DESC');
  });

  it('returns null when no season covers the date', async () => {
    mockQ1.mockResolvedValueOnce(null);

    expect(await findSeasonForDate(TID, '2027-06-01')).toBeNull();
  });
});
