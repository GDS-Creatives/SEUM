import { query, queryOne, transaction } from '../db';

jest.mock('../db', () => ({
  query: jest.fn(),
  queryOne: jest.fn(),
  transaction: jest.fn(async (fn: any) => fn({ query: jest.fn(), queryOne: jest.fn() })),
}));

jest.mock('../services/notificationService', () => ({
  createNotification: jest.fn(async () => true),
}));

const mockQ = query as jest.Mock;
const mockQ1 = queryOne as jest.Mock;
const mockTx = transaction as jest.Mock;
const { createNotification } = require('../services/notificationService');

const {
  assignLegSlots,
  updateLegAssignment,
  listPendingApprovals,
  approveAssignment,
  rejectAssignment,
  withdrawAssignment,
  listDispatchLegs,
  isFullyAssigned,
} = require('../services/tripLegService');

const TID = 'tenant-1';
const DRIVER_A = 'user-driver-a';
const ACTOR = { userId: 'dispatcher-1', roles: ['operations_manager'] };
const APPROVER = { userId: 'manager-1', roles: ['company_admin'] };

const legRow = (over: Record<string, any> = {}) => ({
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
  trip_number: 'TR-2026-0001',
  trip_title: 'Umrah Group',
  trip_status: 'confirmed',
  trip_closing_status: 'open',
  agent_id: null,
  agent_name: null,
  no_of_pax: 30,
  group_leader: 'Ali Hassan',
  group_leader_no: null,
  trip_vehicle_type: 'Bus',
  trip_vehicle_count: 1,
  trip_vehicles_required: 1,
  route_name: 'Jeddah - Makkah',
  passenger_count: 30,
  assigned_bus_count: 0,
  assigned_capacity: 0,
  assignment_json: [],
  ...over,
});

const activeDriver = (id = DRIVER_A, over: Record<string, any> = {}) => ({
  id,
  name: 'Driver A',
  is_active: true,
  driver_id: 'drv-a',
  driver_status: 'active',
  license_expiry: '2030-01-01',
  medical_fitness_expiry: '2030-01-01',
  has_driver_role: true,
  ...over,
});

const pendingRow = (over: Record<string, any> = {}) => ({
  id: 'as-1',
  trip_leg_id: 'leg-1',
  bus_id: 'bus-1',
  driver_id: DRIVER_A,
  approval_status: 'proposed',
  trip_id: 'trip-1',
  leg_no: 1,
  leg_code: 'TR-1-L1',
  leg_date: '2027-01-15',
  departure_time: '10:00',
  arrival_time: '12:00',
  origin: 'Jeddah',
  destination: 'Makkah',
  leg_status: 'scheduled',
  trip_number: 'TR-2026-0001',
  trip_title: 'Umrah Group',
  trip_status: 'scheduled',
  trip_closing_status: 'open',
  pax_planned: 30,
  no_of_pax: 30,
  trip_no_of_pax: 30,
  group_leader: 'Ali Hassan',
  plate_number: 'ABC 123',
  driver_name: 'Driver A',
  ...over,
});

const busRow = (over: Record<string, any> = {}) => ({
  id: 'bus-1',
  plate_number: 'ABC 123',
  capacity_seated: 45,
  vehicle_type: 'Bus',
  status: 'active',
  readiness_status: 'available',
  has_expired_docs: false,
  in_maintenance: false,
  ...over,
});

