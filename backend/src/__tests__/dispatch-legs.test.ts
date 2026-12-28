import { query, queryOne } from '../db';

jest.mock('../db', () => ({ query: jest.fn(), queryOne: jest.fn() }));

const mockQ = query as jest.Mock;
const mockQ1 = queryOne as jest.Mock;
const TID = 'tenant-1';

const { listDispatchLegs } = require('../services/tripLegService');

const today = new Date().toISOString().slice(0, 10);

const legRow = (over: Record<string, any> = {}) => ({
  id: 'leg-1',
  tenant_id: TID,
  trip_id: 'trip-1',
  leg_no: 1,
  leg_code: 'TR-1-L1',
  origin: 'Jeddah',
  destination: 'Makkah',
  leg_date: today,
  departure_time: '10:00',
  arrival_time: null,
  overnight_flag: false,
  route_type: 'arrival',
  leg_type: 'arrival',
  notes: null,
  status: 'scheduled',
  required_vehicle_count: 1,
  vehicle_type: 'Bus',
  source: 'auto',
  src_id: null,
  auto_key: null,
  auto_sig: null,
  started_at: null,
  completed_at: null,
  pickup_at: null,
  pax_planned: 30,
  pax_actual: null,
  delay_reason: null,
  pre_delay_status: null,
  estimated_at: null,
  at_pickup_at: null,
  picked_up_at: null,
  cancel_reason: null,
  origin_location_id: null,
  destination_location_id: null,
  trip_number: 'TR-2026-0033',
  trip_title: 'Umrah Group',
  trip_status: 'confirmed',
  agent_id: 'agent-1',
  agent_name: 'Ali Travel',
  no_of_pax: 30,
  trip_vehicle_type: 'Bus',
  trip_vehicle_count: 1,
  trip_vehicles_required: 1,
  route_name: 'Jeddah - Makkah',
  passenger_count: 30,
  assigned_bus_count: 1,
  assigned_capacity: 45,
  assignment_json: [
    {
      id: 'a-1',
      tripLegId: 'leg-1',
      busId: 'bus-1',
      plateNumber: 'ABC 123',
      make: 'Toyota',
      model: 'Coaster',
      vehicleType: 'Bus',
      capacitySeated: 45,
      driverId: 'driver-1',
      driverName: 'Ahmed Driver',
      licenseExpiry: '2030-01-01',
      notes: null,
    },
  ],
  ...over,
});

beforeEach(() => {
  jest.resetAllMocks();
  mockQ1.mockResolvedValue({ count: 1 });
  mockQ.mockResolvedValue([legRow()]);
});

describe('listDispatchLegs', () => {
  it('returns agent name and vehicle counts', async () => {
    const { listDispatchLegs } = require('../services/tripLegService');
    const result = await listDispatchLegs(TID, {});
    expect(result.data[0].agentName).toBe('Ali Travel');
    expect(result.data[0].agentId).toBe('agent-1');
    expect(result.data[0].requiredVehicleCount).toBe(1);
    expect(result.data[0].assignedBusCount).toBe(1);
    expect(result.data[0].assignments).toHaveLength(1);
  });

  it('defaults to all upcoming legs with no upper date bound', async () => {
    await listDispatchLegs(TID, {});
    const sql = String(mockQ.mock.calls[mockQ.mock.calls.length - 1][0]);
    expect(sql).toContain(`tl.leg_date >= $`);
    expect(sql).not.toContain(`tl.leg_date <= $`);
    const values = mockQ.mock.calls[mockQ.mock.calls.length - 1][1];
    expect(values).toContain(today);
  });

  it('does not add an end date when only startDate is provided', async () => {
    await listDispatchLegs(TID, { startDate: '2026-12-01' });
    const sql = String(mockQ.mock.calls[mockQ.mock.calls.length - 1][0]);
    expect(sql).toContain('tl.leg_date >= $');
    expect(sql).not.toContain('tl.leg_date <= $');
    const values = mockQ.mock.calls[mockQ.mock.calls.length - 1][1];
    expect(values).toContain('2026-12-01');
  });

  it('uses explicit startDate/endDate when provided', async () => {
    await listDispatchLegs(TID, { startDate: '2026-12-01', endDate: '2026-12-02' });
    const sql = String(mockQ.mock.calls[mockQ.mock.calls.length - 1][0]);
    expect(sql).toContain('tl.leg_date >= $');
    expect(sql).toContain('tl.leg_date <= $');
    const values = mockQ.mock.calls[mockQ.mock.calls.length - 1][1];
    expect(values).toContain('2026-12-01');
    expect(values).toContain('2026-12-02');
  });

  it('searches by agent name', async () => {
    await listDispatchLegs(TID, { search: 'Ali' });
    const sql = String(mockQ.mock.calls[mockQ.mock.calls.length - 1][0]);
    expect(sql).toContain('c.name ILIKE');
    const values = mockQ.mock.calls[mockQ.mock.calls.length - 1][1];
    expect(values).toContain('%Ali%');
  });

  it('searches by trip serial, leg serial, origin, destination', async () => {
    await listDispatchLegs(TID, { search: 'TR-2026' });
    const sql = String(mockQ.mock.calls[mockQ.mock.calls.length - 1][0]);
    expect(sql).toContain('t.trip_number ILIKE');
    expect(sql).toContain('tl.leg_code ILIKE');
    expect(sql).toContain('tl.origin ILIKE');
    expect(sql).toContain('tl.destination ILIKE');
  });

  it('filters by status', async () => {
    await listDispatchLegs(TID, { status: 'assigned' });
    const sql = String(mockQ.mock.calls[mockQ.mock.calls.length - 1][0]);
    expect(sql).toContain("tl.status = $");
    const values = mockQ.mock.calls[mockQ.mock.calls.length - 1][1];
    expect(values).toContain('assigned');
  });

  it('excludes cancelled by default', async () => {
    await listDispatchLegs(TID, {});
    const sql = String(mockQ.mock.calls[mockQ.mock.calls.length - 1][0]);
    expect(sql).toContain("tl.status <> 'cancelled'");
  });

  it('sorts by date then pickup time', async () => {
    await listDispatchLegs(TID, {});
    const sql = String(mockQ.mock.calls[mockQ.mock.calls.length - 1][0]);
    expect(sql).toContain('ORDER BY tl.leg_date, tl.departure_time NULLS LAST');
  });

  it('returns the filtered total from COUNT(*) OVER() in one query (B16)', async () => {
    mockQ.mockResolvedValueOnce([legRow({ _total: 42 })]);

    const result = await listDispatchLegs(TID, {});

    expect(result.meta.total).toBe(42);
    expect(mockQ).toHaveBeenCalledTimes(1);
    expect(mockQ1).not.toHaveBeenCalled();
    const sql = String(mockQ.mock.calls[0][0]);
    expect(sql).toContain('COUNT(*) OVER()::int AS _total');
  });

  it('maps pre_delay_status to preDelayStatus so delayed legs resume from the real step (B25)', async () => {
    mockQ.mockResolvedValueOnce([legRow({ status: 'delayed', pre_delay_status: 'scheduled' })]);

    const result = await listDispatchLegs(TID, {});

    expect(result.data[0].status).toBe('delayed');
    expect(result.data[0].preDelayStatus).toBe('scheduled');
  });

  it('returns null preDelayStatus when the leg was not delayed', async () => {
    const result = await listDispatchLegs(TID, {});

    expect(result.data[0].preDelayStatus).toBeNull();
  });
});
