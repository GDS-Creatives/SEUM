const mockQuery = jest.fn();
const mockQueryOne = jest.fn();
const mockTxClientQuery = jest.fn();

jest.mock("../db", () => ({
  query: (...args: any[]) => mockQuery(...args),
  queryOne: (...args: any[]) => mockQueryOne(...args),
  transaction: (fn: any) => fn({ query: mockTxClientQuery, queryOne: mockQueryOne }),
}));

jest.mock("../services/companySettingsService", () => {
  const actual = jest.requireActual("../services/companySettingsService");
  return {
    ...actual,
    getTripSettings: () => Promise.resolve({
      ...actual.DEFAULT_TRIP_SETTINGS,
      exitBufferMin: {},
      departureBufferMin: {},
      timezone: "Asia/Riyadh",
      assignmentApprovalRequired: false,
      vatRate: 15,
      priceIncludesVat: false,
    }),
    resolveExitBuffer: () => 60,
  };
});

jest.mock("../services/locationTravelTimeService", () => ({
  lookupTravelTime: () => Promise.resolve(null),
  getTravelTimesBatch: () => Promise.resolve([]),
  estimateTravelMinutes: () => 0,
}));

jest.mock("../services/tripLegWorkflowService", () => ({
  assertLegTransition: () => undefined,
  createAllowancesForLeg: () => Promise.resolve(),
  recalcTripOpsStatus: () => Promise.resolve(),
  requiredVehicles: () => 1,
}));

jest.mock("../services/notificationService", () => ({
  createNotification: () => Promise.resolve(),
  emailChannelEnabled: () => Promise.resolve(false),
}));

jest.mock("../services/customerCommunicationService", () => ({
  sendTripDelayAlerts: () => Promise.resolve(),
}));

jest.mock("../services/invoiceService", () => ({
  createInvoice: () => Promise.resolve({ id: "INV-1", invoice_number: "INV-1" }),
}));

import { createTrip, updateTrip, syncVehicleRequirementsForTrip } from "../services/tripService";
import {
  updateLeg,
  assignLegSlots,
  addLegAssignment,
  assignTripLegsBulk,
  assertVehicleRequirementAllowsOne,
  assertVehicleRequirementMultiset,
} from "../services/tripLegService";

const TID = "tenant-1";
const UID = "user-1";

function tripRow(over: Record<string, any> = {}) {
  return {
    id: "trip-1", tenant_id: TID, route_id: null, bus_id: null, driver_id: null,
    trip_type: "regular", trip_number: "TR-2026-0005",
    scheduled_date: "2026-12-20", scheduled_start_time: "08:00", scheduled_end_time: null,
    actual_start_time: null, actual_end_time: null, status: "scheduled",
    delay_minutes: null, delay_reason: null, notes: null, rejection_reason: null,
    driver_confirmation_status: "pending", created_by: UID, approved_by: null,
    trip_title: null, vehicle_type: "Bus", vehicle_count: 2, group_leader: null,
    group_leader_no: null, nationality: null, agent: null, group_no: null,
    no_of_pax: 60, selling_price: null, unpriced: false, closing_status: "open",
    nusuk_info: null, groups: null, flights: null, hotels: null,
    created_at: "2026-12-01T00:00:00Z", updated_at: "2026-12-20T08:00:00Z", deleted_at: null,
    ...over,
  };
}

const baseLegRow = (over: Record<string, any> = {}) => ({
  id: "leg-1", tenant_id: TID, trip_id: "trip-1", leg_no: 1, leg_code: "TR-2026-0033-S1",
  origin: "Jeddah", destination: "Makkah", leg_date: "2027-01-15",
  departure_time: "10:00", arrival_time: "12:00", overnight_flag: false,
  route_type: "arrival", leg_type: "arrival", notes: null, status: "scheduled",
  required_vehicle_count: 2, vehicle_type: "Bus", source: "auto", src_id: null,
  auto_key: null, auto_sig: null, started_at: null, completed_at: null,
  pickup_at: null, pax_planned: 30, pax_actual: null, delay_reason: null,
  pre_delay_status: null, estimated_at: null, at_pickup_at: null, picked_up_at: null,
  cancel_reason: null, origin_location_id: null, destination_location_id: null,
  trip_number: "TR-2026-0033", trip_title: "Group", trip_status: "scheduled",
  trip_closing_status: "open", agent_id: null, agent_name: null, no_of_pax: 30,
  group_leader: null, group_leader_no: null, trip_vehicle_type: "Bus",
  trip_vehicle_count: 2, trip_vehicles_required: 2, route_name: "Jeddah - Makkah",
  passenger_count: 30, assigned_bus_count: 0, assigned_capacity: 0,
  assignment_json: [], flight_number: null, flight_airline: null, landing_time: null,
  ...over,
});

