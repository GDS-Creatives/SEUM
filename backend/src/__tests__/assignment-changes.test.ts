import { query, queryOne, transaction } from '../db';

jest.mock('../db', () => ({
  query: jest.fn(),
  queryOne: jest.fn(),
  transaction: jest.fn(async (fn: any) => fn({ query: jest.fn(), queryOne: jest.fn() })),
}));

jest.mock('../services/notificationService', () => ({
  createNotification: jest.fn(async () => true),
}));

jest.mock('../services/driverTurnService', () => ({
  autoRecordTurnSkips: jest.fn(async () => undefined),
}));

jest.mock('../services/legMessageService', () => ({
  notifyLegEvent: jest.fn(async () => undefined),
}));

jest.mock('../services/legMessageService', () => ({
  notifyLegEvent: jest.fn(async () => ({
    eventKey: 'evt',
    documents: { workOrderVersion: 1, confirmationVersion: 1 },
    sent: [],
    skipped: 0,
    failed: 0,
  })),
}));

jest.mock('../services/companySettingsService', () => ({
  getTripSettings: jest.fn(async () => ({
    assignmentApprovalRequired: false,
    cancelledLegTurnPolicy: 'return_turn',
    dualDriverAllowancePolicy: 'split',
    timezone: 'Asia/Riyadh',
  })),
  resolveExitBuffer: jest.fn(() => 60),
}));

const mockQ = query as jest.Mock;
const mockQ1 = queryOne as jest.Mock;
const mockTx = transaction as jest.Mock;
const { getTripSettings } = require('../services/companySettingsService');
const { notifyLegEvent } = require('../services/legMessageService');
const {
  assignLegSlots,
  updateLegAssignment,
  updateLeg,
  updateLegStatus,
  approveAssignment,
  rejectAssignment,
  withdrawAssignment,
  getLegAssignmentHistory,
} = require('../services/tripLegService');
const {
  createLegChangeRequest,
  listLegChangeRequests,
  acceptLegChangeRequest,
  rejectLegChangeRequest,
} = require('../services/legChangeRequestService');

const TID = 'tenant-1';
const DRIVER_A = 'user-driver-a';
const DRIVER_B = 'user-driver-b';
const ACTOR = { userId: 'dispatcher-1', roles: ['operations_manager'] };
const AGENT = { userId: 'agent-1', roles: ['agent'] };
const APPROVER = { userId: 'manager-1', roles: ['company_admin'] };

const legRow = (over: Record<string, any> = {}) => ({
  id: 'leg-1', tenant_id: TID, trip_id: 'trip-1', leg_no: 1, leg_code: 'TR-1-L1',
  origin: 'Jeddah', destination: 'Makkah', leg_date: '2027-01-15',
  departure_time: '10:00', arrival_time: '12:00', overnight_flag: false,
  route_type: 'arrival', leg_type: 'arrival', notes: null, status: 'scheduled',
  required_vehicle_count: 1, vehicle_type: 'Bus', source: 'auto', src_id: null,
  auto_key: null, auto_sig: null, started_at: null, completed_at: null, pickup_at: null,
  pax_planned: 30, pax_actual: null, delay_reason: null, pre_delay_status: null,
  estimated_at: null, at_pickup_at: null, picked_up_at: null, cancel_reason: null,
  origin_location_id: null, destination_location_id: null,
  trip_number: 'TR-2026-0001', trip_title: 'Umrah Group', trip_status: 'confirmed',
  trip_closing_status: 'open', agent_id: null, agent_name: null, no_of_pax: 30,
  group_leader: 'Ali Hassan', group_leader_no: null, trip_vehicle_type: 'Bus',
  trip_vehicle_count: 1, trip_vehicles_required: 1, route_name: 'Jeddah - Makkah',
  passenger_count: 30, assigned_bus_count: 0, assigned_capacity: 0,
  assignment_json: [], ...over,
});

const activeDriver = (id: string, over: Record<string, any> = {}) => ({
  id, name: `Driver ${id}`, is_active: true, driver_id: `drv-${id}`, driver_status: 'active',
  license_expiry: '2030-01-01', medical_fitness_expiry: '2030-01-01', has_driver_role: true,
  ...over,
});

const busRow = (id = 'bus-1', plate = 'ABC 123') => ({
  id, plate_number: plate, capacity_seated: 45, vehicle_type: 'Bus', status: 'active',
});

const existingAssignment = {
  id: 'as-1', tripLegId: 'leg-1', busId: 'bus-1', plateNumber: 'ABC 123',
  driverId: DRIVER_A, driverName: `Driver ${DRIVER_A}`, secondDriverId: null,
  secondDriverName: null, capacitySeated: 45, approvalStatus: 'approved', isPartner: false,
};

function historyCalls() {
  return mockQ.mock.calls
    .filter(([sql]) => String(sql).includes('INSERT INTO trip_leg_assignment_history'))
    .map(([, params]) => ({
      id: params[0], tenantId: params[1], legId: params[2], assignmentId: params[3],
      action: params[4], busId: params[5], driverId: params[6], secondDriverId: params[7],
      partnerVehicleId: params[8], partnerDriverId: params[9], reason: params[10],
      actorId: params[11], snapshot: params[12] ? JSON.parse(params[12]) : null,
    }));
}

