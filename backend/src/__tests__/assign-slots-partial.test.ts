/**
 * B34 — partial multi-vehicle assignment support for the dispatch board.
 *
 * Covers allowPartial shortfall/capacity rules, partial mixed-requirement
 * subset validation, silent partial saves (no notifications/messages), the
 * completing save that emits assignment_changed, and expired-licence refusal.
 */

import { query, queryOne, transaction } from '../db';

jest.mock('../db', () => ({
  query: jest.fn(),
  queryOne: jest.fn(),
  transaction: jest.fn(async (fn: any) => fn({ query: jest.fn(), queryOne: jest.fn() })),
}));
jest.mock('../services/notificationService', () => ({
  createNotification: jest.fn(async () => true),
  emailChannelEnabled: jest.fn(async () => false),
}));
jest.mock('../services/legMessageService', () => ({
  notifyLegEvent: jest.fn(async () => undefined),
}));
jest.mock('../services/driverTurnService', () => ({
  autoRecordTurnSkips: jest.fn(async () => undefined),
}));
jest.mock('../services/companySettingsService', () => ({
  getTripSettings: jest.fn(async () => ({
    assignmentApprovalRequired: false,
    cancelledLegTurnPolicy: 'return_turn',
    dualDriverAllowancePolicy: 'split',
    timezone: 'Asia/Riyadh',
    maxDrivingHoursPerDay: 10,
    minRestHours: 8,
    breakWarningHours: 4.5,
    drivingRestOverridePolicy: 'allow_with_reason',
    exitBufferMin: { JED: 60, MED: 60, default: 30 },
    departureBufferMin: { international: 180, domestic: 90 },
  })),
  resolveExitBuffer: jest.fn(() => 60),
  resolveDepartureBuffer: jest.fn(() => 60),
}));
jest.mock('../services/locationTravelTimeService', () => ({
  lookupTravelTime: jest.fn(async () => null),
  estimateTravelMinutes: jest.fn(async () => null),
  getTravelTimesBatch: jest.fn(async () => []),
}));

export {};

const mockQ = query as jest.Mock;
const mockQ1 = queryOne as jest.Mock;
const mockTx = transaction as jest.Mock;
const { createNotification } = require('../services/notificationService');
const { notifyLegEvent } = require('../services/legMessageService');
const { autoRecordTurnSkips } = require('../services/driverTurnService');
const { assignLegSlots } = require('../services/tripLegService');

const TID = 'tenant-1';
const DRIVER_A = 'user-driver-a';
const DRIVER_B = 'user-driver-b';
const DRIVER_EXPIRED = 'user-driver-expired';
const ACTOR = { userId: 'dispatcher-1', roles: ['operations_manager'] };

const BUSES = [
  { id: 'bus-1', plate_number: 'BUS-1', capacity_seated: 45, vehicle_type: 'Bus', status: 'active' },
  { id: 'bus-2', plate_number: 'BUS-2', capacity_seated: 45, vehicle_type: 'Bus', status: 'active' },
  { id: 'bus-3', plate_number: 'HIA-1', capacity_seated: 11, vehicle_type: 'Hiace', status: 'active' },
  { id: 'bus-4', plate_number: 'HIA-2', capacity_seated: 11, vehicle_type: 'Hiace', status: 'active' },
  { id: 'bus-gmc', plate_number: 'GMC-1', capacity_seated: 6, vehicle_type: 'GMC', status: 'active' },
];

const activeDriver = (id: string, over: Record<string, any> = {}) => ({
  id,
  name: `Driver ${id}`,
  is_active: true,
  driver_id: `drv-${id}`,
  driver_status: 'active',
  license_expiry: '2030-01-01',
  medical_fitness_expiry: '2030-01-01',
  has_driver_role: true,
  ...over,
});

