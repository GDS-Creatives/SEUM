/**
 * D23 Phase 2B — leg/assignment hooks that trigger versioned documents and
 * automatic messages.
 *
 * Covers approveAssignment (approved vs replaced, failure swallowed),
 * direct assignment paths (assignLegSlots / addLegAssignment / bulk) with
 * approval on/off, updateLeg / updateLegFlight time changes, updateLegStatus
 * cancellation, updateLegAssignment changes vs notes-only, and
 * acceptLegChangeRequest.
 */

import { query, queryOne, transaction } from '../db';

const mockQ = query as jest.Mock;
const mockQ1 = queryOne as jest.Mock;
const mockTx = transaction as jest.Mock;

jest.mock('../db', () => ({
  query: jest.fn(),
  queryOne: jest.fn(),
  transaction: jest.fn(),
}));
jest.mock('../utils/logger', () => ({
  logger: { info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() },
}));
jest.mock('../services/notificationService', () => ({
  createNotification: jest.fn(async () => true),
  emailChannelEnabled: jest.fn(async () => false),
}));
jest.mock('../services/legMessageService', () => ({ notifyLegEvent: jest.fn() }));
jest.mock('../services/driverTurnService', () => ({
  autoRecordTurnSkips: jest.fn(async () => undefined),
}));
jest.mock('../services/locationTravelTimeService', () => ({
  lookupTravelTime: jest.fn(async () => null),
  estimateTravelMinutes: jest.fn(async () => null),
  getTravelTimesBatch: jest.fn(async () => []),
}));
jest.mock('../middleware/audit', () => ({ createAuditLog: jest.fn(async () => undefined) }));
jest.mock('../services/companySettingsService', () => {
  const actual = jest.requireActual('../services/companySettingsService');
  return { ...actual, getTripSettings: jest.fn(), resolveExitBuffer: jest.fn(() => 60) };
});

const { createNotification } = require('../services/notificationService');
const { getTripSettings, resolveExitBuffer } = require('../services/companySettingsService');
const { createAuditLog } = require('../middleware/audit');
const { logger } = require('../utils/logger');
const { notifyLegEvent } = require('../services/legMessageService');

const {
  approveAssignment,
  assignLegSlots,
  addLegAssignment,
  assignTripLegsBulk,
  updateLeg,
  updateLegFlight,
  updateLegStatus,
  updateLegAssignment,
  removeLegAssignment,
} = require('../services/tripLegService');
const { acceptLegChangeRequest } = require('../services/legChangeRequestService');

const TID = 'tenant-1';
const DRIVER_A = 'user-driver-a';
const DRIVER_B = 'user-driver-b';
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
  pickup_point: null,
  pickup_map_link: null,
  flight_terminal: null,
  flight_number: null,
  flight_airline: null,
  landing_time: null,
  luggage: null,
  special_requests: null,
  stops: [],
  vehicle_requirements: null,
  edited_manually: false,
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

const activeDriver = (id: string, over: Record<string, any> = {}) => ({
  id,
  name: id === DRIVER_A ? 'Driver A' : 'Driver B',
  is_active: true,
  driver_id: `drv-${id}`,
  driver_status: 'active',
  license_expiry: '2030-01-01',
  medical_fitness_expiry: '2030-01-01',
  has_driver_role: true,
  ...over,
});

const busRow = (id = 'bus-1', plate = 'ABC 123') => ({
  id,
  plate_number: plate,
  capacity_seated: 45,
  vehicle_type: 'Bus',
  status: 'active',
  readiness_status: 'available',
  has_expired_docs: false,
  in_maintenance: false,
});

const priorOwnAssignment = (over: Record<string, any> = {}) => ({
  id: 'as-old',
  tripLegId: 'leg-1',
  busId: 'bus-1',
  plateNumber: 'ABC 123',
  vehicleType: 'Bus',
  capacitySeated: 45,
  driverId: DRIVER_A,
  driverName: 'Driver A',
  secondDriverId: null,
  secondDriverName: null,
  approvalStatus: 'approved',
  isPartner: false,
  ...over,
});

const pendingRow = (over: Record<string, any> = {}) => ({
  id: 'as-1',
  trip_leg_id: 'leg-1',
  bus_id: 'bus-1',
  driver_id: DRIVER_A,
  second_driver_id: null,
  approval_status: 'proposed',
  change_reason: null,
  proposed_at: '2027-01-10T09:00:00.000Z',
  notes: null,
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
  second_driver_name: null,
  ...over,
});

let state: any;