const activeDriver = (id: string) => ({
  id, name: `Driver ${id}`, is_active: true, driver_id: `drv-${id}`, driver_status: "active",
  license_expiry: "2030-01-01", medical_fitness_expiry: null, has_driver_role: true,
});

let currentLegRow: any = baseLegRow();
const buses = [
  { id: "bus-1", plate_number: "BUS-1", capacity_seated: 45, status: "active", vehicle_type: "Bus" },
  { id: "bus-2", plate_number: "HIA-1", capacity_seated: 11, status: "active", vehicle_type: "Hiace" },
  { id: "bus-3", plate_number: "BUS-2", capacity_seated: 45, status: "active", vehicle_type: "Bus" },
  { id: "bus-5", plate_number: "HIA-2", capacity_seated: 11, status: "active", vehicle_type: "Hiace" },
  { id: "bus-gmc", plate_number: "GMC-1", capacity_seated: 6, status: "active", vehicle_type: "GMC" },
];

beforeEach(() => {
  jest.resetAllMocks();
  currentLegRow = baseLegRow();
  mockTxClientQuery.mockResolvedValue({});
  mockQuery.mockResolvedValue([]);
  mockQueryOne.mockImplementation((sql: string) => {
    const s = String(sql);
    if (s.includes("SELECT tl.*")) return currentLegRow;
    if (s.includes("company_settings")) return null;
    if (s.includes("FROM buses WHERE id = $1")) return null;
    return null;
  });
});