const makeLeg = (over: Record<string, any> = {}) => ({
  id: 'leg-1',
  tenant_id: TID,
  trip_id: 'trip-1',
  leg_no: 1,
  leg_code: 'TR-1-L1',
  origin: 'Jeddah',
  destination: 'Makkah',
  leg_date: '2027-01-15',
  departure_time: '10:00',
  arrival_time: '12:00',
  overnight_flag: false,
  route_type: 'arrival',
  leg_type: 'arrival',
  notes: null,
  status: 'scheduled',
  required_vehicle_count: 2,
  vehicle_type: 'Bus',
  vehicle_requirements: null,
  source: 'manual',
  src_id: null,
  auto_key: null,
  auto_sig: null,
  started_at: null,
  completed_at: null,
  pickup_at: null,
  pax_planned: 90,
  pax_actual: null,
  delay_reason: null,
  pre_delay_status: null,
  estimated_at: null,
  at_pickup_at: null,
  picked_up_at: null,
  cancel_reason: null,
  origin_location_id: null,
  destination_location_id: null,
  trip_number: 'TR-2026-0036',
  trip_title: 'Umrah Group',
  trip_status: 'confirmed',
  trip_closing_status: 'open',
  agent_id: null,
  agent_name: null,
  no_of_pax: 90,
  group_leader: 'Ali Hassan',
  group_leader_no: null,
  trip_vehicle_type: 'Bus',
  trip_vehicle_count: 2,
  trip_vehicles_required: 2,
  route_name: 'Jeddah - Makkah',
  passenger_count: 90,
  assigned_bus_count: 0,
  assigned_capacity: 0,
  assignment_json: [],
  ...over,
});

const assignmentRow = (busId: string, driverId: string, vehicleType = 'Bus') => {
  const bus = BUSES.find((b) => b.id === busId);
  return {
    id: `as-${busId}`,
    tripLegId: 'leg-1',
    busId,
    plateNumber: bus?.plate_number ?? busId,
    vehicleType,
    capacitySeated: bus?.capacity_seated ?? 45,
    driverId,
    driverName: `Driver ${driverId}`,
    secondDriverId: null,
    secondDriverName: null,
    approvalStatus: 'approved',
    isPartner: false,
  };
};

function historyCalls() {
  return mockQ.mock.calls
    .filter(([sql]) => String(sql).includes('INSERT INTO trip_leg_assignment_history'))
    .map(([, params]) => ({ action: params[4], busId: params[5], driverId: params[6] }));
}

function setup(opts: { initial?: any; after?: any } = {}) {
  jest.clearAllMocks();
  (createNotification as jest.Mock).mockResolvedValue(true);
  (notifyLegEvent as jest.Mock).mockResolvedValue(undefined);
  (autoRecordTurnSkips as jest.Mock).mockResolvedValue(undefined);
  const initial = opts.initial || makeLeg();
  let legSelectCalls = 0;

  mockQ1.mockImplementation((sql: string) => {
    const s = String(sql);
    if (s.includes('SELECT tl.*')) {
      legSelectCalls += 1;
      return Promise.resolve(legSelectCalls > 1 && opts.after ? opts.after : initial);
    }
    if (s.includes('FROM trip_legs tl WHERE id = $1')) return Promise.resolve(initial);
    if (s.includes('company_settings')) return Promise.resolve(null);
    if (s.includes('UPDATE trips t')) return Promise.resolve({ ops_status: 'confirmed' });
    return Promise.resolve(null);
  });

  mockQ.mockImplementation((sql: string, params?: any[]) => {
    const s = String(sql);
    if (s.includes('FROM buses WHERE id = ANY')) {
      const ids: string[] = params?.[0] || [];
      return Promise.resolve(BUSES.filter((b) => ids.includes(b.id)));
    }
    if (s.includes('FROM users u') && s.includes('ANY($1::uuid[])')) {
      return Promise.resolve(
        (params?.[0] || []).map((id: string) =>
          id === DRIVER_EXPIRED
            ? activeDriver(id, { license_expiry: '2020-01-01' })
            : activeDriver(id),
        ),
      );
    }
    if (s.includes('FROM driver_leaves')) return Promise.resolve([]);
    if (s.includes('FROM trip_leg_assignments a') && s.includes('WHERE a.trip_leg_id = $1')) {
      return Promise.resolve([]);
    }
    if (s.includes('FROM trip_leg_assignments a') && s.includes('a.driver_id = ANY')) return Promise.resolve([]);
    if (s.includes('FROM trip_leg_assignments a') && s.includes('a.bus_id = ANY')) return Promise.resolve([]);
    if (s.includes('FROM trips t') && s.includes('LEFT JOIN routes r')) return Promise.resolve([]);
    if (s.includes('location_travel_times')) return Promise.resolve([]);
    if (s.includes('FROM locations')) return Promise.resolve([]);
    if (s.includes('UPDATE trip_legs')) return Promise.resolve([]);
    if (s.includes('UPDATE trips')) return Promise.resolve([]);
    return Promise.resolve([]);
  });

  mockTx.mockImplementation(async (fn: any) =>
    fn({
      query: jest.fn().mockResolvedValue({ rows: [] }),
      queryOne: jest.fn().mockResolvedValue(null),
    }),
  );
}

