import { NotFoundError, ConflictError } from "../utils/errors";

const mockQuery = jest.fn();
const mockQueryOne = jest.fn();

jest.mock("../db", () => ({
  query: (...args: any[]) => mockQuery(...args),
  queryOne: (...args: any[]) => mockQueryOne(...args),
  transaction: (fn: any) => fn({ query: mockQuery, queryOne: mockQueryOne }),
}));

jest.mock("../services/customerCommunicationService", () => ({
  sendTripDelayAlerts: () => Promise.resolve(undefined),
}));

jest.mock("../services/companySettingsService", () => ({
  getTripSettings: jest.fn(() => Promise.resolve({ vatRate: 15, priceIncludesVat: false })),
}));

const mockCreateInvoice = jest.fn();
jest.mock("../services/invoiceService", () => ({
  createInvoice: (...args: any[]) => mockCreateInvoice(...args),
}));

import {
  createTrip, listTrips, getTripById, updateTrip, cancelTrip,
  startTrip, completeTrip, delayTrip,
  addPassenger, removePassenger, getTripCalendar,
} from "../services/tripService";

const TID = "tenant-1";
const UID = "user-1";
const RID = "route-1";
const BID = "bus-1";
const TRIP_ID = "trip-1";
const PASS_ID = "pass-1";

function makeTripRow(overrides: Record<string, any> = {}) {
  return {
    id: TRIP_ID, tenant_id: TID, route_id: RID, bus_id: BID, driver_id: null,
    trip_type: "regular", scheduled_date: "2026-07-20",
    scheduled_start_time: "08:00:00", scheduled_end_time: "12:00:00",
    actual_start_time: null, actual_end_time: null,
    status: "scheduled", delay_minutes: null, delay_reason: null,
    notes: null, rejection_reason: null,
    created_by: UID, approved_by: null,
    created_at: "2026-01-01T00:00:00Z", updated_at: "2026-01-01T00:00:00Z",
    deleted_at: null,
    ...overrides,
  };
}

function makePassRow(overrides: Record<string, any> = {}) {
  return {
    id: PASS_ID, trip_id: TRIP_ID, passenger_name: "Ahmed",
    passenger_id_number: "ID-001", contact_number: "+966500000000",
    seat_number: "1A", booking_reference: "BK-001",
    created_at: "2026-01-01T00:00:00Z",
    ...overrides,
  };
}

beforeEach(() => { jest.resetAllMocks(); });

