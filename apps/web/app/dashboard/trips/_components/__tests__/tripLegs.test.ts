import { describe, it, expect } from "vitest";
import { emptyLeg, computeLegs, mergeAutoLegs, sortLegs, shiftDateTime, normalizeSource } from "../tripLegs";

const flights = [
  { _key: "f-arrival", flightNo: "SV101", airline: "Saudia", from: "DEL", to: "Jeddah", date: "2026-12-01", time: "09:00", flightType: "arrival" },
];

const hotels = [
  { _key: "h-makkah", city: "Makkah", hotel: "Hilton Makkah", from: "2026-12-01", to: "2026-12-04" },
];

describe("trip leg helpers", () => {
  it("builds auto legs from flights and hotels", () => {
    const legs = computeLegs(flights, hotels);
    expect(legs).toHaveLength(2);
    expect(legs[0]).toMatchObject({ origin: "Jeddah", destination: "Hilton Makkah", legDate: "2026-12-01", source: "auto", routeType: "arrival", hotel: "Hilton Makkah" });
    expect(legs[1]).toMatchObject({ origin: "Hilton Makkah", destination: "Hilton Makkah ZIYARAH", legDate: "2026-12-02", departureTime: "07:00", source: "auto", routeType: "ziyarah", hotel: "Hilton Makkah" });
    expect(legs.every((l) => !!l.autoKey)).toBe(true);
  });

  it("keeps manually added legs when auto legs are recomputed", () => {
    const manual = { ...emptyLeg(), origin: "Makkah", destination: "Madinah", legDate: "2026-12-05", departureTime: "08:30" };
    const merged = mergeAutoLegs([manual], flights, hotels);
    expect(merged).toHaveLength(3);
    expect(merged.filter((l) => l.source === "manual")).toHaveLength(1);
    expect(merged[2]).toMatchObject({ origin: "Makkah", destination: "Madinah", legDate: "2026-12-05" });
  });

  it("drops empty manual rows so they do not pile up", () => {
    const merged = mergeAutoLegs([emptyLeg()], flights, hotels);
    expect(merged).toHaveLength(2);
    expect(merged.some((l) => !l.origin && !l.destination && !l.legDate)).toBe(false);
  });

  it("does not duplicate an auto leg after the user edits it", () => {
    const auto = computeLegs(flights, hotels);
    const edited = { ...auto[0], departureTime: "10:15", source: "manual" as const };
    const merged = mergeAutoLegs([edited, auto[1]], flights, hotels);
    expect(merged).toHaveLength(2);
    expect(merged.find((l) => l.origin === "Jeddah")?.departureTime).toBe("10:15");
  });

  it("sorts legs chronologically by date then time", () => {
    const sorted = sortLegs([
      { ...emptyLeg(), origin: "A", destination: "B", legDate: "2026-12-02", departureTime: "07:00" },
      { ...emptyLeg(), origin: "C", destination: "D", legDate: "2026-12-01", departureTime: "18:00" },
      { ...emptyLeg(), origin: "E", destination: "F", legDate: "2026-12-01", departureTime: "08:00" },
    ]);
    expect(sorted.map((l) => `${l.legDate} ${l.departureTime}`)).toEqual([
      "2026-12-01 08:00",
      "2026-12-01 18:00",
      "2026-12-02 07:00",
    ]);
  });

  it("shifts a date + time backwards across midnight, including month ends", () => {
    expect(shiftDateTime("2026-12-05", "01:30", -180)).toEqual({ date: "2026-12-04", time: "22:30" });
    expect(shiftDateTime("2026-12-01", "00:15", -180)).toEqual({ date: "2026-11-30", time: "21:15" });
    expect(shiftDateTime("2026-01-01", "02:00", -180)).toEqual({ date: "2025-12-31", time: "23:00" });
    expect(shiftDateTime("2026-12-05", "12:00", -180)).toEqual({ date: "2026-12-05", time: "09:00" });
    expect(shiftDateTime("2026-12-05", "", -180)).toEqual({ date: "2026-12-05", time: "" });
  });

  it("puts a departure pickup before the flight using the domestic exit buffer (120 min)", () => {
    const legs = computeLegs(
      [{ flightNo: "SV900", from: "Jeddah", date: "2026-12-05", time: "01:30", flightType: "departure" }],
      hotels
    );
    const pickup = legs.find((l) => l.routeType === "departure");
    expect(pickup).toMatchObject({ legDate: "2026-12-04", departureTime: "23:30" });
  });

  it("applies the 120 min domestic exit buffer for MED", () => {
    const legs = computeLegs(
      [{ flightNo: "SV901", from: "Madinah", date: "2026-12-05", time: "01:30", flightType: "departure" }],
      hotels
    );
    const pickup = legs.find((l) => l.routeType === "departure");
    // Madinah IATA = MED → 120 min domestic buffer → 01:30 - 120m = 23:30 on 2026-12-04
    expect(pickup).toMatchObject({ legDate: "2026-12-04", departureTime: "23:30" });
  });

  it("uses the 240 min international buffer for JED to Mumbai", () => {
    const legs = computeLegs(
      [{ flightNo: "SV902", from: "Jeddah", to: "Mumbai", date: "2026-12-05", time: "18:37", flightType: "departure" }],
      hotels
    );
    const pickup = legs.find((l) => l.routeType === "departure");
    expect(pickup).toMatchObject({ legDate: "2026-12-05", departureTime: "14:37", destination: "JED" });
  });

  it("uses the 120 min domestic buffer for MED to JED", () => {
    const legs = computeLegs(
      [{ flightNo: "SV903", from: "Madinah", to: "Jeddah", date: "2026-12-05", time: "18:37", flightType: "departure" }],
      hotels
    );
    const pickup = legs.find((l) => l.routeType === "departure");
    expect(pickup).toMatchObject({ legDate: "2026-12-05", departureTime: "16:37", destination: "MED" });
  });

  it("subtracts configured hotel-to-airport drive time from departure pickup", () => {
    const legs = computeLegs(
      [{ flightNo: "SV904", from: "Jeddah", to: "Mumbai", date: "2026-12-05", time: "18:37", flightType: "departure" }],
      hotels,
      undefined,
      { departureTravelMin: 30 }
    );
    const pickup = legs.find((l) => l.routeType === "departure");
    expect(pickup).toMatchObject({ legDate: "2026-12-05", departureTime: "14:07" });
  });

  it("applies company-configured departure buffers instead of the defaults", () => {
    const international = computeLegs(
      [{ flightNo: "SV905", from: "Jeddah", to: "Mumbai", date: "2026-12-05", time: "18:37", flightType: "departure" }],
      hotels,
      undefined,
      { departureBufferMin: { international: 300, domestic: 90 } }
    ).find((l) => l.routeType === "departure");
    expect(international).toMatchObject({ departureTime: "13:37" });

    const domestic = computeLegs(
      [{ flightNo: "SV906", from: "Jeddah", to: "Riyadh", date: "2026-12-05", time: "18:37", flightType: "departure" }],
      hotels,
      undefined,
      { departureBufferMin: { international: 300, domestic: 90 } }
    ).find((l) => l.routeType === "departure");
    expect(domestic).toMatchObject({ departureTime: "17:07" });
  });

  it("replaces an edited auto leg when its flight date changes, instead of duplicating it", () => {
    const auto = computeLegs(flights, hotels);
    const edited = { ...auto[0], departureTime: "10:15", source: "manual" as const };
    const moved = mergeAutoLegs([edited], [{ ...flights[0], date: "2026-12-02" }], hotels);

    const arrivals = moved.filter((l) => l.origin === "Jeddah");
    expect(arrivals).toHaveLength(1);
    // Jeddah = JED → 90 min arrival buffer: 09:00 + 90m = 10:30 on 2026-12-02
    expect(arrivals[0]).toMatchObject({ legDate: "2026-12-02", departureTime: "10:30" });
  });

  it("client acceptance: a 14:00 JED landing yields a 15:30 pickup (JED +90 min arrival buffer)", () => {
    const legs = computeLegs(
      [{ flightNo: "SV101", from: "DEL", to: "Jeddah", date: "2026-12-01", time: "14:00", flightType: "arrival" }],
      hotels
    );
    const arrival = legs.find((l) => l.routeType === "arrival");
    expect(arrival).toMatchObject({ legDate: "2026-12-01", departureTime: "15:30" });
  });

  it("applies a 60 min arrival buffer for non-JED airports (e.g. MED)", () => {
    const legs = computeLegs(
      [{ flightNo: "SV102", from: "Riyadh", to: "Madinah", date: "2026-12-01", time: "14:00", flightType: "arrival" }],
      hotels
    );
    const arrival = legs.find((l) => l.routeType === "arrival");
    // Madinah = MED → 60 min buffer: 14:00 + 60m = 15:00 on 2026-12-01
    expect(arrival).toMatchObject({ legDate: "2026-12-01", departureTime: "15:00" });
  });

  it("keeps an edited leg when only the flight number changes, since the route is unchanged", () => {
    const auto = computeLegs(flights, hotels);
    const edited = { ...auto[0], departureTime: "10:15", source: "manual" as const };
    const merged = mergeAutoLegs([edited], [{ ...flights[0], flightNo: "SV999" }], hotels);

    const arrivals = merged.filter((l) => l.origin === "Jeddah");
    expect(arrivals).toHaveLength(1);
    expect(arrivals[0].departureTime).toBe("10:15");
  });

  it("replaces an edited hotel leg when the hotel stay dates change", () => {
    const auto = computeLegs(flights, hotels);
    const ziyarah = auto.find((l) => l.destination.includes("ZIYARAH"))!;
    const edited = { ...ziyarah, departureTime: "08:30", source: "manual" as const };
    const merged = mergeAutoLegs([edited], flights, [{ ...hotels[0], from: "2026-12-02" }]);

    const ziyarahLegs = merged.filter((l) => l.destination.includes("ZIYARAH"));
    expect(ziyarahLegs).toHaveLength(1);
    expect(ziyarahLegs[0]).toMatchObject({ legDate: "2026-12-03", departureTime: "07:00" });
  });

  it("drops an edited derived leg when its flight row is deleted", () => {
    const auto = computeLegs(flights, hotels);
    const edited = { ...auto[0], departureTime: "10:15", source: "manual" as const };
    const merged = mergeAutoLegs([edited], [], hotels);

    expect(merged.some((l) => l.origin === "Jeddah")).toBe(false);
    expect(merged.every((l) => l.source === "auto")).toBe(true);
  });

  it("keeps a manually added leg even when all source rows are removed", () => {
    const manual = { ...emptyLeg(), origin: "Makkah", destination: "Madinah", legDate: "2026-12-05" };
    expect(mergeAutoLegs([manual], [], [])).toHaveLength(1);
  });

  it("normalises legacy flight/hotel sources to the API enum", () => {
    expect(normalizeSource("flight")).toBe("auto");
    expect(normalizeSource("hotel")).toBe("auto");
    expect(normalizeSource("auto")).toBe("auto");
    expect(normalizeSource("manual")).toBe("manual");
    expect(normalizeSource(undefined)).toBe("manual");
  });

  it("tags every generated leg with a route type the API accepts", () => {
    const legs = computeLegs(
      [
        { flightNo: "SV1", from: "DEL", to: "Jeddah", date: "2026-12-01", time: "09:00", flightType: "arrival" },
        { flightNo: "SV2", from: "Madinah", to: "DEL", date: "2026-12-06", time: "22:00", flightType: "departure" },
      ],
      [
        { city: "Makkah", hotel: "Hilton Makkah", from: "2026-12-01", to: "2026-12-04" },
        { city: "Madinah", hotel: "Anwar Madinah", from: "2026-12-04", to: "2026-12-06" },
      ],
    );
    const allowed = ["arrival", "departure", "intercity", "intracity", "transfer", "ziyarah"];
    expect(legs.every((l) => allowed.includes(l.routeType || ""))).toBe(true);
    expect(legs.map((l) => l.routeType)).toEqual(
      expect.arrayContaining(["arrival", "departure", "ziyarah", "transfer"]),
    );
  });

  it("gives identical flight rows distinct source ids when they have row keys", () => {
    const legs = computeLegs(
      [{ ...flights[0], _key: "f1" }, { ...flights[0], _key: "f2" }],
      hotels
    );
    const arrivals = legs.filter((l) => l.origin === "Jeddah");
    expect(arrivals).toHaveLength(2);
    expect(new Set(arrivals.map((l) => l.srcId)).size).toBe(2);
  });

  it("uses the tenant JED exit buffer for the arrival pickup", () => {
    const jedFlight = [
      { flightNo: "GA980", from: "DEL", to: "JED", date: "2026-12-01", time: "14:00", flightType: "arrival" },
    ];
    const arrival = (legs: ReturnType<typeof computeLegs>) =>
      legs.find((l) => l.routeType === "arrival")!;

    expect(arrival(computeLegs(jedFlight, hotels)).departureTime).toBe("15:30");

    const custom = arrival(computeLegs(jedFlight, hotels, { JED: 120, MED: 60, default: 60 }));
    expect(custom.departureTime).toBe("16:00");
  });

  it("uses the MED exit buffer and the default for an unlisted airport", () => {
    const medFlight = [
      { flightNo: "SV821", from: "DEL", to: "MED", date: "2026-12-06", time: "22:00", flightType: "arrival" },
    ];
    const med = computeLegs(medFlight, hotels, { JED: 90, MED: 45, default: 30 }).find(
      (l) => l.routeType === "arrival",
    )!;
    expect(med.departureTime).toBe("22:45");

    const ruhFlight = [
      { flightNo: "SV1", from: "DEL", to: "RUH", date: "2026-12-06", time: "10:00", flightType: "arrival" },
    ];
    const ruh = computeLegs(ruhFlight, hotels, { JED: 90, MED: 45, default: 30 }).find(
      (l) => l.routeType === "arrival",
    )!;
    expect(ruh.departureTime).toBe("10:30");
  });
});