describe('B34 assignLegSlots partial assignment', () => {
  it('accepts a 1-of-2 partial with allowPartial and no overrideReason, staying silent', async () => {
    setup({
      initial: makeLeg({ required_vehicle_count: 2, pax_planned: 90 }),
      after: makeLeg({
        required_vehicle_count: 2,
        pax_planned: 90,
        assignment_json: [assignmentRow('bus-1', DRIVER_A)],
      }),
    });

    const result = await assignLegSlots(
      TID,
      'leg-1',
      { slots: [{ slotIndex: 0, busId: 'bus-1', driverId: DRIVER_A }], allowPartial: true } as any,
      ACTOR,
    );

    expect(result.slots).toBe(1);
    // Capacity shortfall is skipped while the leg is only partially filled.
    expect(createNotification).not.toHaveBeenCalled();
    expect(notifyLegEvent).not.toHaveBeenCalled();
    expect(autoRecordTurnSkips).toHaveBeenCalled();
    const history = historyCalls();
    expect(history).toHaveLength(1);
    expect(history[0]).toMatchObject({ action: 'assigned', busId: 'bus-1', driverId: DRIVER_A });
  });

  it('still rejects a partial without allowPartial or overrideReason', async () => {
    setup({ initial: makeLeg({ required_vehicle_count: 2, pax_planned: 90 }) });
    await expect(
      assignLegSlots(TID, 'leg-1', {
        slots: [{ slotIndex: 0, busId: 'bus-1', driverId: DRIVER_A }],
      } as any),
    ).rejects.toMatchObject({ statusCode: 409 });
  });

  it('completes 2-of-2 later without a replacement reason and emits assignment_changed', async () => {
    setup({
      initial: makeLeg({
        required_vehicle_count: 2,
        pax_planned: 90,
        assignment_json: [assignmentRow('bus-1', DRIVER_A)],
      }),
      after: makeLeg({
        required_vehicle_count: 2,
        pax_planned: 90,
        assignment_json: [assignmentRow('bus-1', DRIVER_A), assignmentRow('bus-2', DRIVER_B)],
      }),
    });

    const result = await assignLegSlots(
      TID,
      'leg-1',
      {
        slots: [
          { slotIndex: 0, busId: 'bus-1', driverId: DRIVER_A },
          { slotIndex: 1, busId: 'bus-2', driverId: DRIVER_B },
        ],
        allowPartial: true,
      } as any,
      ACTOR,
    );

    expect(result.slots).toBe(2);
    expect(createNotification).toHaveBeenCalledTimes(2);
    expect(notifyLegEvent).toHaveBeenCalledTimes(1);
    expect(notifyLegEvent).toHaveBeenCalledWith(TID, {
      legId: 'leg-1',
      eventType: 'assignment_changed',
      actorId: 'dispatcher-1',
    });
  });

  it('still enforces the capacity rule once all required slots are filled', async () => {
    setup({
      initial: makeLeg({ required_vehicle_count: 2, pax_planned: 200 }),
      after: makeLeg({
        required_vehicle_count: 2,
        pax_planned: 200,
        assignment_json: [assignmentRow('bus-1', DRIVER_A), assignmentRow('bus-2', DRIVER_B)],
      }),
    });

    await expect(
      assignLegSlots(
        TID,
        'leg-1',
        {
          slots: [
            { slotIndex: 0, busId: 'bus-1', driverId: DRIVER_A },
            { slotIndex: 1, busId: 'bus-2', driverId: DRIVER_B },
          ],
          allowPartial: true,
        } as any,
        ACTOR,
      ),
    ).rejects.toMatchObject({
      statusCode: 409,
      message: expect.stringContaining('Seats below pax'),
    });
  });

  it('allows a partial subset of a mixed 1 Bus + 1 Hiace requirement', async () => {
    const reqs = [{ vehicleType: 'Bus', count: 1 }, { vehicleType: 'Hiace', count: 1 }];
    setup({
      initial: makeLeg({
        required_vehicle_count: 2,
        vehicle_requirements: reqs,
        pax_planned: 30,
      }),
      after: makeLeg({
        required_vehicle_count: 2,
        vehicle_requirements: reqs,
        pax_planned: 30,
        assignment_json: [assignmentRow('bus-1', DRIVER_A, 'Bus')],
      }),
    });

    const result = await assignLegSlots(
      TID,
      'leg-1',
      { slots: [{ slotIndex: 0, busId: 'bus-1', driverId: DRIVER_A }], allowPartial: true } as any,
      ACTOR,
    );
    expect(result.slots).toBe(1);
    expect(notifyLegEvent).not.toHaveBeenCalled();
    expect(createNotification).not.toHaveBeenCalled();
  });

  it('refuses a wrong vehicle type on a partial mixed requirement', async () => {
    const reqs = [{ vehicleType: 'Bus', count: 1 }, { vehicleType: 'Hiace', count: 1 }];
    setup({
      initial: makeLeg({
        required_vehicle_count: 2,
        vehicle_requirements: reqs,
        pax_planned: 30,
      }),
    });

    await expect(
      assignLegSlots(
        TID,
        'leg-1',
        { slots: [{ slotIndex: 0, busId: 'bus-gmc', driverId: DRIVER_A }], allowPartial: true } as any,
        ACTOR,
      ),
    ).rejects.toMatchObject({
      statusCode: 422,
      errors: [{ field: 'vehicleRequirements', message: expect.stringContaining('GMC is not required') }],
    });
  });

  it('refuses an over-count or mismatched complete mixed requirement even with allowPartial', async () => {
    const reqs = [{ vehicleType: 'Bus', count: 1 }, { vehicleType: 'Hiace', count: 1 }];
    setup({
      initial: makeLeg({
        required_vehicle_count: 2,
        vehicle_requirements: reqs,
        pax_planned: 30,
      }),
    });

    await expect(
      assignLegSlots(
        TID,
        'leg-1',
        {
          slots: [
            { slotIndex: 0, busId: 'bus-1', driverId: DRIVER_A },
            { slotIndex: 1, busId: 'bus-2', driverId: DRIVER_B },
          ],
          allowPartial: true,
        } as any,
        ACTOR,
      ),
    ).rejects.toMatchObject({
      statusCode: 422,
      errors: [{ field: 'vehicleRequirements', message: expect.stringContaining('Assigned: 2 Bus') }],
    });
  });

  it('refuses an expired-licence driver', async () => {
    setup({
      initial: makeLeg({ required_vehicle_count: 1, pax_planned: 10, vehicle_requirements: null }),
      after: makeLeg({
        required_vehicle_count: 1,
        pax_planned: 10,
        vehicle_requirements: null,
        assignment_json: [assignmentRow('bus-1', DRIVER_EXPIRED)],
      }),
    });

    await expect(
      assignLegSlots(
        TID,
        'leg-1',
        { slots: [{ slotIndex: 0, busId: 'bus-1', driverId: DRIVER_EXPIRED }], allowPartial: true } as any,
        ACTOR,
      ),
    ).rejects.toMatchObject({
      statusCode: 409,
      message: expect.stringContaining('License expired'),
    });
  });

  it('rejects an empty slots list even when allowPartial is true', async () => {
    setup({
      initial: makeLeg({ required_vehicle_count: 2, pax_planned: 10, vehicle_requirements: null }),
    });

    await expect(
      assignLegSlots(TID, 'leg-1', { slots: [], allowPartial: true } as any, ACTOR),
    ).rejects.toMatchObject({
      statusCode: 422,
    });
    await expect(
      assignLegSlots(TID, 'leg-1', { slots: [], allowPartial: true } as any, ACTOR),
    ).rejects.toMatchObject({
      errors: expect.arrayContaining([
        expect.objectContaining({
          message: expect.stringContaining('allowPartial cannot be used with an empty slots list'),
        }),
      ]),
    });
  });
});