function setup(overrides: Record<string, any> = {}) {
  jest.resetAllMocks();
  state = {
    approvalRequired: false,
    legAssignments: [],
    legOverrides: {},
    existingAssignment: {
      id: 'as-1',
      tenant_id: TID,
      trip_leg_id: 'leg-1',
      bus_id: 'bus-1',
      driver_id: DRIVER_A,
      second_driver_id: null,
      notes: null,
      approval_status: 'approved',
      change_reason: null,
    },
    approvalRow: pendingRow(),
    historyReplaced: false,
    bulkLegs: [],
    notifyReject: false,
    removalRow: {
      id: 'as-1',
      bus_id: 'bus-1',
      driver_id: DRIVER_A,
      second_driver_id: null,
      partner_company_id: null,
      partner_vehicle_id: null,
      partner_driver_id: null,
      notes: null,
      approval_status: 'approved',
      trip_id: 'trip-1',
      leg_no: 1,
      leg_code: 'TR-1-L1',
      leg_date: '2027-01-15',
      departure_time: '10:00',
      origin: 'Jeddah',
      destination: 'Makkah',
      leg_status: 'scheduled',
      trip_closing_status: 'open',
      plate_number: 'ABC 123',
      driver_name: 'Driver A',
      second_driver_name: null,
      partner_driver_name: null,
    },
    ...overrides,
  };

  (createNotification as jest.Mock).mockResolvedValue(true);
  (createAuditLog as jest.Mock).mockResolvedValue(undefined);
  (getTripSettings as jest.Mock).mockResolvedValue({
    assignmentApprovalRequired: state.approvalRequired,
    cancelledLegTurnPolicy: 'return_turn',
    dualDriverAllowancePolicy: 'split',
    timezone: 'Asia/Riyadh',
    maxDrivingHoursPerDay: 10,
    minRestHours: 8,
    breakWarningHours: 4.5,
    drivingRestOverridePolicy: 'allow_with_reason',
    exitBufferMin: { JED: 60, MED: 60, default: 30 },
    departureBufferMin: { international: 180, domestic: 90 },
    legStartWindowMin: 180,
    ...(overrides.settings || {}),
  });
  (resolveExitBuffer as jest.Mock).mockReturnValue(60);
  (notifyLegEvent as jest.Mock).mockImplementation(async () => {
    if (state.notifyReject) throw new Error('messaging down');
    return {
      eventKey: 'evt',
      documents: { workOrderVersion: 1, confirmationVersion: 1 },
      sent: [],
      skipped: 0,
      failed: 0,
    };
  });

  mockQ1.mockImplementation((sql: string, params?: any[]) => {
    const s = String(sql);
    // approveAssignment pending row
    if (s.includes('FROM trip_leg_assignments a') && s.includes('WHERE a.id = $1 AND a.tenant_id = $2')) {
      return Promise.resolve(state.approvalRow);
    }
    // approveAssignment replacement history lookup
    if (s.includes('FROM trip_leg_assignment_history') && s.includes("action = 'replaced'")) {
      return Promise.resolve(state.historyReplaced ? { found: 1 } : null);
    }
    // updateLegAssignment existing row
    if (s.includes('FROM trip_leg_assignments WHERE id = $1')) {
      return Promise.resolve(state.existingAssignment);
    }
    // removeLegAssignment row
    if (s.includes('FROM trip_leg_assignments a') && s.includes('JOIN trip_legs l')) {
      return Promise.resolve(state.removalRow);
    }
    // addLegAssignment bus lookup
    if (s.includes('FROM buses WHERE id = $1 AND tenant_id = $2')) {
      return Promise.resolve(busRow());
    }
    // updateLegAssignment duplicate bus lookup
    if (s.includes('FROM trip_leg_assignments') && s.includes('bus_id = $2') && s.includes('COALESCE(approval_status')) {
      return Promise.resolve(null);
    }
    // assignTripLegsBulk driver / second driver lookup
    if (s.includes('SELECT u.id, u.name FROM users u')) {
      const id = params?.[0] || DRIVER_A;
      return Promise.resolve({ ...activeDriver(id), has_driver_role: true });
    }
    if (s.includes('FROM users u') && s.includes('LEFT JOIN drivers d')) {
      const id = params?.[0] || DRIVER_A;
      return Promise.resolve(activeDriver(id));
    }
    if (s.includes('SELECT id, plate_number, vehicle_type FROM buses')) return Promise.resolve(busRow());
    if (s.includes('SELECT tl.*')) {
      state.legSelectCount = (state.legSelectCount || 0) + 1;
      const assignmentJson = state.legSelectCount > 1 && state.legAfterAssignments
        ? state.legAfterAssignments
        : state.legAssignments;
      return Promise.resolve(legRow({ assignment_json: assignmentJson, ...state.legOverrides }));
    }
    if (s.includes('UPDATE trips t')) return Promise.resolve({ ops_status: 'confirmed' });
    return Promise.resolve(null);
  });

  mockQ.mockImplementation((sql: string, params?: any[]) => {
    const s = String(sql);
    if (s.includes('FROM trip_leg_assignment_history')) return Promise.resolve([]);
    if (s.includes('FROM buses WHERE id = ANY')) {
      const requested = params?.[0] || [];
      return Promise.resolve(
        [busRow('bus-1', 'ABC 123'), busRow('bus-2', 'XYZ 789')].filter((b) => requested.includes(b.id)),
      );
    }
    if (s.includes('FROM users u') && s.includes('ANY($1::uuid[])')) {
      return Promise.resolve((params?.[0] || []).map((id: string) => activeDriver(id)));
    }
    if (s.includes('FROM driver_leaves')) return Promise.resolve([]);
    if (s.includes('FROM trip_leg_assignments a') && s.includes('WHERE a.trip_leg_id = $1')) return Promise.resolve([]);
    if (s.includes('FROM trip_leg_assignments a') && s.includes('a.driver_id = ANY')) return Promise.resolve([]);
    if (s.includes('FROM trip_leg_assignments a') && s.includes('a.bus_id = ANY')) return Promise.resolve([]);
    if (s.includes('WHERE (a.driver_id = $1 OR a.second_driver_id = $1)')) return Promise.resolve([]);
    if (s.includes('FROM trip_leg_assignments a') && s.includes('a.bus_id = $1')) return Promise.resolve([]);
    if (s.includes('FROM trips t') && s.includes('LEFT JOIN routes r')) return Promise.resolve([]);
    if (s.includes('location_travel_times')) return Promise.resolve([]);
    if (s.includes('FROM locations')) return Promise.resolve([]);
    if (s.includes('UPDATE trip_leg_assignments') && s.includes("approval_status = 'approved'")) {
      return Promise.resolve([{ id: 'as-1' }]);
    }
    if (s.includes('WHERE tl.id = ANY($1)')) return Promise.resolve(state.bulkLegs);
    if (s.includes('COUNT(*)::int AS total')) {
      return Promise.resolve({ total: 1, completed: 0, cancelled: 0, active: 0 });
    }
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

function notifyCalls() {
  return (notifyLegEvent as jest.Mock).mock.calls;
}

function withTimeout(promise: Promise<any>, ms = 500): Promise<any> {
  return Promise.race([
    promise,
    new Promise<any>((_, reject) => setTimeout(() => reject(new Error('operation hung on messaging')), ms)),
  ]);
}

beforeEach(() => {
  setup();
});

// ─── approveAssignment ───

describe('D23 hook — approveAssignment', () => {
  function routeApproval() {
    mockQ1.mockImplementation((sql: string, params?: any[]) => {
      const s = String(sql);
      if (s.includes('FROM trip_leg_assignments a') && s.includes('WHERE a.id = $1 AND a.tenant_id = $2')) {
        return Promise.resolve(state.approvalRow);
      }
      if (s.includes('FROM trip_leg_assignment_history') && s.includes("action = 'replaced'")) {
        return Promise.resolve(state.historyReplaced ? { found: 1 } : null);
      }
      if (s.includes('FROM buses WHERE id = $1 AND tenant_id = $2')) return Promise.resolve(busRow());
      if (s.includes('FROM users u') && s.includes('LEFT JOIN drivers d')) {
        return Promise.resolve(activeDriver(params?.[0] || DRIVER_A));
      }
      if (s.includes('SELECT tl.*')) return Promise.resolve(legRow());
      if (s.includes('UPDATE trips t')) return Promise.resolve({ ops_status: 'confirmed' });
      return Promise.resolve(null);
    });
    mockQ.mockImplementation((sql: string) => {
      const s = String(sql);
      if (s.includes('UPDATE trip_leg_assignments') && s.includes("approval_status = 'approved'")) {
        return Promise.resolve([{ id: 'as-1' }]);
      }
      return Promise.resolve([]);
    });
  }

  it('sends assignment_approved for a first-time approved assignment', async () => {
    routeApproval();
    const leg = await approveAssignment(TID, 'as-1', APPROVER);

    expect(leg.id).toBe('leg-1');
    expect(notifyCalls()).toHaveLength(1);
    expect(notifyCalls()[0]).toEqual([
      TID,
      { legId: 'leg-1', eventType: 'assignment_approved', actorId: 'manager-1' },
    ]);
  });

  it('sends assignment_changed when the proposal carries a change_reason', async () => {
    state.approvalRow = pendingRow({ change_reason: 'Replacing Driver A' });
    routeApproval();

    await approveAssignment(TID, 'as-1', APPROVER);

    expect(notifyCalls()).toHaveLength(1);
    expect(notifyCalls()[0][1]).toEqual({
      legId: 'leg-1',
      eventType: 'assignment_changed',
      actorId: 'manager-1',
    });
  });

  it('sends assignment_changed when the leg history has a replaced entry for this proposal', async () => {
    state.approvalRow = pendingRow({ change_reason: null, proposed_at: '2027-01-10T09:00:00.000Z' });
    state.historyReplaced = true;
    routeApproval();

    await approveAssignment(TID, 'as-1', APPROVER);

    expect(notifyCalls()).toHaveLength(1);
    expect(notifyCalls()[0][1]).toEqual({
      legId: 'leg-1',
      eventType: 'assignment_changed',
      actorId: 'manager-1',
    });
    const historyLookup = mockQ1.mock.calls.find(([sql]) =>
      String(sql).includes('FROM trip_leg_assignment_history'),
    );
    expect(historyLookup).toBeTruthy();
    expect(String(historyLookup![0])).toContain("action = 'replaced'");
    expect(historyLookup![1]).toEqual([TID, 'leg-1', 'as-1', '2027-01-10T09:00:00.000Z']);
  });

  it('still approves and notifies the driver when notifyLegEvent throws', async () => {
    state.notifyReject = true;
    routeApproval();

    const leg = await approveAssignment(TID, 'as-1', APPROVER);

    expect(leg.id).toBe('leg-1');
    expect(notifyCalls()).toHaveLength(1);
    expect(createNotification).toHaveBeenCalled();
    expect(logger.warn).toHaveBeenCalledWith(
      expect.objectContaining({ legId: 'leg-1', eventType: 'assignment_approved' }),
      'Failed to send leg document message',
    );
  });

  it('B37 resolves promptly while notifyLegEvent is still pending and still calls it', async () => {
    routeApproval();
    (notifyLegEvent as jest.Mock).mockImplementationOnce(() => new Promise(() => {}));

    const leg = await withTimeout(approveAssignment(TID, 'as-1', APPROVER));

    expect(leg.id).toBe('leg-1');
    expect(notifyLegEvent).toHaveBeenCalledTimes(1);
  });
});

// ─── direct assignment when approval is off / on ───

describe('D23 hook — direct assignment (assignLegSlots / addLegAssignment)', () => {
  it('assignLegSlots with approval off sends assignment_approved for a new assignment', async () => {
    setup({
      approvalRequired: false,
      legAssignments: [],
      legAfterAssignments: [priorOwnAssignment({ id: 'as-new', driverId: DRIVER_A })],
    });

    await assignLegSlots(
      TID,
      'leg-1',
      { slots: [{ slotIndex: 0, busId: 'bus-1', driverId: DRIVER_A }] } as any,
      ACTOR,
    );

    expect(notifyCalls()).toHaveLength(1);
    expect(notifyCalls()[0]).toEqual([
      TID,
      { legId: 'leg-1', eventType: 'assignment_approved', actorId: 'dispatcher-1' },
    ]);
  });

  it('assignLegSlots with approval off sends assignment_changed when a bus/driver is replaced', async () => {
    setup({
      approvalRequired: false,
      legAssignments: [priorOwnAssignment({ driverId: DRIVER_A })],
    });

    await assignLegSlots(
      TID,
      'leg-1',
      {
        slots: [{ slotIndex: 0, busId: 'bus-1', driverId: DRIVER_B }],
        changeReason: 'Driver swap',
      } as any,
      ACTOR,
    );

    expect(notifyCalls()).toHaveLength(1);
    expect(notifyCalls()[0]).toEqual([
      TID,
      { legId: 'leg-1', eventType: 'assignment_changed', actorId: 'dispatcher-1' },
    ]);
  });

  it('assignLegSlots with approval off and unchanged bus/driver sends nothing', async () => {
    setup({
      approvalRequired: false,
      legAssignments: [priorOwnAssignment({ driverId: DRIVER_A })],
    });

    await assignLegSlots(
      TID,
      'leg-1',
      { slots: [{ slotIndex: 0, busId: 'bus-1', driverId: DRIVER_A }] } as any,
      ACTOR,
    );

    expect(notifyLegEvent).not.toHaveBeenCalled();
  });

  it('assignLegSlots with approval required (proposed rows) sends nothing', async () => {
    setup({ approvalRequired: true, legAssignments: [] });

    await assignLegSlots(
      TID,
      'leg-1',
      { slots: [{ slotIndex: 0, busId: 'bus-1', driverId: DRIVER_A }] } as any,
      ACTOR,
    );

    expect(notifyLegEvent).not.toHaveBeenCalled();
  });

  it('B37 resolves promptly while notifyLegEvent is still pending and still calls it', async () => {
    setup({
      approvalRequired: false,
      legAssignments: [],
      legAfterAssignments: [priorOwnAssignment({ id: 'as-new', driverId: DRIVER_A })],
    });
    (notifyLegEvent as jest.Mock).mockImplementationOnce(() => new Promise(() => {}));

    const result = await withTimeout(assignLegSlots(
      TID,
      'leg-1',
      { slots: [{ slotIndex: 0, busId: 'bus-1', driverId: DRIVER_A }] } as any,
      ACTOR,
    ));

    expect(result.slots).toBe(1);
    expect(notifyLegEvent).toHaveBeenCalledTimes(1);
  });

  it('B37 swallows a rejected notifyLegEvent without leaking an unhandled rejection', async () => {
    setup({
      approvalRequired: false,
      legAssignments: [],
      legAfterAssignments: [priorOwnAssignment({ id: 'as-new', driverId: DRIVER_A })],
      notifyReject: true,
    });
    const onUnhandled = jest.fn();
    process.on('unhandledRejection', onUnhandled);
    try {
      const result = await withTimeout(assignLegSlots(
        TID,
        'leg-1',
        { slots: [{ slotIndex: 0, busId: 'bus-1', driverId: DRIVER_A }] } as any,
        ACTOR,
      ));
      expect(result.slots).toBe(1);
      await new Promise((resolve) => setImmediate(resolve));
      expect(notifyLegEvent).toHaveBeenCalledTimes(1);
      expect(logger.warn).toHaveBeenCalledWith(
        expect.objectContaining({ legId: 'leg-1', eventType: 'assignment_approved' }),
        'Failed to send leg document message',
      );
      expect(onUnhandled).not.toHaveBeenCalled();
    } finally {
      process.off('unhandledRejection', onUnhandled);
    }
  });

  it('addLegAssignment with approval off sends assignment_approved for a new assignment', async () => {
    setup({ approvalRequired: false, legAssignments: [] });

    await addLegAssignment(
      TID,
      'leg-1',
      { busId: 'bus-1', driverId: DRIVER_A } as any,
      ACTOR,
    );

    expect(notifyCalls()).toHaveLength(1);
    expect(notifyCalls()[0]).toEqual([
      TID,
      { legId: 'leg-1', eventType: 'assignment_approved', actorId: 'dispatcher-1' },
    ]);
  });

  it('addLegAssignment with approval required sends nothing', async () => {
    setup({ approvalRequired: true, legAssignments: [] });

    await addLegAssignment(
      TID,
      'leg-1',
      { busId: 'bus-1', driverId: DRIVER_A } as any,
      ACTOR,
    );

    expect(notifyLegEvent).not.toHaveBeenCalled();
  });

  it('addLegAssignment on a leg that already has an active assignment sends assignment_changed', async () => {
    setup({
      approvalRequired: false,
      legAssignments: [priorOwnAssignment({ driverId: DRIVER_A })],
      legOverrides: { trip_vehicles_required: 2, trip_vehicle_count: 2, required_vehicle_count: 2 },
    });

    await addLegAssignment(
      TID,
      'leg-1',
      { busId: 'bus-2', driverId: DRIVER_B, changeReason: 'Second vehicle' } as any,
      ACTOR,
    );

    expect(notifyCalls()).toHaveLength(1);
    expect(notifyCalls()[0][1]).toEqual({
      legId: 'leg-1',
      eventType: 'assignment_changed',
      actorId: 'dispatcher-1',
    });
  });
});

// ─── assignTripLegsBulk ───

describe('D23 hook — assignTripLegsBulk', () => {
  const bulkLeg = (id: string, existingAssignments: any[]) => ({
    id,
    leg_code: `${id}-L1`,
    leg_date: '2027-01-15',
    departure_time: '10:00',
    arrival_time: '12:00',
    origin: 'Jeddah',
    destination: 'Makkah',
    origin_location_id: null,
    destination_location_id: null,
    status: 'scheduled',
    pax_planned: 30,
    required_vehicle_count: 1,
    vehicle_requirements: [],
    trip_closing_status: 'open',
    existing_assignments: existingAssignments,
    trip_id: 'trip-1',
    passenger_count: 30,
    group_leader: 'Ali Hassan',
  });

  function routeBulk() {
    mockQ1.mockImplementation((sql: string, params?: any[]) => {
      const s = String(sql);
      if (s.includes('SELECT u.id, u.name FROM users u')) {
        return Promise.resolve({ ...activeDriver(params?.[0] || DRIVER_A), has_driver_role: true });
      }
      if (s.includes('SELECT id, plate_number, capacity_seated, vehicle_type FROM buses')) {
        return Promise.resolve(busRow());
      }
      if (s.includes('SELECT tl.*')) {
        return Promise.resolve(legRow({ assignment_json: state.legAssignments, ...state.legOverrides }));
      }
      if (s.includes('UPDATE trips t')) return Promise.resolve({ ops_status: 'confirmed' });
      return Promise.resolve(null);
    });
    mockQ.mockImplementation((sql: string) => {
      const s = String(sql);
      if (s.includes('WHERE tl.id = ANY($1)')) return Promise.resolve(state.bulkLegs);
      return Promise.resolve([]);
    });
  }

  it('notifies each approved assigned leg and classifies new vs replaced', async () => {
    setup({
      approvalRequired: false,
      bulkLegs: [
        bulkLeg('leg-1', []),
        bulkLeg('leg-2', [{ busId: 'bus-old', driverId: 'driver-old', secondDriverId: null, approvalStatus: 'approved' }]),
      ],
    });
    routeBulk();

    const result = await assignTripLegsBulk(
      TID,
      'trip-1',
      {
        busId: 'bus-1',
        driverId: DRIVER_A,
        legIds: ['leg-1', 'leg-2'],
        changeReason: 'Bulk replacement',
      } as any,
      ACTOR,
    );

    expect(result.assigned).toBe(2);
    expect(notifyCalls()).toEqual([
      [TID, { legId: 'leg-1', eventType: 'assignment_approved', actorId: 'dispatcher-1' }],
      [TID, { legId: 'leg-2', eventType: 'assignment_changed', actorId: 'dispatcher-1' }],
    ]);
  });

  it('sends nothing for bulk proposals when approval is required', async () => {
    setup({
      approvalRequired: true,
      bulkLegs: [bulkLeg('leg-1', [])],
    });
    routeBulk();

    const result = await assignTripLegsBulk(
      TID,
      'trip-1',
      { busId: 'bus-1', driverId: DRIVER_A, legIds: ['leg-1'] } as any,
      ACTOR,
    );

    expect(result.assigned).toBe(1);
    expect(notifyLegEvent).not.toHaveBeenCalled();
  });
});

// ─── updateLeg ───

describe('D23 hook — updateLeg', () => {
  it('sends time_changed when a time-related field changes', async () => {
    setup();

    const leg = await updateLeg(TID, 'leg-1', { departureTime: '11:30' } as any, ACTOR);

    expect(leg.id).toBe('leg-1');
    expect(notifyCalls()).toHaveLength(1);
    expect(notifyCalls()[0]).toEqual([
      TID,
      { legId: 'leg-1', eventType: 'time_changed', actorId: 'dispatcher-1' },
    ]);
  });

  it('sends time_changed when pickup point / flight terminal / route changes', async () => {
    setup({ legOverrides: { pickup_point: 'Old point', flight_terminal: '1' } });

    await updateLeg(TID, 'leg-1', { pickupPoint: 'New point' } as any, ACTOR);
    expect(notifyCalls()).toHaveLength(1);
    expect(notifyCalls()[0][1]).toMatchObject({ eventType: 'time_changed' });

    (notifyLegEvent as jest.Mock).mockClear();
    await updateLeg(TID, 'leg-1', { flightTerminal: '2' } as any, ACTOR);
    expect(notifyCalls()).toHaveLength(1);
    expect(notifyCalls()[0][1]).toMatchObject({ eventType: 'time_changed' });

    (notifyLegEvent as jest.Mock).mockClear();
    await updateLeg(TID, 'leg-1', { destination: 'Madinah' } as any, ACTOR);
    expect(notifyCalls()).toHaveLength(1);
    expect(notifyCalls()[0][1]).toMatchObject({ eventType: 'time_changed' });
  });

  it('does not notify for notes-only or unchanged field updates', async () => {
    setup();

    await updateLeg(TID, 'leg-1', { notes: 'Call group leader' } as any, ACTOR);
    expect(notifyLegEvent).not.toHaveBeenCalled();

    // Same values as the leg row → not a change.
    await updateLeg(TID, 'leg-1', { departureTime: '10:00', origin: 'Jeddah' } as any, ACTOR);
    expect(notifyLegEvent).not.toHaveBeenCalled();
  });

  it('still returns the updated leg when notifyLegEvent throws', async () => {
    setup({ notifyReject: true });

    const leg = await updateLeg(TID, 'leg-1', { departureTime: '11:30' } as any, ACTOR);

    expect(leg.id).toBe('leg-1');
    expect(notifyLegEvent).toHaveBeenCalledTimes(1);
    expect(logger.warn).toHaveBeenCalledWith(
      expect.objectContaining({ legId: 'leg-1', eventType: 'time_changed' }),
      'Failed to send leg document message',
    );
  });

  it('B37 resolves promptly while notifyLegEvent is still pending and still calls it', async () => {
    setup();
    (notifyLegEvent as jest.Mock).mockImplementationOnce(() => new Promise(() => {}));

    const leg = await withTimeout(updateLeg(TID, 'leg-1', { departureTime: '11:30' } as any, ACTOR));

    expect(leg.id).toBe('leg-1');
    expect(notifyLegEvent).toHaveBeenCalledTimes(1);
  });

  it('sends time_changed when luggage, special requests, stops, pax or vehicle requirements change', async () => {
    const baseOverrides = {
      luggage: '1 bag',
      special_requests: 'none',
      stops: [{ name: 'A' }],
      vehicle_requirements: [{ vehicleType: 'Bus', count: 1 }],
      vehicle_type: 'Bus',
      required_vehicle_count: 1,
      pax_planned: 30,
    };
    const patches: Array<Record<string, any>> = [
      { luggage: '2 bags' },
      { specialRequests: 'wheelchair' },
      { stops: [{ name: 'B' }] },
      { vehicleRequirements: [{ vehicleType: 'Hiace', count: 1 }] },
      { paxPlanned: 45 },
    ];
    for (const patch of patches) {
      setup({ legOverrides: baseOverrides });
      const leg = await updateLeg(TID, 'leg-1', patch as any, ACTOR);
      expect(leg.id).toBe('leg-1');
      expect(notifyCalls()).toHaveLength(1);
      expect(notifyCalls()[0]).toEqual([
        TID,
        { legId: 'leg-1', eventType: 'time_changed', actorId: 'dispatcher-1' },
      ]);
    }
  });

  it('does not notify when work-order fields are unchanged or only notes change', async () => {
    setup({
      legOverrides: {
        luggage: '1 bag',
        special_requests: 'none',
        stops: [{ name: 'A' }],
        vehicle_requirements: [{ vehicleType: 'Bus', count: 1 }],
        pax_planned: 30,
      },
    });
    await updateLeg(TID, 'leg-1', {
      luggage: '1 bag',
      specialRequests: 'none',
      stops: [{ name: 'A' }],
      vehicleRequirements: [{ vehicleType: 'Bus', count: 1 }],
      paxPlanned: 30,
      notes: 'Call group leader',
    } as any, ACTOR);
    expect(notifyLegEvent).not.toHaveBeenCalled();
  });
});

// ─── removeLegAssignment (Review fix 10) ───

describe('Review fix 10 — removeLegAssignment reason, history and messaging', () => {
  function historyInserts() {
    return mockQ.mock.calls
      .filter(([sql]) => String(sql).includes('INSERT INTO trip_leg_assignment_history'))
      .map(([, params]) => ({
        action: params[4], busId: params[5], driverId: params[6],
        reason: params[10], actorId: params[11],
        snapshot: params[12] ? JSON.parse(params[12]) : null,
      }));
  }

  it('requires a reason to remove an approved assignment and records nothing without one', async () => {
    setup();
    await expect(removeLegAssignment(TID, 'leg-1', 'as-1', ACTOR)).rejects.toMatchObject({
      statusCode: 422,
      errors: [{ field: 'changeReason', message: 'A reason is required to remove an assignment' }],
    });
    expect(mockQ.mock.calls.some(([sql]) => String(sql).includes('DELETE FROM trip_leg_assignments'))).toBe(false);
    expect(historyInserts()).toHaveLength(0);
    expect(notifyLegEvent).not.toHaveBeenCalled();
  });

  it('removes an approved assignment with a reason, writes removed history and sends assignment_changed', async () => {
    setup();
    const leg = await removeLegAssignment(TID, 'leg-1', 'as-1', ACTOR, 'Driver sick');
    expect(leg.id).toBe('leg-1');
    const del = mockQ.mock.calls.find(([sql]) => String(sql).includes('DELETE FROM trip_leg_assignments'));
    expect(del).toBeTruthy();
    expect(del[1]).toEqual(['as-1', 'leg-1', TID]);

    const rows = historyInserts();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      action: 'removed', busId: 'bus-1', driverId: DRIVER_A,
      reason: 'Driver sick', actorId: 'dispatcher-1',
    });
    expect(rows[0].snapshot).toMatchObject({
      legCode: 'TR-1-L1',
      legDate: '2027-01-15',
      old: {
        busPlate: 'ABC 123', driverName: 'Driver A', approvalStatus: 'approved',
      },
      new: null,
    });

    expect(notifyCalls()).toHaveLength(1);
    expect(notifyCalls()[0]).toEqual([
      TID,
      { legId: 'leg-1', eventType: 'assignment_changed', actorId: 'dispatcher-1' },
    ]);
  });

  it('allows removing a proposed assignment without a reason and sends no message', async () => {
    setup();
    state.removalRow = { ...state.removalRow, approval_status: 'proposed' };
    const leg = await removeLegAssignment(TID, 'leg-1', 'as-1', ACTOR);
    expect(leg.id).toBe('leg-1');
    expect(mockQ.mock.calls.some(([sql]) => String(sql).includes('DELETE FROM trip_leg_assignments'))).toBe(true);
    const rows = historyInserts();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ action: 'removed', reason: null, actorId: 'dispatcher-1' });
    expect(rows[0].snapshot.old.approvalStatus).toBe('proposed');
    expect(notifyLegEvent).not.toHaveBeenCalled();
  });
});

