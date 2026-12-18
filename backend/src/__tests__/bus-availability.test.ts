import { query, queryOne } from '../db';
import { BUS_STATUSES, BUS_OUT_OF_DISPATCH_STATUS } from '@seum/shared';
import { updateBusSchema } from '../validators/fleet';

jest.mock('../db', () => ({ query: jest.fn(), queryOne: jest.fn() }));

const mockQ = query as jest.Mock;
const mockQ1 = queryOne as jest.Mock;
const TID = 'tenant-1';

const { getBusAvailability } = require('../services/tripLegService');

beforeEach(() => {
  jest.resetAllMocks();
  // Defaults: query returns [], queryOne returns null
  mockQ.mockResolvedValue([]);
  mockQ1.mockResolvedValue(null);
});

describe('getBusAvailability', () => {
  it('shares one canonical bus status list with the screens (B18)', () => {
    expect(BUS_STATUSES).toEqual(['active', 'maintenance', 'retired', 'sold']);
    expect(BUS_OUT_OF_DISPATCH_STATUS).toBe('maintenance');
    expect(BUS_STATUSES).not.toContain('in_maintenance');
  });

  it('rejects the display-only in_maintenance value on bus writes (B18)', () => {
    expect(() => updateBusSchema.parse({ status: 'in_maintenance' })).toThrow();
    expect(updateBusSchema.parse({ status: BUS_OUT_OF_DISPATCH_STATUS }).status).toBe('maintenance');
  });

  it('marks a bus whose own status is maintenance as in_maintenance (B18)', async () => {
    mockQ.mockResolvedValueOnce([
      { id: 'bus-1', plate_number: 'ABC 123', make: 'Toyota', model: 'Coaster', vehicle_type: 'Bus', capacity_seated: 45, status: 'maintenance' },
    ]);

    const result = await getBusAvailability(TID, '2026-12-01', '10:00', '12:00');
    expect(result[0].status).toBe('in_maintenance');
  });

  it('returns available bus when no conflicts', async () => {
    mockQ.mockResolvedValueOnce([
      { id: 'bus-1', plate_number: 'ABC 123', make: 'Toyota', model: 'Coaster', vehicle_type: 'Bus', capacity_seated: 45 },
    ]);
    // readiness: none
    // expired docs: none
    // maintenance: none
    // conflicts: none

    const result = await getBusAvailability(TID, '2026-12-01', '10:00', '12:00');
    expect(result).toHaveLength(1);
    expect(result[0].status).toBe('available');
    expect(result[0].capacitySeated).toBe(45);
  });

  it('marks bus as busy when conflicting leg exists', async () => {
    mockQ
      .mockResolvedValueOnce([{ id: 'bus-1', plate_number: 'ABC 123', make: 'Toyota', model: 'Coaster', vehicle_type: 'Bus', capacity_seated: 45 }])
      .mockResolvedValueOnce([]) // readiness
      .mockResolvedValueOnce([]) // expired docs
      .mockResolvedValueOnce([]) // maintenance
      .mockResolvedValueOnce([{ bus_id: 'bus-1', leg_code: 'TR-9-L2' }]); // conflicts

    const result = await getBusAvailability(TID, '2026-12-01', '10:00', '12:00');
    expect(result[0].status).toBe('busy');
    expect(result[0].conflictingLeg).toBe('TR-9-L2');
  });

  it('marks bus as in_maintenance when readiness says so', async () => {
    mockQ
      .mockResolvedValueOnce([{ id: 'bus-1', plate_number: 'ABC 123', make: 'Toyota', model: 'Coaster', vehicle_type: 'Bus', capacity_seated: 45 }])
      .mockResolvedValueOnce([{ bus_id: 'bus-1', readiness_status: 'in_maintenance' }]) // readiness
      .mockResolvedValueOnce([]) // expired docs
      .mockResolvedValueOnce([]) // maintenance
      .mockResolvedValueOnce([]); // conflicts

    const result = await getBusAvailability(TID, '2026-12-01', '10:00', '12:00');
    expect(result[0].status).toBe('in_maintenance');
  });

  it('marks bus as out_of_service when readiness says so', async () => {
    mockQ
      .mockResolvedValueOnce([{ id: 'bus-1', plate_number: 'ABC 123', make: 'Toyota', model: 'Coaster', vehicle_type: 'Bus', capacity_seated: 45 }])
      .mockResolvedValueOnce([{ bus_id: 'bus-1', readiness_status: 'out_of_service' }]) // readiness
      .mockResolvedValueOnce([]) // expired docs
      .mockResolvedValueOnce([]) // maintenance
      .mockResolvedValueOnce([]); // conflicts

    const result = await getBusAvailability(TID, '2026-12-01', '10:00', '12:00');
    expect(result[0].status).toBe('out_of_service');
  });

  it('marks bus as document_expired when a document has expired', async () => {
    mockQ
      .mockResolvedValueOnce([{ id: 'bus-1', plate_number: 'ABC 123', make: 'Toyota', model: 'Coaster', vehicle_type: 'Bus', capacity_seated: 45 }])
      .mockResolvedValueOnce([]) // readiness
      .mockResolvedValueOnce([{ bus_id: 'bus-1' }]) // expired docs
      .mockResolvedValueOnce([]) // maintenance
      .mockResolvedValueOnce([]); // conflicts

    const result = await getBusAvailability(TID, '2026-12-01', '10:00', '12:00');
    expect(result[0].status).toBe('document_expired');
  });

  it('marks a retired bus as retired instead of in_maintenance', async () => {
    mockQ.mockResolvedValueOnce([
      { id: 'bus-1', plate_number: 'MNO 1234', make: 'Toyota', model: 'Hiace', vehicle_type: 'Hiace', capacity_seated: 14, status: 'retired' },
    ]);

    const result = await getBusAvailability(TID, '2026-12-01', '10:00', '12:00');
    expect(result[0].status).toBe('retired');
  });

  it('excludes the leg being edited from conflict check', async () => {
    mockQ
      .mockResolvedValueOnce([{ id: 'bus-1', plate_number: 'ABC 123', make: 'Toyota', model: 'Coaster', vehicle_type: 'Bus', capacity_seated: 45 }])
      .mockResolvedValueOnce([]) // readiness
      .mockResolvedValueOnce([]) // expired docs
      .mockResolvedValueOnce([]) // maintenance
      .mockResolvedValueOnce([]); // conflicts (excludeLegId filters out this leg)

    const result = await getBusAvailability(TID, '2026-12-01', '10:00', '12:00', 'leg-1');
    expect(result[0].status).toBe('available');
  });

  it('returns empty array when no buses exist', async () => {
    mockQ.mockResolvedValueOnce([]);
    const result = await getBusAvailability(TID, '2026-12-01', '10:00', '12:00');
    expect(result).toEqual([]);
  });
});
