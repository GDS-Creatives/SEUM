import { query } from '../db';

jest.mock('../db', () => ({ query: jest.fn(), queryOne: jest.fn() }));

const mockQ = query as jest.Mock;
const TID = 't1';

const BUS: Record<string, any> = {
  id: 'bus-1',
  tenant_id: TID,
  plate_number: 'ABC 1234',
  chassis_number: null,
  make: 'Toyota',
  model: 'Coaster',
  year: 2024,
  capacity_seated: 22,
  capacity_standing: 0,
  vehicle_type: 'Coaster',
  color: null,
  vin: null,
  engine_number: null,
  fuel_type: 'diesel',
  status: 'active',
  purchase_date: null,
  purchase_price: null,
  assigned_depot: null,
  is_active: true,
  created_at: '2026-01-01',
  updated_at: '2026-01-01',
};

beforeEach(() => { jest.resetAllMocks(); });

describe('fleetService.listBuses (B16)', () => {
  it('returns the page with a COUNT(*) OVER() total in a single query', async () => {
    mockQ.mockResolvedValue([{ ...BUS, total_count: 1 }]);
    const { listBuses } = require('../services/fleetService');
    const r = await listBuses(TID, { page: 1, pageSize: 20 }, false);
    // B16: one round-trip — the window total comes back with the rows, so
    // there is no separate COUNT query and no second pooled connection.
    expect(mockQ).toHaveBeenCalledTimes(1);
    const sql = mockQ.mock.calls[0][0] as string;
    expect(sql).toContain('COUNT(*) OVER()');
    expect(sql).toContain('ORDER BY b.created_at DESC');
    expect(r.meta.total).toBe(1);
    expect(r.meta.page).toBe(1);
    expect(r.data).toHaveLength(1);
    expect(r.data[0].plateNumber).toBe('ABC 1234');
  });

  it('applies tenant and status filters and totals zero rows', async () => {
    mockQ.mockResolvedValue([]);
    const { listBuses } = require('../services/fleetService');
    const r = await listBuses(TID, { page: 1, pageSize: 20, status: 'active' }, false);
    const sql = mockQ.mock.calls[0][0] as string;
    expect(sql).toContain('b.tenant_id');
    expect(sql).toContain('b.status');
    expect(sql).toContain('ORDER BY b.created_at DESC');
    expect(r.meta.total).toBe(0);
    expect(r.data).toHaveLength(0);
  });
});