describe("createTrip", () => {
  it("creates a trip successfully", async () => {
    mockQueryOne
      .mockResolvedValueOnce({ id: RID })      // route exists
      .mockResolvedValueOnce({ id: BID })      // bus exists
      .mockResolvedValueOnce({ status: 'ready' }) // bus readiness - ready
      .mockResolvedValueOnce(null)             // no prior trip number
      .mockResolvedValueOnce(makeTripRow());   // getTripById row
    mockQuery
      .mockResolvedValueOnce([makeTripRow()])  // INSERT RETURNING (inside transaction)
      .mockResolvedValueOnce([])               // stops
      .mockResolvedValueOnce([])               // passengers
      .mockResolvedValueOnce([]);              // legs

    mockCreateInvoice.mockResolvedValue({ id: "INV-1", invoice_number: "INV-2026-0001" });
    const result = await createTrip(TID, UID, {
      routeId: RID, busId: BID, tripType: "single",
      scheduledDate: "2026-07-20", scheduledStartTime: "08:00",
      sellingPrice: 5000,
    } as any);
    expect(result.status).toBe("scheduled");
    expect(mockQueryOne).toHaveBeenCalledTimes(5);
    // allow async auto-invoice to settle, then verify draft invoice with price
    await new Promise((r) => setTimeout(r, 20));
    expect(mockCreateInvoice).toHaveBeenCalledTimes(1);
    const invInput = mockCreateInvoice.mock.calls[0][1];
    expect(invInput.reference_trip_ids).toHaveLength(1);
    expect(invInput.line_items[0].trip_id).toBe(invInput.reference_trip_ids[0]);
    expect(invInput.line_items[0].unit_price).toBe(5000);
  });

  it("still creates the trip when auto-invoice fails", async () => {
    mockCreateInvoice.mockRejectedValueOnce(new Error("invoice down"));
    mockQueryOne
      .mockResolvedValueOnce({ id: RID })
      .mockResolvedValueOnce({ id: BID })
      .mockResolvedValueOnce({ status: 'ready' })
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce(makeTripRow());
    mockQuery
      .mockResolvedValueOnce([makeTripRow()])
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([]);
    const result = await createTrip(TID, UID, {
      routeId: RID, busId: BID, tripType: "single",
      scheduledDate: "2026-07-20", scheduledStartTime: "08:00",
      sellingPrice: 5000,
    } as any);
    expect(result.status).toBe("scheduled");
    await new Promise((r) => setTimeout(r, 20));
    expect(mockCreateInvoice).toHaveBeenCalled();
  });

  it("creates a round trip with legs", async () => {
    mockQueryOne
      .mockResolvedValueOnce({ id: RID })
      .mockResolvedValueOnce({ id: BID })
      .mockResolvedValueOnce({ status: 'ready' }) // bus readiness - ready
      .mockResolvedValueOnce({ trip_number: "TR-2026-0041" }) // last trip number
      .mockResolvedValueOnce(makeTripRow({ trip_type: "round", trip_title: "Hajj Group 12" }));
    mockQuery
      .mockResolvedValueOnce([makeTripRow({ trip_type: "round" })]) // INSERT trip
      .mockResolvedValueOnce(undefined)                             // INSERT leg 1
      .mockResolvedValueOnce(undefined)                             // INSERT leg 2
      .mockResolvedValueOnce([])                                    // stops
      .mockResolvedValueOnce([])                                    // passengers
      .mockResolvedValueOnce([
        { id: "leg-1", trip_id: TRIP_ID, leg_no: 1, origin: "Jeddah", destination: "Madinah", leg_date: "2026-08-01", departure_time: "08:00", arrival_time: null, overnight_flag: false, notes: null },
        { id: "leg-2", trip_id: TRIP_ID, leg_no: 2, origin: "Madinah", destination: "Makkah", leg_date: "2026-08-03", departure_time: "09:00", arrival_time: null, overnight_flag: true, notes: null },
      ]);

    const result = await createTrip(TID, UID, {
      routeId: RID, busId: BID, tripType: "round",
      scheduledDate: "2026-08-01", scheduledStartTime: "08:00",
      tripTitle: "Hajj Group 12",
      legs: [
        { origin: "Jeddah", destination: "Madinah", legDate: "2026-08-01", departureTime: "08:00" },
        { origin: "Madinah", destination: "Makkah", legDate: "2026-08-03", departureTime: "09:00", overnightFlag: true },
      ],
    });
    expect(result.tripType).toBe("round");
    expect(result.tripTitle).toBe("Hajj Group 12");
    expect(result.legCount).toBe(2);
  });

  it("assigns sequential trip numbers and leg codes", async () => {
    mockQueryOne
      .mockResolvedValueOnce({ id: RID })
      .mockResolvedValueOnce({ id: BID })
      .mockResolvedValueOnce({ status: 'ready' })
      .mockResolvedValueOnce({ trip_number: "TR-2026-0041" })
      .mockResolvedValueOnce(makeTripRow({ trip_number: "TR-2026-0042" }));
    const legInserts: any[][] = [];
    mockQuery
      .mockImplementationOnce(() => Promise.resolve([makeTripRow({ trip_number: "TR-2026-0042" })]))
      .mockImplementation((sql: string, params: any[]) => {
        if (String(sql).includes("INSERT INTO trip_legs")) legInserts.push(params);
        if (String(sql).includes("SELECT * FROM route_stops")) return Promise.resolve([]);
        if (String(sql).includes("FROM trip_passengers")) return Promise.resolve([]);
        if (String(sql).includes("FROM trip_legs")) return Promise.resolve([]);
        return Promise.resolve([]);
      });
    mockCreateInvoice.mockResolvedValue({ id: "INV-9", invoice_number: "INV-2026-0009" });
    const result = await createTrip(TID, UID, {
      routeId: RID, busId: BID, tripType: "round",
      scheduledDate: "2026-08-01", scheduledStartTime: "08:00",
      legs: [
        { origin: "Jeddah", destination: "Madinah", legDate: "2026-08-01" },
        { origin: "Madinah", destination: "Makkah", legDate: "2026-08-03" },
      ],
    });
    expect((result as any).tripNumber).toBe("TR-2026-0042");
    expect(legInserts).toHaveLength(2);
    expect(legInserts[0][4]).toBe("TR-2026-0042-S1");
    expect(legInserts[1][4]).toBe("TR-2026-0042-S2");
    await new Promise((r) => setTimeout(r, 20));
  });

  it("throws NotFoundError when route missing", async () => {
    mockQueryOne.mockResolvedValueOnce(null);
    await expect(createTrip(TID, UID, { routeId: RID, busId: BID, tripType: "single", scheduledDate: "2026-07-20", scheduledStartTime: "08:00" }))
      .rejects.toThrow(NotFoundError);
  });

  it("keeps existing leg IDs and regenerates codes on legs replace", async () => {
    mockQueryOne
      .mockResolvedValueOnce({ id: TRIP_ID })
      .mockResolvedValueOnce({ trip_number: "TR-2026-0099" })
      .mockResolvedValueOnce(makeTripRow({ trip_number: "TR-2026-0099" }));
    const legInserts: any[][] = [];
    const legUpdates: any[][] = [];
    mockQuery.mockImplementation((sql: string, params: any[]) => {
      const s = String(sql);
      if (s.includes("INSERT INTO trip_legs")) { legInserts.push(params); return Promise.resolve({}); }
      if (s.includes("UPDATE trip_legs") && !s.includes("leg_no = -leg_no")) { legUpdates.push(params); return Promise.resolve({}); }
      if (s.includes("FROM trip_legs")) {
        return Promise.resolve([
          { id: "leg-1", trip_id: TRIP_ID, leg_no: 1, leg_code: "TR-2026-0099-S1", origin: "Jeddah", destination: "Madinah", leg_date: "2026-08-01", departure_time: "08:00", arrival_time: null, overnight_flag: false, notes: null, status: "scheduled", assignment_count: 0 },
          { id: "leg-2", trip_id: TRIP_ID, leg_no: 2, leg_code: "TR-2026-0099-S2", origin: "Madinah", destination: "Makkah", leg_date: "2026-08-03", departure_time: "09:00", arrival_time: null, overnight_flag: true, notes: null, status: "scheduled", assignment_count: 0 },
        ]);
      }
      return Promise.resolve([]);
    });
    const result = await updateTrip(TID, TRIP_ID, {
      legs: [
        { origin: "Jeddah", destination: "Madinah", legDate: "2026-08-01" },
        { origin: "Madinah", destination: "Makkah", legDate: "2026-08-03" },
      ],
      confirmLegTimeChanges: true,
    } as any);
    expect(legInserts).toHaveLength(0);
    expect(legUpdates).toHaveLength(2);
    expect(legUpdates[0][1]).toBe("TR-2026-0099-S1");
    expect(legUpdates[0][20]).toBe("leg-1");
    expect(legUpdates[1][1]).toBe("TR-2026-0099-S2");
    expect(legUpdates[1][20]).toBe("leg-2");
    expect((result as any).legs[0].legCode).toBe("TR-2026-0099-S1");
  });

  it("preserves matched IDs when a new leg is added", async () => {
    mockQueryOne
      .mockResolvedValueOnce({ id: TRIP_ID })
      .mockResolvedValueOnce({ trip_number: "TR-2026-0099" })
      .mockResolvedValueOnce(makeTripRow({ trip_number: "TR-2026-0099" }));
    const legInserts: any[][] = [];
    const legUpdates: any[][] = [];
    mockQuery.mockImplementation((sql: string, params: any[]) => {
      const s = String(sql);
      if (s.includes("INSERT INTO trip_legs")) { legInserts.push(params); return Promise.resolve({}); }
      if (s.includes("UPDATE trip_legs") && !s.includes("leg_no = -leg_no")) { legUpdates.push(params); return Promise.resolve({}); }
      if (s.includes("FROM trip_legs")) {
        return Promise.resolve([
          { id: "leg-1", leg_no: 1, src_id: "flight:arrival", auto_sig: "a", origin: "Jeddah", destination: "Madinah", leg_date: "2026-08-01", route_type: "arrival", status: "scheduled", assignment_count: 0 },
          { id: "leg-2", leg_no: 2, src_id: "flight:departure", auto_sig: "d", origin: "Madinah", destination: "Jeddah", leg_date: "2026-08-03", route_type: "departure", status: "scheduled", assignment_count: 0 },
        ]);
      }
      return Promise.resolve([]);
    });
    await updateTrip(TID, TRIP_ID, {
      legs: [
        { origin: "Jeddah", destination: "Madinah", legDate: "2026-08-01", routeType: "arrival", srcId: "flight:arrival", autoSig: "a" },
        { origin: "Madinah", destination: "Makkah", legDate: "2026-08-02", routeType: "transfer", srcId: "hotel:checkout" },
        { origin: "Madinah", destination: "Jeddah", legDate: "2026-08-03", routeType: "departure", srcId: "flight:departure", autoSig: "d" },
      ],
      confirmLegTimeChanges: true,
    } as any);
    expect(legUpdates.map((u) => u[20])).toEqual(["leg-1", "leg-2"]);
    expect(legInserts).toHaveLength(1);
    expect(legInserts[0][4]).toBe("TR-2026-0099-S3");
  });

  it("changes 3 legs to 5 without violating UNIQUE(trip_id, leg_no), and never reuses codes", async () => {
    mockQueryOne
      .mockResolvedValueOnce({ id: TRIP_ID })
      .mockResolvedValueOnce({ trip_number: "TR-2026-0099" })
      .mockResolvedValueOnce(makeTripRow({ trip_number: "TR-2026-0099" }));

    const rows: any[] = [
      { id: "leg-1", leg_no: 1, leg_code: "TR-2026-0099-S1", origin: "A", destination: "B", leg_date: "2026-08-01", route_type: "transfer", status: "scheduled", assignment_count: 0 },
      { id: "leg-2", leg_no: 2, leg_code: "TR-2026-0099-S2", origin: "B", destination: "C", leg_date: "2026-08-02", route_type: "transfer", status: "scheduled", assignment_count: 0 },
      { id: "leg-3", leg_no: 3, leg_code: "TR-2026-0099-S3", origin: "C", destination: "D", leg_date: "2026-08-03", route_type: "transfer", status: "scheduled", assignment_count: 0 },
    ];
    const insertedCodes: string[] = [];
    let parkedNegative = false;

    mockQuery.mockImplementation((sql: string, params: any[]) => {
      const s = String(sql);
      if (s.includes("UPDATE trip_legs SET leg_no = -leg_no")) {
        rows.forEach((r) => { r.leg_no = -r.leg_no; });
        parkedNegative = true;
        return Promise.resolve({});
      }
      if (s.includes("FROM trip_legs")) return Promise.resolve(rows);
      if (s.includes("UPDATE trip_legs") && s.includes("WHERE id =")) {
        const newNo = params[0];
        const id = params[20];
        if (rows.some((r) => r.id !== id && r.leg_no === newNo)) {
          const err: any = new Error("duplicate key value violates unique constraint");
          err.code = "23505";
          throw err;
        }
        const row = rows.find((r) => r.id === id);
        if (row) row.leg_no = newNo;
        return Promise.resolve({});
      }
      if (s.includes("INSERT INTO trip_legs")) {
        const newNo = params[3];
        if (rows.some((r) => r.leg_no === newNo)) {
          const err: any = new Error("duplicate key value violates unique constraint");
          err.code = "23505";
          throw err;
        }
        rows.push({ id: `new-${rows.length}`, leg_no: newNo, leg_code: params[4], status: "scheduled", assignment_count: 0 });
        insertedCodes.push(params[4]);
        return Promise.resolve({});
      }
      return Promise.resolve([]);
    });

    await updateTrip(TID, TRIP_ID, {
      legs: [
        // Move the old third leg to first position: this used to collide with S1.
        { origin: "C", destination: "D", legDate: "2026-08-03", routeType: "transfer" },
        { origin: "A", destination: "B", legDate: "2026-08-01", routeType: "transfer" },
        { origin: "B", destination: "C", legDate: "2026-08-02", routeType: "transfer" },
        { origin: "D", destination: "E", legDate: "2026-08-04", routeType: "transfer" },
        { origin: "E", destination: "F", legDate: "2026-08-05", routeType: "transfer" },
      ],
      confirmLegTimeChanges: true,
    } as any);

    expect(parkedNegative).toBe(true);
    expect(insertedCodes).toEqual(["TR-2026-0099-S4", "TR-2026-0099-S5"]);
    expect(rows).toHaveLength(5);
  });

  it("refuses to delete a leg with assignments or execution history", async () => {
    mockQueryOne
      .mockResolvedValueOnce({ id: TRIP_ID })
      .mockResolvedValueOnce({ trip_number: "TR-2026-0099" });
    mockQuery.mockImplementation((sql: string) => {
      if (String(sql).includes("FROM trip_legs")) {
        return Promise.resolve([
          { id: "leg-1", leg_no: 1, origin: "Jeddah", destination: "Madinah", leg_date: "2026-08-01", status: "en_route", assignment_count: 1 },
        ]);
      }
      return Promise.resolve([]);
    });

    await expect(updateTrip(TID, TRIP_ID, { legs: [] } as any)).rejects.toThrow(ConflictError);
  });
});

