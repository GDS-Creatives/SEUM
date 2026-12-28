/**
 * Phase 2.0 WP 2.0.4 — leg workflow gates and status writes.
 *
 * These are the "must refuse" cases: a leg may not start without a driver,
 * without its full vehicle count, with a busy/on-leave/expired driver, before
 * the start window, or out of order. Every refusal carries a stable code the
 * UI can translate.
 */

import { query, queryOne } from '../db';

jest.mock('../db', () => ({ query: jest.fn(), queryOne: jest.fn() }));

const mockSettings = {
  exitBufferMin: { JED: 90, MED: 60, default: 60 },
  checkInMin: { international: 240, domestic: 120 },
  seatCapacity: { Bus: 45 },
  legStartWindowMin: 180,
  maxDrivingHoursPerDay: 10,
  minRestHours: 8,
  breakWarningHours: 4.5,
  licenseWarningDays: 30,
  unassignedAlertHours: 12,
  timezone: 'Asia/Riyadh',
};

jest.mock('../services/companySettingsService', () => ({
  getTripSettings: jest.fn(async () => mockSettings),
}));

const mockQuery = query as jest.Mock;
const mockQueryOne = queryOne as jest.Mock;
const mockGetTripSettings = require('../services/companySettingsService').getTripSettings as jest.Mock;

const workflow = require('../services/tripLegWorkflowService');
const { isFullyAssigned, updateLegStatus } = require('../services/tripLegService');
const { updateLegStatusSchema } = require('../validators/operations');

const TID = 'tenant-1';
const DRIVER_A = 'user-driver-a';
const DRIVER_B = 'user-driver-b';
const DISPATCHER = { userId: 'dispatcher-1', roles: ['operations_manager'] };

type Assignment = {
  busId: string;
  driverId: string | null;
  capacitySeated: number;
  capacityOverrideReason?: string | null;
};

function assignment(
  busId: string,
  driverId: string | null,
  capacitySeated = 45,
  capacityOverrideReason: string | null = null
): Assignment {
  return { busId, driverId, capacitySeated, capacityOverrideReason };
}

const activeDriver = (id = DRIVER_A, over: Record<string, unknown> = {}) => ({
  id,
  name: `Driver ${id}`,
  is_active: true,
  driver_id: `drv-${id}`,
  driver_status: 'active',
  license_expiry: '2030-01-01',
  medical_fitness_expiry: '2030-01-01',
  ...over,
});

const baseLeg = (over: Record<string, unknown> = {}) => ({
  id: 'leg-1',
  tenant_id: TID,
  trip_id: 'trip-1',
  leg_no: 1,
  leg_code: 'TR-1-L1',
  status: 'scheduled',
  pre_delay_status: null,
  leg_type: 'arrival',
  route_type: 'arrival',
  origin: 'Jeddah',
  destination: 'Makkah',
  leg_date: '2026-12-01',
  departure_time: '10:00',
  arrival_time: '12:00',
  pickup_at: new Date(Date.now() + 30 * 60_000).toISOString(),
  pax_planned: 30,
  passenger_count: 30,
  required_vehicle_count: 1,
  trip_vehicles_required: 1,
  origin_location_id: null,
  destination_location_id: null,
  assignment_json: [assignment('bus-1', DRIVER_A)],
  ...over,
});

/** Route mocked SQL to the rows each gate expects. */
function mockDb(
  options: {
    drivers?: any[];
    leaves?: any[];
    driverConflicts?: any[];
    busConflicts?: any[];
    allowanceDrivers?: any[];
    allowanceInserts?: any[];
  } = {}
) {
  const {
    drivers = [activeDriver()],
    leaves = [],
    driverConflicts = [],
    busConflicts = [],
    allowanceDrivers = [],
    allowanceInserts = [],
  } = options;

  mockQuery.mockImplementation(async (sql: string) => {
    if (sql.includes('FROM users u')) return drivers;
    if (sql.includes('FROM driver_leaves')) return leaves;
    if (sql.includes('a.bus_id = ANY')) return busConflicts;
    if (sql.includes('a.driver_id = ANY')) return driverConflicts;
    if (sql.includes('JOIN drivers d ON d.user_id = a.driver_id')) return allowanceDrivers;
    if (sql.includes('INSERT INTO driver_allowances')) return allowanceInserts;
    return [];
  });
}