function installBaseMocks(opts: { leg?: any; existing?: any; drivers?: any[] } = {}) {
  jest.resetAllMocks();
  (getTripSettings as jest.Mock).mockResolvedValue({
    assignmentApprovalRequired: false,
    cancelledLegTurnPolicy: 'return_turn',
    dualDriverAllowancePolicy: 'split',
    timezone: 'Asia/Riyadh',
  });
  const drivers = opts.drivers || [activeDriver(DRIVER_A), activeDriver(DRIVER_B)];
  mockQ1.mockImplementation((sql: string) => {
    const s = String(sql);
    if (s.includes('FROM trip_leg_assignments WHERE id = $1')) {
      return Promise.resolve(opts.existing || {
        id: 'as-1', tenant_id: TID, trip_leg_id: 'leg-1', bus_id: 'bus-1',
        driver_id: DRIVER_A, second_driver_id: null, notes: null, approval_status: 'approved',
      });
    }
    if (s.includes('SELECT id, plate_number, vehicle_type FROM buses')) return Promise.resolve(busRow());
    if (s.includes('SELECT tl.*')) return Promise.resolve(opts.leg || legRow());
    if (s.includes('UPDATE trips t')) return Promise.resolve({ ops_status: 'confirmed' });
    return Promise.resolve(null);
  });
  mockQ.mockImplementation((sql: string, params?: any[]) => {
    const s = String(sql);
    if (s.includes('FROM buses WHERE id = ANY')) return Promise.resolve([busRow()]);
    if (s.includes('FROM users u') && s.includes('ANY($1::uuid[])')) {
      return Promise.resolve((params?.[0] || []).map((id: string) =>
        drivers.find((d) => d.id === id) || activeDriver(id)));
    }
    if (s.includes('FROM driver_leaves')) return Promise.resolve([]);
    if (s.includes('FROM trip_leg_assignments a') && s.includes('a.driver_id = ANY')) return Promise.resolve([]);
    if (s.includes('FROM trip_leg_assignments a') && s.includes('a.bus_id = ANY')) return Promise.resolve([]);
    if (s.includes('FROM trip_leg_assignments a') && s.includes('LEFT JOIN buses b')) return Promise.resolve([]);
    if (s.includes('UPDATE trip_leg_assignments')) return Promise.resolve([]);
    if (s.includes('UPDATE trip_legs')) return Promise.resolve([]);
    if (s.includes('UPDATE trips t')) return Promise.resolve({ ops_status: 'confirmed' });
    return Promise.resolve([]);
  });
  mockTx.mockImplementation(async (fn: any) => fn({
    query: jest.fn(async () => ({ rows: [] })),
    queryOne: jest.fn(async () => null),
  }));
}

describe('D18 assignment history — replacement requires a reason', () => {
  it('updateLegAssignment requires changeReason when replacing the driver', async () => {
    installBaseMocks({ leg: legRow({ assignment_json: [existingAssignment] }) });
    await expect(
      updateLegAssignment(TID, 'leg-1', 'as-1', { driverId: DRIVER_B }, ACTOR),
    ).rejects.toMatchObject({
      statusCode: 422,
      errors: [{ field: 'changeReason', message: expect.stringContaining('reason is required') }],
    });
    expect(mockQ.mock.calls.some(([sql]) => String(sql).includes('UPDATE trip_leg_assignments'))).toBe(false);
  });

  it('updateLegAssignment records a replaced history row with old/new values, reason and actor', async () => {
    installBaseMocks({ leg: legRow({ assignment_json: [existingAssignment] }) });
    await updateLegAssignment(
      TID, 'leg-1', 'as-1', { driverId: DRIVER_B, changeReason: 'Driver apology' }, ACTOR,
    );

    const update = mockQ.mock.calls.find(([sql]) => String(sql).includes('UPDATE trip_leg_assignments'));
    expect(update).toBeTruthy();
    expect(String(update[0])).toContain('second_driver_id');
    expect(String(update[0])).toContain('change_reason');
    expect(update[1]).toContain('Driver apology');
    expect(update[1]).toContain(DRIVER_B);

    const rows = historyCalls();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      legId: 'leg-1',
      assignmentId: 'as-1',
      action: 'replaced',
      busId: 'bus-1',
      driverId: DRIVER_B,
      reason: 'Driver apology',
      actorId: ACTOR.userId,
    });
    expect(rows[0].snapshot.old).toMatchObject({
      busId: 'bus-1', busPlate: 'ABC 123', driverId: DRIVER_A, driverName: `Driver ${DRIVER_A}`,
    });
    expect(rows[0].snapshot.new).toMatchObject({
      busId: 'bus-1', driverId: DRIVER_B, driverName: `Driver ${DRIVER_B}`,
    });
  });

  it('updateLegAssignment does not need a reason for a notes-only update', async () => {
    installBaseMocks({ leg: legRow({ assignment_json: [existingAssignment] }) });
    await updateLegAssignment(TID, 'leg-1', 'as-1', { notes: 'Call the group leader' }, ACTOR);
    const rows = historyCalls();
    expect(rows).toHaveLength(1);
    expect(rows[0].action).toBe('assigned');
  });

  it('assignLegSlots allows re-saving identical slots without a reason', async () => {
    installBaseMocks({ leg: legRow({ assignment_json: [existingAssignment] }) });
    const result = await assignLegSlots(TID, 'leg-1', {
      slots: [{ slotIndex: 0, busId: 'bus-1', driverId: DRIVER_A }],
    }, ACTOR);
    expect(result.slots).toBe(1);
    const rows = historyCalls();
    expect(rows).toHaveLength(1);
    expect(rows[0].action).toBe('assigned');
  });

  it('assignLegSlots rejects replacing a driver without changeReason and accepts it with one', async () => {
    installBaseMocks({ leg: legRow({ assignment_json: [existingAssignment] }) });
    await expect(assignLegSlots(TID, 'leg-1', {
      slots: [{ slotIndex: 0, busId: 'bus-1', driverId: DRIVER_B }],
    }, ACTOR)).rejects.toMatchObject({
      statusCode: 422,
      errors: [{ field: 'changeReason', message: expect.stringContaining('reason is required') }],
    });

    installBaseMocks({ leg: legRow({ assignment_json: [existingAssignment] }) });
    await assignLegSlots(TID, 'leg-1', {
      slots: [{ slotIndex: 0, busId: 'bus-1', driverId: DRIVER_B }],
      changeReason: 'Breakdown',
    }, ACTOR);
    const rows = historyCalls();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      action: 'replaced', reason: 'Breakdown', actorId: ACTOR.userId, driverId: DRIVER_B,
    });
    expect(rows[0].snapshot.old.driverId).toBe(DRIVER_A);
    expect(rows[0].snapshot.new.driverId).toBe(DRIVER_B);
  });

  it('assignLegSlots records proposed history when approval is required', async () => {
    installBaseMocks({ leg: legRow({ assignment_json: [] }) });
    (getTripSettings as jest.Mock).mockResolvedValue({
      assignmentApprovalRequired: true,
      cancelledLegTurnPolicy: 'return_turn',
      dualDriverAllowancePolicy: 'split',
      timezone: 'Asia/Riyadh',
    });
    await assignLegSlots(TID, 'leg-1', {
      slots: [{ slotIndex: 0, busId: 'bus-1', driverId: DRIVER_A }],
    }, ACTOR);
    const rows = historyCalls();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ action: 'proposed', actorId: ACTOR.userId });
  });
});