describe("listTrips", () => {
  it("returns paginated trips with joins", async () => {
    mockQueryOne.mockResolvedValueOnce({ count: 1 });
    mockQuery.mockResolvedValueOnce([{
      id: TRIP_ID, route_id: RID, bus_id: BID, driver_id: null,
      trip_type: "regular", scheduled_date: "2026-07-20",
      scheduled_start_time: "08:00:00", scheduled_end_time: null,
      actual_start_time: null, actual_end_time: null,
      status: "scheduled", delay_minutes: null, delay_reason: null,
      notes: null, rejection_reason: null,
      created_at: "", updated_at: "",
      route_name: "Makkah-Madinah", origin: "Makkah", destination: "Madinah",
      plate_number: "ABC 123", driver_name: null,
    }]);

    const result = await listTrips(TID, { page: 1, pageSize: 20 });
    expect(result.data).toHaveLength(1);
    expect(result.data[0].routeName).toBe("Makkah-Madinah");
  });

  it("returns trip-level rows with leg progress and vehicle count", async () => {
    mockQueryOne.mockResolvedValueOnce({ count: 1 });
    mockQuery.mockResolvedValueOnce([{
      id: TRIP_ID, route_id: RID, bus_id: BID, driver_id: null,
      trip_type: "regular", scheduled_date: "2026-07-20",
      scheduled_start_time: "08:00:00", scheduled_end_time: null,
      actual_start_time: null, actual_end_time: null,
      status: "scheduled", delay_minutes: null, delay_reason: null,
      notes: null, rejection_reason: null,
      created_at: "", updated_at: "",
      route_name: "Makkah-Madinah", origin: "Makkah", destination: "Madinah",
      plate_number: "ABC 123", driver_name: null,
      leg_count: 3, leg_total: 3, leg_completed: 1, leg_cancelled: 0, leg_assigned: 3,
      vehicle_count: 2,
    }]);

    const result = await listTrips(TID, { page: 1, pageSize: 20 });
    expect(result.data).toHaveLength(1);
    const row = result.data[0];
    expect(row.legCount).toBe(3);
    expect(row.vehicleCount).toBe(2);
    expect(row.progress).toBeDefined();
    expect(row.progress.totalLegs).toBe(3);
    expect(row.progress.completedLegs).toBe(1);
    expect(row.progress.assignedLegs).toBe(3);
    expect(row.progress.completionPercent).toBe(33);
    expect(row.progress.assignmentPercent).toBe(100);
  });

  it("applies date-range and agent filters", async () => {
    mockQueryOne.mockResolvedValueOnce({ count: 0 });
    mockQuery.mockResolvedValueOnce([]);

    await listTrips(TID, {
      page: 1, pageSize: 20,
      startDate: "2026-07-01", endDate: "2026-07-31", agentId: "agent-1",
    } as any);

    const countSql = String(mockQueryOne.mock.calls[0][0]);
    const countParams = mockQueryOne.mock.calls[0][1];
    expect(countSql).toContain("t.agent_id = $2");
    expect(countSql).toContain("t.scheduled_date >= $3");
    expect(countSql).toContain("t.scheduled_date <= $4");
    expect(countParams.slice(0, 4)).toEqual([TID, "agent-1", "2026-07-01", "2026-07-31"]);
  });

  it("filters a bus's trips including its leg assignments (B8)", async () => {
    mockQueryOne.mockResolvedValueOnce({ count: 0 });
    mockQuery.mockResolvedValueOnce([]);

    await listTrips(TID, { page: 1, pageSize: 20, busId: "bus-9" } as any);

    const countSql = String(mockQueryOne.mock.calls[0][0]);
    expect(countSql).toContain("t.bus_id = $2");
    expect(countSql).toContain("trip_leg_assignments");
    expect(countSql).toContain("tl.trip_id = t.id");
    expect(mockQueryOne.mock.calls[0][1].slice(0, 2)).toEqual([TID, "bus-9"]);
  });

  it("filters bookable trips to future, not-yet-started scheduled trips (B28)", async () => {
    mockQueryOne.mockResolvedValueOnce({ count: 0 });
    mockQuery.mockResolvedValueOnce([]);

    await listTrips(TID, { page: 1, pageSize: 100, bookable: true } as any);

    const countSql = String(mockQueryOne.mock.calls[0][0]);
    const rowSql = String(mockQuery.mock.calls[0][0]);
    expect(countSql).toContain("t.status = 'scheduled'");
    expect(countSql).toContain("t.scheduled_date >= CURRENT_DATE");
    expect(countSql).toContain("t.actual_start_time IS NULL");
    expect(rowSql).toContain("t.scheduled_date >= CURRENT_DATE");
    expect(rowSql).toContain("ORDER BY t.scheduled_date ASC");
    // No extra bind params are needed for the bookable filter.
    expect(mockQueryOne.mock.calls[0][1].slice(0, 1)).toEqual([TID]);
    expect(mockQueryOne.mock.calls[0][1][1]).toBe(100);
  });

  it("derives route origin/destination/name from legs when trip has no route (B28)", async () => {
    mockQueryOne.mockResolvedValueOnce({ count: 1 });
    mockQuery.mockResolvedValueOnce([{
      id: TRIP_ID, route_id: null, bus_id: BID, driver_id: null,
      trip_type: "single", trip_number: "TR-2026-0035", trip_title: "Umrah Group 50",
      scheduled_date: "2099-12-20", scheduled_start_time: "08:00:00",
      status: "scheduled", created_at: "", updated_at: "",
      route_name: null, origin: "Jeddah", destination: "Makkah",
      plate_number: "STU 9012", driver_name: null,
      no_of_pax: 50, leg_count: 1,
    }]);

    const result = await listTrips(TID, { page: 1, pageSize: 20 });
    const row = result.data[0];
    expect(row.routeName).toBe("Jeddah → Makkah");
    expect(row.origin).toBe("Jeddah");
    expect(row.destination).toBe("Makkah");
    expect(row.tripNumber).toBe("TR-2026-0035");
    expect(row.tripTitle).toBe("Umrah Group 50");

    const rowSql = String(mockQuery.mock.calls[0][0]);
    expect(rowSql).toContain("LEFT JOIN LATERAL");
    expect(rowSql).toContain("COALESCE(r.origin, leg_route.origin)");
    expect(rowSql).toContain("COALESCE(r.destination, leg_route.destination)");
    expect(rowSql).toContain("ORDER BY tl.leg_no ASC");
    expect(rowSql).toContain("ORDER BY tl.leg_no DESC");
  });
});