/** Error code of a rejected gate, or a readable failure when it resolves. */
async function refusal(promise: Promise<unknown>): Promise<string> {
  try {
    await promise;
  } catch (err: any) {
    return err.code || err.message;
  }
  throw new Error('Expected the gate to refuse, but it resolved');
}

beforeEach(() => {
  jest.resetAllMocks();
  mockGetTripSettings.mockResolvedValue(mockSettings);
  mockDb();
  mockQueryOne.mockResolvedValue(null);
});

describe('leg status transitions — wrong order', () => {
  it('refuses scheduled → at_pickup', async () => {
    expect(await refusal(workflow.assertLegTransition(TID, baseLeg(), { status: 'at_pickup' }, DISPATCHER))).toBe(
      'INVALID_LEG_TRANSITION'
    );
  });

  it('refuses scheduled → picked_up', async () => {
    expect(await refusal(workflow.assertLegTransition(TID, baseLeg(), { status: 'picked_up' }, DISPATCHER))).toBe(
      'INVALID_LEG_TRANSITION'
    );
  });

  it('refuses assigned → completed', async () => {
    expect(
      await refusal(
        workflow.assertLegTransition(TID, baseLeg({ status: 'assigned' }), { status: 'completed' }, DISPATCHER)
      )
    ).toBe('INVALID_LEG_TRANSITION');
  });

  it('refuses en_route → completed without pickup', async () => {
    expect(
      await refusal(
        workflow.assertLegTransition(TID, baseLeg({ status: 'en_route' }), { status: 'completed' }, DISPATCHER)
      )
    ).toBe('INVALID_LEG_TRANSITION');
  });

  it('rejects an unknown status with INVALID_LEG_STATUS', async () => {
    expect(
      await refusal(workflow.assertLegTransition(TID, baseLeg(), { status: 'teleported' }, DISPATCHER))
    ).toBe('INVALID_LEG_STATUS');
  });

  it('uses the right article in the refusal message for an en route leg', async () => {
    await expect(
      workflow.assertLegTransition(TID, baseLeg({ status: 'en_route' }), { status: 'completed' }, DISPATCHER)
    ).rejects.toMatchObject({
      code: 'INVALID_LEG_TRANSITION',
      statusCode: 422,
      message: 'Cannot move an en route leg to completed.',
    });
  });

  it('uses the right article for scheduled and assigned legs', async () => {
    await expect(
      workflow.assertLegTransition(TID, baseLeg({ status: 'scheduled' }), { status: 'completed' }, DISPATCHER)
    ).rejects.toMatchObject({ message: 'Cannot move a scheduled leg to completed.' });
    await expect(
      workflow.assertLegTransition(TID, baseLeg({ status: 'assigned' }), { status: 'completed' }, DISPATCHER)
    ).rejects.toMatchObject({ message: 'Cannot move an assigned leg to completed.' });
  });
});