describe('D18 assignment history — proposal lifecycle actions', () => {
  const pendingRow = (over: Record<string, any> = {}) => ({
    id: 'as-1', trip_leg_id: 'leg-1', bus_id: 'bus-1', driver_id: DRIVER_A,
    second_driver_id: null, approval_status: 'proposed', notes: null,
    trip_id: 'trip-1', leg_no: 1, leg_code: 'TR-1-L1', leg_date: '2027-01-15',
    departure_time: '10:00', arrival_time: '12:00', origin: 'Jeddah', destination: 'Makkah',
    leg_status: 'scheduled', trip_number: 'TR-2026-0001', trip_title: 'Umrah Group',
    trip_status: 'scheduled', trip_closing_status: 'open', pax_planned: 30, no_of_pax: 30,
    trip_no_of_pax: 30, group_leader: 'Ali Hassan', plate_number: 'ABC 123',
    driver_name: 'Driver A', ...over,
  });

  function setupLifecycle() {
    installBaseMocks();
    (getTripSettings as jest.Mock).mockResolvedValue({
      assignmentApprovalRequired: true,
      cancelledLegTurnPolicy: 'return_turn',
      dualDriverAllowancePolicy: 'split',
      timezone: 'Asia/Riyadh',
    });
    mockQ1.mockImplementation((sql: string) => {
      const s = String(sql);
      if (s.includes('FROM trip_leg_assignments a') && s.includes('WHERE a.id = $1 AND a.tenant_id = $2')) {
        return Promise.resolve(pendingRow());
      }
      if (s.includes('FROM buses WHERE id = $1 AND tenant_id = $2')) return Promise.resolve(busRow());
      if (s.includes('FROM users u') && s.includes('LEFT JOIN drivers d')) {
        return Promise.resolve(activeDriver(DRIVER_A));
      }
      if (s.includes('SELECT tl.*')) return Promise.resolve(legRow({ assignment_json: [] }));
      if (s.includes('UPDATE trips t')) return Promise.resolve({ ops_status: 'confirmed' });
      return Promise.resolve(null);
    });
    mockQ.mockImplementation((sql: string) => {
      const s = String(sql);
      if (s.includes('UPDATE trip_leg_assignments') && s.includes("approval_status = 'approved'")) {
        return Promise.resolve([{ id: 'as-1' }]);
      }
      if (s.includes('UPDATE trip_leg_assignments') && s.includes("approval_status = 'rejected'")) {
        return Promise.resolve([{ id: 'as-1' }]);
      }
      if (s.includes('UPDATE trip_leg_assignments') && s.includes("approval_status = 'withdrawn'")) {
        return Promise.resolve([{ id: 'as-1' }]);
      }
      if (s.includes('UPDATE trips t')) return Promise.resolve({ ops_status: 'confirmed' });
      return Promise.resolve([]);
    });
  }

  it('records approved with actor and no reason', async () => {
    setupLifecycle();
    await approveAssignment(TID, 'as-1', APPROVER);
    const rows = historyCalls();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      action: 'approved', assignmentId: 'as-1', driverId: DRIVER_A, reason: null,
      actorId: APPROVER.userId,
    });
    expect(rows[0].snapshot.approvalStatus).toBe('approved');
  });

  it('records rejected with the rejection reason and actor', async () => {
    setupLifecycle();
    await rejectAssignment(TID, 'as-1', APPROVER, 'Bus already booked');
    const rows = historyCalls();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      action: 'rejected', assignmentId: 'as-1', reason: 'Bus already booked',
      actorId: APPROVER.userId,
    });
  });

  it('records withdrawn with the actor', async () => {
    setupLifecycle();
    await withdrawAssignment(TID, 'as-1', ACTOR);
    const rows = historyCalls();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ action: 'withdrawn', assignmentId: 'as-1', actorId: ACTOR.userId });
  });
});

describe('D18 cancel leg attribution and history', () => {
  function setupCancel(cancelledByType: 'company' | 'agent') {
    installBaseMocks({
      leg: legRow({
        status: 'scheduled',
        assignment_json: [{
          ...existingAssignment,
          secondDriverId: DRIVER_B,
          secondDriverName: `Driver ${DRIVER_B}`,
        }],
      }),
    });
    const finalRow = legRow({
      status: 'cancelled', cancel_reason: 'Group cancelled',
      cancelled_by: cancelledByType === 'agent' ? AGENT.userId : ACTOR.userId,
      cancelled_by_type: cancelledByType,
      cancelled_at: '2026-12-28T10:00:00.000Z',
      cancelled_by_name: cancelledByType === 'agent' ? 'Agent One' : 'Ops Manager',
    });
    mockQ1.mockImplementation((sql: string) => {
      const s = String(sql);
      if (s.includes('SELECT tl.*')) {
        const n = mockQ1.mock.calls.filter(([q]) => String(q).includes('SELECT tl.*')).length;
        return Promise.resolve(n === 1
          ? legRow({
              status: 'scheduled',
              assignment_json: [{
                ...existingAssignment,
                secondDriverId: DRIVER_B,
                secondDriverName: `Driver ${DRIVER_B}`,
              }],
            })
          : finalRow);
      }
      if (s.includes('UPDATE trips t')) return Promise.resolve({ ops_status: 'cancelled' });
      return Promise.resolve(null);
    });
  }

  it('records cancelled history rows before deleting assignments and stores company attribution', async () => {
    setupCancel('company');
    const leg = await updateLegStatus(
      TID, 'leg-1', { status: 'cancelled', cancelReason: 'Group cancelled' }, ACTOR,
    );
    expect(leg.status).toBe('cancelled');
    expect(leg.cancelledByType).toBe('company');
    expect(leg.cancelledByName).toBe('Ops Manager');

    const legUpdate = mockQ.mock.calls.find(([sql]) => String(sql).includes('UPDATE trip_legs'));
    expect(legUpdate).toBeTruthy();
    expect(String(legUpdate[0])).toContain('cancelled_by = $');
    expect(String(legUpdate[0])).toContain('cancelled_by_type = $');
    expect(String(legUpdate[0])).toContain('cancelled_at = NOW()');
    expect(legUpdate[1]).toEqual(expect.arrayContaining(['cancelled', 'Group cancelled', ACTOR.userId, 'company']));

    const rows = historyCalls();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      action: 'cancelled', assignmentId: 'as-1', busId: 'bus-1',
      driverId: DRIVER_A, secondDriverId: DRIVER_B,
      reason: 'Group cancelled', actorId: ACTOR.userId,
    });
    expect(rows[0].snapshot.cancelledByType).toBe('company');
    expect(rows[0].snapshot.old).toMatchObject({
      busPlate: 'ABC 123', driverName: `Driver ${DRIVER_A}`, secondDriverName: `Driver ${DRIVER_B}`,
    });

    const historyIdx = mockQ.mock.calls.findIndex(([sql]) => String(sql).includes('INSERT INTO trip_leg_assignment_history'));
    const deleteIdx = mockQ.mock.calls.findIndex(([sql]) => String(sql).includes('DELETE FROM trip_leg_assignments'));
    expect(historyIdx).toBeGreaterThanOrEqual(0);
    expect(deleteIdx).toBeGreaterThan(historyIdx);
  });

  it('stores agent attribution when an agent cancels the leg', async () => {
    setupCancel('agent');
    const leg = await updateLegStatus(
      TID, 'leg-1', { status: 'cancelled', cancelReason: 'Group cancelled' }, AGENT,
    );
    expect(leg.cancelledByType).toBe('agent');
    const legUpdate = mockQ.mock.calls.find(([sql]) => String(sql).includes('UPDATE trip_legs'));
    expect(legUpdate[1]).toEqual(expect.arrayContaining([AGENT.userId, 'agent']));
    expect(historyCalls()[0].actorId).toBe(AGENT.userId);
  });
});