describe("getTripById", () => {
  it("returns trip with stops and passengers", async () => {
    mockQueryOne.mockResolvedValueOnce({
      id: TRIP_ID, tenant_id: TID, route_id: RID, bus_id: BID,
      trip_type: "regular", scheduled_date: "2026-07-20",
      scheduled_start_time: "08:00:00", status: "scheduled",
      route_name: "Test Route", origin: "A", destination: "B",
      plate_number: "ABC", driver_name: "John",
    });
    mockQuery.mockResolvedValueOnce([]);
    mockQuery.mockResolvedValueOnce([makePassRow()]);
    mockQuery.mockResolvedValueOnce([]);

    const result = await getTripById(TID, TRIP_ID);
    expect(result.routeName).toBe("Test Route");
    expect(result.passengers).toHaveLength(1);
  });

  it("returns round trip with legs and manifest", async () => {
    mockQueryOne.mockResolvedValueOnce({
      id: TRIP_ID, tenant_id: TID, route_id: RID, bus_id: BID,
      trip_type: "round", scheduled_date: "2026-08-01",
      scheduled_start_time: "08:00:00", status: "scheduled",
      route_name: "Test Route", origin: "A", destination: "B",
      plate_number: "ABC", driver_name: "John",
      trip_title: "Hajj Group 12", vehicle_type: "Bus 50-seater",
      group_leader: "Ahmed Ali", group_leader_no: "GL-001",
      nationality: "Pakistani", agent: "Al-Rihla", group_no: "G-12",
      no_of_pax: 45, nusuk_info: null, flights: [{ flightNo: "SV101", airline: "Saudia" }],
      hotels: [{ city: "Madinah", hotel: "Anwar Madinah" }],
    });
    mockQuery.mockResolvedValueOnce([]);
    mockQuery.mockResolvedValueOnce([]);
    mockQuery.mockResolvedValueOnce([
      { id: "leg-1", trip_id: TRIP_ID, leg_no: 1, origin: "Jeddah", destination: "Madinah", leg_date: "2026-08-01", departure_time: "08:00", arrival_time: null, overnight_flag: false, notes: null },
      { id: "leg-2", trip_id: TRIP_ID, leg_no: 2, origin: "Madinah", destination: "Makkah", leg_date: "2026-08-03", departure_time: "09:00", arrival_time: null, overnight_flag: true, notes: null },
    ]);

    const result = await getTripById(TID, TRIP_ID);
    expect(result.tripType).toBe("round");
    expect(result.legs).toHaveLength(2);
    expect(result.legs[0].origin).toBe("Jeddah");
    expect(result.legs[1].overnightFlag).toBe(true);
    expect(result.groupLeader).toBe("Ahmed Ali");
    expect(result.noOfPax).toBe(45);
    expect(result.flights).toHaveLength(1);
  });

  it("throws NotFoundError when missing", async () => {
    mockQueryOne.mockResolvedValueOnce(null);
    await expect(getTripById(TID, TRIP_ID)).rejects.toThrow(NotFoundError);
  });

  it("fills leg vehicle count and pax from the trip when leg columns are null (B4)", async () => {
    mockQueryOne.mockResolvedValueOnce({
      id: TRIP_ID, tenant_id: TID, route_id: RID, bus_id: BID, trip_type: "regular",
      scheduled_date: "2026-12-20", scheduled_start_time: "08:00:00", status: "scheduled",
      vehicle_count: 2, vehicles_required: 2, no_of_pax: 50, vehicle_type: "Bus",
    });
    mockQuery
      .mockResolvedValueOnce([]) // stops
      .mockResolvedValueOnce([]) // passengers
      .mockResolvedValueOnce([{
        id: "leg-1", trip_id: TRIP_ID, leg_no: 1, leg_code: "TR-2026-0035-S1",
        origin: "Jeddah", destination: "Makkah", leg_date: "2026-12-20",
        departure_time: "08:00", arrival_time: null, overnight_flag: false,
        status: "scheduled", required_vehicle_count: null, pax_planned: null, vehicle_type: null,
      }]);

    const result = await getTripById(TID, TRIP_ID);

    expect(result.legs[0].requiredVehicleCount).toBe(2);
    expect(result.legs[0].passengerCount).toBe(50);
    expect(result.legs[0].vehicleType).toBe("Bus");
  });
});