describe('leg status transitions — assignment gates', () => {
  it('refuses to start a leg with no vehicle', async () => {
    const leg = baseLeg({ assignment_json: [] });
    expect(await refusal(workflow.assertLegTransition(TID, leg, { status: 'en_route' }, DISPATCHER))).toBe(
      'ASSIGN_DRIVER_FIRST'
    );
  });

  it('refuses to start a leg with 1 of 2 required vehicles', async () => {
    const leg = baseLeg({ required_vehicle_count: 2 });
    expect(await refusal(workflow.assertLegTransition(TID, leg, { status: 'en_route' }, DISPATCHER))).toBe(
      'ASSIGN_MORE_VEHICLES'
    );
  });

  it('allows a leg to start when the vehicle shortage was approved with an override', async () => {
    const leg = baseLeg({
      required_vehicle_count: 2,
      assignment_json: [assignment('bus-1', DRIVER_A, 45, 'Only one valid driver in demo data')],
    });
    await expect(
      workflow.assertLegTransition(TID, leg, { status: 'en_route' }, DISPATCHER)
    ).resolves.toBeUndefined();
  });

  it('still refuses a shortage when the override reason is blank', async () => {
    const leg = baseLeg({
      required_vehicle_count: 2,
      assignment_json: [assignment('bus-1', DRIVER_A, 45, '   ')],
    });
    expect(await refusal(workflow.assertLegTransition(TID, leg, { status: 'en_route' }, DISPATCHER))).toBe(
      'ASSIGN_MORE_VEHICLES'
    );
  });

  it('allows seats below pax when the shortage was approved with an override', async () => {
    const leg = baseLeg({
      pax_planned: 40,
      passenger_count: 40,
      assignment_json: [assignment('bus-1', DRIVER_A, 30, 'Smaller bus approved by operations')],
    });
    await expect(
      workflow.assertLegTransition(TID, leg, { status: 'en_route' }, DISPATCHER)
    ).resolves.toBeUndefined();
  });

  it('falls back to the trip vehicle requirement when the leg has none', async () => {
    const leg = baseLeg({
      required_vehicle_count: null,
      trip_vehicles_required: 2,
    });
    expect(await refusal(workflow.assertLegTransition(TID, leg, { status: 'en_route' }, DISPATCHER))).toBe(
      'ASSIGN_MORE_VEHICLES'
    );
  });

  it('refuses to start when a vehicle has no driver', async () => {
    const leg = baseLeg({ assignment_json: [assignment('bus-1', null)] });
    expect(await refusal(workflow.assertLegTransition(TID, leg, { status: 'en_route' }, DISPATCHER))).toBe(
      'ASSIGN_DRIVER_FIRST'
    );
  });

  it('refuses the same driver on two vehicles', async () => {
    const leg = baseLeg({
      required_vehicle_count: 2,
      assignment_json: [assignment('bus-1', DRIVER_A), assignment('bus-2', DRIVER_A)],
    });
    expect(await refusal(workflow.assertLegTransition(TID, leg, { status: 'en_route' }, DISPATCHER))).toBe(
      'DUPLICATE_DRIVER'
    );
  });

  it('refuses when assigned seats are below pax', async () => {
    const leg = baseLeg({
      pax_planned: 40,
      passenger_count: 40,
      assignment_json: [assignment('bus-1', DRIVER_A, 30)],
    });
    expect(await refusal(workflow.assertLegTransition(TID, leg, { status: 'en_route' }, DISPATCHER))).toBe(
      'SEATS_BELOW_PAX'
    );
  });

  it('accepts a leg whose seats match pax', async () => {
    const leg = baseLeg({
      pax_planned: 45,
      passenger_count: 45,
      assignment_json: [assignment('bus-1', DRIVER_A, 45)],
    });
    await expect(
      workflow.assertLegTransition(TID, leg, { status: 'en_route' }, DISPATCHER)
    ).resolves.toBeUndefined();
  });
});

describe('leg status transitions — driver and bus checks', () => {
  it('refuses an inactive driver account', async () => {
    mockDb({ drivers: [activeDriver(DRIVER_A, { is_active: false })] });
    expect(
      await refusal(workflow.assertLegTransition(TID, baseLeg(), { status: 'en_route' }, DISPATCHER))
    ).toBe('DRIVER_UNAVAILABLE');
  });

  it('refuses a driver whose driver record is not active', async () => {
    mockDb({ drivers: [activeDriver(DRIVER_A, { driver_status: 'suspended' })] });
    expect(
      await refusal(workflow.assertLegTransition(TID, baseLeg(), { status: 'en_route' }, DISPATCHER))
    ).toBe('DRIVER_UNAVAILABLE');
  });

  it('refuses a driver with an expired license', async () => {
    mockDb({ drivers: [activeDriver(DRIVER_A, { license_expiry: '2020-01-01' })] });
    expect(
      await refusal(workflow.assertLegTransition(TID, baseLeg(), { status: 'en_route' }, DISPATCHER))
    ).toBe('DRIVER_LICENSE_EXPIRED');
  });

  it('refuses a driver with an expired medical fitness certificate', async () => {
    mockDb({ drivers: [activeDriver(DRIVER_A, { medical_fitness_expiry: '2025-12-31' })] });
    expect(
      await refusal(workflow.assertLegTransition(TID, baseLeg(), { status: 'en_route' }, DISPATCHER))
    ).toBe('DRIVER_MEDICAL_EXPIRED');
  });

  it('refuses a driver on approved leave covering the leg date', async () => {
    mockDb({
      drivers: [activeDriver()],
      leaves: [
        { driver_id: 'drv-user-driver-a', leave_type: 'annual', start_date: '2026-11-30', end_date: '2026-12-02' },
      ],
    });
    expect(
      await refusal(workflow.assertLegTransition(TID, baseLeg(), { status: 'en_route' }, DISPATCHER))
    ).toBe('DRIVER_ON_LEAVE');
  });

  it('refuses a driver already on an overlapping leg', async () => {
    mockDb({
      driverConflicts: [
        {
          driver_id: DRIVER_A,
          plate_number: null,
          trip_number: 'TR-9',
          leg_code: 'TR-9-L2',
          origin: 'Makkah',
          destination: 'Jeddah',
          departure_time: '11:00',
          arrival_time: '13:00',
        },
      ],
    });
    expect(
      await refusal(workflow.assertLegTransition(TID, baseLeg(), { status: 'en_route' }, DISPATCHER))
    ).toBe('DRIVER_BUSY');
  });

  it('allows a driver whose other leg does not overlap', async () => {
    mockDb({
      driverConflicts: [
        {
          driver_id: DRIVER_A,
          trip_number: 'TR-9',
          leg_code: 'TR-9-L2',
          origin: 'Makkah',
          destination: 'Jeddah',
          departure_time: '13:00',
          arrival_time: '14:00',
        },
      ],
    });
    await expect(
      workflow.assertLegTransition(TID, baseLeg(), { status: 'en_route' }, DISPATCHER)
    ).resolves.toBeUndefined();
  });

  it('refuses a bus already on an overlapping leg', async () => {
    mockDb({
      busConflicts: [
        {
          bus_id: 'bus-1',
          plate_number: 'ABC-123',
          trip_number: 'TR-9',
          leg_code: 'TR-9-L2',
          origin: 'Makkah',
          destination: 'Jeddah',
          departure_time: '11:30',
          arrival_time: '12:30',
        },
      ],
    });
    expect(
      await refusal(workflow.assertLegTransition(TID, baseLeg(), { status: 'en_route' }, DISPATCHER))
    ).toBe('BUS_BUSY');
  });
});

