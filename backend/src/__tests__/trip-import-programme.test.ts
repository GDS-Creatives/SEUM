const mockQuery = jest.fn();
const mockQueryOne = jest.fn();
const mockClientQuery = jest.fn();
const mockRelease = jest.fn();
const mockConnect = jest.fn();

jest.mock("../db", () => ({
  query: (...args: any[]) => mockQuery(...args),
  queryOne: (...args: any[]) => mockQueryOne(...args),
  pool: { connect: (...args: any[]) => mockConnect(...args) },
}));

jest.mock("../services/companySettingsService", () => ({
  getTripSettings: () => Promise.resolve({
    exitBufferMin: {},
    departureBufferMin: {},
    timezone: "Asia/Riyadh",
  }),
}));

jest.mock("../services/locationTravelTimeService", () => ({
  lookupTravelTime: () => Promise.resolve(null),
}));

// eslint-disable-next-line @typescript-eslint/no-var-requires
const XLSX = require("xlsx");
import { importTrips } from "../services/tripImportService";

const TID = "tenant-1";
const UID = "user-1";
const YEAR = new Date().getFullYear();

const PROGRAMME_HEADERS = [
  "Group Name", "Group No", "Nusuk No", "Supervisor", "Supervisor Phone", "Agent",
  "Flights", "Hotels", "Pax", "Vehicle Type", "Vehicle Count", "Date", "Notes",
];

function buildProgrammeWorkbook(rows: any[][], headers: string[] = PROGRAMME_HEADERS) {
  const wb = XLSX.utils.book_new();
  const ws = XLSX.utils.aoa_to_sheet([headers, ...rows]);
  XLSX.utils.book_append_sheet(wb, ws, "Programme");
  return XLSX.write(wb, { type: "buffer", bookType: "xlsx" }) as Buffer;
}

const SPACE_ROW = [
  "Umrah Group 1", "G-100", "NSK-1", "Ahmed Ali", "+966500000000", "Al-Noor Travels",
  "SV123 2026-12-20 14:30 Jeddah Makkah arrival T1 pax:30; SV456 2026-12-26 18:00 Jeddah Cairo departure T1",
  "Makkah|Hilton|2026-12-20|2026-12-23; Madinah|Anwar|2026-12-23|2026-12-26",
  60, "Bus", 1, "2026-12-20", "VIP group",
];

function setupDb(opts: { duplicates?: any[]; agent?: any } = {}) {
  let numberCalls = 0;
  mockQueryOne.mockImplementation((sql: string) => {
    const s = String(sql);
    if (s.includes("FROM customers")) {
      return Promise.resolve(opts.agent === undefined ? { id: "AG-1", name: "Al-Noor Travels", company_name: "Al-Noor Travels" } : opts.agent);
    }
    return Promise.resolve(null);
  });
  mockQuery.mockResolvedValue(opts.duplicates || []);
  mockConnect.mockResolvedValue({ query: mockClientQuery, release: mockRelease });
  mockClientQuery.mockImplementation((sql: string) => {
    const s = String(sql);
    if (s.includes("SELECT trip_number")) {
      numberCalls += 1;
      return Promise.resolve(numberCalls === 1 ? { rows: [] } : { rows: [{ trip_number: `TR-${YEAR}-0001` }] });
    }
    return Promise.resolve({});
  });
  return { ins: (needle: string) => mockClientQuery.mock.calls.filter(([s]) => String(s).includes(needle)) };
}

beforeEach(() => {
  jest.resetAllMocks();
});