describe("updateTrip", () => {
  it("updates trip fields", async () => {
    mockQueryOne
      .mockResolvedValueOnce({ id: TRIP_ID, status: "scheduled" })
      .mockResolvedValueOnce({ id: TRIP_ID, tenant_id: TID, route_id: RID, bus_id: BID, trip_type: "regular", scheduled_date: "2026-07-20", scheduled_start_time: "08:00:00", status: "scheduled", route_name: "Test", origin: "A", destination: "B", plate_number: "ABC", driver_name: null });
    mockQuery.mockResolvedValueOnce(undefined);
    mockQuery.mockResolvedValueOnce([]);
    mockQuery.mockResolvedValueOnce([]);
    mockQuery.mockResolvedValueOnce([]);

    const result = await updateTrip(TID, TRIP_ID, { notes: "Updated" });
    expect(result.status).toBe("scheduled");
  });

  it("refreshes a manual draft invoice when sellingPrice changes (B2)", async () => {
    const { getTripSettings } = require("../services/companySettingsService");
    jest.mocked(getTripSettings).mockResolvedValue({ vatRate: 15, priceIncludesVat: false } as any);
    const pricedTrip = {
      id: TRIP_ID, tenant_id: TID, selling_price: 4600, vehicle_count: 1,
      no_of_pax: 45, trip_number: "TR-2026-0034", trip_title: "Umrah group",
      trip_type: "regular", scheduled_date: "2026-12-20", scheduled_start_time: "08:00",
      vehicle_type: "Bus", agent: "Al Noor", group_leader: null,
    };
    mockQueryOne
      .mockResolvedValueOnce({ id: TRIP_ID, status: "scheduled" })          // existing
      .mockResolvedValueOnce(pricedTrip)                                    // refresh: trip
      .mockResolvedValueOnce({ id: "inv-20", notes: null, invoice_number: "INV-2026-0020" }) // refresh: draft
      .mockResolvedValueOnce(pricedTrip)                                    // sync: trip
      .mockResolvedValueOnce({ id: "inv-20", status: "draft" })             // sync: invoice
      .mockResolvedValueOnce({ net: "4600.00", vat: "690.00" })             // totals
      .mockResolvedValueOnce({
        id: TRIP_ID, tenant_id: TID, route_id: RID, bus_id: BID, trip_type: "regular",
        scheduled_date: "2026-12-20", scheduled_start_time: "08:00:00", status: "scheduled",
        selling_price: 4600, route_name: "Test", origin: "A", destination: "B",
        plate_number: "ABC", driver_name: null,
      }); // getTripById
    mockQuery.mockImplementation((sql: string) => {
      if (String(sql).includes("FROM invoice_line_items")) {
        return Promise.resolve([{ id: "line-1", quantity: "1" }]);
      }
      return Promise.resolve([]);
    });

    const result = await updateTrip(TID, TRIP_ID, { sellingPrice: 4600 } as any);

    // B2: the edit response carries the invoice outcome for the trip page.
    expect(result.invoiceSync).toEqual({ status: "updated", invoiceId: "inv-20", invoiceNumber: "INV-2026-0020" });
    expect(mockQuery).toHaveBeenCalledWith(
      expect.stringContaining("UPDATE invoices"),
      [4600, 690, 5290, "inv-20"],
    );
    expect(mockQuery).toHaveBeenCalledWith(
      expect.stringContaining("UPDATE invoice_line_items"),
      [4600, 4600, 15, 690, "line-1"],
    );
  });

  it("rejects editing completed and cancelled trips", async () => {    mockQueryOne.mockResolvedValueOnce({ id: TRIP_ID, status: "completed" });
    await expect(updateTrip(TID, TRIP_ID, { notes: "X" })).rejects.toThrow(ConflictError);

    mockQueryOne.mockResolvedValueOnce({ id: TRIP_ID, status: "cancelled" });
    await expect(updateTrip(TID, TRIP_ID, { notes: "X" })).rejects.toThrow(ConflictError);
  });

  it("propagates a pax/type change to the trip vehicle count and its auto legs", async () => {
    mockQueryOne
      .mockResolvedValueOnce({ id: TRIP_ID, status: "scheduled" }) // existing
      .mockResolvedValueOnce({ no_of_pax: 46, vehicle_type: "Bus" }) // sync lookup
      .mockResolvedValueOnce({ id: TRIP_ID, status: "scheduled" }); // getTripById
    mockQuery.mockResolvedValue([]);

    await updateTrip(TID, TRIP_ID, { noOfPax: 46, vehicleType: "Bus" } as any);

    const legUpdate = mockQuery.mock.calls.find(([sql]) =>
      String(sql).includes("UPDATE trip_legs") && String(sql).includes("required_vehicle_count = $5")
    );
    expect(legUpdate).toBeTruthy();
    // 46 pax / 45 usable seats on a Bus = 2 vehicles, on both the trip and legs.
    expect(legUpdate![1]).toEqual([TRIP_ID, TID, 46, "Bus", 2]);
  });
});