describe('leg status transitions — start window and actor', () => {
  it('refuses to start before the configured window', async () => {
    const leg = baseLeg({ pickup_at: new Date(Date.now() + 24 * 3600_000).toISOString() });
    expect(
      await refusal(workflow.assertLegTransition(TID, leg, { status: 'en_route' }, DISPATCHER))
    ).toBe('LEG_START_TOO_EARLY');
  });

  it('allows a start inside the configured window', async () => {
    const leg = baseLeg({ pickup_at: new Date(Date.now() + 30 * 60_000).toISOString() });
    await expect(
      workflow.assertLegTransition(TID, leg, { status: 'en_route' }, DISPATCHER)
    ).resolves.toBeUndefined();
  });

  it('refuses a driver who is not assigned to the leg', async () => {
    const actor = { userId: 'stranger', roles: ['driver'] };
    expect(await refusal(workflow.assertLegTransition(TID, baseLeg(), { status: 'en_route' }, actor))).toBe(
      'NOT_YOUR_LEG'
    );
  });

  it('allows the assigned driver to start the leg', async () => {
    const actor = { userId: DRIVER_A, roles: ['driver'] };
    const leg = baseLeg({ pickup_at: new Date(Date.now() + 30 * 60_000).toISOString() });
    await expect(
      workflow.assertLegTransition(TID, leg, { status: 'en_route' }, actor)
    ).resolves.toBeUndefined();
  });
});