// ─── assignLegSlots empty-slot clear (Review fix 10) ───

describe('Review fix 10 — assignLegSlots empty slots messaging', () => {
  it('sends assignment_changed when clearing approved own-fleet slots', async () => {
    setup({
      approvalRequired: false,
      legAssignments: [priorOwnAssignment({ approvalStatus: 'approved' })],
    });
    await assignLegSlots(
      TID,
      'leg-1',
      { slots: [], changeReason: 'Partner vehicle covers the leg', overrideReason: 'Partner covers the leg' } as any,
      ACTOR,
    );
    expect(notifyCalls()).toHaveLength(1);
    expect(notifyCalls()[0]).toEqual([
      TID,
      { legId: 'leg-1', eventType: 'assignment_changed', actorId: 'dispatcher-1' },
    ]);
  });

  it('does not notify when clearing only proposed own-fleet slots', async () => {
    setup({
      approvalRequired: false,
      legAssignments: [priorOwnAssignment({ approvalStatus: 'proposed' })],
    });
    await assignLegSlots(
      TID,
      'leg-1',
      { slots: [], changeReason: 'Withdrawing proposal', overrideReason: 'Withdrawing proposal' } as any,
      ACTOR,
    );
    expect(notifyLegEvent).not.toHaveBeenCalled();
  });
});