describe("D16 programme import — one row = one draft programme", () => {
  it("creates a draft trip with all 5 legs from 2 flights + 2 hotels", async () => {
    const { ins } = setupDb();
    const res = await importTrips(TID, buildProgrammeWorkbook([SPACE_ROW]), UID);
    expect(res.success).toBe(true);
    expect(res.createdCount).toBe(1);
    expect(res.createdTrips).toEqual([{ tripId: expect.any(String), tripNumber: `TR-${YEAR}-0001`, groupNo: "G-100" }]);
    expect(res.duplicates).toEqual([]);

    const tripInserts = ins("INSERT INTO trips");
    expect(tripInserts).toHaveLength(1);
    const tp = tripInserts[0][1];
    expect(String(tripInserts[0][0])).toContain("program_status");
    expect(tp[3]).toBe(`TR-${YEAR}-0001`);
    expect(tp[4]).toBe("2026-12-20");
    expect(tp[8]).toBe("Umrah Group 1");
    expect(tp[9]).toBe("Bus");
    expect(tp[10]).toBe(1);
    expect(tp[12]).toBe("AG-1");
    expect(tp[13]).toBe("G-100");
    expect(tp[14]).toBe("Ahmed Ali");
    expect(tp[15]).toBe("+966500000000");
    expect(tp[16]).toBe(60);
    expect(JSON.parse(tp[17])).toEqual({ groupNo: "NSK-1" });
    const flights = JSON.parse(tp[18]);
    expect(flights).toHaveLength(2);
    expect(flights[0]).toMatchObject({ flightNo: "SV123", date: "2026-12-20", time: "14:30", from: "Jeddah", to: "Makkah", flightType: "arrival", terminal: "T1", pax: 30 });
    expect(flights[1]).toMatchObject({ flightNo: "SV456", flightType: "departure" });
    const hotels = JSON.parse(tp[19]);
    expect(hotels).toHaveLength(2);
    expect(hotels[0]).toEqual({ city: "Makkah", hotel: "Hilton", from: "2026-12-20", to: "2026-12-23" });
    expect(tp[20]).toBe("VIP group");

    const legInserts = ins("INSERT INTO trip_legs");
    expect(legInserts).toHaveLength(5);
    const lockCall = mockClientQuery.mock.calls.find(([s]) => String(s).includes("pg_advisory_xact_lock"));
    expect(lockCall).toBeTruthy();
    expect(lockCall![1]).toEqual([`trip-number:${TID}:${YEAR}`]);
    const legSql = String(legInserts[0][0]);
    expect(legSql).toContain("flight_terminal");
    expect(legSql).toContain("vehicle_requirements");
    const legParams = legInserts.map((c) => c[1]);
    // chronological: arrival flight, ziyarah, transfer, ziyarah, departure flight
    expect(legParams[0][7]).toBe("2026-12-20");
    expect(legParams[0][11]).toBe("arrival");
    expect(legParams[0][28]).toBe("T1");
    expect(legParams[4][11]).toBe("departure");
    expect(legParams.some((p) => p[20] === 30)).toBe(true);
    expect(legParams.some((p) => p[20] === 60)).toBe(true);
  });

  it("supports pipe-format flights and space-format hotel ranges", async () => {
    const { ins } = setupDb();
    const rows = [[
      "Pipe Group", "G-200", "", "", "", "Al-Noor Travels",
      "SV999|2026-12-20|10:00|Cairo|Jeddah|arrival|T2|40",
      "Makkah Hilton 2026-12-20..2026-12-22",
      40, "Coaster", 1, "2026-12-20", "",
    ]];
    const res = await importTrips(TID, buildProgrammeWorkbook(rows), UID);
    expect(res.success).toBe(true);
    const tp = ins("INSERT INTO trips")[0][1];
    const flights = JSON.parse(tp[18]);
    expect(flights[0]).toMatchObject({ flightNo: "SV999", date: "2026-12-20", time: "10:00", from: "Cairo", to: "Jeddah", flightType: "arrival", terminal: "T2", pax: 40 });
    const hotels = JSON.parse(tp[19]);
    expect(hotels[0]).toEqual({ city: "Makkah", hotel: "Hilton", from: "2026-12-20", to: "2026-12-22" });
  });

  it("skips a duplicate row, reports the existing trip, and creates it again with allowDuplicates", async () => {
    const dupRow = {
      id: "trip-existing",
      trip_number: "TR-2026-0009",
      trip_title: "Umrah Group 1",
      group_no: "G-100",
      scheduled_date: "2026-12-20",
      agent_name: "Al-Noor Travels",
      nusuk_info: { groupNo: "NSK-1" },
      flights: [{ flightType: "arrival", flightNo: "SV123", date: "2026-12-20" }],
      legs: [],
    };
    setupDb({ duplicates: [dupRow] });
    const buf = buildProgrammeWorkbook([SPACE_ROW]);

    const res = await importTrips(TID, buf, UID);
    expect(res.success).toBe(true);
    expect(res.createdCount).toBe(0);
    expect(res.created).toEqual([]);
    expect(res.duplicates).toHaveLength(1);
    expect(res.duplicates![0]).toMatchObject({
      row: 2,
      existingTripId: "trip-existing",
      existingTripNumber: "TR-2026-0009",
    });
    expect(res.duplicates![0].reasons.length).toBeGreaterThan(0);
    expect(mockConnect).not.toHaveBeenCalled();

    // "Import anyway" re-runs with allowDuplicates=true.
    setupDb({ duplicates: [dupRow] });
    const res2 = await importTrips(TID, buf, UID, { allowDuplicates: true });
    expect(res2.success).toBe(true);
    expect(res2.createdCount).toBe(1);
    expect(res2.duplicates).toEqual([]);
    expect(mockClientQuery.mock.calls.some(([s]) => String(s).includes("INSERT INTO trips"))).toBe(true);
  });

  it("flags duplicates even when the agent cell does not resolve to a customer", async () => {
    const dupRow = {
      id: "trip-any-agent",
      trip_number: "TR-2026-0011",
      trip_title: "Umrah Group 1",
      group_no: "G-100",
      scheduled_date: "2026-12-20",
      agent_name: "Other Agency",
      nusuk_info: { groupNo: "NSK-1" },
      flights: [{ flightType: "arrival", flightNo: "SV123", date: "2026-12-20" }],
      legs: [],
    };
    setupDb({ agent: null, duplicates: [dupRow] });
    const res = await importTrips(TID, buildProgrammeWorkbook([SPACE_ROW]), UID);
    expect(res.success).toBe(true);
    expect(res.createdCount).toBe(0);
    expect(res.duplicates).toHaveLength(1);
    expect(res.duplicates![0]).toMatchObject({
      row: 2,
      existingTripId: "trip-any-agent",
      existingTripNumber: "TR-2026-0011",
    });
    expect(res.duplicates![0].reasons.some((r) => /any agent/i.test(r))).toBe(true);
    expect(mockConnect).not.toHaveBeenCalled();
    const dupQuery = mockQuery.mock.calls.find(([s]) => String(s).includes("FROM trips t"));
    expect(dupQuery).toBeTruthy();
    expect(String(dupQuery![0])).not.toContain("AND t.agent_id =");
  });

  it("propagates duplicate-check failures instead of silently importing", async () => {
    setupDb();
    mockQuery.mockRejectedValueOnce(new Error("duplicate check db down"));
    await expect(importTrips(TID, buildProgrammeWorkbook([SPACE_ROW]), UID)).rejects.toThrow("duplicate check db down");
    expect(mockConnect).not.toHaveBeenCalled();
  });

  it("returns per-row errors for invalid programme cells without creating anything", async () => {
    setupDb();
    const rows = [[
      "Bad Group", "G-300", "", "", "", "Al-Noor Travels",
      "not-a-flight-date", "Makkah|Hilton|bad|2026-12-22",
      10, "Bus", 1, "not-a-date", "",
    ]];
    const res = await importTrips(TID, buildProgrammeWorkbook(rows), UID);
    expect(res.success).toBe(false);
    expect(res.errors.some((e) => e.field === "flights")).toBe(true);
    expect(res.errors.some((e) => e.field === "hotels")).toBe(true);
    expect(res.errors.some((e) => e.field === "scheduled_date")).toBe(true);
    expect(mockConnect).not.toHaveBeenCalled();
  });
});
