const mockQuery = jest.fn();
const mockQueryOne = jest.fn();

jest.mock("../db", () => ({
  query: (...args: any[]) => mockQuery(...args),
  queryOne: (...args: any[]) => mockQueryOne(...args),
  transaction: (fn: any) => fn({ query: mockQuery, queryOne: mockQueryOne }),
}));

import {
  checkDuplicateTrip,
  validateTripForConfirm,
  assertTripCanBeConfirmed,
} from "../services/tripSaveCheckService";
import { updateTrip, setProgramStatus } from "../services/tripService";

const TID = "tenant-1";
const TRIP_ID = "trip-1";

beforeEach(() => {
  jest.resetAllMocks();
  mockQuery.mockResolvedValue([]);
  mockQueryOne.mockResolvedValue(null);
});

describe("D16 duplicate trip check", () => {
  it("requires an agent before checking", async () => {
    const res = await checkDuplicateTrip(TID, { groupNo: "G-1" });
    expect(res).toEqual({ duplicates: [] });
    expect(mockQuery).not.toHaveBeenCalled();
  });

  it("matches same agent + group no / Nusuk no / arrival flight + date", async () => {
    mockQuery.mockResolvedValueOnce([
      {
        id: "trip-old",
        trip_number: "TR-2026-0007",
        trip_title: "Umrah Group",
        group_no: "G-12",
        scheduled_date: "2026-12-20",
        agent_name: "Al-Noor Travels",
        nusuk_info: { groupNo: "NSK-99" },
        flights: [{ flightType: "arrival", flightNo: "SV123", date: "2026-12-20" }],
        legs: [{ flight_number: "SV123", leg_date: "2026-12-20", route_type: "arrival" }],
      },
      {
        id: "trip-other",
        trip_number: "TR-2026-0008",
        group_no: "G-99",
        nusuk_info: { groupNo: "NSK-1" },
        flights: [],
        legs: [],
      },
    ]);

    const res = await checkDuplicateTrip(TID, {
      agentId: "agent-1",
      groupNo: "g-12",
      nusukGroupNo: "nsk-99",
      arrivalFlight: "SV123",
      arrivalDate: "2026-12-20",
      excludeTripId: "trip-exclude",
    });

    expect(res.duplicates).toHaveLength(1);
    expect(res.duplicates[0]).toMatchObject({
      tripId: "trip-old",
      tripNumber: "TR-2026-0007",
      groupNo: "G-12",
      agentName: "Al-Noor Travels",
    });
    expect(res.duplicates[0].reasons).toEqual([
      "Same group number (G-12)",
      "Same Nusuk number (nsk-99)",
      "Same arrival flight SV123 on 2026-12-20",
    ]);
    const sql = String(mockQuery.mock.calls[0][0]);
    expect(sql).toContain("deleted_at IS NULL");
    expect(sql).toContain("NOT IN ('cancelled', 'completed')");
    expect(mockQuery.mock.calls[0][1]).toEqual([TID, "agent-1", "trip-exclude"]);
  });

  it("matches an arrival flight stored only on trip legs", async () => {
    mockQuery.mockResolvedValueOnce([
      {
        id: "trip-leg", trip_number: "TR-9", group_no: "X", scheduled_date: "2026-12-20",
        nusuk_info: null, flights: [],
        legs: [{ flight_number: "SV555", leg_date: "2026-12-20", route_type: "arrival" }],
      },
    ]);
    const res = await checkDuplicateTrip(TID, {
      agentId: "agent-1", arrivalFlight: "sv555", arrivalDate: "2026-12-20",
    });
    expect(res.duplicates).toHaveLength(1);
    expect(res.duplicates[0].reasons[0]).toContain("Same arrival flight sv555");
  });
});