// ─── updateLegFlight ───

describe('D23 hook — updateLegFlight', () => {
  it('sends time_changed when the landing/pickup time moves', async () => {
    setup({
      legOverrides: {
        landing_time: '2027-01-15T07:00:00.000Z',
        leg_date: '2027-01-15',
        departure_time: '10:00',
        pickup_at: '2027-01-15T08:00:00.000Z',
      },
    });

    const leg = await updateLegFlight(TID, 'leg-1', { landingTime: '2027-01-15T10:30:00' } as any, ACTOR);

    expect(leg.id).toBe('leg-1');
    expect(notifyCalls()).toHaveLength(1);
    expect(notifyCalls()[0]).toEqual([
      TID,
      { legId: 'leg-1', eventType: 'time_changed', actorId: 'dispatcher-1' },
    ]);
  });

  it('does not notify when the flight details did not change', async () => {
    setup({ legOverrides: { flight_airline: 'Saudia' } });

    await updateLegFlight(TID, 'leg-1', { flightAirline: 'Saudia' } as any, ACTOR);

    expect(notifyLegEvent).not.toHaveBeenCalled();
  });
});

// ─── updateLegStatus ───

describe('D23 hook — updateLegStatus', () => {
  it('sends leg_cancelled after a cancellation commits', async () => {
    setup();

    const leg = await updateLegStatus(
      TID,
      'leg-1',
      { status: 'cancelled', cancelReason: 'Weather' } as any,
      ACTOR,
    );

    expect(leg.id).toBe('leg-1');
    expect(notifyCalls()).toHaveLength(1);
    expect(notifyCalls()[0]).toEqual([
      TID,
      { legId: 'leg-1', eventType: 'leg_cancelled', actorId: 'dispatcher-1' },
    ]);
  });

  it('does not send leg_cancelled for other status transitions', async () => {
    setup();

    await updateLegStatus(TID, 'leg-1', { status: 'delayed', delayReason: 'Traffic', estimatedAt: '2027-01-15T11:00' } as any, ACTOR);

    expect(notifyLegEvent).not.toHaveBeenCalled();
  });

  it('still cancels the leg when notifyLegEvent throws', async () => {
    setup({ notifyReject: true });

    const leg = await updateLegStatus(
      TID,
      'leg-1',
      { status: 'cancelled', cancelReason: 'Weather' } as any,
      ACTOR,
    );

    expect(leg.id).toBe('leg-1');
    expect(logger.warn).toHaveBeenCalledWith(
      expect.objectContaining({ legId: 'leg-1', eventType: 'leg_cancelled' }),
      'Failed to send leg document message',
    );
  });
});