describe('D18 leg change requests', () => {
  const legForChange = (over: Record<string, any> = {}) => ({
    id: 'leg-1', trip_id: 'trip-1', leg_code: 'TR-1-L1', leg_date: '2027-01-15',
    departure_time: '10:00:00', arrival_time: '12:00:00', pax_planned: 30,
    pickup_point: 'Hotel A', origin: 'Jeddah', destination: 'Makkah',
    status: 'assigned', trip_number: 'TR-2026-0001', trip_closing_status: 'open',
    trip_status: 'confirmed', ...over,
  });

  function changeRow(over: Record<string, any> = {}) {
    return {
      id: 'req-1', tenant_id: TID, trip_leg_id: 'leg-1', requested_by: 'ops-1',
      requested_by_name: 'Ops One', requested_by_type: 'company',
      changes: {
        old: {
          legDate: '2027-01-15', departureTime: '10:00', arrivalTime: '12:00',
          paxPlanned: 30, pickupPoint: 'Hotel A', origin: 'Jeddah', destination: 'Makkah',
        },
        new: {
          legDate: '2027-01-15', departureTime: '11:30', arrivalTime: '12:00',
          paxPlanned: 30, pickupPoint: 'Hotel A', origin: 'Jeddah', destination: 'Makkah',
        },
        fields: ['departureTime'],
      },
      reason: 'Traffic plan',
      status: 'pending', decided_by: null, decided_by_name: null, decided_at: null,
      decision_note: null, created_at: '2026-12-28T09:00:00.000Z',
      leg_code: 'TR-1-L1', trip_id: 'trip-1', trip_number: 'TR-2026-0001',
      ...over,
    };
  }

  let txCalls: Array<{ sql: string; params: any[] }> = [];

  function txHistoryCalls() {
    return txCalls
      .filter((c) => c.sql.includes('INSERT INTO trip_leg_assignment_history'))
      .map((c) => {
        const p = c.params;
        return {
          id: p[0], tenantId: p[1], legId: p[2], assignmentId: p[3], action: p[4],
          reason: p[10], actorId: p[11], snapshot: p[12] ? JSON.parse(p[12]) : null,
        };
      });
  }

  function txCallsMatching(pattern: RegExp) {
    return txCalls.filter((c) => pattern.test(c.sql));
  }

  function setupChangeRequest(opts: { request?: any; leg?: any; acceptedRequest?: any } = {}) {
    installBaseMocks();
    txCalls = [];
    mockTx.mockImplementation(async (fn: any) => fn({
      query: jest.fn(async (sql: string, params?: any[]) => {
        const s = String(sql);
        txCalls.push({ sql: s, params: params || [] });
        if (s.includes('SELECT * FROM trip_leg_change_requests')) {
          return { rows: [opts.request || changeRow()] };
        }
        if (s.includes('FROM trip_legs tl') && s.includes('tl.pax_planned')) {
          return { rows: [opts.leg || legForChange()] };
        }
        if (s.includes('UPDATE trip_leg_change_requests')) return { rows: [{ id: 'req-1' }] };
        return { rows: [] };
      }),
      queryOne: jest.fn(async () => null),
    }));
    mockQ1.mockImplementation((sql: string) => {
      const s = String(sql);
      if (s.includes('FROM trip_leg_change_requests r')) {
        return Promise.resolve(
          opts.acceptedRequest || changeRow({
            status: 'accepted',
            decided_by: APPROVER.userId,
            decided_at: '2026-12-28T10:00:00Z',
            decision_note: 'Approved',
          }),
        );
      }
      if (s.includes('tl.pax_planned') && s.includes('tl.pickup_point')) {
        return Promise.resolve(opts.leg || legForChange());
      }
      if (s.includes('SELECT tl.*')) return Promise.resolve(legRow());
      if (s.includes('UPDATE trips t')) return Promise.resolve({ ops_status: 'confirmed' });
      return Promise.resolve(null);
    });
    mockQ.mockImplementation((sql: string) => {
      const s = String(sql);
      if (s.includes('FROM trip_leg_change_requests r')) return Promise.resolve([]);
      if (s.includes('UPDATE trip_leg_change_requests')) return Promise.resolve([{ id: 'req-1' }]);
      if (s.includes('UPDATE trips t')) return Promise.resolve({ ops_status: 'confirmed' });
      return Promise.resolve([]);
    });
  }

  it('creates a pending request with old and new values side by side + history', async () => {
    setupChangeRequest();
    mockQ1.mockImplementation((sql: string) => {
      const s = String(sql);
      if (s.includes('FROM trip_leg_change_requests r')) {
        return Promise.resolve(changeRow({ requested_by: ACTOR.userId }));
      }
      if (s.includes('tl.pax_planned') && s.includes('tl.pickup_point')) return Promise.resolve(legForChange());
      return Promise.resolve(null);
    });

    const created = await createLegChangeRequest(TID, 'leg-1', ACTOR, {
      changes: { departureTime: '11:30' },
      reason: 'Traffic plan',
    } as any);
    expect(created.status).toBe('pending');
    expect(created.oldValues.departureTime).toBe('10:00');
    expect(created.newValues.departureTime).toBe('11:30');
    expect(created.requestedByName).toBe('Ops One');

    const insert = mockQ.mock.calls.find(([sql]) => String(sql).includes('INSERT INTO trip_leg_change_requests'));
    expect(insert).toBeTruthy();
    const insertedChanges = JSON.parse(insert[1][5]);
    expect(insertedChanges.old.departureTime).toBe('10:00');
    expect(insertedChanges.new.departureTime).toBe('11:30');
    expect(insertedChanges.fields).toEqual(['departureTime']);
    expect(insert[1][6]).toBe('Traffic plan');

    const rows = historyCalls();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      action: 'change_requested', reason: 'Traffic plan', actorId: ACTOR.userId,
    });
    expect(rows[0].snapshot.changes.old.departureTime).toBe('10:00');
    expect(rows[0].snapshot.changes.new.departureTime).toBe('11:30');
  });

  it('rejects a request that changes nothing', async () => {
    setupChangeRequest();
    await expect(createLegChangeRequest(TID, 'leg-1', ACTOR, {
      changes: { departureTime: '10:00', origin: 'Jeddah' },
    } as any)).rejects.toMatchObject({
      statusCode: 422,
      errors: [{ field: 'changes', message: expect.stringContaining('At least one changed value') }],
    });
  });

  it('lists requests filtered by status/trip/leg and maps old/new values', async () => {
    setupChangeRequest();
    mockQ.mockImplementation((sql: string) => {
      if (String(sql).includes('FROM trip_leg_change_requests r')) {
        return Promise.resolve([changeRow(), changeRow({ id: 'req-2', status: 'accepted', decided_by: 'mgr-1', decided_by_name: 'Manager One', decided_at: '2026-12-28T10:00:00Z', decision_note: 'OK' })]);
      }
      return Promise.resolve([]);
    });
    const list = await listLegChangeRequests(TID, { status: 'pending', legId: 'leg-1' });
    expect(list).toHaveLength(2);
    expect(list[0]).toMatchObject({
      id: 'req-1', legId: 'leg-1', legCode: 'TR-1-L1', tripNumber: 'TR-2026-0001',
      status: 'pending', requestedByName: 'Ops One', oldValues: { departureTime: '10:00' },
      newValues: { departureTime: '11:30' }, reason: 'Traffic plan',
    });
    expect(list[1]).toMatchObject({ status: 'accepted', decidedByName: 'Manager One', decisionNote: 'OK' });
    const listSql = String(mockQ.mock.calls[0][0]);
    expect(listSql).toContain('r.trip_leg_id = $2');
    expect(listSql).toContain('r.status = $3');
    expect(mockQ.mock.calls[0][1]).toEqual([TID, 'leg-1', 'pending']);
  });

  it('accept applies only the requested field onto the fresh leg, resets both receipts, records history in the transaction and emits time_changed', async () => {
    setupChangeRequest({
      leg: legForChange({
        departure_time: '14:15:00',
        pax_planned: 45,
        pickup_point: 'New Hotel',
        destination: 'Madinah',
      }),
    });

    const accepted = await acceptLegChangeRequest(TID, 'req-1', APPROVER, { decisionNote: 'Approved' });
    expect(accepted.status).toBe('accepted');
    expect(accepted.decisionNote).toBe('Approved');

    // Request only asked to change departureTime 10:00 → 11:30 (locked FOR UPDATE).
    const claim = txCalls.find((c) => c.sql.includes('SELECT * FROM trip_leg_change_requests'));
    expect(claim).toBeTruthy();
    expect(claim!.sql).toContain('FOR UPDATE');
    expect(claim!.params).toEqual(['req-1', TID]);

    const legUpdate = txCalls.find((c) => c.sql.includes('UPDATE trip_legs'));
    expect(legUpdate).toBeTruthy();
    expect(legUpdate!.sql).toContain('edited_manually = TRUE');
    expect(legUpdate!.sql).toContain('pickup_at = $8');
    expect(legUpdate!.params).toEqual([
      '2027-01-15', // legDate fresh (unchanged by request)
      '11:30',      // requested departureTime applied
      '12:00',      // arrivalTime fresh
      45,           // fresh pax kept (stale 30 from the request snapshot NOT applied)
      'New Hotel',  // fresh pickup point kept
      'Jeddah',     // fresh origin kept
      'Madinah',    // fresh destination kept
      '2027-01-15T08:30:00.000Z', // B32: pickup_at recomputed (11:30 Asia/Riyadh)
      'leg-1', TID,
    ]);

    const receiptReset = txCalls.find((c) => c.sql.includes('UPDATE trip_leg_assignments'));
    expect(receiptReset).toBeTruthy();
    expect(receiptReset!.sql).toContain('driver_received_at = NULL');
    expect(receiptReset!.sql).toContain('second_driver_received_at = NULL');
    expect(receiptReset!.params).toEqual(['leg-1', TID]);

    // B32: a departure-time change keeps trips.scheduled_date/start_time in
    // step with the earliest leg inside the same transaction; no date-change
    // rollup is needed after commit.
    const txScheduleUpdate = txCallsMatching(/UPDATE trips t/);
    expect(txScheduleUpdate).toHaveLength(1);
    expect(txScheduleUpdate[0].sql).toContain('scheduled_start_time');
    expect(txScheduleUpdate[0].params).toEqual(['trip-1', TID]);
    expect(mockQ.mock.calls.some(([sql]) => String(sql).includes('UPDATE trips t'))).toBe(false);

    const reqUpdate = txCalls.find((c) => c.sql.includes('UPDATE trip_leg_change_requests'));
    expect(reqUpdate).toBeTruthy();
    expect(reqUpdate!.sql).toContain("status = 'accepted'");
    expect(reqUpdate!.params).toEqual([APPROVER.userId, 'Approved', 'req-1', TID]);

    const rows = txHistoryCalls();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      legId: 'leg-1', action: 'change_request_accepted', reason: 'Approved', actorId: APPROVER.userId,
    });
    expect(rows[0].snapshot.requestedFields).toEqual(['departureTime']);
    expect(rows[0].snapshot.changedFields).toEqual(['departureTime']);
    expect(rows[0].snapshot.old.departureTime).toBe('10:00');
    expect(rows[0].snapshot.new.departureTime).toBe('11:30');
    expect(rows[0].snapshot.new.paxPlanned).toBe(45);

    expect(notifyLegEvent).toHaveBeenCalledTimes(1);
    expect(notifyLegEvent).toHaveBeenCalledWith(TID, {
      legId: 'leg-1', eventType: 'time_changed', actorId: APPROVER.userId,
    });
  });

  it('preserves a newer departure/pax/route when accepting a pickup-point-only request and resets both receipts', async () => {
    setupChangeRequest({
      request: changeRow({
        changes: {
          old: {
            legDate: '2027-01-15', departureTime: '10:00', arrivalTime: '12:00',
            paxPlanned: 30, pickupPoint: 'Hotel A', origin: 'Jeddah', destination: 'Makkah',
          },
          new: {
            legDate: '2027-01-15', departureTime: '10:00', arrivalTime: '12:00',
            paxPlanned: 30, pickupPoint: 'Hotel B', origin: 'Jeddah', destination: 'Makkah',
          },
          fields: ['pickupPoint'],
        },
      }),
      leg: legForChange({
        departure_time: '15:45:00',
        pax_planned: 52,
        destination: 'Madinah',
      }),
    });

    const accepted = await acceptLegChangeRequest(TID, 'req-1', APPROVER, { decisionNote: 'Approved' });
    expect(accepted.status).toBe('accepted');

    const legUpdate = txCalls.find((c) => c.sql.includes('UPDATE trip_legs'));
    expect(legUpdate!.params).toEqual([
      '2027-01-15', '15:45', '12:00', 52, 'Hotel B', 'Jeddah', 'Madinah', 'leg-1', TID,
    ]);
    const receiptReset = txCalls.find((c) => c.sql.includes('UPDATE trip_leg_assignments'));
    expect(receiptReset).toBeTruthy();
    expect(receiptReset!.params).toEqual(['leg-1', TID]);
    expect(mockQ.mock.calls.some(([sql]) => String(sql).includes('UPDATE trips t'))).toBe(false);
    expect(notifyLegEvent).toHaveBeenCalledTimes(1);
  });

  it('does not reset receipts for a pax-only change (still refreshes snapshot + message)', async () => {
    setupChangeRequest({
      request: changeRow({
        changes: {
          old: {
            legDate: '2027-01-15', departureTime: '10:00', arrivalTime: '12:00',
            paxPlanned: 30, pickupPoint: 'Hotel A', origin: 'Jeddah', destination: 'Makkah',
          },
          new: {
            legDate: '2027-01-15', departureTime: '10:00', arrivalTime: '12:00',
            paxPlanned: 40, pickupPoint: 'Hotel A', origin: 'Jeddah', destination: 'Makkah',
          },
          fields: ['paxPlanned'],
        },
      }),
    });

    const accepted = await acceptLegChangeRequest(TID, 'req-1', APPROVER, { decisionNote: 'Approved' });
    expect(accepted.status).toBe('accepted');

    const legUpdate = txCalls.find((c) => c.sql.includes('UPDATE trip_legs'));
    expect(legUpdate!.params[3]).toBe(40);
    expect(txCallsMatching(/UPDATE trip_leg_assignments/)).toHaveLength(0);
    expect(mockQ.mock.calls.some(([sql]) => String(sql).includes('UPDATE trips t'))).toBe(false);
    expect(notifyLegEvent).toHaveBeenCalledTimes(1);
  });

  it('syncs the trip rollup after commit only when the leg date changed', async () => {
    setupChangeRequest({
      request: changeRow({
        changes: {
          old: {
            legDate: '2027-01-15', departureTime: '10:00', arrivalTime: '12:00',
            paxPlanned: 30, pickupPoint: 'Hotel A', origin: 'Jeddah', destination: 'Makkah',
          },
          new: {
            legDate: '2027-01-16', departureTime: '10:00', arrivalTime: '12:00',
            paxPlanned: 30, pickupPoint: 'Hotel A', origin: 'Jeddah', destination: 'Makkah',
          },
          fields: ['legDate'],
        },
      }),
    });

    await acceptLegChangeRequest(TID, 'req-1', APPROVER, { decisionNote: 'Approved' });

    const legUpdate = txCalls.find((c) => c.sql.includes('UPDATE trip_legs'));
    expect(legUpdate!.params[0]).toBe('2027-01-16');
    expect(legUpdate!.params).toContain('2027-01-16T07:00:00.000Z'); // 10:00 Asia/Riyadh
    // B32: schedule sync happens inside the transaction; the bus/driver rollup
    // still happens after the transaction commits (pool query, not tx client).
    expect(txCallsMatching(/UPDATE trips t/)).toHaveLength(1);
    expect(txCallsMatching(/UPDATE trips t/)[0].sql).toContain('scheduled_date');
    expect(
      mockQ.mock.calls.some(([sql]) =>
        String(sql).includes('UPDATE trips t') && String(sql).includes('bus_id = sub.bus_id')),
    ).toBe(true);
    expect(notifyLegEvent).toHaveBeenCalledWith(TID, {
      legId: 'leg-1', eventType: 'time_changed', actorId: APPROVER.userId,
    });
  });

  it('accepts a no-op request (fresh leg already has the requested value) without receipts, rollup or a message', async () => {
    setupChangeRequest({
      request: changeRow({
        changes: {
          old: {
            legDate: '2027-01-15', departureTime: '10:00', arrivalTime: '12:00',
            paxPlanned: 30, pickupPoint: 'Hotel A', origin: 'Jeddah', destination: 'Makkah',
          },
          new: {
            legDate: '2027-01-15', departureTime: '10:00', arrivalTime: '12:00',
            paxPlanned: 30, pickupPoint: 'Hotel B', origin: 'Jeddah', destination: 'Makkah',
          },
          fields: ['pickupPoint'],
        },
      }),
      leg: legForChange({ pickup_point: 'Hotel B' }),
    });

    const accepted = await acceptLegChangeRequest(TID, 'req-1', APPROVER, { decisionNote: 'Approved' });
    expect(accepted.status).toBe('accepted');

    const rows = txHistoryCalls();
    expect(rows).toHaveLength(1);
    expect(rows[0].snapshot.changedFields).toEqual([]);
    expect(txCallsMatching(/UPDATE trip_leg_assignments/)).toHaveLength(0);
    expect(mockQ.mock.calls.some(([sql]) => String(sql).includes('UPDATE trips t'))).toBe(false);
    expect(notifyLegEvent).not.toHaveBeenCalled();
  });

  it('double-accept returns 409 and leaves the leg unchanged', async () => {
    setupChangeRequest({ request: changeRow({ status: 'accepted', decided_by: 'mgr-0' }) });

    await expect(
      acceptLegChangeRequest(TID, 'req-1', APPROVER, { decisionNote: 'Approved' }),
    ).rejects.toMatchObject({ statusCode: 409 });

    expect(txCallsMatching(/UPDATE trip_legs/)).toHaveLength(0);
    expect(txCallsMatching(/UPDATE trip_leg_assignments/)).toHaveLength(0);
    expect(txCallsMatching(/UPDATE trip_leg_change_requests/)).toHaveLength(0);
    expect(txCallsMatching(/INSERT INTO trip_leg_assignment_history/)).toHaveLength(0);
    expect(notifyLegEvent).not.toHaveBeenCalled();
  });

  it('returns 404 when the request does not exist', async () => {
    setupChangeRequest();
    mockTx.mockImplementation(async (fn: any) => fn({
      query: jest.fn(async () => ({ rows: [] })),
      queryOne: jest.fn(async () => null),
    }));

    await expect(
      acceptLegChangeRequest(TID, 'missing', APPROVER, {}),
    ).rejects.toMatchObject({ statusCode: 404, message: 'Change request not found' });
  });

  it('accept refuses a request that is not pending with 409', async () => {
    setupChangeRequest({ request: changeRow({ status: 'accepted' }) });
    await expect(
      acceptLegChangeRequest(TID, 'req-1', APPROVER, {}),
    ).rejects.toMatchObject({ statusCode: 409 });
  });

  it('reject keeps the leg untouched and records the decision in history', async () => {
    setupChangeRequest();
    let rejectReads = 0;
    mockQ1.mockImplementation((sql: string) => {
      const s = String(sql);
      if (s.includes('FROM trip_leg_change_requests r')) {
        rejectReads += 1;
        return Promise.resolve(rejectReads === 1
          ? changeRow()
          : changeRow({ status: 'rejected', decided_by: APPROVER.userId, decision_note: 'Not possible' }));
      }
      return Promise.resolve(null);
    });
    const rejected = await rejectLegChangeRequest(TID, 'req-1', APPROVER, { decisionNote: 'Not possible' });
    expect(rejected.status).toBe('rejected');
    expect(rejected.decisionNote).toBe('Not possible');
    expect(mockQ.mock.calls.some(([sql]) => String(sql).includes('UPDATE trip_legs'))).toBe(false);
    const reqUpdate = mockQ.mock.calls.find(([sql]) => String(sql).includes('UPDATE trip_leg_change_requests'));
    expect(String(reqUpdate[0])).toContain("status = 'rejected'");
    const rows = historyCalls();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      action: 'change_request_rejected', reason: 'Not possible', actorId: APPROVER.userId,
    });
  });

  it('refuses to reject a request that is not pending', async () => {
    setupChangeRequest({ request: changeRow({ status: 'rejected' }) });
    await expect(rejectLegChangeRequest(TID, 'req-1', APPROVER, {})).rejects.toMatchObject({ statusCode: 409 });
  });
});