describe("D16 confirm validation", () => {
  it("reports missing leg details on each leg", async () => {
    mockQueryOne.mockResolvedValueOnce({ id: TRIP_ID, trip_number: "TR-1", no_of_pax: 0, vehicle_count: 0, flights: [] });
    mockQuery.mockResolvedValueOnce([
      { id: "leg-1", leg_no: 1, leg_code: "TR-1-S1", origin: "", destination: "", leg_date: null, departure_time: null, route_type: "arrival", flight_number: "SV1", flight_terminal: null, pax_planned: 0, required_vehicle_count: 0, status: "scheduled" },
    ]);
    const res = await validateTripForConfirm(TID, TRIP_ID);
    expect(res.ok).toBe(false);
    const fields = res.issues.map((i) => i.field);
    expect(fields).toEqual(expect.arrayContaining([
      "origin", "destination", "legDate", "departureTime", "paxPlanned", "vehicleRequirements", "flightTerminal",
    ]));
    expect(res.issues.find((i) => i.field === "flightTerminal")?.message).toBe("Flight terminal is missing");
  });

  it("reports no legs", async () => {
    mockQueryOne.mockResolvedValueOnce({ id: TRIP_ID, trip_number: "TR-1", no_of_pax: 10, vehicle_count: 1, flights: [] });
    mockQuery.mockResolvedValueOnce([]);
    const res = await validateTripForConfirm(TID, TRIP_ID);
    expect(res.ok).toBe(false);
    expect(res.issues[0].field).toBe("legs");
  });

  it("refuses a leg that starts before the previous one ends", async () => {
    mockQueryOne.mockResolvedValueOnce({ id: TRIP_ID, trip_number: "TR-1", no_of_pax: 10, vehicle_count: 1, flights: [] });
    mockQuery.mockResolvedValueOnce([
      { id: "leg-1", leg_no: 1, leg_code: "TR-1-S1", origin: "Jeddah", destination: "Makkah", leg_date: "2026-12-20", departure_time: "10:00", arrival_time: "12:00", route_type: "intercity", status: "scheduled", pax_planned: 10, required_vehicle_count: 1 },
      { id: "leg-2", leg_no: 2, leg_code: "TR-1-S2", origin: "Makkah", destination: "Madinah", leg_date: "2026-12-20", departure_time: "11:00", arrival_time: "14:00", route_type: "intercity", status: "scheduled", pax_planned: 10, required_vehicle_count: 1 },
    ]);
    const res = await validateTripForConfirm(TID, TRIP_ID);
    expect(res.ok).toBe(false);
    expect(res.issues.some((i) => i.message === "Leg TR-1-S2 starts before leg TR-1-S1 ends")).toBe(true);
  });

  it("flags an arrival pickup before flight landing and a departure after take-off", async () => {
    mockQueryOne.mockResolvedValueOnce({
      id: TRIP_ID, trip_number: "TR-1", no_of_pax: 10, vehicle_count: 1,
      flights: [
        { flightType: "arrival", flightNo: "SV123", date: "2026-12-20", time: "10:00" },
        { flightType: "departure", flightNo: "SV456", date: "2026-12-26", time: "18:00" },
      ],
    });
    mockQuery.mockResolvedValueOnce([
      { id: "leg-1", leg_no: 1, leg_code: "TR-1-S1", origin: "Jeddah", destination: "Makkah", leg_date: "2026-12-20", departure_time: "09:00", arrival_time: "11:00", route_type: "arrival", flight_number: "SV123", flight_terminal: "T1", status: "scheduled", pax_planned: 10, required_vehicle_count: 1 },
      { id: "leg-2", leg_no: 2, leg_code: "TR-1-S2", origin: "Madinah", destination: "Jeddah", leg_date: "2026-12-26", departure_time: "19:00", arrival_time: "21:00", route_type: "departure", flight_number: "SV456", flight_terminal: "T1", status: "scheduled", pax_planned: 10, required_vehicle_count: 1 },
    ]);
    const res = await validateTripForConfirm(TID, TRIP_ID);
    expect(res.ok).toBe(false);
    expect(res.issues.some((i) => i.message === "Arrival pickup is before flight landing")).toBe(true);
    expect(res.issues.some((i) => i.message === "Leg departs after the flight takes off")).toBe(true);
  });

  it("returns ok for a complete, ordered trip", async () => {
    mockQueryOne.mockResolvedValueOnce({ id: TRIP_ID, trip_number: "TR-1", no_of_pax: 10, vehicle_count: 1, flights: [] });
    mockQuery.mockResolvedValueOnce([
      { id: "leg-1", leg_no: 1, leg_code: "TR-1-S1", origin: "Jeddah", destination: "Makkah", leg_date: "2026-12-20", departure_time: "10:00", arrival_time: "12:00", route_type: "intercity", status: "scheduled", pax_planned: 10, required_vehicle_count: 1 },
      { id: "leg-2", leg_no: 2, leg_code: "TR-1-S2", origin: "Makkah", destination: "Madinah", leg_date: "2026-12-21", departure_time: "10:00", arrival_time: "13:00", route_type: "intercity", status: "scheduled", pax_planned: 10, required_vehicle_count: 1 },
    ]);
    const res = await validateTripForConfirm(TID, TRIP_ID);
    expect(res).toEqual({ ok: true, issues: [] });
  });

  it("assertTripCanBeConfirmed throws AppError 422 with issues", async () => {
    mockQueryOne.mockResolvedValueOnce({ id: TRIP_ID, trip_number: "TR-1", no_of_pax: 10, vehicle_count: 1, flights: [] });
    mockQuery.mockResolvedValueOnce([
      { id: "leg-1", leg_no: 1, leg_code: "TR-1-S1", origin: "", destination: "Makkah", leg_date: "2026-12-20", departure_time: "10:00", arrival_time: "12:00", route_type: "intercity", status: "scheduled", pax_planned: 10, required_vehicle_count: 1 },
    ]);
    await expect(assertTripCanBeConfirmed(TID, TRIP_ID)).rejects.toMatchObject({
      statusCode: 422,
      message: "Trip has missing or conflicting leg details",
      errors: [expect.objectContaining({ field: "origin" })],
    });
  });
});