describe('leg status transitions — delay, pickup and cancel', () => {
  it('requires a delay reason', async () => {
    expect(await refusal(workflow.assertLegTransition(TID, baseLeg(), { status: 'delayed' }, DISPATCHER))).toBe(
      'DELAY_REASON_REQUIRED'
    );
  });

  it('requires a new ETA with the delay reason', async () => {
    expect(
      await refusal(
        workflow.assertLegTransition(TID, baseLeg(), { status: 'delayed', delayReason: 'Traffic' }, DISPATCHER)
      )
    ).toBe('DELAY_ETA_REQUIRED');
  });

  it('accepts a delay with reason and ETA', async () => {
    await expect(
      workflow.assertLegTransition(
        TID,
        baseLeg(),
        { status: 'delayed', delayReason: 'Traffic', estimatedAt: '2026-12-01T11:00:00Z' },
        DISPATCHER
      )
    ).resolves.toBeUndefined();
  });

  it('refuses to delay a completed leg', async () => {
    expect(
      await refusal(
        workflow.assertLegTransition(
          TID,
          baseLeg({ status: 'completed' }),
          { status: 'delayed', delayReason: 'Late', estimatedAt: '2026-12-01T11:00:00Z' },
          DISPATCHER
        )
      )
    ).toBe('INVALID_LEG_TRANSITION');
  });

  it('resumes a delayed leg at the recorded pre-delay status', async () => {
    const leg = baseLeg({ status: 'delayed', pre_delay_status: 'en_route' });
    await expect(
      workflow.assertLegTransition(TID, leg, { status: 'at_pickup' }, DISPATCHER)
    ).resolves.toBeUndefined();

    const earlier = baseLeg({ status: 'delayed', pre_delay_status: 'assigned' });
    expect(
      await refusal(workflow.assertLegTransition(TID, earlier, { status: 'at_pickup' }, DISPATCHER))
    ).toBe('INVALID_LEG_TRANSITION');
  });

  it('refuses picked_up without an actual passenger count', async () => {
    expect(
      await refusal(
        workflow.assertLegTransition(TID, baseLeg({ status: 'at_pickup' }), { status: 'picked_up' }, DISPATCHER)
      )
    ).toBe('PAX_ACTUAL_REQUIRED');
  });

  it('accepts picked_up with an actual passenger count', async () => {
    await expect(
      workflow.assertLegTransition(
        TID,
        baseLeg({ status: 'at_pickup' }),
        { status: 'picked_up', paxActual: 28 },
        DISPATCHER
      )
    ).resolves.toBeUndefined();
  });

  it('requires a cancel reason', async () => {
    expect(await refusal(workflow.assertLegTransition(TID, baseLeg(), { status: 'cancelled' }, DISPATCHER))).toBe(
      'CANCEL_REASON_REQUIRED'
    );
  });

  it('refuses to cancel a completed leg', async () => {
    expect(
      await refusal(
        workflow.assertLegTransition(
          TID,
          baseLeg({ status: 'completed' }),
          { status: 'cancelled', cancelReason: 'Mistake' },
          DISPATCHER
        )
      )
    ).toBe('INVALID_LEG_TRANSITION');
  });
});

describe('effectiveStatus and requiredVehicles', () => {
  it('keeps the stored status for open legs', () => {
    expect(workflow.effectiveStatus(baseLeg({ status: 'en_route' }))).toBe('en_route');
  });

  it('resumes delayed legs at pre_delay_status, defaulting to assigned', () => {
    expect(workflow.effectiveStatus(baseLeg({ status: 'delayed', pre_delay_status: 'picked_up' }))).toBe(
      'picked_up'
    );
    expect(workflow.effectiveStatus(baseLeg({ status: 'delayed', pre_delay_status: null }))).toBe('assigned');
  });

  it('prefers the leg vehicle requirement and falls back to the trip value', () => {
    expect(workflow.requiredVehicles(baseLeg({ required_vehicle_count: 3 }))).toBe(3);
    expect(
      workflow.requiredVehicles(baseLeg({ required_vehicle_count: null, trip_vehicles_required: 2 }))
    ).toBe(2);
    expect(
      workflow.requiredVehicles(baseLeg({ required_vehicle_count: null, trip_vehicles_required: null }))
    ).toBe(1);
  });
});

describe('isFullyAssigned', () => {
  it('requires every required vehicle to exist', () => {
    expect(isFullyAssigned([assignment('bus-1', DRIVER_A)], 2)).toBe(false);
    expect(isFullyAssigned([assignment('bus-1', DRIVER_A), assignment('bus-2', DRIVER_B)], 2)).toBe(true);
  });

  it('requires every vehicle to have a driver', () => {
    expect(isFullyAssigned([assignment('bus-1', DRIVER_A), assignment('bus-2', null)], 2)).toBe(false);
  });

  it('treats a null requirement as one vehicle', () => {
    expect(isFullyAssigned([], null)).toBe(false);
    expect(isFullyAssigned([assignment('bus-1', DRIVER_A)], null)).toBe(true);
  });
});