describe('Review fix 10 — updateLeg clears explicit null / empty detail fields', () => {
  it('sets nullable detail columns to null / empty instead of keeping old values', async () => {
    installBaseMocks({
      leg: legRow({
        luggage: '2 bags',
        special_requests: 'wheelchair',
        stops: [{ name: 'Meeqat' }],
        pickup_point: 'Gate 2',
        pickup_map_link: 'https://maps.example/x',
        flight_terminal: 'T1',
        vehicle_requirements: [{ vehicleType: 'Bus', count: 1 }],
        notes: 'old note',
        pax_planned: 30,
      }),
    });
    await updateLeg(TID, 'leg-1', {
      luggage: null,
      specialRequests: null,
      stops: null,
      pickupPoint: null,
      pickupMapLink: null,
      flightTerminal: null,
      vehicleRequirements: null,
      notes: null,
      paxPlanned: null,
    } as any, ACTOR);

    const update = mockQ.mock.calls.find(([sql]) => String(sql).includes('UPDATE trip_legs SET'));
    expect(update).toBeTruthy();
    const sql = String(update[0]);
    const params = update[1];
    expect(sql).toContain('luggage = $');
    expect(sql).toContain('special_requests = $');
    expect(sql).toContain('stops = $');
    expect(sql).toContain('pickup_point = $');
    expect(sql).toContain('pickup_map_link = $');
    expect(sql).toContain('flight_terminal = $');
    expect(sql).toContain('vehicle_requirements = NULL');
    expect(sql).toContain('notes = $');
    expect(sql).toContain('pax_planned = $');
    expect(sql).not.toContain('COALESCE');
    expect(params).toContain('[]');
    expect(params.filter((v: any) => v === null).length).toBeGreaterThanOrEqual(7);
    expect(params).toContain('leg-1');
    expect(params).toContain(TID);
  });
});

