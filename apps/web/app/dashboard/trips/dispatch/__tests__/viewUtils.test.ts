import { afterEach, describe, it, expect, vi } from "vitest";
import { rangeForView, groupLegsByBus, groupLegsByDay, timelinePosition } from "../viewUtils";

const baseLeg = {
  id: "leg-1", tripId: "trip-1", tripNumber: "TR-2026-0034", legNo: 1, legCode: "TR-2026-0034-S1",
  origin: "JED", destination: "Makkah", legDate: "2026-12-15", departureTime: "08:00", arrivalTime: "10:00", status: "scheduled",
};

describe("dispatch view date ranges", () => {
  it("uses the selected date for day view", () => {
    expect(rangeForView("day", "2026-12-15")).toEqual({ startDate: "2026-12-15", endDate: "2026-12-15" });
  });

  it("uses Monday-Sunday for week view", () => {
    expect(rangeForView("week", "2026-12-15")).toEqual({ startDate: "2026-12-14", endDate: "2026-12-20" });
  });

  it("uses the full month for month view", () => {
    expect(rangeForView("month", "2026-12-15")).toEqual({ startDate: "2026-12-01", endDate: "2026-12-31" });
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("falls back to today instead of throwing when the selected date is empty or invalid", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-19T10:00:00Z"));

    expect(rangeForView("week", "")).toEqual({ startDate: "2026-12-14", endDate: "2026-12-20" });
    expect(rangeForView("month", "not-a-date")).toEqual({ startDate: "2026-12-01", endDate: "2026-12-31" });
    expect(rangeForView("day", "2026-02-31")).toEqual({ startDate: "2026-12-19", endDate: "2026-12-19" });
  });
});

describe("timeline grouping and positioning", () => {
  it("keeps multiple same-day legs on one vehicle", () => {
    const second = { ...baseLeg, id: "leg-2", departureTime: "14:00", arrivalTime: "16:00" };
    const groups = groupLegsByBus([
      { ...baseLeg, assignments: [{ busId: "bus-1", plateNumber: "ABC 1234" }] },
      { ...second, assignments: [{ busId: "bus-1", plateNumber: "ABC 1234" }] },
    ]);
    expect(groups.get("bus-1")).toHaveLength(2);
    expect(groups.get("bus-1")?.map((leg) => leg.id)).toEqual(["leg-1", "leg-2"]);
  });

  it("keeps unassigned legs separate", () => {
    const groups = groupLegsByBus([{ ...baseLeg, assignments: [] }]);
    expect(groups.get("unassigned")).toHaveLength(1);
  });

  it("groups month cards by leg date", () => {
    const groups = groupLegsByDay([baseLeg, { ...baseLeg, id: "leg-2" }, { ...baseLeg, id: "leg-3", legDate: "2026-12-16" }]);
    expect(groups.get("2026-12-15")).toHaveLength(2);
    expect(groups.get("2026-12-16")).toHaveLength(1);
  });

  it("positions legs on the hourly timeline and clamps overnight edges", () => {
    expect(timelinePosition(baseLeg)).toEqual({ column: 4, span: 3 });
    expect(timelinePosition({ ...baseLeg, departureTime: "02:00", arrivalTime: "04:00" })).toEqual({ column: 1, span: 1 });
    expect(timelinePosition({ ...baseLeg, departureTime: "22:00", arrivalTime: "23:30" })).toEqual({ column: 18, span: 2 });
  });
});