describe('trip ops status recalculation', () => {
  it('updates trips from the leg counts in one statement (B10)', async () => {
    mockQueryOne.mockResolvedValue({ ops_status: 'completed_waiting_closing' });
    await expect(workflow.recalcTripOpsStatus(TID, 'trip-1')).resolves.toBe('completed_waiting_closing');

    const [sql, params] = mockQueryOne.mock.calls[0];
    expect(String(sql)).toContain('UPDATE trips t');
    expect(String(sql)).toContain('COUNT(*) FILTER (WHERE status = \'completed\')');
    expect(String(sql)).toContain("WHEN c.completed + c.cancelled = c.total AND c.completed > 0 THEN 'completed_waiting_closing'");
    expect(String(sql)).toContain("WHEN c.completed > 0 OR c.active > 0 THEN 'in_progress'");
    expect(String(sql)).toContain("WHEN t.status = 'cancelled' THEN 'cancelled'");
    expect(params).toEqual(['trip-1', TID]);
    expect(mockQuery).not.toHaveBeenCalled();
  });

  it('falls back to confirmed when no trip row is returned', async () => {
    mockQueryOne.mockResolvedValue(null);
    await expect(workflow.recalcTripOpsStatus(TID, 'trip-1')).resolves.toBe('confirmed');
  });
});

describe('driver allowances on completion', () => {
  it('creates one pending allowance per assigned driver', async () => {
    mockDb({
      allowanceDrivers: [{ driver_id: 'drv-1' }, { driver_id: 'drv-2' }],
      allowanceInserts: [{ id: 'allowance-1' }],
    });
    mockQueryOne
      .mockResolvedValueOnce({ from_city: 'Jeddah', to_city: 'Makkah' })
      .mockResolvedValueOnce({ id: 'rule-1', amount: '50.00' });

    await expect(workflow.createAllowancesForLeg(TID, baseLeg({ status: 'completed' }))).resolves.toBe(2);
    expect(mockQuery).toHaveBeenCalledWith(
      expect.stringContaining('INSERT INTO driver_allowances'),
      [TID, 'drv-1', 'leg-1', '50.00', 'rule-1']
    );
  });

  it('matches allowance rules using the leg overnight flag', async () => {
    mockDb({ allowanceDrivers: [{ driver_id: 'drv-1' }], allowanceInserts: [{ id: 'allowance-1' }] });
    mockQueryOne
      .mockResolvedValueOnce({ from_city: 'Jeddah', to_city: 'Makkah' })
      .mockResolvedValueOnce({ id: 'rule-overnight', amount: '80.00' });

    await expect(workflow.createAllowancesForLeg(TID, baseLeg({ overnight_flag: true }))).resolves.toBe(1);
    expect(mockQueryOne.mock.calls[1][0]).toContain('overnight IS NULL OR overnight = $5');
    expect(mockQueryOne.mock.calls[1][1]).toEqual([TID, 'arrival', 'Jeddah', 'Makkah', true]);
  });

  it('creates nothing when no driver is assigned', async () => {
    mockDb({ allowanceDrivers: [] });
    await expect(workflow.createAllowancesForLeg(TID, baseLeg())).resolves.toBe(0);
    expect(mockQuery).not.toHaveBeenCalledWith(
      expect.stringContaining('INSERT INTO driver_allowances'),
      expect.anything()
    );
  });

  it('creates nothing when no allowance rule matches', async () => {
    mockDb({ allowanceDrivers: [{ driver_id: 'drv-1' }] });
    mockQueryOne
      .mockResolvedValueOnce({ from_city: 'Jeddah', to_city: 'Makkah' })
      .mockResolvedValueOnce(null);

    await expect(workflow.createAllowancesForLeg(TID, baseLeg())).resolves.toBe(0);
  });
});