describe('D18 getLegAssignmentHistory mapping', () => {
  it('maps joined names, partner data, snapshot and actor newest first', async () => {
    installBaseMocks();
    mockQ.mockImplementation((sql: string) => {
      if (String(sql).includes('FROM trip_leg_assignment_history h')) {
        return Promise.resolve([
          {
            id: 'h-1', tenant_id: TID, trip_leg_id: 'leg-1', assignment_id: 'as-1', action: 'replaced',
            bus_id: 'bus-1', driver_id: DRIVER_B, second_driver_id: DRIVER_B,
            partner_vehicle_id: null, partner_driver_id: null,
            reason: 'Driver apology', actor_id: ACTOR.userId, actor_name: 'Ops Manager',
            snapshot: { old: { driverId: DRIVER_A }, new: { driverId: DRIVER_B } },
            created_at: '2026-12-28T09:00:00.000Z',
            bus_plate: 'ABC 123', driver_name: 'Driver B', second_driver_name: 'Driver C',
            partner_plate: null, partner_driver_name: null, partner_company_name: null,
          },
          {
            id: 'h-2', tenant_id: TID, trip_leg_id: 'leg-1', assignment_id: 'pa-1', action: 'assigned',
            bus_id: null, driver_id: null, second_driver_id: null,
            partner_vehicle_id: 'pv-1', partner_driver_id: 'pd-1',
            reason: null, actor_id: ACTOR.userId, actor_name: 'Ops Manager',
            snapshot: null, created_at: '2026-12-28T08:00:00.000Z',
            bus_plate: null, driver_name: null, second_driver_name: null,
            partner_plate: 'TEST 7777', partner_driver_name: 'Partner Driver',
            partner_company_name: 'Al Safar Rentals',
          },
        ]);
      }
      return Promise.resolve([]);
    });

    const rows = await getLegAssignmentHistory(TID, 'leg-1');
    expect(rows).toHaveLength(2);
    expect(rows[0]).toMatchObject({
      id: 'h-1', legId: 'leg-1', assignmentId: 'as-1', action: 'replaced',
      busId: 'bus-1', plateNumber: 'ABC 123', driverId: DRIVER_B, driverName: 'Driver B',
      secondDriverId: DRIVER_B, secondDriverName: 'Driver C', reason: 'Driver apology',
      actorId: ACTOR.userId, actorName: 'Ops Manager',
      snapshot: { old: { driverId: DRIVER_A }, new: { driverId: DRIVER_B } },
      createdAt: '2026-12-28T09:00:00.000Z',
    });
    expect(rows[1]).toMatchObject({
      partnerVehicleId: 'pv-1', partnerPlate: 'TEST 7777', partnerDriverId: 'pd-1',
      partnerDriverName: 'Partner Driver', partnerCompanyName: 'Al Safar Rentals', reason: null,
    });
    const sql = String(mockQ.mock.calls[0][0]);
    expect(sql).toContain('ORDER BY h.created_at DESC');
    expect(mockQ.mock.calls[0][1]).toEqual([TID, 'leg-1']);
  });
});