// ─── updateLegAssignment ───

describe('D23 hook — updateLegAssignment', () => {
  it('sends assignment_changed when the driver is replaced', async () => {
    setup({ approvalRequired: false, legAssignments: [priorOwnAssignment({ driverId: DRIVER_A })] });

    await updateLegAssignment(
      TID,
      'leg-1',
      'as-1',
      { driverId: DRIVER_B, changeReason: 'Driver swap' } as any,
      ACTOR,
    );

    expect(notifyCalls()).toHaveLength(1);
    expect(notifyCalls()[0]).toEqual([
      TID,
      { legId: 'leg-1', eventType: 'assignment_changed', actorId: 'dispatcher-1' },
    ]);
  });

  it('sends assignment_changed when only the second driver changes', async () => {
    setup({ approvalRequired: false, legAssignments: [priorOwnAssignment({ driverId: DRIVER_A })] });

    await updateLegAssignment(
      TID,
      'leg-1',
      'as-1',
      { secondDriverId: DRIVER_B, changeReason: 'Add second driver' } as any,
      ACTOR,
    );

    expect(notifyCalls()).toHaveLength(1);
    expect(notifyCalls()[0][1]).toEqual({
      legId: 'leg-1',
      eventType: 'assignment_changed',
      actorId: 'dispatcher-1',
    });
  });

  it('does not notify for a notes-only update', async () => {
    setup({ approvalRequired: false, legAssignments: [priorOwnAssignment({ driverId: DRIVER_A })] });

    await updateLegAssignment(TID, 'leg-1', 'as-1', { notes: 'Call driver' } as any, ACTOR);

    expect(notifyLegEvent).not.toHaveBeenCalled();
  });

  it('does not notify when approval is required and the row becomes proposed', async () => {
    setup({ approvalRequired: true, legAssignments: [priorOwnAssignment({ driverId: DRIVER_A })] });

    await updateLegAssignment(
      TID,
      'leg-1',
      'as-1',
      { driverId: DRIVER_B, changeReason: 'Driver swap' } as any,
      ACTOR,
    );

    expect(notifyLegEvent).not.toHaveBeenCalled();
  });
});