describe("D15 leg details persistence (tripService)", () => {
  it("createTrip persists luggage, requests, stops, pickup, terminal and mixed vehicle requirements", async () => {
    mockQueryOne.mockImplementation((sql: string) => {
      const s = String(sql);
      if (s.includes("SELECT trip_number FROM trips")) return { trip_number: "TR-2026-0004" };
      if (s.includes("FROM trips t")) return tripRow({ trip_number: "TR-2026-0005" });
      return null;
    });
    const legInserts: any[][] = [];
    mockTxClientQuery.mockImplementation((sql: string, params: any[]) => {
      if (String(sql).includes("INSERT INTO trips")) return Promise.resolve([tripRow()]);
      if (String(sql).includes("INSERT INTO trip_legs")) { legInserts.push(params); return Promise.resolve({}); }
      return Promise.resolve({});
    });
    mockQuery.mockImplementation(() => Promise.resolve([]));

    await createTrip(TID, UID, {
      tripType: "round",
      scheduledDate: "2026-12-20",
      scheduledStartTime: "08:00",
      vehicleType: "Bus",
      vehicleCount: 5,
      noOfPax: 60,
      legs: [{
        origin: "Jeddah", destination: "Makkah", legDate: "2026-12-20", departureTime: "08:00",
        paxPlanned: 60,
        luggage: "2 bags",
        specialRequests: "wheelchair",
        stops: [{ name: " Meeqat ", address: "", notes: " ihram ", time: "09:00" }],
        pickupPoint: "Terminal 1 gate",
        pickupMapLink: "https://maps.example/x",
        flightTerminal: "T1",
        vehicleRequirements: [{ vehicleType: "Bus", count: 1 }, { vehicleType: "Hiace", count: 1 }],
        editedManually: true,
      }],
    } as any);

    expect(legInserts).toHaveLength(1);
    const p = legInserts[0];
    expect(p[14]).toBe(2); // required count = 1 Bus + 1 Hiace
    expect(p[15]).toBe("Bus");
    expect(p[20]).toBe(60);
    expect(p[23]).toBe("2 bags");
    expect(p[24]).toBe("wheelchair");
    expect(JSON.parse(p[25])).toEqual([{ name: "Meeqat", notes: "ihram", time: "09:00" }]);
    expect(p[26]).toBe("Terminal 1 gate");
    expect(p[27]).toBe("https://maps.example/x");
    expect(p[28]).toBe("T1");
    expect(JSON.parse(p[29])).toEqual([{ vehicleType: "Bus", count: 1 }, { vehicleType: "Hiace", count: 1 }]);
    expect(p[30]).toBe(true);
    await new Promise((r) => setTimeout(r, 10));
  });

  it("updateTrip matched-leg update uses COALESCE for new fields and does not reset edits", async () => {
    mockQueryOne.mockImplementation((sql: string) => {
      const s = String(sql);
      if (s.includes("SELECT id, status, closing_status, vehicle_type, flights, hotels")) {
        return { id: "trip-1", status: "scheduled", closing_status: "open", vehicle_type: "Bus", flights: null, hotels: null, updated_at: "2026-12-20T08:00:00Z" };
      }
      if (s.includes("SELECT trip_number, no_of_pax, vehicle_type FROM trips")) {
        return { trip_number: "TR-2026-0005", no_of_pax: 60, vehicle_type: "Bus" };
      }
      if (s.includes("FROM trips t")) return tripRow();
      return null;
    });
    const legUpdates: any[][] = [];
    const existingLeg = {
      id: "leg-1", leg_no: 1, leg_code: "TR-2026-0005-S1", origin: "Jeddah", destination: "Makkah",
      leg_date: "2026-12-20", departure_time: "10:00", arrival_time: null, route_type: "arrival",
      status: "scheduled", assignment_count: 0,
    };
    mockTxClientQuery.mockImplementation((sql: string, params: any[]) => {
      const s = String(sql);
      if (s.includes("FROM trip_legs")) return Promise.resolve([existingLeg]);
      if (s.includes("UPDATE trip_legs") && s.includes("luggage = CASE WHEN")) { legUpdates.push(params); return Promise.resolve({}); }
      return Promise.resolve({});
    });
    mockQuery.mockImplementation((sql: string) => {
      const s = String(sql);
      if (s.includes("FROM trip_legs") && s.includes("SELECT tl.id")) return Promise.resolve([existingLeg]);
      if (s.includes("FROM route_stops")) return Promise.resolve([]);
      if (s.includes("FROM trip_passengers")) return Promise.resolve([]);
      if (s.includes("FROM trip_legs tl")) return Promise.resolve([]);
      return Promise.resolve([]);
    });

    await updateTrip(TID, "trip-1", {
      legs: [{
        id: "leg-1", origin: "Makkah", destination: "Madinah", legDate: "2026-12-21", departureTime: "09:00",
        luggage: "2 bags",
        specialRequests: "front seat",
        stops: [{ name: "Haram" }],
        pickupPoint: "Hotel gate",
        pickupMapLink: "https://maps/x",
        flightTerminal: "T2",
        vehicleRequirements: [{ vehicleType: "Bus", count: 1 }, { vehicleType: "Hiace", count: 1 }],
        editedManually: true,
      }],
      confirmLegTimeChanges: true,
    } as any);

    expect(legUpdates).toHaveLength(1);
    const sql = String(mockTxClientQuery.mock.calls.find(([s]) => String(s).includes("luggage = CASE WHEN"))?.[0]);
    expect(sql).toContain("luggage = CASE WHEN $30 THEN $22 ELSE luggage END");
    expect(sql).toContain("special_requests = CASE WHEN $31 THEN $23 ELSE special_requests END");
    expect(sql).toContain("stops = CASE WHEN $32 THEN $24::jsonb ELSE stops END");
    expect(sql).toContain("vehicle_requirements = CASE WHEN $36 THEN $28::jsonb ELSE vehicle_requirements END");
    expect(sql).toContain("edited_manually = (edited_manually OR $29::boolean)");
    const p = legUpdates[0];
    expect(p[12]).toBe("Bus");
    expect(p[11]).toBe(2);
    expect(p[21]).toBe("2 bags");
    expect(p[22]).toBe("front seat");
    expect(JSON.parse(p[23])).toEqual([{ name: "Haram" }]);
    expect(p[24]).toBe("Hotel gate");
    expect(p[25]).toBe("https://maps/x");
    expect(p[26]).toBe("T2");
    expect(JSON.parse(p[27])).toEqual([{ vehicleType: "Bus", count: 1 }, { vehicleType: "Hiace", count: 1 }]);
    expect(p[28]).toBe(true);
    // Provided flags: detail keys present; notes omitted; pickup computed; landing omitted.
    expect(p.slice(29, 36)).toEqual([true, true, true, true, true, true, true]);
    expect(p[36]).toBe(false);
    expect(p[37]).toBe(true);
    expect(p[38]).toBe(false);
    expect(p[39]).toBe("leg-1");
  });

  it("clears provided leg detail fields (null / '' / []) while preserving omitted keys", async () => {
    mockQueryOne.mockImplementation((sql: string) => {
      const s = String(sql);
      if (s.includes("SELECT id, status, closing_status, vehicle_type, flights, hotels")) {
        return { id: "trip-1", status: "scheduled", closing_status: "open", vehicle_type: "Bus", flights: null, hotels: null, updated_at: "2026-12-20T08:00:00Z" };
      }
      if (s.includes("SELECT trip_number, no_of_pax, vehicle_type FROM trips")) {
        return { trip_number: "TR-2026-0005", no_of_pax: 60, vehicle_type: "Bus" };
      }
      if (s.includes("FROM trips t")) return tripRow();
      return null;
    });
    const existingLeg = {
      id: "leg-1", leg_no: 1, leg_code: "TR-2026-0005-S1", origin: "Jeddah", destination: "Makkah",
      leg_date: "2026-12-20", departure_time: "10:00", arrival_time: null, route_type: "arrival",
      status: "scheduled", assignment_count: 0,
    };
    const capturedSql: string[] = [];
    const capturedParams: any[] = [];
    mockTxClientQuery.mockImplementation((sql: string, params: any[]) => {
      const s = String(sql);
      if (s.includes("FROM trip_legs")) return Promise.resolve([existingLeg]);
      if (s.includes("UPDATE trip_legs") && s.includes("luggage = CASE WHEN")) {
        capturedSql.push(s);
        capturedParams.push(params);
        return Promise.resolve({});
      }
      return Promise.resolve({});
    });
    mockQuery.mockImplementation((sql: string) => {
      const s = String(sql);
      if (s.includes("FROM trip_legs") && s.includes("SELECT tl.id")) return Promise.resolve([existingLeg]);
      return Promise.resolve([]);
    });

    // 1) Explicit clears: null fields, empty stops/requirements, null pickup/landing.
    await updateTrip(TID, "trip-1", {
      legs: [{
        id: "leg-1", origin: "Makkah", destination: "Madinah", legDate: "2026-12-21", departureTime: "09:00",
        routeType: "arrival",
        luggage: null,
        specialRequests: "",
        stops: [],
        pickupPoint: null,
        pickupMapLink: "",
        flightTerminal: null,
        vehicleRequirements: [],
        notes: null,
        pickupAt: null,
        landingTime: null,
      }],
      confirmLegTimeChanges: true,
    } as any);

    expect(capturedParams).toHaveLength(1);
    const clearSql = capturedSql[0]!;
    expect(clearSql).toContain("notes = CASE WHEN $37 THEN $10 ELSE notes END");
    expect(clearSql).toContain("pickup_at = CASE WHEN $38 THEN $19 ELSE pickup_at END");
    expect(clearSql).toContain("landing_time = CASE WHEN $39 THEN $20 ELSE landing_time END");
    const clear = capturedParams[0];
    expect(clear[9]).toBeNull(); // notes cleared
    expect(clear[18]).toBeNull(); // pickup_at cleared
    expect(clear[19]).toBeNull(); // landing_time cleared
    expect(clear[21]).toBeNull(); // luggage cleared (was provided)
    expect(clear[22]).toBe(""); // empty string clears
    expect(clear[23]).toBe("[]"); // stops cleared to []
    expect(clear[24]).toBeNull();
    expect(clear[25]).toBe("");
    expect(clear[26]).toBeNull();
    expect(clear[27]).toBeNull(); // vehicle_requirements cleared to NULL
    expect(clear.slice(29, 39)).toEqual(new Array(10).fill(true));
    expect(clear[39]).toBe("leg-1");

    // 2) Omitted detail keys must preserve existing values (flags false).
    capturedSql.length = 0;
    capturedParams.length = 0;
    await updateTrip(TID, "trip-1", {
      legs: [{
        id: "leg-1", origin: "Makkah", destination: "Madinah", legDate: "2026-12-21", departureTime: "09:00",
      }],
      confirmLegTimeChanges: true,
    } as any);

    expect(capturedParams).toHaveLength(1);
    const keep = capturedParams[0];
    // notes / luggage / special / stops / pickupPoint / pickupMapLink / flightTerminal / reqs flags
    expect(keep.slice(29, 37)).toEqual([false, false, false, false, false, false, false, false]);
    // pickup_at computed by applyLegTimestamps is still persisted; landing omitted.
    expect(keep[37]).toBe(true);
    expect(keep[38]).toBe(false);
  });

  it("syncVehicleRequirementsForTrip leaves legs with explicit mixed requirements untouched", async () => {
    mockQueryOne.mockResolvedValueOnce({ no_of_pax: 60, vehicle_type: "Bus" });
    await syncVehicleRequirementsForTrip(TID, "trip-1");
    const legUpdate = mockQuery.mock.calls.find(([sql]) => String(sql).includes("UPDATE trip_legs"));
    expect(legUpdate).toBeTruthy();
    expect(String(legUpdate![0])).toContain("vehicle_requirements IS NULL");
    expect(legUpdate![1]).toEqual(["trip-1", TID, 60, "Bus", 2]);
  });
});