describe('updateLegStatus writes', () => {
  const rawLeg = (over: Record<string, unknown> = {}) => ({
    ...baseLeg(),
    status: 'assigned',
    overnight_flag: false,
    source: 'auto',
    src_id: null,
    auto_key: null,
    auto_sig: null,
    started_at: null,
    completed_at: null,
    pax_actual: null,
    delay_reason: null,
    estimated_at: null,
    at_pickup_at: null,
    picked_up_at: null,
    cancel_reason: null,
    vehicle_type: null,
    trip_vehicle_type: null,
    trip_vehicle_count: null,
    trip_number: 'TR-1',
    trip_title: 'Umrah group',
    trip_status: 'confirmed',
    no_of_pax: 30,
    route_name: null,
    created_at: '2026-11-01T00:00:00Z',
    updated_at: '2026-11-01T00:00:00Z',
    ...over,
  });

  it('cancelling a leg releases its assignments and clears the rollup', async () => {
    const row = rawLeg({ status: 'scheduled' });
    mockQueryOne
      .mockResolvedValueOnce(row) // getLegRow
      .mockResolvedValueOnce({ total: 1, completed: 0, cancelled: 1, active: 0 }) // recalc
      .mockResolvedValueOnce({ ...row, status: 'cancelled' }); // getLegById
    mockQuery.mockResolvedValue([]);

    await updateLegStatus(TID, 'leg-1', { status: 'cancelled', cancelReason: 'Group cancelled' }, DISPATCHER);

    expect(mockQuery).toHaveBeenCalledWith(expect.stringContaining('DELETE FROM trip_leg_assignments'), [
      'leg-1',
      TID,
    ]);
    expect(mockQuery).toHaveBeenCalledWith(
      expect.stringContaining('UPDATE trip_legs'),
      expect.arrayContaining(['cancelled', 'Group cancelled'])
    );
  });

  it('completing a leg creates allowances and moves the trip forward', async () => {
    const row = rawLeg({ status: 'picked_up', pax_actual: 29 });
    mockDb({ allowanceDrivers: [{ driver_id: 'drv-1' }], allowanceInserts: [{ id: 'allowance-1' }] });
    mockQueryOne
      .mockResolvedValueOnce(row) // getLegRow
      .mockResolvedValueOnce({ from_city: 'Jeddah', to_city: 'Makkah' }) // allowance cities
      .mockResolvedValueOnce({ id: 'rule-1', amount: '75.00' }) // allowance rule
      .mockResolvedValueOnce({ total: 1, completed: 1, cancelled: 0, active: 0 }) // recalc
      .mockResolvedValueOnce({ ...row, status: 'completed' }); // getLegById

    const leg = await updateLegStatus(TID, 'leg-1', { status: 'completed' }, DISPATCHER);

    expect(leg.status).toBe('completed');
    expect(mockQuery).toHaveBeenCalledWith(
      expect.stringContaining('INSERT INTO driver_allowances'),
      [TID, 'drv-1', 'leg-1', '75.00', 'rule-1']
    );
  });

  it('refuses to reopen a cancelled leg', async () => {
    mockQueryOne.mockResolvedValueOnce(rawLeg({ status: 'cancelled' }));
    await expect(
      updateLegStatus(TID, 'leg-1', { status: 'en_route' }, DISPATCHER)
    ).rejects.toMatchObject({ statusCode: 409 });
  });

  it('starts a raw SQL leg whose vehicle shortage has an approved override', async () => {
    const row = rawLeg({
      status: 'scheduled',
      required_vehicle_count: 2,
      // Shape produced by LEG_SELECT json_build_object before mapAssignment.
      assignment_json: [{
        id: 'a-1',
        tripLegId: 'leg-1',
        busId: 'bus-1',
        plateNumber: 'STU 9012',
        capacitySeated: 53,
        driverId: DRIVER_A,
        driverName: 'Mohammed Ali',
        licenseExpiry: '2030-01-01',
        isPartner: false,
        capacityOverrideReason: 'TEST - only one valid driver in demo data',
      }],
    });
    mockQueryOne
      .mockResolvedValueOnce(row) // getLegRow
      .mockResolvedValueOnce({ total: 1, completed: 0, cancelled: 0, active: 1 }) // recalc
      .mockResolvedValueOnce({ ...row, status: 'en_route' }); // getLegById

    const leg = await updateLegStatus(TID, 'leg-1', { status: 'en_route' }, DISPATCHER);

    expect(leg.status).toBe('en_route');
    expect(mockQuery).toHaveBeenCalledWith(
      expect.stringContaining('UPDATE trip_legs'),
      expect.arrayContaining(['en_route'])
    );
  });
});

describe('updateLegStatusSchema', () => {
  it('accepts the eight Phase 2 statuses', () => {
    for (const status of [
      'scheduled',
      'assigned',
      'en_route',
      'at_pickup',
      'picked_up',
      'delayed',
      'completed',
      'cancelled',
    ]) {
      expect(updateLegStatusSchema.parse({ status }).status).toBe(status);
    }
  });

  it('rejects a legacy or unknown status', () => {
    expect(() => updateLegStatusSchema.parse({ status: 'in_progress' })).toThrow();
    expect(() => updateLegStatusSchema.parse({ status: 'on_the_way' })).toThrow();
  });

  it('rejects a delay without a reason or ETA at the schema level', () => {
    expect(() => updateLegStatusSchema.parse({ status: 'delayed', delayReason: 'x' })).toThrow();
    expect(() =>
      updateLegStatusSchema.parse({ status: 'delayed', delayReason: 'Traffic', estimatedAt: 'not-a-date' })
    ).toThrow();
  });
});