// ─── acceptLegChangeRequest ───

describe('D23 hook — acceptLegChangeRequest', () => {
  const changeRow = (over: Record<string, any> = {}) => ({
    id: 'req-1',
    tenant_id: TID,
    trip_leg_id: 'leg-1',
    leg_code: 'TR-1-L1',
    trip_id: 'trip-1',
    trip_number: 'TR-2026-0001',
    status: 'pending',
    requested_by: 'agent-1',
    requested_by_type: 'agent',
    changes: {
      old: { departureTime: '10:00' },
      new: { departureTime: '11:30' },
      fields: ['departureTime'],
    },
    reason: 'Traffic plan',
    decision_note: null,
    decided_by: null,
    decided_at: null,
    created_at: '2027-01-10T09:00:00Z',
    ...over,
  });

  const legForChange = {
    id: 'leg-1',
    trip_id: 'trip-1',
    leg_code: 'TR-1-L1',
    leg_date: '2027-01-15',
    departure_time: '10:00:00',
    arrival_time: '12:00:00',
    pax_planned: 30,
    pickup_point: 'Hotel A',
    origin: 'Jeddah',
    destination: 'Makkah',
    status: 'scheduled',
    trip_number: 'TR-2026-0001',
    trip_closing_status: 'open',
    trip_status: 'confirmed',
  };

  function setupAcceptTx(leg: any = legForChange, request: any = changeRow()) {
    mockTx.mockImplementation(async (fn: any) => fn({
      query: jest.fn(async (sql: string) => {
        const s = String(sql);
        if (s.includes('SELECT * FROM trip_leg_change_requests')) return { rows: [request] };
        if (s.includes('FROM trip_legs tl') && s.includes('tl.pax_planned')) return { rows: [leg] };
        if (s.includes('UPDATE trip_leg_change_requests')) return { rows: [{ id: 'req-1' }] };
        return { rows: [] };
      }),
      queryOne: jest.fn(async () => null),
    }));
    mockQ1.mockImplementation((sql: string) => {
      const s = String(sql);
      if (s.includes('FROM trip_leg_change_requests r')) {
        return Promise.resolve(
          changeRow({ status: 'accepted', decided_by: APPROVER.userId, decision_note: 'Approved' }),
        );
      }
      return Promise.resolve(null);
    });
    mockQ.mockImplementation((sql: string) => {
      if (String(sql).includes('UPDATE trips t')) return Promise.resolve({ ops_status: 'confirmed' });
      return Promise.resolve([]);
    });
  }

  it('sends time_changed after accepting a change request', async () => {
    setup();
    setupAcceptTx();

    const accepted = await acceptLegChangeRequest(TID, 'req-1', APPROVER, { decisionNote: 'Approved' });

    expect(accepted.status).toBe('accepted');
    expect(notifyCalls()).toHaveLength(1);
    expect(notifyCalls()[0]).toEqual([
      TID,
      { legId: 'leg-1', eventType: 'time_changed', actorId: 'manager-1' },
    ]);
  });

  it('still accepts the request when notifyLegEvent throws', async () => {
    setup({ notifyReject: true });
    setupAcceptTx();

    const accepted = await acceptLegChangeRequest(TID, 'req-1', APPROVER, { decisionNote: 'Approved' });

    expect(accepted.status).toBe('accepted');
    expect(notifyLegEvent).toHaveBeenCalledTimes(1);
    expect(logger.warn).toHaveBeenCalledWith(
      expect.objectContaining({ legId: 'leg-1' }),
      'Failed to send leg change-request message',
    );
  });

  it('B37 resolves promptly while notifyLegEvent is still pending and still calls it', async () => {
    setup();
    setupAcceptTx();
    (notifyLegEvent as jest.Mock).mockImplementationOnce(() => new Promise(() => {}));

    const accepted = await withTimeout(
      acceptLegChangeRequest(TID, 'req-1', APPROVER, { decisionNote: 'Approved' }),
    );

    expect(accepted.status).toBe('accepted');
    expect(notifyLegEvent).toHaveBeenCalledTimes(1);
  });
});