describe("D16 concurrent edit conflict + confirm gate", () => {
  it("refuses a stale save and names who changed the trip", async () => {
    mockQueryOne
      .mockResolvedValueOnce({ id: TRIP_ID, status: "scheduled", closing_status: "open", updated_at: "2026-12-20T08:00:00.000Z", updated_by: "user-2" })
      .mockResolvedValueOnce({ name: "Sara Ahmed" });
    await expect(updateTrip(TID, TRIP_ID, {
      notes: "x",
      expectedUpdatedAt: "2026-12-20T07:50:00.000Z",
    } as any, { userId: "user-1" })).rejects.toMatchObject({
      statusCode: 409,
      message: "This trip was changed by Sara Ahmed at 2026-12-20T08:00:00.000Z. Reload the trip before saving.",
    });
  });

  it("records updated_by when the actor saves (even without field changes)", async () => {
    mockQueryOne
      .mockResolvedValueOnce({ id: TRIP_ID, status: "scheduled", closing_status: "open", updated_at: "2026-12-20T08:00:00.000Z" })
      .mockResolvedValueOnce({ id: TRIP_ID, tenant_id: TID, trip_type: "regular", scheduled_date: "2026-12-20", scheduled_start_time: "08:00", status: "scheduled", updated_at: "2026-12-20T08:01:00Z" });
    mockQuery.mockResolvedValue([]);

    await updateTrip(TID, TRIP_ID, { expectedUpdatedAt: "2026-12-20T08:00:00.000Z" } as any, { userId: "user-1" });

    const updateCall = mockQuery.mock.calls.find(([sql]) => String(sql).includes("UPDATE trips SET"));
    expect(updateCall).toBeTruthy();
    expect(String(updateCall![0])).toContain("updated_by");
    expect(updateCall![1]).toEqual(["user-1", TRIP_ID, TID]);
  });

  it("setProgramStatus blocks confirming when legs are incomplete", async () => {
    mockQueryOne
      .mockResolvedValueOnce({ id: TRIP_ID, program_status: "quoted", trip_number: "TR-1", closing_status: "open" })
      .mockResolvedValueOnce({ id: TRIP_ID, trip_number: "TR-1", no_of_pax: 0, vehicle_count: 0, flights: [] });
    mockQuery.mockResolvedValueOnce([
      { id: "leg-1", leg_no: 1, leg_code: "TR-1-S1", origin: "", destination: "", leg_date: null, departure_time: null, status: "scheduled", pax_planned: 0, required_vehicle_count: 0 },
    ]);
    await expect(setProgramStatus(TID, TRIP_ID, { targetStatus: "confirmed" } as any)).rejects.toMatchObject({
      statusCode: 422,
      message: "Trip has missing or conflicting leg details",
    });
    expect(mockQuery.mock.calls.some(([sql]) => String(sql).includes("UPDATE trips SET program_status"))).toBe(false);
  });
});