describe("cancelTrip", () => {
  it("cancels a non-completed trip", async () => {
    mockQueryOne
      .mockResolvedValueOnce({ id: TRIP_ID, status: "scheduled" })
      .mockResolvedValueOnce({ id: TRIP_ID, tenant_id: TID, route_id: RID, bus_id: BID, trip_type: "regular", scheduled_date: "2026-07-20", scheduled_start_time: "08:00:00", status: "cancelled", rejection_reason: "No driver", route_name: "Test", origin: "A", destination: "B", plate_number: "ABC", driver_name: null });
    mockQuery.mockResolvedValueOnce(undefined);
    mockQuery.mockResolvedValueOnce([]);
    mockQuery.mockResolvedValueOnce([]);
    mockQuery.mockResolvedValueOnce([]);

    const result = await cancelTrip(TID, TRIP_ID, { rejectionReason: "No driver" });
    expect(result.rejectionReason).toBe("No driver");
  });

  it("rejects cancelling completed trip", async () => {
    mockQueryOne.mockResolvedValueOnce({ id: TRIP_ID, status: "completed" });
    await expect(cancelTrip(TID, TRIP_ID, { rejectionReason: "X" })).rejects.toThrow(ConflictError);
  });
});

describe("startTrip", () => {
  it("starts a scheduled trip", async () => {
    mockQueryOne
      .mockResolvedValueOnce({ id: TRIP_ID, status: "scheduled" })
      .mockResolvedValueOnce({ id: TRIP_ID, tenant_id: TID, route_id: RID, bus_id: BID, trip_type: "regular", scheduled_date: "2026-07-20", scheduled_start_time: "08:00:00", status: "en_route", route_name: "Test", origin: "A", destination: "B", plate_number: "ABC", driver_name: null });
    mockQuery.mockResolvedValueOnce(undefined);
    mockQuery.mockResolvedValueOnce([]);
    mockQuery.mockResolvedValueOnce([]);
    mockQuery.mockResolvedValueOnce([]);

    const result = await startTrip(TID, TRIP_ID);
    expect(result.status).toBe("en_route");
  });
});

