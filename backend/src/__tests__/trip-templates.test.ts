const mockQuery = jest.fn();
const mockQueryOne = jest.fn();

jest.mock("../db", () => ({
  query: (...args: any[]) => mockQuery(...args),
  queryOne: (...args: any[]) => mockQueryOne(...args),
  transaction: (fn: any) => fn({ query: mockQuery, queryOne: mockQueryOne }),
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

import {
  listTripTemplates,
  getTripTemplate,
  buildLegsFromTemplate,
  saveTripAsTemplate,
  deleteTripTemplate,
  BUILTIN_TEMPLATES,
} from "../services/tripTemplateService";

const TID = "tenant-1";
const UID = "user-1";

beforeEach(() => {
  jest.resetAllMocks();
  mockQuery.mockResolvedValue([]);
  mockQueryOne.mockResolvedValue(null);
});

describe("D14 trip templates — built-ins + custom", () => {
  it("lists built-ins first, then active tenant templates", async () => {
    mockQuery.mockResolvedValueOnce([
      { id: "tpl-1", name: "My Umrah", description: "Custom", trip_type: "round", payload: { legs: [] }, created_at: "2026-12-01T00:00:00Z" },
    ]);
    const list = await listTripTemplates(TID);
    expect(list.slice(0, 3).map((t) => t.code)).toEqual(["full_programme", "arrival_only", "departure_only"]);
    expect(list[0]).toMatchObject({ isBuiltIn: true });
    expect(list).toHaveLength(4);
    expect(list[3]).toMatchObject({ id: "tpl-1", name: "My Umrah", isBuiltIn: false, code: null });
    expect(BUILTIN_TEMPLATES).toHaveLength(3);
  });

  it("resolves a built-in template without hitting the DB", async () => {
    const tpl = await getTripTemplate(TID, "full_programme");
    expect(tpl.name).toBe("Full Programme");
    expect(tpl.isBuiltIn).toBe(true);
    expect(mockQueryOne).not.toHaveBeenCalled();
  });

  it("builds a 5-leg full programme from 2 flights + 2 hotels in chronological order", async () => {
    const tpl = await getTripTemplate(TID, "full_programme");
    const result = await buildLegsFromTemplate(TID, tpl, {
      startDate: "2026-12-20",
      flights: [
        { _key: "f1", flightNo: "SV123", airline: "Saudia", from: "Cairo", to: "Jeddah", date: "2026-12-20", time: "10:00", flightType: "arrival", terminal: "T1", pax: 60 },
        { _key: "f2", flightNo: "SV456", airline: "Saudia", from: "Jeddah", to: "Cairo", date: "2026-12-26", time: "18:00", flightType: "departure", terminal: "T1" },
      ],
      hotels: [
        { _key: "h1", city: "Makkah", hotel: "Hilton Makkah", from: "2026-12-20", to: "2026-12-23" },
        { _key: "h2", city: "Madinah", hotel: "Anwar Madinah", from: "2026-12-23", to: "2026-12-26" },
      ],
      noOfPax: 60,
      vehicleType: "Bus",
      vehicleCount: 1,
    });
    expect(result.template.name).toBe("Full Programme");
    expect(result.legs.length).toBeGreaterThanOrEqual(5);
    const dates = result.legs.map((l: any) => l.legDate);
    expect([...dates].sort()).toEqual(dates);
    const types = result.legs.map((l: any) => l.routeType);
    expect(types).toContain("arrival");
    expect(types).toContain("ziyarah");
    expect(types).toContain("departure");
    expect(result.legs.some((l: any) => l.routeType === "transfer" || l.routeType === "intercity")).toBe(true);
    for (const leg of result.legs) {
      expect(leg.paxPlanned).toBe(60);
      expect(leg.source).toBe("auto");
      expect(leg.autoKey.startsWith("template|full_programme|")).toBe(true);
      expect(leg.vehicleRequirements).toEqual([{ vehicleType: "Bus", count: 1 }]);
      expect(leg.vehicleType).toBe("Bus");
      expect(leg.requiredVehicleCount).toBe(1);
    }
    const arrival = result.legs.find((l: any) => l.routeType === "arrival");
    expect(arrival.flightTerminal).toBe("T1");
  });

  it("builds arrival-only and departure-only templates from flights", async () => {
    const flights = [
      { _key: "a", flightNo: "SV1", from: "Cairo", to: "Jeddah", date: "2026-12-20", time: "10:00", flightType: "arrival" },
      { _key: "d", flightNo: "SV2", from: "Jeddah", to: "Cairo", date: "2026-12-26", time: "18:00", flightType: "departure" },
    ];
    const arrival = await buildLegsFromTemplate(TID, BUILTIN_TEMPLATES[1], {
      startDate: "2026-12-20",
      flights,
      hotels: [{ city: "Makkah", hotel: "Hilton", from: "2026-12-20", to: "2026-12-23" }],
    });
    expect(arrival.legs).toHaveLength(1);
    expect(arrival.legs[0].routeType).toBe("arrival");

    const departure = await buildLegsFromTemplate(TID, BUILTIN_TEMPLATES[2], {
      startDate: "2026-12-20",
      flights,
      hotels: [{ city: "Makkah", hotel: "Hilton", from: "2026-12-20", to: "2026-12-23" }],
    });
    expect(departure.legs).toHaveLength(1);
    expect(departure.legs[0].routeType).toBe("departure");
  });

  it("rebuilds custom templates by dayOffset and keeps hand-edited/manual legs", async () => {
    const custom = {
      id: "tpl-9",
      code: null,
      name: "My Flow",
      description: null,
      tripType: "round",
      isBuiltIn: false,
      payload: {
        vehicleType: "Hiace",
        vehicleCount: 2,
        legs: [
          { origin: "Jeddah", destination: "Makkah", dayOffset: 0, departureTime: "09:00", arrivalTime: "11:00", routeType: "arrival", luggage: "2 bags", specialRequests: "wheelchair", stops: [{ name: "Meeqat", time: "09:30" }], pickupPoint: "Airport T1", pickupMapLink: "https://maps.example/1", flightTerminal: "T1", vehicleRequirements: [{ vehicleType: "Bus", count: 1 }, { vehicleType: "Hiace", count: 1 }], notes: "VIP" },
          { origin: "Makkah", destination: "Madinah", dayOffset: 2, departureTime: "10:00", routeType: "intercity" },
        ],
      },
    };
    const manualLeg = { id: "leg-manual", origin: "Makkah", destination: "Extra", legDate: "2026-12-21", departureTime: "15:00", source: "manual" };
    const editedLeg = { id: "leg-edited", origin: "Makkah", destination: "Edited", legDate: "2026-12-22", departureTime: "16:00", source: "auto", editedManually: true };
    const staleAuto = { origin: "Old", destination: "Auto", legDate: "2026-12-20", departureTime: "08:00", source: "auto" };

    const result = await buildLegsFromTemplate(TID, custom as any, {
      startDate: "2026-12-20",
      noOfPax: 40,
      vehicleType: "Coaster",
      vehicleCount: 1,
      currentLegs: [manualLeg, editedLeg, staleAuto],
    });
    expect(result.keptManualCount).toBe(2);
    expect(result.legs.some((l: any) => l.id === "leg-manual")).toBe(true);
    expect(result.legs.some((l: any) => l.id === "leg-edited")).toBe(true);
    expect(result.legs.some((l: any) => l.destination === "Auto")).toBe(false);

    const generated = result.legs.filter((l: any) => l.source === "auto" && !l.editedManually);
    expect(generated).toHaveLength(2);
    expect(generated[0].legDate).toBe("2026-12-20");
    expect(generated[1].legDate).toBe("2026-12-22");
    expect(generated[0].vehicleRequirements).toEqual([{ vehicleType: "Bus", count: 1 }, { vehicleType: "Hiace", count: 1 }]);
    expect(generated[0].requiredVehicleCount).toBe(2);
    expect(generated[0].luggage).toBe("2 bags");
    expect(generated[0].stops).toEqual([{ name: "Meeqat", time: "09:30" }]);
    expect(generated[0].flightTerminal).toBe("T1");
    // legs without saved requirements take the requested default
    expect(generated[1].vehicleRequirements).toEqual([{ vehicleType: "Coaster", count: 1 }]);
    expect(generated[0].paxPlanned).toBe(40);
  });

  it("saves any trip as a template with dayOffset relative to scheduled date", async () => {
    mockQueryOne
      .mockResolvedValueOnce({ id: "trip-1", scheduled_date: "2026-12-20", vehicle_type: "Bus", vehicle_count: 2 })
      .mockResolvedValueOnce({ id: "tpl-new", name: "Copied", description: "desc", trip_type: "round", payload: {}, created_at: "2026-12-29T00:00:00Z" });
    mockQuery.mockResolvedValueOnce([
      { origin: "Jeddah", destination: "Makkah", leg_date: "2026-12-20", departure_time: "10:00:00", arrival_time: "12:00:00", route_type: "arrival", luggage: "1 bag", special_requests: null, stops: [{ name: "A" }], pickup_point: "T1", pickup_map_link: null, flight_terminal: "T1", vehicle_requirements: [{ vehicleType: "Bus", count: 1 }, { vehicleType: "Hiace", count: 1 }], notes: null, status: "scheduled" },
      { origin: "Makkah", destination: "Madinah", leg_date: "2026-12-22", departure_time: "09:00:00", arrival_time: "13:00:00", route_type: "intercity", status: "scheduled" },
    ]);

    const tpl = await saveTripAsTemplate(TID, UID, "trip-1", { name: "Copied", description: "desc" });
    expect(tpl.name).toBe("Copied");
    const insertCall = mockQueryOne.mock.calls[1];
    const payload = JSON.parse(insertCall[1][5]);
    expect(payload.vehicleType).toBe("Bus");
    expect(payload.legs).toHaveLength(2);
    expect(payload.legs[0]).toMatchObject({
      origin: "Jeddah", destination: "Makkah", dayOffset: 0, routeType: "arrival",
      luggage: "1 bag", pickupPoint: "T1", flightTerminal: "T1",
      stops: [{ name: "A" }],
      vehicleRequirements: [{ vehicleType: "Bus", count: 1 }, { vehicleType: "Hiace", count: 1 }],
    });
    expect(payload.legs[1].dayOffset).toBe(2);
  });

  it("soft-deletes a template", async () => {
    mockQueryOne.mockResolvedValueOnce({ id: "tpl-1" });
    const res = await deleteTripTemplate(TID, "tpl-1");
    expect(res).toEqual({ id: "tpl-1", deleted: true });
    expect(String(mockQueryOne.mock.calls[0][0])).toContain("is_active = false");
  });
});
