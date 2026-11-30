import { query, queryOne } from '../db';

jest.mock('../db', () => ({
  query: jest.fn(),
  queryOne: jest.fn(),
}));

const mockQ = query as jest.Mock;
const mockQ1 = queryOne as jest.Mock;
const TID = 'tenant-1';
const TRIP_ID = 'trip-1';

const { setProgramStatus } = require('../services/tripService');

const tripRow = (over: Record<string, any> = {}) => ({
  id: TRIP_ID,
  tenant_id: TID,
  program_status: 'draft',
  trip_number: 'TR-2026-0033',
  route_id: 'route-1',
  ...over,
});

const fullTripRow = (over: Record<string, any> = {}) => ({
  id: TRIP_ID,
  tenant_id: TID,
  route_id: 'route-1',
  program_status: 'draft',
  trip_number: 'TR-2026-0033',
  status: 'scheduled',
  ...over,
});

beforeEach(() => {
  jest.resetAllMocks();
  mockQ.mockResolvedValue([]);
  mockQ1.mockResolvedValue(null);
});

function mockSuccessfulTransition(initialStatus: string, targetStatus: string) {
  // 1. Initial trip lookup in setProgramStatus
  mockQ1.mockResolvedValueOnce(tripRow({ program_status: initialStatus }));
  // 2. getTripById trip lookup
  mockQ1.mockResolvedValueOnce(fullTripRow({ program_status: targetStatus }));
  // 3. route_stops query
  mockQ.mockResolvedValueOnce([]);
  // 4. trip_passengers query
  mockQ.mockResolvedValueOnce([]);
  // 5. trip_legs query
  mockQ.mockResolvedValueOnce([]);
}

describe('setProgramStatus', () => {
  it('transitions draft → quoted', async () => {
    mockSuccessfulTransition('draft', 'quoted');

    const result = await setProgramStatus(TID, TRIP_ID, {
      targetStatus: 'quoted',
      reason: 'Rate card approved',
    }, { userId: 'dispatcher-1', roles: ['operations_manager'] });

    expect(result).toBeDefined();
    const updateSql = String(mockQ.mock.calls[0][0]);
    expect(updateSql).toContain("SET program_status = $1");
    expect(mockQ.mock.calls[0][1]).toContain('quoted');
  });

  it('rejects invalid transition draft → completed', async () => {
    mockQ1.mockResolvedValueOnce(tripRow({ program_status: 'draft' }));

    await expect(
      setProgramStatus(TID, TRIP_ID, { targetStatus: 'completed' }),
    ).rejects.toMatchObject({
      code: 'INVALID_PROGRAM_TRANSITION',
      statusCode: 409,
    });
  });

  it('allows confirmed → in_progress', async () => {
    mockSuccessfulTransition('confirmed', 'in_progress');

    const result = await setProgramStatus(TID, TRIP_ID, {
      targetStatus: 'in_progress',
    });

    expect(result).toBeDefined();
  });

  it('allows completed → closed', async () => {
    mockSuccessfulTransition('completed', 'closed');

    const result = await setProgramStatus(TID, TRIP_ID, {
      targetStatus: 'closed',
    });

    expect(result).toBeDefined();
  });

  it('rejects transition from closed (terminal state)', async () => {
    mockQ1.mockResolvedValueOnce(tripRow({ program_status: 'closed' }));

    await expect(
      setProgramStatus(TID, TRIP_ID, { targetStatus: 'draft' }),
    ).rejects.toMatchObject({
      code: 'INVALID_PROGRAM_TRANSITION',
      statusCode: 409,
    });
  });

  it('returns 404 when trip not found', async () => {
    mockQ1.mockResolvedValueOnce(null);

    await expect(
      setProgramStatus(TID, 'trip-missing', { targetStatus: 'quoted' }),
    ).rejects.toMatchObject({ statusCode: 404 });
  });
});