describe("completeTrip", () => {
  it("completes an en_route trip", async () => {
    mockQueryOne
      .mockResolvedValueOnce({ id: TRIP_ID, status: "en_route" })
      .mockResolvedValueOnce({ id: TRIP_ID, tenant_id: TID, route_id: RID, bus_id: BID, trip_type: "regular", scheduled_date: "2026-07-20", scheduled_start_time: "08:00:00", status: "completed", route_name: "Test", origin: "A", destination: "B", plate_number: "ABC", driver_name: null });
    mockQuery.mockResolvedValueOnce(undefined);
    mockQuery.mockResolvedValueOnce([]);
    mockQuery.mockResolvedValueOnce([]);
    mockQuery.mockResolvedValueOnce([]);

    const result = await completeTrip(TID, TRIP_ID);
    expect(result.status).toBe("completed");
  });

  it("rejects completing non-en_route trip", async () => {
    mockQueryOne.mockResolvedValueOnce({ id: TRIP_ID, status: "scheduled" });
    await expect(completeTrip(TID, TRIP_ID)).rejects.toThrow(ConflictError);
  });
});

describe("delayTrip", () => {
  it("delays a scheduled trip", async () => {
    mockQueryOne
      .mockResolvedValueOnce({ id: TRIP_ID, status: "scheduled" })
      .mockResolvedValueOnce({ id: TRIP_ID, tenant_id: TID, route_id: RID, bus_id: BID, trip_type: "regular", scheduled_date: "2026-07-20", scheduled_start_time: "08:00:00", status: "delayed", delay_minutes: 30, delay_reason: "Traffic", route_name: "Test", origin: "A", destination: "B", plate_number: "ABC", driver_name: null });
    mockQuery.mockResolvedValueOnce(undefined);
    mockQuery.mockResolvedValueOnce([]);
    mockQuery.mockResolvedValueOnce([]);
    mockQuery.mockResolvedValueOnce([]);

    const result = await delayTrip(TID, TRIP_ID, { delayMinutes: 30, delayReason: "Traffic" });
    expect(result.delayMinutes).toBe(30);
  });
});