describe("D15 per-leg detail update + mixed vehicle requirement enforcement", () => {
  it("updateLeg persists new detail fields and marks the leg manually edited", async () => {
    currentLegRow = baseLegRow({ vehicle_requirements: null });
    const updates: any[][] = [];
    mockQuery.mockImplementation((sql: string, params: any[]) => {
      if (String(sql).includes("UPDATE trip_legs SET")) { updates.push(params); return Promise.resolve({}); }
      return Promise.resolve([]);
    });
    mockQueryOne.mockImplementation((sql: string) => {
      if (String(sql).includes("SELECT tl.*")) return currentLegRow;
      return null;
    });

    await updateLeg(TID, "leg-1", {
      luggage: "1 bag",
      stops: [{ name: "Haram" }],
      pickupPoint: "Gate 2",
      pickupMapLink: "https://maps/y",
      flightTerminal: "T1",
      vehicleRequirements: [{ vehicleType: "Bus", count: 1 }, { vehicleType: "Hiace", count: 1 }],
    } as any);

    expect(updates).toHaveLength(1);
    const sql = String(mockQuery.mock.calls.find(([s]) => String(s).includes("UPDATE trip_legs SET"))?.[0]);
    expect(sql).toContain("edited_manually = TRUE");
    expect(sql).toContain("vehicle_requirements = $");
    expect(sql).toContain("stops = $");
    const p = updates[0];
    expect(p).toContain("1 bag");
    expect(p).toContain(JSON.stringify([{ name: "Haram" }]));
    expect(p).toContain(JSON.stringify([{ vehicleType: "Bus", count: 1 }, { vehicleType: "Hiace", count: 1 }]));
    expect(p).toContain("Gate 2");
    expect(p).toContain("T1");
    expect(p).toContain("Bus");
    expect(p).toContain(2);
  });

  function legAssignMocks() {
    mockQueryOne.mockImplementation((sql: string) => {
      const s = String(sql);
      if (s.includes("SELECT tl.*") || s.includes("FROM trip_legs tl WHERE id = $1")) return currentLegRow;
      if (s.includes("company_settings")) return null;
      if (s.includes("UPDATE trips t")) return { ops_status: "confirmed" };
      return null;
    });
    mockQuery.mockImplementation((sql: string, params?: any[]) => {
      const s = String(sql);
      if (s.includes("FROM buses WHERE id = ANY")) {
        const requested = params?.[0] || [];
        return Promise.resolve(buses.filter((b) => requested.includes(b.id)));
      }
      if (s.includes("FROM users u") && s.includes("ANY($1::uuid[])")) {
        return Promise.resolve((params?.[0] || []).map((id: string) => activeDriver(id)));
      }
      if (s.includes("FROM trip_leg_assignments a") && s.includes("a.bus_id = ANY")) return Promise.resolve([]);
      if (s.includes("FROM buses b")) return Promise.resolve([]);
      return Promise.resolve([]);
    });
    mockTxClientQuery.mockResolvedValue({});
  }

  it("accepts exactly 1 Bus + 1 Hiace on a mixed-requirement leg", async () => {
    currentLegRow = baseLegRow({ vehicle_requirements: [{ vehicleType: "Bus", count: 1 }, { vehicleType: "Hiace", count: 1 }] });
    legAssignMocks();
    const res = await assignLegSlots(TID, "leg-1", {
      slots: [
        { slotIndex: 0, busId: "bus-1", driverId: "user-driver-a" },
        { slotIndex: 1, busId: "bus-2", driverId: "user-driver-b" },
      ],
    }, { userId: "dispatcher-1", roles: ["operations_manager"] });
    expect(res.slots).toBe(2);
  });

  it("rejects 2 Buses when the leg needs 1 Bus + 1 Hiace", async () => {
    currentLegRow = baseLegRow({ vehicle_requirements: [{ vehicleType: "Bus", count: 1 }, { vehicleType: "Hiace", count: 1 }] });
    legAssignMocks();
    await expect(assignLegSlots(TID, "leg-1", {
      slots: [
        { slotIndex: 0, busId: "bus-1", driverId: "user-driver-a" },
        { slotIndex: 1, busId: "bus-3", driverId: "user-driver-b" },
      ],
    }, { userId: "dispatcher-1", roles: ["operations_manager"] })).rejects.toMatchObject({
      statusCode: 422,
      message: "Validation failed",
      errors: [{ field: "vehicleRequirements", message: expect.stringContaining("This leg needs exactly 1 Bus + 1 Hiace. Assigned: 2 Bus") }],
    });
  });

  it("rejects 2 Hiaces and counts partner vehicles in the multiset", async () => {
    currentLegRow = baseLegRow({ vehicle_requirements: [{ vehicleType: "Bus", count: 1 }, { vehicleType: "Hiace", count: 1 }] });
    legAssignMocks();
    await expect(assignLegSlots(TID, "leg-1", {
      slots: [
        { slotIndex: 0, busId: "bus-2", driverId: "user-driver-a" },
        { slotIndex: 1, busId: "bus-5", driverId: "user-driver-b" },
      ],
    }, { userId: "dispatcher-1", roles: ["operations_manager"] })).rejects.toMatchObject({
      statusCode: 422,
      errors: [{ field: "vehicleRequirements", message: expect.stringContaining("Assigned: 2 Hiace") }],
    });

    // Partner Hiace + own Bus = valid 1 Bus + 1 Hiace.
    currentLegRow = baseLegRow({
      vehicle_requirements: [{ vehicleType: "Bus", count: 1 }, { vehicleType: "Hiace", count: 1 }],
      assignment_json: [{ id: "pa-1", isPartner: true, partnerVehicleId: "pv-1", vehicleType: "Hiace", capacitySeated: 11, driverId: null, partnerDriverId: "pd-1" }],
    });
    legAssignMocks();
    const res = await assignLegSlots(TID, "leg-1", {
      slots: [{ slotIndex: 0, busId: "bus-1", driverId: "user-driver-a" }],
    }, { userId: "dispatcher-1", roles: ["operations_manager"] });
    expect(res.slots).toBe(1);
  });

  it("allows partial single-row assignment only for a required type and enforces type caps", () => {
    const reqs = [{ vehicleType: "Bus", count: 1 }, { vehicleType: "Hiace", count: 1 }];
    expect(() => assertVehicleRequirementAllowsOne(reqs, [], "Bus")).not.toThrow();
    expect(() => assertVehicleRequirementAllowsOne(reqs, ["Bus"], "Hiace")).not.toThrow();
    const capture = (fn: () => void) => {
      try { fn(); return null as any; } catch (e: any) { return e; }
    };
    const over = capture(() => assertVehicleRequirementAllowsOne(reqs, ["Bus"], "Bus"));
    expect(over.statusCode).toBe(422);
    expect(over.errors[0].message).toContain("already assigned 1 of 1");
    const wrong = capture(() => assertVehicleRequirementAllowsOne(reqs, [], "GMC"));
    expect(wrong.errors[0].message).toContain("GMC is not required");
    expect(() => assertVehicleRequirementMultiset(reqs, ["Bus", "Hiace"])).not.toThrow();
    const mismatch = capture(() => assertVehicleRequirementMultiset(reqs, ["Bus", "Bus"]));
    expect(mismatch.errors[0].message).toContain("needs exactly 1 Bus + 1 Hiace");
  });

  it("addLegAssignment allows the first slot of a mixed requirement and rejects a non-required type", async () => {
    currentLegRow = baseLegRow({ vehicle_requirements: [{ vehicleType: "Bus", count: 1 }, { vehicleType: "Hiace", count: 1 }] });
    legAssignMocks();
    mockQueryOne.mockImplementation((sql: string) => {
      const s = String(sql);
      if (s.includes("SELECT tl.*")) return currentLegRow;
      if (s.includes("SELECT id, plate_number, vehicle_type, status FROM buses")) return { id: "bus-1", plate_number: "BUS-1", vehicle_type: "Bus", status: "active" };
      if (s.includes("SELECT id FROM trip_leg_assignments")) return null;
      if (s.includes("SELECT id, name FROM users")) return { id: "user-driver-a", name: "Driver A" };
      if (s.includes("company_settings")) return null;
      if (s.includes("UPDATE trips t")) return { ops_status: "scheduled" };
      return null;
    });

    const res = await addLegAssignment(TID, "leg-1", { busId: "bus-1", driverId: "user-driver-a" }, { userId: "u1", roles: ["operations_manager"] });
    expect(res.leg).toBeDefined();
    const inserted = mockQuery.mock.calls.some(([sql]) => String(sql).includes("INSERT INTO trip_leg_assignments"));
    expect(inserted).toBe(true);

    currentLegRow = baseLegRow({ vehicle_requirements: [{ vehicleType: "Bus", count: 1 }, { vehicleType: "Hiace", count: 1 }] });
    mockQueryOne.mockImplementation((sql: string) => {
      const s = String(sql);
      if (s.includes("SELECT tl.*")) return currentLegRow;
      if (s.includes("SELECT id, plate_number, vehicle_type, status FROM buses")) return { id: "bus-gmc", plate_number: "GMC-1", vehicle_type: "GMC", status: "active" };
      return null;
    });
    await expect(addLegAssignment(TID, "leg-1", { busId: "bus-gmc", driverId: "user-driver-a" }, { userId: "u1", roles: ["operations_manager"] }))
      .rejects.toMatchObject({ statusCode: 422, errors: [{ field: "vehicleRequirements", message: expect.stringContaining("GMC is not required") }] });
  });

  it("assignTripLegsBulk rejects a bus whose type does not satisfy the leg requirement", async () => {
    currentLegRow = baseLegRow({ vehicle_requirements: [{ vehicleType: "Bus", count: 1 }], required_vehicle_count: 1 });
    mockQuery.mockImplementation((sql: string) => {
      const s = String(sql);
      if (s.includes("SELECT tl.id, tl.leg_code, tl.leg_date")) {
        return Promise.resolve([{ id: "leg-1", leg_code: "TR-S1", leg_date: "2027-01-15", departure_time: "10:00", arrival_time: "12:00", status: "scheduled", pax_planned: 10, required_vehicle_count: 1, vehicle_requirements: [{ vehicleType: "Bus", count: 1 }], existing_assignments: [], trip_closing_status: "open" }]);
      }
      return Promise.resolve([]);
    });
    mockQueryOne.mockImplementation((sql: string) => {
      const s = String(sql);
      if (s.includes("SELECT id, plate_number, capacity_seated, vehicle_type FROM buses")) return { id: "bus-2", plate_number: "HIA-1", capacity_seated: 11, vehicle_type: "Hiace" };
      if (s.includes("SELECT u.id, u.name FROM users")) return { id: "user-driver-a", name: "Driver A" };
      return null;
    });

    await expect(assignTripLegsBulk(TID, "trip-1", {
      busId: "bus-2", driverId: "user-driver-a", legIds: ["leg-1"],
    } as any)).rejects.toMatchObject({
      statusCode: 422,
      errors: [{ field: "vehicleRequirements", message: expect.stringContaining("This leg needs exactly 1 Bus. Assigned: 1 Hiace") }],
    });
  });
});