function setupAssignmentMocks(opts: {
  approvalRequired?: boolean;
  legAssignments?: any[];
  proposedRows?: any[];
  busConflictLegs?: any[];
  busRowOverride?: any;
} = {}) {
  jest.resetAllMocks();
  (createNotification as jest.Mock).mockResolvedValue(true);

  mockQ1.mockImplementation((sql: string) => {
    const s = String(sql);
    if (s.includes('company_settings')) {
      return Promise.resolve({ value: { assignmentApprovalRequired: Boolean(opts.approvalRequired) } });
    }
    if (s.includes('FROM trip_leg_assignments a') && s.includes('WHERE a.id = $1 AND a.tenant_id = $2')) {
      return Promise.resolve((opts.proposedRows && opts.proposedRows[0]) || pendingRow());
    }
    if (s.includes('FROM buses WHERE id = $1 AND tenant_id = $2')) {
      return Promise.resolve(opts.busRowOverride === undefined ? busRow() : opts.busRowOverride);
    }
    if (s.includes('FROM users u') && s.includes('LEFT JOIN drivers d')) {
      return Promise.resolve(activeDriver());
    }
    if (s.includes('SELECT tl.*')) {
      return Promise.resolve(legRow({ assignment_json: opts.legAssignments ?? [] }));
    }
    if (s.includes('UPDATE trips t')) return Promise.resolve({ ops_status: 'confirmed' });
    return Promise.resolve(null);
  });

  mockQ.mockImplementation((sql: string, params?: any[]) => {
    const s = String(sql);
    if (s.includes('FROM buses WHERE id = ANY')) {
      const requested = params?.[0] || [];
      return Promise.resolve(
        [{ id: 'bus-1', plate_number: 'ABC 123', capacity_seated: 45, status: 'active' }]
          .filter((b) => requested.includes(b.id)),
      );
    }
    if (s.includes('FROM users u') && s.includes('ANY($1::uuid[])')) {
      return Promise.resolve((params?.[0] || []).map((id: string) => activeDriver(id)));
    }
    if (s.includes('FROM driver_leaves')) return Promise.resolve([]);
    if (s.includes('FROM trip_leg_assignments a') && s.includes('WHERE a.trip_leg_id = $1') && s.includes('LEFT JOIN buses b')) {
      return Promise.resolve([]);
    }
    if (s.includes('FROM trip_leg_assignments a') && s.includes('a.driver_id = ANY')) return Promise.resolve([]);
    if (s.includes('FROM trip_leg_assignments a') && s.includes('a.bus_id = ANY')) return Promise.resolve([]);
    if (s.includes('FROM trip_leg_assignments a') && s.includes('a.bus_id = $2')) {
      return Promise.resolve(opts.busConflictLegs || []);
    }
    if (s.includes('FROM trip_leg_assignments a') && s.includes('a.driver_id = $2')) return Promise.resolve([]);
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

  mockTx.mockImplementation(async (fn: any) => {
    const client = {
      query: jest.fn(async () => ({ rows: [] })),
      queryOne: jest.fn(async () => null),
    };
    return fn(client);
  });
}

describe('D17 assignment approval — propose on assign', () => {
  it('creates a proposed row and does not notify the driver when approval is required', async () => {
    const txCalls: Array<{ sql: string; params: any[] }> = [];
    setupAssignmentMocks({
      approvalRequired: true,
      legAssignments: [{
        id: 'as-1', busId: 'bus-1', driverId: DRIVER_A, plateNumber: 'ABC 123',
        capacitySeated: 45, approvalStatus: 'proposed',
      }],
    });
    mockTx.mockImplementation(async (fn: any) => {
      const client = {
        query: jest.fn(async (sql: string, params?: any[]) => {
          txCalls.push({ sql: String(sql), params: params || [] });
          return { rows: [] };
        }),
        queryOne: jest.fn(),
      };
      return fn(client);
    });

    const result = await assignLegSlots(TID, 'leg-1', {
      slots: [{ slotIndex: 0, busId: 'bus-1', driverId: DRIVER_A }],
    }, ACTOR);

    expect(result.slots).toBe(1);
    expect(txCalls).toHaveLength(1);
    expect(txCalls[0].sql).toContain("'proposed'");
    expect(txCalls[0].sql).toContain('approval_status, proposed_by, proposed_at');
    expect(txCalls[0].sql).toContain('driver_received_at = NULL');
    // A proposal does not make the leg fully assigned and tells nobody yet.
    expect(result.leg.status).toBe('scheduled');
    expect(createNotification).not.toHaveBeenCalled();
  });

  it('keeps approved rows and notifies the driver immediately when approval is off', async () => {
    setupAssignmentMocks({
      approvalRequired: false,
      legAssignments: [{
        id: 'as-1', busId: 'bus-1', driverId: DRIVER_A, plateNumber: 'ABC 123',
        capacitySeated: 45, approvalStatus: 'approved', driverName: 'Driver A',
      }],
    });
    const txCalls: Array<{ sql: string }> = [];
    mockTx.mockImplementation(async (fn: any) => {
      const client = {
        query: jest.fn(async (sql: string) => {
          txCalls.push({ sql: String(sql) });
          return { rows: [] };
        }),
        queryOne: jest.fn(),
      };
      return fn(client);
    });

    const result = await assignLegSlots(TID, 'leg-1', {
      slots: [{ slotIndex: 0, busId: 'bus-1', driverId: DRIVER_A }],
    }, ACTOR);

    expect(txCalls[0].sql).not.toContain("'proposed'");
    expect(result.leg.status).toBe('assigned');
    expect(createNotification).toHaveBeenCalledTimes(1);
    expect((createNotification as jest.Mock).mock.calls[0][0].type).toBe('trip_assigned');
    expect((createNotification as jest.Mock).mock.calls[0][0].userId).toBe(DRIVER_A);
  });

  it('turns an updated assignment back into a proposal when approval is required', async () => {
    setupAssignmentMocks({ approvalRequired: true });
    mockQ1.mockImplementation((sql: string) => {
      const s = String(sql);
      if (s.includes('company_settings')) return Promise.resolve({ value: { assignmentApprovalRequired: true } });
      if (s.includes('FROM trip_leg_assignments WHERE id = $1')) {
        return Promise.resolve({ id: 'as-1', tenant_id: TID, trip_leg_id: 'leg-1', bus_id: 'bus-1', driver_id: DRIVER_A, notes: null });
      }
      if (s.includes('SELECT tl.*')) return Promise.resolve(legRow());
      if (s.includes('UPDATE trips t')) return Promise.resolve({ ops_status: 'confirmed' });
      return Promise.resolve(null);
    });

    await updateLegAssignment(TID, 'leg-1', 'as-1', { driverId: DRIVER_A }, ACTOR);

    const updateCall = mockQ.mock.calls.find(([sql]) => String(sql).includes("approval_status = 'proposed'"));
    expect(updateCall).toBeTruthy();
    expect(String(updateCall[0])).toContain('driver_received_at = NULL');
    expect(updateCall[1]).toContain(ACTOR.userId);
  });

  it('ignores proposed/rejected rows in isFullyAssigned', () => {
    const approved = [{ driverId: DRIVER_A, approvalStatus: 'approved' }];
    const proposed = [{ driverId: DRIVER_A, approvalStatus: 'proposed' }];
    const rejected = [{ driverId: DRIVER_A, approvalStatus: 'rejected' }];
    expect(isFullyAssigned(approved, 1)).toBe(true);
    expect(isFullyAssigned(proposed, 1)).toBe(false);
    expect(isFullyAssigned(rejected, 1)).toBe(false);
    // Legacy rows without approvalStatus count as approved.
    expect(isFullyAssigned([{ driverId: DRIVER_A }], 1)).toBe(true);
  });

  it('excludes rejected/withdrawn rows from active dispatch assignments and conflict checks', async () => {
    setupAssignmentMocks({ approvalRequired: false });
    mockQ.mockResolvedValue([legRow({ assignment_json: [] })]);
    await listDispatchLegs(TID, {});

    const legSelectSql = String(mockQ.mock.calls[mockQ.mock.calls.length - 1][0]);
    expect(legSelectSql).toContain("COALESCE(a.approval_status, 'approved') NOT IN ('rejected', 'withdrawn')");
    expect(legSelectSql).toContain("'approvalStatus'");
    expect(legSelectSql).toContain("'driverReceivedAt'");

    await updateLegAssignment(TID, 'leg-1', 'as-1', { notes: 'x' }, ACTOR).catch(() => undefined);
    const queriesWithFilter = mockQ.mock.calls.map(([sql]) => String(sql))
      .filter((sql) => sql.includes('trip_leg_assignments') && sql.includes('approval_status'));
    expect(queriesWithFilter.length).toBeGreaterThanOrEqual(1);
  });
});

describe('D17 assignment approval — approvals list and decisions', () => {
  it('lists pending proposals with their live conflicts', async () => {
    setupAssignmentMocks({
      busConflictLegs: [{
        leg_id: 'leg-other', leg_code: 'TR-2-L1', leg_date: '2027-01-15',
        departure_time: '11:00', arrival_time: '13:00', origin: 'Jeddah', destination: 'Taif',
        trip_number: 'TR-2026-0002', plate_number: 'ABC 123',
      }],
    });
    mockQ1.mockImplementation((sql: string) => {
      const s = String(sql);
      if (s.includes('FROM buses WHERE id = $1 AND tenant_id = $2')) return Promise.resolve(busRow());
      if (s.includes('FROM users u') && s.includes('LEFT JOIN drivers d')) return Promise.resolve(activeDriver());
      if (s.includes('company_settings')) return Promise.resolve({ value: {} });
      return Promise.resolve(null);
    });
    mockQ.mockImplementation((sql: string) => {
      const s = String(sql);
      if (s.includes("a.approval_status = 'proposed'") && s.includes('FROM trip_leg_assignments a')) {
        return Promise.resolve([{
          assignment_id: 'as-1', leg_id: 'leg-1', bus_id: 'bus-1', driver_id: DRIVER_A,
          proposed_by: 'dispatcher-1', proposed_at: '2026-12-27T09:00:00.000Z',
          plate_number: 'ABC 123', capacity_seated: 45, driver_name: 'Driver A',
          proposed_by_name: 'Dispatcher One', leg_code: 'TR-1-L1', trip_id: 'trip-1',
          leg_date: '2027-01-15', departure_time: '10:00', arrival_time: '12:00',
          origin: 'Jeddah', destination: 'Makkah', passenger_count: 30, trip_number: 'TR-2026-0001',
        }]);
      }
      if (s.includes('FROM driver_leaves')) return Promise.resolve([]);
      if (s.includes('a.bus_id = $2')) {
        return Promise.resolve([{
          leg_id: 'leg-other', leg_code: 'TR-2-L1', leg_date: '2027-01-15',
          departure_time: '11:00', arrival_time: '13:00', origin: 'Jeddah', destination: 'Taif',
          trip_number: 'TR-2026-0002', plate_number: 'ABC 123',
        }]);
      }
      if (s.includes('a.driver_id = $2')) return Promise.resolve([]);
      if (s.includes('a.driver_id = $3')) return Promise.resolve([]);
      return Promise.resolve([]);
    });

    const approvals = await listPendingApprovals(TID);
    expect(approvals).toHaveLength(1);
    expect(approvals[0]).toMatchObject({
      assignmentId: 'as-1',
      legId: 'leg-1',
      legCode: 'TR-1-L1',
      tripNumber: 'TR-2026-0001',
      plateNumber: 'ABC 123',
      driverName: 'Driver A',
      proposedByName: 'Dispatcher One',
      passengerCount: 30,
    });
    expect(approvals[0].conflicts).toEqual([expect.stringContaining('already assigned')]);
  });

  it('approves a proposal, marks it approved, notifies the driver and audits it', async () => {
    setupAssignmentMocks({ approvalRequired: true });
    const leg = await approveAssignment(TID, 'as-1', APPROVER);

    expect(leg.id).toBe('leg-1');
    const approveUpdate = mockQ.mock.calls.find(([sql]) => String(sql).includes("approval_status = 'approved'"));
    expect(approveUpdate).toBeTruthy();
    expect(approveUpdate[1][0]).toBe('as-1');
    expect(approveUpdate[1][2]).toBe(APPROVER.userId);
    expect(createNotification).toHaveBeenCalledTimes(1);
    const notif = (createNotification as jest.Mock).mock.calls[0][0];
    expect(notif.type).toBe('trip_assigned');
    expect(notif.userId).toBe(DRIVER_A);
    expect(notif.resource).toBe('trip_leg');
    expect(notif.resourceId).toBe('leg-1');
    const audit = mockQ.mock.calls.find(([sql]) => String(sql).includes('INSERT INTO audit_logs'));
    expect(audit[1]).toContain('assignment.approved');
  });

  it('re-runs conflicts at approval and refuses with 409', async () => {
    setupAssignmentMocks({
      approvalRequired: true,
      busConflictLegs: [{
        leg_id: 'leg-other', leg_code: 'TR-2-L1', leg_date: '2027-01-15',
        departure_time: '11:00', arrival_time: '13:00', origin: 'Jeddah', destination: 'Taif',
        trip_number: 'TR-2026-0002', plate_number: 'ABC 123',
      }],
    });

    await expect(approveAssignment(TID, 'as-1', APPROVER)).rejects.toMatchObject({
      statusCode: 409,
      message: expect.stringContaining('already assigned'),
    });
    const approveUpdate = mockQ.mock.calls.find(([sql]) =>
      String(sql).includes('UPDATE trip_leg_assignments') && String(sql).includes("approval_status = 'approved'"),
    );
    expect(approveUpdate).toBeUndefined();
    expect(createNotification).not.toHaveBeenCalled();
  });

  it('refuses to approve an assignment that is no longer proposed', async () => {
    setupAssignmentMocks({ proposedRows: [pendingRow({ approval_status: 'approved' })] });
    await expect(approveAssignment(TID, 'as-1', APPROVER)).rejects.toMatchObject({ statusCode: 409 });
  });

  it('rejects a proposal only with a non-blank reason', async () => {
    setupAssignmentMocks({ approvalRequired: true });
    await expect(rejectAssignment(TID, 'as-1', APPROVER, '   ')).rejects.toMatchObject({ statusCode: 422 });

    const leg = await rejectAssignment(TID, 'as-1', APPROVER, 'Bus already booked elsewhere');
    expect(leg.id).toBe('leg-1');
    const update = mockQ.mock.calls.find(([sql]) => String(sql).includes("approval_status = 'rejected'"));
    expect(update).toBeTruthy();
    expect(update[1]).toContain('Bus already booked elsewhere');
    expect(update[1]).toContain(APPROVER.userId);
    const audit = mockQ.mock.calls.find(([sql]) => String(sql).includes('INSERT INTO audit_logs'));
    expect(audit[1]).toContain('assignment.rejected');
  });

  it('withdraws a proposal by the proposer', async () => {
    setupAssignmentMocks({ approvalRequired: true });
    const leg = await withdrawAssignment(TID, 'as-1', ACTOR);
    expect(leg.id).toBe('leg-1');
    const update = mockQ.mock.calls.find(([sql]) => String(sql).includes("approval_status = 'withdrawn'"));
    expect(update).toBeTruthy();
    expect(update[1]).toEqual(['as-1', TID]);
    const audit = mockQ.mock.calls.find(([sql]) => String(sql).includes('INSERT INTO audit_logs'));
    expect(audit[1]).toContain('assignment.withdrawn');
  });
});

describe('Review fix 12 — approveAssignment re-validates the second driver', () => {
  const DRIVER_B = 'user-driver-b';

  function setupSecondDriverApproval(opts: {
    secondDriverId?: string;
    secondUser?: any;
    leaves?: any[];
    conflicts?: any[];
    duplicates?: any[];
  } = {}) {
    jest.resetAllMocks();
    (createNotification as jest.Mock).mockResolvedValue(true);
    const row = pendingRow({
      second_driver_id: opts.secondDriverId !== undefined ? opts.secondDriverId : DRIVER_B,
      second_driver_name: 'Driver B',
    });
    const secondUser = opts.secondUser === undefined
      ? { ...activeDriver(DRIVER_B), name: 'Driver B', has_driver_role: true }
      : opts.secondUser;

    mockQ1.mockImplementation((sql: string, params?: any[]) => {
      const s = String(sql);
      if (s.includes('FROM trip_leg_assignments a') && s.includes('WHERE a.id = $1 AND a.tenant_id = $2')) {
        return Promise.resolve(row);
      }
      if (s.includes('FROM buses WHERE id = $1 AND tenant_id = $2')) return Promise.resolve(busRow());
      if (s.includes('FROM users u') && s.includes('LEFT JOIN drivers d')) {
        if (s.includes('has_driver_role')) return Promise.resolve(secondUser);
        return Promise.resolve(activeDriver(params?.[0] || DRIVER_A, {
          name: params?.[0] === DRIVER_B ? 'Driver B' : 'Driver A',
        }));
      }
      if (s.includes('SELECT tl.*')) return Promise.resolve(legRow({ assignment_json: [] }));
      if (s.includes('UPDATE trips t')) return Promise.resolve({ ops_status: 'confirmed' });
      return Promise.resolve(null);
    });

    mockQ.mockImplementation((sql: string, params?: any[]) => {
      const s = String(sql);
      if (s.includes('FROM trip_leg_assignments a') && s.includes('WHERE a.id = $1 AND a.tenant_id = $2')) return Promise.resolve([]);
      if (s.includes('FROM driver_leaves')) {
        return Promise.resolve(
          (opts.leaves || [])
            .filter((l) => l.driverFor === params?.[2])
            .map(({ driverFor, ...rest }) => rest),
        );
      }
      if (s.includes('FROM trip_leg_assignments a') && s.includes('a.driver_id = $2')) {
        return Promise.resolve(
          (opts.conflicts || [])
            .filter((c) => c.driverFor === params?.[1])
            .map(({ driverFor, ...rest }) => rest),
        );
      }
      if (s.includes('FROM trip_leg_assignments a') && s.includes('a.driver_id = $3')) {
        return Promise.resolve(
          (opts.duplicates || [])
            .filter((d) => d.driverFor === params?.[2])
            .map(({ driverFor, ...rest }) => rest),
        );
      }
      if (s.includes('UPDATE trip_leg_assignments') && s.includes("approval_status = 'approved'")) {
        return Promise.resolve([{ id: 'as-1' }]);
      }
      if (s.includes('UPDATE trips t')) return Promise.resolve({ ops_status: 'confirmed' });
      return Promise.resolve([]);
    });
    mockTx.mockImplementation(async (fn: any) => fn({
      query: jest.fn(async () => ({ rows: [] })),
      queryOne: jest.fn(async () => null),
    }));
  }

  it('rejects approval with 409 when the second driver is on leave', async () => {
    setupSecondDriverApproval({
      leaves: [{
        driverFor: DRIVER_B, driver_id: 'drv-b', leave_type: 'annual',
        start_date: '2027-01-14', end_date: '2027-01-16',
      }],
    });
    await expect(approveAssignment(TID, 'as-1', APPROVER)).rejects.toMatchObject({
      statusCode: 409,
      message: expect.stringContaining('Second driver Driver B is on leave'),
    });
    expect(mockQ.mock.calls.some(([sql]) => String(sql).includes("approval_status = 'approved'"))).toBe(false);
    expect(createNotification).not.toHaveBeenCalled();
  });

  it('rejects approval with 409 when the second driver is double-booked on an overlapping leg', async () => {
    setupSecondDriverApproval({
      conflicts: [{
        driverFor: DRIVER_B, leg_id: 'leg-other', leg_code: 'TR-9-L1', leg_date: '2027-01-15',
        departure_time: '11:00', arrival_time: '13:00', origin: 'Makkah', destination: 'Jeddah',
        trip_number: 'TR-9',
      }],
    });
    await expect(approveAssignment(TID, 'as-1', APPROVER)).rejects.toMatchObject({
      statusCode: 409,
      message: expect.stringContaining('Second driver Driver B is already assigned to TR-9 TR-9-L1'),
    });
    expect(createNotification).not.toHaveBeenCalled();
  });

  it('rejects approval with 409 when the second driver licence is expired', async () => {
    setupSecondDriverApproval({
      secondUser: { ...activeDriver(DRIVER_B), name: 'Driver B', license_expiry: '2020-01-01', has_driver_role: true },
    });
    await expect(approveAssignment(TID, 'as-1', APPROVER)).rejects.toMatchObject({
      statusCode: 409,
      message: expect.stringContaining('Second driver Driver B cannot be assigned — License expired'),
    });
    expect(createNotification).not.toHaveBeenCalled();
  });

  it('rejects approval when the second driver is not an active driver user', async () => {
    setupSecondDriverApproval({
      secondUser: { ...activeDriver(DRIVER_B), name: 'Driver B', has_driver_role: false },
    });
    await expect(approveAssignment(TID, 'as-1', APPROVER)).rejects.toMatchObject({
      statusCode: 409,
      message: expect.stringContaining('Second driver Driver B is not an active driver'),
    });
  });

  it('rejects approval when the second driver is the same person as the primary driver', async () => {
    setupSecondDriverApproval({
      secondDriverId: DRIVER_A,
      secondUser: { ...activeDriver(DRIVER_A), name: 'Driver A', has_driver_role: true },
    });
    await expect(approveAssignment(TID, 'as-1', APPROVER)).rejects.toMatchObject({
      statusCode: 409,
      message: expect.stringContaining('Second driver must be different from the primary driver'),
    });
  });

  it('approves cleanly when the second driver passes every check and notifies both drivers', async () => {
    setupSecondDriverApproval();
    const leg = await approveAssignment(TID, 'as-1', APPROVER);
    expect(leg.id).toBe('leg-1');
    expect(mockQ.mock.calls.some(([sql]) => String(sql).includes("approval_status = 'approved'"))).toBe(true);
    const notified = (createNotification as jest.Mock).mock.calls.map(([arg]: any[]) => arg.userId).sort();
    expect(notified).toEqual([DRIVER_A, DRIVER_B].sort());
  });
});