describe("addPassenger", () => {
  it("adds a passenger to a trip", async () => {
    mockQueryOne
      .mockResolvedValueOnce({ id: TRIP_ID })
      .mockResolvedValueOnce(makePassRow());

    const result = await addPassenger(TID, TRIP_ID, { passengerName: "Ahmed" });
    expect(result.passengerName).toBe("Ahmed");
  });
});

describe("removePassenger", () => {
  it("removes a passenger", async () => {
    mockQueryOne
      .mockResolvedValueOnce({ id: TRIP_ID })
      .mockResolvedValueOnce({ id: PASS_ID });
    mockQuery.mockResolvedValueOnce(undefined);

    const result = await removePassenger(TID, TRIP_ID, PASS_ID);
    expect(result.deleted).toBe(true);
  });
});

describe("getTripCalendar", () => {
  it("returns trips within date range", async () => {
    mockQuery.mockResolvedValueOnce([{ id: TRIP_ID, scheduled_date: "2026-07-20", scheduled_start_time: "08:00", status: "scheduled" }]);

    const result = await getTripCalendar(TID, "2026-07-01", "2026-07-31");
    expect(result).toHaveLength(1);
  });
});

describe("trip validators (2.7 trip types)", () => {
  const { createTripSchema, updateTripSchema, tripQuerySchema } = require("../validators/operations");

  it("accepts a round trip with 2+ legs", () => {
    const parsed = createTripSchema.parse({
      tripType: "round",
      scheduledDate: "2026-08-01", scheduledStartTime: "08:00",
      routeId: RID, busId: BID,
      legs: [
        { origin: "Jeddah", destination: "Madinah", legDate: "2026-08-01" },
        { origin: "Madinah", destination: "Makkah", legDate: "2026-08-03" },
      ],
    });
    expect(parsed.tripType).toBe("round");
    expect(parsed.legs).toHaveLength(2);
  });

  it("rejects a round trip without legs", () => {
    expect(() => createTripSchema.parse({ tripType: "round", scheduledDate: "2026-08-01", scheduledStartTime: "08:00", routeId: RID, busId: BID }))
      .toThrow("Round trips require at least 2 legs");
  });

  it("rejects a round trip with a single leg", () => {
    expect(() => createTripSchema.parse({
      tripType: "round", scheduledDate: "2026-08-01", scheduledStartTime: "08:00",
      legs: [{ origin: "A", destination: "B", legDate: "2026-08-01" }],
    })).toThrow("Round trips require at least 2 legs");
  });

  it("defaults tripType to single", () => {
    const parsed = createTripSchema.parse({ routeId: RID, busId: BID, scheduledDate: "2026-08-01", scheduledStartTime: "08:00" });
    expect(parsed.tripType).toBe("single");
  });

  it("rejects unknown trip types", () => {
    expect(() => createTripSchema.parse({ tripType: "hajj", scheduledDate: "2026-08-01", scheduledStartTime: "08:00" }))
      .toThrow();
  });

  it("allows updating legs on a round trip", () => {
    const parsed = updateTripSchema.parse({
      tripType: "round",
      legs: [
        { origin: "Jeddah", destination: "Madinah", legDate: "2026-08-01" },
        { origin: "Makkah", destination: "Jeddah", legDate: "2026-08-10" },
      ],
    });
    expect(parsed.legs).toHaveLength(2);
  });

  it("filters trips by single/round type", () => {
    expect(tripQuerySchema.parse({ tripType: "round" }).tripType).toBe("round");
    expect(() => tripQuerySchema.parse({ tripType: "charter" })).toThrow();
  });

  it("parses the bookable filter flag (B28)", () => {
    expect(tripQuerySchema.parse({ bookable: "true" }).bookable).toBe(true);
    expect(tripQuerySchema.parse({ bookable: "false" }).bookable).toBe(false);
    expect(tripQuerySchema.parse({}).bookable).toBeUndefined();
    expect(() => tripQuerySchema.parse({ bookable: "yes" })).toThrow();
  });
});