describe('B32 consistent leg time, pickup_at and trip schedule', () => {
  it('updateLeg recomputes pickup_at (Asia/Riyadh) and syncs trip start when departure time changes', async () => {
    installBaseMocks({
      leg: legRow({
        leg_date: '2027-01-15',
        departure_time: '10:00',
        pickup_at: '2027-01-15T07:00:00.000Z',
      }),
    });

    await updateLeg(TID, 'leg-1', { departureTime: '11:00' } as any, ACTOR);

    const legUpdate = mockQ.mock.calls.find(([sql]) => String(sql).includes('UPDATE trip_legs SET'));
    expect(legUpdate).toBeTruthy();
    expect(String(legUpdate[0])).toContain('pickup_at = $');
    expect(legUpdate[1]).toContain('2027-01-15T08:00:00.000Z');

    const scheduleSync = mockQ.mock.calls.find(
      ([sql]) => String(sql).includes('UPDATE trips t') && String(sql).includes('scheduled_start_time'),
    );
    expect(scheduleSync).toBeTruthy();
    expect(String(scheduleSync[0])).toContain('ORDER BY l.leg_date ASC');
    expect(scheduleSync[1]).toEqual(['trip-1', TID]);
  });

  it('updateLeg recomputes pickup_at from the new date when legDate changes', async () => {
    installBaseMocks({
      leg: legRow({
        leg_date: '2027-01-15',
        departure_time: '11:00',
        pickup_at: '2027-01-15T08:00:00.000Z',
      }),
    });

    await updateLeg(TID, 'leg-1', { legDate: '2027-01-16' } as any, ACTOR);

    const legUpdate = mockQ.mock.calls.find(([sql]) => String(sql).includes('UPDATE trip_legs SET'));
    expect(legUpdate[1]).toContain('2027-01-16T08:00:00.000Z');
  });

  it('updateLeg honours an explicitly provided pickupAt instead of recomputing it', async () => {
    installBaseMocks({
      leg: legRow({
        departure_time: '10:00',
        pickup_at: '2027-01-15T07:00:00.000Z',
      }),
    });

    await updateLeg(
      TID,
      'leg-1',
      { departureTime: '11:00', pickupAt: '2027-01-15T09:00:00.000Z' } as any,
      ACTOR,
    );

    const legUpdate = mockQ.mock.calls.find(([sql]) => String(sql).includes('UPDATE trip_legs SET'));
    expect(legUpdate[1]).toContain('2027-01-15T09:00:00.000Z');
    expect(legUpdate[1]).not.toContain('2027-01-15T08:00:00.000Z');
  });

  it('updateLeg clears pickup_at when departureTime is cleared', async () => {
    installBaseMocks({
      leg: legRow({
        departure_time: '10:00',
        pickup_at: '2027-01-15T07:00:00.000Z',
      }),
    });

    await updateLeg(TID, 'leg-1', { departureTime: null } as any, ACTOR);

    const legUpdate = mockQ.mock.calls.find(([sql]) => String(sql).includes('UPDATE trip_legs SET'));
    expect(String(legUpdate[0])).toContain('pickup_at = $');
    expect(legUpdate[1]).toContain(null);
    expect(legUpdate[1]).not.toContain('2027-01-15T07:00:00.000Z');
  });
});
