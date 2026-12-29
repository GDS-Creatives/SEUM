import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import DailyDispatchPage from "@/app/dashboard/trips/dispatch/page";
import { dictionaries } from "@/lib/i18n";
import { dispatchBoardAr, dispatchBoardEn } from "@/lib/i18n/dict.dispatchBoard";
import { assignmentChangesAr, assignmentChangesEn } from "@/lib/i18n/dict.assignmentChanges";

// The orchestrator registers dict.dispatchBoard in dictionaries.ts; mirror that
// merge here so the page's real `t()` resolves these keys in isolation.
Object.assign(dictionaries.en, dispatchBoardEn);
Object.assign(dictionaries.ar, dispatchBoardAr);
Object.assign(dictionaries.en, assignmentChangesEn);
Object.assign(dictionaries.ar, assignmentChangesAr);

const nav = vi.hoisted(() => ({
  searchParams: new URLSearchParams(),
  push: vi.fn(),
  replace: vi.fn(),
}));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: nav.push, replace: nav.replace }),
  useSearchParams: () => nav.searchParams,
}));

vi.mock("@/components/LegAssignModal", () => ({ default: () => null }));
vi.mock("@/components/DriverCalendarView", () => ({ default: () => null }));

const mockFetch = vi.fn();
vi.stubGlobal("fetch", mockFetch);

const today = new Date().toISOString().slice(0, 10);
const twoDaysLater = new Date(Date.now() + 2 * 86400000).toISOString().slice(0, 10);

function dispatchParams(): URLSearchParams[] {
  return mockFetch.mock.calls
    .map(([url]) => new URL(String(url)))
    .filter((url) => url.pathname.endsWith("/operations/dispatch"))
    .map((url) => url.searchParams);
}

function makeLeg(overrides: Record<string, any> = {}) {
  return {
    id: "leg-1", legNo: 1, legCode: "TR-2026-0035-S1", tripId: "trip-35", tripNumber: "TR-2026-0035",
    tripTitle: null, tripStatus: "scheduled", routeName: null, agentId: null, agentName: null,
    legDate: today, departureTime: "09:00", arrivalTime: "12:00", routeType: "ziyarah", notes: null,
    status: "scheduled", requiredVehicleCount: 1, vehicleType: "Bus", passengerCount: 50,
    assignments: [], assignedBusCount: 0, assignedDriverCount: 0, totalCapacity: 0, warnings: [],
    ...overrides,
  };
}

function dispatchResponse(data: any[]) {
  return {
    ok: true,
    json: () => Promise.resolve({ success: true, data, meta: { total: data.length, page: 1, pageSize: 50 } }),
  };
}

function emptyResponse() {
  return { ok: true, json: () => Promise.resolve({ success: true, data: [] }) };
}

beforeEach(() => {
  vi.clearAllMocks();
  nav.searchParams = new URLSearchParams();
  vi.stubGlobal("localStorage", {
    getItem: () => "mock-token",
    setItem: () => {},
    removeItem: () => {},
  });
  mockFetch.mockResolvedValue({
    json: () => Promise.resolve({ success: true, data: [], meta: { total: 0, page: 1, pageSize: 50 } }),
  });
});

describe("DailyDispatchPage date filters", () => {
  it("requests all upcoming legs without adding an end date by default", async () => {
    render(<DailyDispatchPage />);

    await waitFor(() => expect(dispatchParams()).toHaveLength(1));
    const params = dispatchParams()[0];
    expect(params.get("startDate")).toBe(today);
    expect(params.has("endDate")).toBe(false);
  });

  it("preserves an explicitly entered date range", async () => {
    const { container } = render(<DailyDispatchPage />);
    await waitFor(() => expect(dispatchParams()).toHaveLength(1));

    const dateInputs = container.querySelectorAll<HTMLInputElement>('input[type="date"]:not([aria-label])');
    expect(dateInputs).toHaveLength(2);
    fireEvent.change(dateInputs[0], { target: { value: "2026-12-01" } });
    fireEvent.change(dateInputs[1], { target: { value: "2026-12-15" } });

    await waitFor(() => {
      expect(dispatchParams().some((params) =>
        params.get("startDate") === "2026-12-01" && params.get("endDate") === "2026-12-15"
      )).toBe(true);
    });
  });

  it("keeps the Today and Today +2 shortcuts as bounded filters", async () => {
    render(<DailyDispatchPage />);
    await waitFor(() => expect(dispatchParams()).toHaveLength(1));

    fireEvent.click(screen.getByRole("button", { name: "Today +2" }));
    await waitFor(() => {
      expect(dispatchParams().some((params) =>
        params.get("startDate") === today && params.get("endDate") === twoDaysLater
      )).toBe(true);
    });

    fireEvent.click(screen.getByRole("button", { name: /^Today$/ }));
    await waitFor(() => {
      expect(dispatchParams().some((params) =>
        params.get("startDate") === today && params.get("endDate") === today
      )).toBe(true);
    });
  });

  it("ignores an older dispatch response that arrives after a newer one", async () => {
    let resolveFirst!: (value: any) => void;
    const firstResponse = new Promise((resolve) => { resolveFirst = resolve; });
    let dispatchCalls = 0;

    const leg = (code: string) => ({
      id: `leg-${code}`, legNo: 1, legCode: code, tripId: "trip-1", tripNumber: "TR-2026-0001",
      agentName: null, legDate: today, departureTime: null, arrivalTime: null,
      origin: "Jeddah", destination: "Makkah", passengerCount: 10,
      assignedBusCount: 0, requiredVehicleCount: 1, assignedDriverCount: 0,
      assignments: [], status: "scheduled", warnings: [],
    });
    const response = (data: any[]) => ({
      json: () => Promise.resolve({ success: true, data, meta: { total: data.length, page: 1, pageSize: 50 } }),
    });

    mockFetch.mockReset();
    mockFetch.mockImplementation((url: any) => {
      if (String(url).includes("/operations/dispatch")) {
        dispatchCalls += 1;
        return dispatchCalls === 1 ? firstResponse : Promise.resolve(response([leg("NEW-LEG")]));
      }
      return Promise.resolve(response([]));
    });

    const { container } = render(<DailyDispatchPage />);
    await waitFor(() => expect(dispatchCalls).toBe(1));

    const dateInputs = container.querySelectorAll<HTMLInputElement>('input[type="date"]:not([aria-label])');
    fireEvent.change(dateInputs[0], { target: { value: "2026-12-20" } });
    await waitFor(() => expect(dispatchCalls).toBeGreaterThan(1));
    await waitFor(() => expect(screen.getByText("NEW-LEG")).toBeTruthy());

    resolveFirst(response([leg("OLD-LEG")]));

    await waitFor(() => {
      expect(screen.queryByText("OLD-LEG")).toBeNull();
      expect(screen.getByText("NEW-LEG")).toBeTruthy();
    });
  });

  it("ignores clearing the view date input instead of crashing", async () => {
    const { container } = render(<DailyDispatchPage />);
    await waitFor(() => expect(dispatchParams()).toHaveLength(1));

    const viewDate = container.querySelector<HTMLInputElement>('input[type="date"][aria-label]');
    expect(viewDate).toBeTruthy();
    expect(() => fireEvent.change(viewDate!, { target: { value: "" } })).not.toThrow();
    expect(viewDate!.value).toBe(today);
    expect(dispatchParams().some((params) => params.get("startDate") === "")).toBe(false);
  });

  it("shows the server refusal next to the status buttons when a leg cannot start", async () => {
    const leg = {
      id: "leg-s2", legNo: 3, legCode: "TR-2026-0035-S2", tripId: "trip-35", tripNumber: "TR-2026-0035",
      tripTitle: null, tripStatus: "scheduled", routeName: null, agentId: null, agentName: null,
      legDate: today, departureTime: "09:00", arrivalTime: "12:00", routeType: "ziyarah", notes: null,
      status: "scheduled", requiredVehicleCount: 2, vehicleType: "Bus", passengerCount: 50,
      assignments: [{ id: "a-1", busId: "bus-1", plateNumber: "STU 9012", driverId: "d-1", driverName: "Mohammed Ali" }],
      assignedBusCount: 1, assignedDriverCount: 1, totalCapacity: 53, warnings: [],
    };
    mockFetch.mockReset();
    mockFetch.mockImplementation((url: any, init?: any) => {
      const target = String(url);
      if (target.includes("/operations/dispatch")) {
        return Promise.resolve({
          ok: true,
          json: () => Promise.resolve({ success: true, data: [leg], meta: { total: 1, page: 1, pageSize: 50 } }),
        });
      }
      if (target.includes("/operations/trip-legs/leg-s2/status")) {
        expect(init?.method).toBe("PATCH");
        return Promise.resolve({
          ok: false,
          status: 422,
          json: () => Promise.resolve({
            success: false,
            error: { code: "ASSIGN_MORE_VEHICLES", message: "1 of 2 required vehicles assigned." },
          }),
        });
      }
      return Promise.resolve({ ok: true, json: () => Promise.resolve({ success: true, data: [] }) });
    });

    render(<DailyDispatchPage />);
    await waitFor(() => expect(screen.getByText("TR-2026-0035")).toBeTruthy());

    fireEvent.click(screen.getByRole("button", { name: "En Route" }));

    await waitFor(() => {
      expect(screen.getByRole("alert").textContent).toContain("1 of 2 required vehicles assigned.");
    });
  });
});

describe("DailyDispatchPage leg workflow actions (B25)", () => {
  it("offers the right next step for delayed legs using preDelayStatus (B25)", async () => {
    const legs = [
      makeLeg({ id: "leg-d-scheduled", legCode: "DELAY-SCHED", status: "delayed", preDelayStatus: "scheduled", legNo: 1 }),
      makeLeg({ id: "leg-d-assigned", legCode: "DELAY-ASSIGNED", status: "delayed", preDelayStatus: "assigned", legNo: 2 }),
      makeLeg({ id: "leg-d-enroute", legCode: "DELAY-ENROUTE", status: "delayed", preDelayStatus: "en_route", legNo: 3 }),
      makeLeg({ id: "leg-d-fallback", legCode: "DELAY-FALLBACK", status: "delayed", preDelayStatus: null, legNo: 4 }),
      makeLeg({ id: "leg-assigned", legCode: "LEG-ASSIGNED", status: "assigned", legNo: 5 }),
    ];

    mockFetch.mockReset();
    mockFetch.mockImplementation((url: any) => {
      if (String(url).includes("/operations/dispatch")) return Promise.resolve(dispatchResponse(legs));
      return Promise.resolve(emptyResponse());
    });

    render(<DailyDispatchPage />);
    await waitFor(() => expect(screen.getByText("DELAY-SCHED")).toBeTruthy());

    const expected: [string, string][] = [
      ["DELAY-SCHED", "En Route"],
      ["DELAY-ASSIGNED", "En Route"],
      ["DELAY-ENROUTE", "At pickup"],
      ["DELAY-FALLBACK", "At pickup"],
      ["LEG-ASSIGNED", "En Route"],
    ];
    const allLabels = ["En Route", "At pickup", "Picked up", "Completed"];
    for (const [code, label] of expected) {
      const row = within(screen.getByText(code).closest("tr")!);
      expect(row.getByRole("button", { name: label })).toBeTruthy();
      for (const other of allLabels) {
        if (other !== label) expect(row.queryByRole("button", { name: other })).toBeNull();
      }
    }
  });

  it("shows only the next valid step for each leg status", async () => {
    const statuses: [string, string, string][] = [
      ["scheduled", "LEG-SCHED", "En Route"],
      ["en_route", "LEG-ENROUTE", "At pickup"],
      ["at_pickup", "LEG-ATPICKUP", "Picked up"],
      ["picked_up", "LEG-PICKEDUP", "Completed"],
    ];
    const legs = statuses.map(([status, code], index) => makeLeg({
      id: `leg-${status}`, legCode: code, status, legNo: index + 1,
    }));
    legs.push(makeLeg({ id: "leg-completed", legCode: "LEG-COMPLETED", status: "completed", legNo: 5 }));
    legs.push(makeLeg({ id: "leg-cancelled", legCode: "LEG-CANCELLED", status: "cancelled", legNo: 6 }));

    mockFetch.mockReset();
    mockFetch.mockImplementation((url: any) => {
      if (String(url).includes("/operations/dispatch")) return Promise.resolve(dispatchResponse(legs));
      return Promise.resolve(emptyResponse());
    });

    render(<DailyDispatchPage />);
    await waitFor(() => expect(screen.getByText("LEG-SCHED")).toBeTruthy());

    const labels = ["En Route", "At pickup", "Picked up", "Completed"];
    for (const [, code, expected] of statuses) {
      const row = within(screen.getByText(code).closest("tr")!);
      expect(row.getByRole("button", { name: expected })).toBeTruthy();
      for (const label of labels) {
        if (label !== expected) expect(row.queryByRole("button", { name: label })).toBeNull();
      }
      expect(row.getByRole("button", { name: "Cancel" })).toBeTruthy();
    }
    for (const code of ["LEG-COMPLETED", "LEG-CANCELLED"]) {
      const row = within(screen.getByText(code).closest("tr")!);
      for (const label of labels) expect(row.queryByRole("button", { name: label })).toBeNull();
      expect(row.queryByRole("button", { name: "Cancel" })).toBeNull();
    }
  });

  it("asks for the actual passenger count when marking picked up and sends paxActual", async () => {
    const leg = makeLeg({ id: "leg-pickup", legCode: "LEG-PICKUP", status: "at_pickup", passengerCount: 48 });
    const patchBodies: any[] = [];
    mockFetch.mockReset();
    mockFetch.mockImplementation((url: any, init?: any) => {
      const target = String(url);
      if (target.includes("/operations/dispatch")) return Promise.resolve(dispatchResponse([leg]));
      if (target.includes("/operations/trip-legs/leg-pickup/status")) {
        patchBodies.push(JSON.parse(String(init?.body)));
        return Promise.resolve({
          ok: true,
          json: () => Promise.resolve({ success: true, data: { ...leg, status: "picked_up" } }),
        });
      }
      return Promise.resolve(emptyResponse());
    });

    render(<DailyDispatchPage />);
    await waitFor(() => expect(screen.getByText("LEG-PICKUP")).toBeTruthy());

    fireEvent.click(screen.getByRole("button", { name: "Picked up" }));
    const input = screen.getByLabelText("Actual passengers") as HTMLInputElement;
    expect(input.value).toBe("48");

    fireEvent.change(input, { target: { value: "45.5" } });
    fireEvent.click(screen.getByRole("button", { name: "Confirm" }));
    await waitFor(() => {
      expect(screen.getByRole("alert").textContent).toContain("Enter a whole number");
    });
    expect(patchBodies).toHaveLength(0);

    fireEvent.change(input, { target: { value: "46" } });
    fireEvent.click(screen.getByRole("button", { name: "Confirm" }));
    await waitFor(() => expect(patchBodies).toEqual([{ status: "picked_up", paxActual: 46 }]));
  });

  it("requires a cancel reason and sends it when cancelling a leg", async () => {
    const leg = makeLeg({ id: "leg-cancel", legCode: "LEG-CANCEL", status: "scheduled" });
    const patchBodies: any[] = [];
    mockFetch.mockReset();
    mockFetch.mockImplementation((url: any, init?: any) => {
      const target = String(url);
      if (target.includes("/operations/dispatch")) return Promise.resolve(dispatchResponse([leg]));
      if (target.includes("/operations/trip-legs/leg-cancel/status")) {
        patchBodies.push(JSON.parse(String(init?.body)));
        return Promise.resolve({
          ok: true,
          json: () => Promise.resolve({ success: true, data: { ...leg, status: "cancelled" } }),
        });
      }
      return Promise.resolve(emptyResponse());
    });

    render(<DailyDispatchPage />);
    await waitFor(() => expect(screen.getByText("LEG-CANCEL")).toBeTruthy());

    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    const reasonInput = screen.getByLabelText("Cancellation reason (min 3 characters)");
    const confirmBtn = screen.getByRole("button", { name: "Confirm" }) as HTMLButtonElement;
    expect(confirmBtn.disabled).toBe(true);
    fireEvent.change(reasonInput, { target: { value: "Group cancelled" } });
    expect(confirmBtn.disabled).toBe(false);
    fireEvent.click(confirmBtn);
    await waitFor(() => expect(patchBodies).toEqual([{ status: "cancelled", cancelReason: "Group cancelled" }]));
  });
});

describe("DailyDispatchPage bus in-use chip (B27)", () => {
  it("shows In use for an active leg's bus and Available for an idle leg's bus", async () => {
    const activeLeg = makeLeg({
      id: "leg-active", legCode: "LEG-ACTIVE", status: "en_route",
      assignments: [{ id: "a-1", busId: "bus-1", plateNumber: "STU 9012", driverId: "d-1", driverName: "Mohammed Ali" }],
      assignedBusCount: 1, assignedDriverCount: 1,
    });
    const idleLeg = makeLeg({
      id: "leg-idle", legCode: "LEG-IDLE", status: "scheduled", legNo: 2,
      assignments: [{ id: "a-2", busId: "bus-2", plateNumber: "STU 4455", driverId: "d-2", driverName: "Ali" }],
      assignedBusCount: 1, assignedDriverCount: 1,
    });

    mockFetch.mockReset();
    mockFetch.mockImplementation((url: any) => {
      const target = String(url);
      if (target.includes("/operations/dispatch")) return Promise.resolve(dispatchResponse([activeLeg, idleLeg]));
      if (target.includes("/operations/buses/availability")) {
        expect(new URL(target).searchParams.get("date")).toBe(today);
        return Promise.resolve({
          ok: true,
          json: () => Promise.resolve({
            success: true,
            data: [
              { id: "bus-1", plateNumber: "STU 9012", make: null, model: null, vehicleType: "Bus", capacitySeated: 53, status: "available", conflictingLeg: null },
              { id: "bus-2", plateNumber: "STU 4455", make: null, model: null, vehicleType: "Bus", capacitySeated: 53, status: "available", conflictingLeg: null },
            ],
          }),
        });
      }
      return Promise.resolve(emptyResponse());
    });

    render(<DailyDispatchPage />);
    await waitFor(() => expect(screen.getByText("LEG-ACTIVE")).toBeTruthy());

    const activeRow = within(screen.getByText("LEG-ACTIVE").closest("tr")!);
    const idleRow = within(screen.getByText("LEG-IDLE").closest("tr")!);
    await waitFor(() => expect(activeRow.getByText("In use")).toBeTruthy());
    expect(activeRow.queryByText("Available")).toBeNull();
    await waitFor(() => expect(idleRow.getByText("Available")).toBeTruthy());
  });

  it("shows Available when a scheduled leg's bus is busy only for that same leg (B27)", async () => {
    const ownReservationLeg = makeLeg({
      id: "leg-own", legCode: "LEG-OWN", status: "scheduled",
      assignments: [{ id: "a-1", busId: "bus-1", plateNumber: "STU 9012", driverId: "d-1", driverName: "Mohammed Ali" }],
      assignedBusCount: 1, assignedDriverCount: 1,
    });
    const otherConflictLeg = makeLeg({
      id: "leg-other", legCode: "LEG-OTHER", status: "scheduled", legNo: 2,
      assignments: [{ id: "a-2", busId: "bus-2", plateNumber: "STU 4455", driverId: "d-2", driverName: "Ali" }],
      assignedBusCount: 1, assignedDriverCount: 1,
    });

    mockFetch.mockReset();
    mockFetch.mockImplementation((url: any) => {
      const target = String(url);
      if (target.includes("/operations/dispatch")) return Promise.resolve(dispatchResponse([ownReservationLeg, otherConflictLeg]));
      if (target.includes("/operations/buses/availability")) {
        return Promise.resolve({
          ok: true,
          json: () => Promise.resolve({
            success: true,
            data: [
              { id: "bus-1", plateNumber: "STU 9012", make: null, model: null, vehicleType: "Bus", capacitySeated: 53, status: "busy", conflictingLeg: "LEG-OWN" },
              { id: "bus-2", plateNumber: "STU 4455", make: null, model: null, vehicleType: "Bus", capacitySeated: 53, status: "busy", conflictingLeg: "SOME-OTHER-LEG" },
            ],
          }),
        });
      }
      return Promise.resolve(emptyResponse());
    });

    const { container } = render(<DailyDispatchPage />);
    await waitFor(() => expect(screen.getByText("LEG-OWN")).toBeTruthy());

    const ownRow = within(screen.getByText("LEG-OWN").closest("tr")!);
    await waitFor(() => expect(ownRow.getByText("Available")).toBeTruthy());
    expect(ownRow.queryByText("Busy")).toBeNull();

    const otherRow = within(screen.getByText("LEG-OTHER").closest("tr")!);
    await waitFor(() => expect(otherRow.getByText("Busy")).toBeTruthy());

    // Day-view timeline header uses the same own-reservation rule.
    fireEvent.click(screen.getByRole("button", { name: "Day" }));
    await waitFor(() => {
      const header = screen.getByText("STU 9012").parentElement!;
      expect(header.textContent).toContain("Available");
      expect(header.textContent).not.toContain("Busy");
    });
    const otherHeader = screen.getByText("STU 4455").parentElement!;
    expect(otherHeader.textContent).toContain("Busy");
    expect(container.querySelector('[data-highlighted="true"]')).toBeNull();
  });
});

describe("DailyDispatchPage trip link (B29)", () => {
  it("opens on the linked leg's date, filters to the trip and highlights the leg", async () => {
    nav.searchParams = new URLSearchParams("tripId=trip-35&legId=leg-s5");
    const targetLeg = makeLeg({
      id: "leg-s5", legCode: "TR-2026-0035-S5", tripId: "trip-35", tripNumber: "TR-2026-0035",
      legDate: "2026-12-22", status: "en_route", legNo: 5,
    });
    const otherLeg = makeLeg({
      id: "leg-other", legCode: "TR-2026-0099-S1", tripId: "trip-99", tripNumber: "TR-2026-0099",
      legDate: "2026-12-22", status: "scheduled", legNo: 1,
    });

    mockFetch.mockReset();
    mockFetch.mockImplementation((url: any) => {
      const target = String(url);
      if (target.endsWith("/operations/trips/trip-35")) {
        return Promise.resolve({
          ok: true,
          json: () => Promise.resolve({
            success: true,
            data: {
              trip: {
                id: "trip-35", tripNumber: "TR-2026-0035", scheduledDate: "2026-12-20",
                legs: [
                  { id: "leg-s4", legCode: "TR-2026-0035-S4", legDate: "2026-12-21", status: "completed" },
                  { id: "leg-s5", legCode: "TR-2026-0035-S5", legDate: "2026-12-22", status: "en_route" },
                ],
              },
            },
          }),
        });
      }
      if (target.includes("/operations/dispatch")) return Promise.resolve(dispatchResponse([targetLeg, otherLeg]));
      return Promise.resolve(emptyResponse());
    });

    render(<DailyDispatchPage />);
    await waitFor(() => expect(screen.getByText("TR-2026-0035-S5")).toBeTruthy());

    // Week view around Tuesday 2026-12-22 is Mon 21 - Sun 27.
    const params = dispatchParams();
    expect(params).toHaveLength(1);
    expect(params[0].get("startDate")).toBe("2026-12-21");
    expect(params[0].get("endDate")).toBe("2026-12-27");
    expect(params[0].get("tripId")).toBe("trip-35");

    expect(screen.queryByText("TR-2026-0099-S1")).toBeNull();
    expect(screen.getByText("Trip TR-2026-0035")).toBeTruthy();

    const row = screen.getByText("TR-2026-0035-S5").closest("tr")!;
    expect(row.getAttribute("data-highlighted")).toBe("true");
    expect(row.className).toMatch(/rowHighlight/);

    fireEvent.click(screen.getByRole("button", { name: "Clear filter" }));
    expect(nav.replace).toHaveBeenCalledWith("/dashboard/trips/dispatch");
    await waitFor(() => expect(screen.queryByText("Trip TR-2026-0035")).toBeNull());
    expect(screen.getByText("TR-2026-0099-S1")).toBeTruthy();
    // Clearing the filter fetches without the tripId param again.
    await waitFor(() => expect(
      dispatchParams().some((p) => p.get("tripId") === null)
    ).toBe(true));
  });

  it("highlights the target leg in day and month views (B29)", async () => {
    nav.searchParams = new URLSearchParams("tripId=trip-35&legId=leg-s5");
    const targetLeg = makeLeg({
      id: "leg-s5", legCode: "TR-2026-0035-S5", tripId: "trip-35", tripNumber: "TR-2026-0035",
      legDate: "2026-12-22", status: "en_route", legNo: 5,
    });
    const otherLeg = makeLeg({
      id: "leg-other", legCode: "TR-2026-0099-S1", tripId: "trip-99", tripNumber: "TR-2026-0099",
      legDate: "2026-12-22", status: "scheduled", legNo: 1,
    });

    mockFetch.mockReset();
    mockFetch.mockImplementation((url: any) => {
      const target = String(url);
      if (target.includes("/operations/trips/")) {
        return Promise.resolve({
          ok: true,
          json: () => Promise.resolve({
            success: true,
            data: {
              trip: {
                id: "trip-35", tripNumber: "TR-2026-0035", scheduledDate: "2026-12-20",
                legs: [{ id: "leg-s5", legCode: "TR-2026-0035-S5", legDate: "2026-12-22", status: "en_route" }],
              },
            },
          }),
        });
      }
      if (target.includes("/operations/dispatch")) return Promise.resolve(dispatchResponse([targetLeg, otherLeg]));
      return Promise.resolve(emptyResponse());
    });

    const { container } = render(<DailyDispatchPage />);
    await waitFor(() => expect(screen.getByText("TR-2026-0035-S5")).toBeTruthy());

    // Day view highlights the target leg in the timeline.
    fireEvent.click(screen.getByRole("button", { name: "Day" }));
    await waitFor(() => {
      const highlighted = container.querySelector('[data-highlighted="true"]');
      expect(highlighted).toBeTruthy();
      expect(highlighted!.className).toMatch(/timelineLegHighlight/);
      expect(highlighted!.textContent).toContain("TR-2026-0035-S5");
    });

    // Month view highlights the target leg in the calendar.
    fireEvent.click(screen.getByRole("button", { name: "Month" }));
    await waitFor(() => {
      const highlighted = container.querySelector('[data-highlighted="true"]');
      expect(highlighted).toBeTruthy();
      expect(highlighted!.className).toMatch(/monthLegHighlight/);
      expect(highlighted!.textContent).toContain("TR-2026-0035-S5");
    });

    // Every dispatch request kept the server-side trip filter.
    expect(dispatchParams().every((p) => p.get("tripId") === "trip-35")).toBe(true);
  });

  it("encodes the trip id in the lookup URL (B29)", async () => {
    nav.searchParams = new URLSearchParams("tripId=trip%2F35%20x");
    mockFetch.mockReset();
    mockFetch.mockImplementation((url: any) => {
      if (String(url).includes("/operations/trips/")) {
        return Promise.resolve({
          ok: true,
          json: () => Promise.resolve({
            success: true,
            data: { trip: { id: "trip/35 x", tripNumber: "TR-2026-0035", scheduledDate: today, legs: [] } },
          }),
        });
      }
      if (String(url).includes("/operations/dispatch")) return Promise.resolve(dispatchResponse([]));
      return Promise.resolve(emptyResponse());
    });

    render(<DailyDispatchPage />);
    await waitFor(() => {
      const tripCalls = mockFetch.mock.calls.map(([url]) => String(url)).filter((url) => url.includes("/operations/trips/"));
      expect(tripCalls).toHaveLength(1);
      expect(tripCalls[0].endsWith("/operations/trips/trip%2F35%20x")).toBe(true);
    });
  });
});

describe("DailyDispatchPage driver receipt chips (D27)", () => {
  it("shows Received / Not received and Proposed chips per assignment", async () => {
    const legs = [
      makeLeg({
        id: "leg-recv", legCode: "LEG-RECV", status: "assigned",
        assignments: [{
          id: "a-1", busId: "bus-1", plateNumber: "STU 9012",
          driverId: "d-1", driverName: "Mohammed Ali",
          driverReceivedAt: "2026-12-29T09:00:00.000Z",
        }],
        assignedBusCount: 1, assignedDriverCount: 1,
      }),
      makeLeg({
        id: "leg-not", legCode: "LEG-NOT", legNo: 2, status: "scheduled",
        assignments: [{
          id: "a-2", busId: "bus-2", plateNumber: "STU 4455",
          driverId: "d-2", driverName: "Ali",
          driverReceivedAt: null, approvalStatus: "proposed",
        }],
        assignedBusCount: 1, assignedDriverCount: 1,
      }),
    ];
    mockFetch.mockReset();
    mockFetch.mockImplementation((url: any) => {
      if (String(url).includes("/operations/dispatch")) return Promise.resolve(dispatchResponse(legs));
      return Promise.resolve(emptyResponse());
    });

    render(<DailyDispatchPage />);
    await waitFor(() => expect(screen.getByText("LEG-RECV")).toBeTruthy());

    const receivedRow = within(screen.getByText("LEG-RECV").closest("tr")!);
    expect(receivedRow.getByText("Received")).toBeTruthy();
    expect(receivedRow.queryByText("Not received")).toBeNull();

    const notReceivedRow = within(screen.getByText("LEG-NOT").closest("tr")!);
    expect(notReceivedRow.getByText("Not received")).toBeTruthy();
    expect(notReceivedRow.getByText("Proposed")).toBeTruthy();
  });

  it("shows a separate receipt chip for the second driver (review fix 4)", async () => {
    const leg = makeLeg({
      id: "leg-dual-recv", legCode: "LEG-DUAL-RECV", status: "assigned",
      assignments: [{
        id: "a-dual", busId: "bus-1", plateNumber: "STU 9012",
        driverId: "d-1", driverName: "Mohammed Ali",
        secondDriverId: "d-2", secondDriverName: "Omar Hassan",
        driverReceivedAt: "2026-12-29T09:00:00.000Z",
        secondDriverReceivedAt: null,
      }],
      assignedBusCount: 1, assignedDriverCount: 1,
    });
    const legBoth = makeLeg({
      id: "leg-dual-both", legCode: "LEG-DUAL-BOTH", legNo: 2, status: "assigned",
      assignments: [{
        id: "a-dual-2", busId: "bus-2", plateNumber: "STU 4455",
        driverId: "d-3", driverName: "Ali",
        secondDriverId: "d-4", secondDriverName: "Bilal",
        driverReceivedAt: "2026-12-29T09:00:00.000Z",
        secondDriverReceivedAt: "2026-12-29T09:15:00.000Z",
      }],
      assignedBusCount: 1, assignedDriverCount: 1,
    });
    mockFetch.mockReset();
    mockFetch.mockImplementation((url: any) => {
      if (String(url).includes("/operations/dispatch")) return Promise.resolve(dispatchResponse([leg, legBoth]));
      return Promise.resolve(emptyResponse());
    });

    render(<DailyDispatchPage />);
    await waitFor(() => expect(screen.getByText("LEG-DUAL-RECV")).toBeTruthy());

    const mixedRow = screen.getByText("LEG-DUAL-RECV").closest("tr")!;
    const mixedPrimary = mixedRow.querySelector('[data-receipt="primary"]') as HTMLElement;
    const mixedSecond = mixedRow.querySelector('[data-receipt="second"]') as HTMLElement;
    expect(mixedPrimary.textContent).toBe("Received");
    expect(mixedSecond.textContent).toBe("Not received");
    expect(within(mixedRow).getByText("Mohammed Ali + Omar Hassan")).toBeTruthy();

    const bothRow = screen.getByText("LEG-DUAL-BOTH").closest("tr")!;
    expect((bothRow.querySelector('[data-receipt="primary"]') as HTMLElement).textContent).toBe("Received");
    expect((bothRow.querySelector('[data-receipt="second"]') as HTMLElement).textContent).toBe("Received");
  });
});

describe("DailyDispatchPage pending assignment approvals (D17)", () => {
  const pendingApproval = {
    assignmentId: "as-1",
    legId: "leg-9",
    legCode: "APPROVAL-LEG-1",
    tripId: "trip-35",
    tripNumber: "TR-2026-0035",
    legDate: today,
    departureTime: "09:00",
    arrivalTime: "12:00",
    origin: "Jeddah",
    destination: "Makkah",
    passengerCount: 50,
    busId: "bus-1",
    plateNumber: "STU 9012",
    capacitySeated: 53,
    driverId: "d-1",
    driverName: "Mohammed Ali",
    proposedBy: "u-disp",
    proposedByName: "Dispatcher One",
    proposedAt: "2026-12-27T09:00:00.000Z",
    conflicts: ["Bus STU 9012 is already assigned to TR-2026-0002 TR-2026-0002-S1 (Jeddah → Taif)"],
  };

  it("lists pending proposals with conflicts and approves them", async () => {
    const postCalls: Array<{ url: string; body: any }> = [];
    mockFetch.mockReset();
    mockFetch.mockImplementation((url: any, init?: any) => {
      const target = String(url);
      if (init?.method === "POST" && target.includes("/operations/assignments/")) {
        postCalls.push({ url: target, body: JSON.parse(String(init.body || "{}")) });
        return Promise.resolve({ ok: true, json: () => Promise.resolve({ success: true, data: { id: "leg-9" } }) });
      }
      if (target.includes("/operations/assignments/approvals")) {
        return Promise.resolve({ ok: true, json: () => Promise.resolve({ success: true, data: [pendingApproval] }) });
      }
      if (target.includes("/operations/dispatch")) return Promise.resolve(dispatchResponse([makeLeg()]));
      return Promise.resolve(emptyResponse());
    });

    render(<DailyDispatchPage />);
    await waitFor(() => expect(screen.getByText("Pending assignment approvals (1)")).toBeTruthy());
    expect(screen.getByText(/already assigned to TR-2026-0002/)).toBeTruthy();
    expect(screen.getByText(/Dispatcher One/)).toBeTruthy();

    const dispatchBefore = dispatchParams().length;
    const approvalRow = screen.getByText("APPROVAL-LEG-1").closest("[data-approval-id]")!;
    fireEvent.click(within(approvalRow as HTMLElement).getByRole("button", { name: "Approve" }));

    await waitFor(() => {
      expect(postCalls.some((c) => c.url.endsWith("/operations/assignments/as-1/approve"))).toBe(true);
    });
    await waitFor(() => expect(dispatchParams().length).toBeGreaterThan(dispatchBefore));
  });

  it("requires a rejection reason before rejecting a proposal", async () => {
    const postCalls: Array<{ url: string; body: any }> = [];
    mockFetch.mockReset();
    mockFetch.mockImplementation((url: any, init?: any) => {
      const target = String(url);
      if (init?.method === "POST" && target.includes("/operations/assignments/")) {
        postCalls.push({ url: target, body: JSON.parse(String(init.body || "{}")) });
        return Promise.resolve({ ok: true, json: () => Promise.resolve({ success: true, data: { id: "leg-9" } }) });
      }
      if (target.includes("/operations/assignments/approvals")) {
        return Promise.resolve({ ok: true, json: () => Promise.resolve({ success: true, data: [pendingApproval] }) });
      }
      if (target.includes("/operations/dispatch")) return Promise.resolve(dispatchResponse([makeLeg()]));
      return Promise.resolve(emptyResponse());
    });

    render(<DailyDispatchPage />);
    await waitFor(() => expect(screen.getByText("Pending assignment approvals (1)")).toBeTruthy());

    const approvalRow = screen.getByText("APPROVAL-LEG-1").closest("[data-approval-id]") as HTMLElement;
    fireEvent.click(within(approvalRow).getByRole("button", { name: "Reject" }));

    const reasonInput = within(approvalRow).getByLabelText("Rejection reason") as HTMLInputElement;
    const confirmBtn = within(approvalRow).getByRole("button", { name: "Confirm reject" }) as HTMLButtonElement;
    expect(confirmBtn.disabled).toBe(true);
    fireEvent.change(reasonInput, { target: { value: "Bus unavailable" } });
    expect(confirmBtn.disabled).toBe(false);
    fireEvent.click(confirmBtn);

    await waitFor(() => {
      const rejectCall = postCalls.find((c) => c.url.endsWith("/operations/assignments/as-1/reject"));
      expect(rejectCall).toBeTruthy();
      expect(rejectCall!.body).toEqual({ reason: "Bus unavailable" });
    });
  });

  it("shows the server message when the user cannot access approvals (403)", async () => {
    mockFetch.mockReset();
    mockFetch.mockImplementation((url: any) => {
      const target = String(url);
      if (target.includes("/operations/assignments/approvals")) {
        return Promise.resolve({
          ok: false,
          status: 403,
          json: () => Promise.resolve({ success: false, error: { message: "Forbidden for role" } }),
        });
      }
      if (target.includes("/operations/dispatch")) return Promise.resolve(dispatchResponse([]));
      return Promise.resolve(emptyResponse());
    });

    render(<DailyDispatchPage />);
    await waitFor(() => expect(screen.getByText("Forbidden for role")).toBeTruthy());
  });

  it("shows the conflict error returned when approval is refused (409)", async () => {
    mockFetch.mockReset();
    mockFetch.mockImplementation((url: any, init?: any) => {
      const target = String(url);
      if (init?.method === "POST" && target.includes("/operations/assignments/as-1/approve")) {
        return Promise.resolve({
          ok: false,
          status: 409,
          json: () => Promise.resolve({ success: false, error: { message: "Assignment cannot be approved: Bus is busy" } }),
        });
      }
      if (target.includes("/operations/assignments/approvals")) {
        return Promise.resolve({ ok: true, json: () => Promise.resolve({ success: true, data: [pendingApproval] }) });
      }
      if (target.includes("/operations/dispatch")) return Promise.resolve(dispatchResponse([makeLeg()]));
      return Promise.resolve(emptyResponse());
    });

    render(<DailyDispatchPage />);
    await waitFor(() => expect(screen.getByText("Pending assignment approvals (1)")).toBeTruthy());
    const approvalRow = screen.getByText("APPROVAL-LEG-1").closest("[data-approval-id]") as HTMLElement;
    fireEvent.click(within(approvalRow).getByRole("button", { name: "Approve" }));

    await waitFor(() => {
      expect(within(approvalRow).getByRole("alert").textContent).toContain("Assignment cannot be approved");
    });
  });
});

describe("DailyDispatchPage assignment changes, second driver and history (D18/D20)", () => {
  function mockLegAndExtras(opts: {
    leg: any;
    history?: any[];
    changeRequests?: any[];
    postHandler?: (url: string, body: any) => any;
  }) {
    mockFetch.mockReset();
    mockFetch.mockImplementation((url: any, init?: any) => {
      const target = String(url);
      if (init?.method === "POST" && opts.postHandler) {
        const body = JSON.parse(String(init.body || "{}"));
        const res = opts.postHandler(target, body);
        if (res) return Promise.resolve(res);
      }
      if (target.includes("/operations/legs/") && target.includes("/history")) {
        return Promise.resolve({ ok: true, json: () => Promise.resolve({ success: true, data: opts.history || [] }) });
      }
      if (target.includes("/operations/change-requests") && init?.method !== "POST") {
        return Promise.resolve({ ok: true, json: () => Promise.resolve({ success: true, data: opts.changeRequests || [] }) });
      }
      if (target.includes("/operations/dispatch")) return Promise.resolve(dispatchResponse([opts.leg]));
      return Promise.resolve(emptyResponse());
    });
  }

  it("shows both drivers and the agent/company cancellation attribution", async () => {
    const leg = makeLeg({
      id: "leg-sd", legCode: "LEG-SD", status: "cancelled", assignedBusCount: 1, assignedDriverCount: 1,
      assignments: [{
        id: "a-1", busId: "bus-1", plateNumber: "BUS-1", driverId: "d-1",
        driverName: "Ahmed Farouk", secondDriverId: "d-2", secondDriverName: "Bilal Khan",
        approvalStatus: "approved",
      }],
      cancelledBy: "u-agent", cancelledByName: "Agent One", cancelledByType: "agent",
      cancelReason: "Group cancelled", cancelledAt: "2026-12-28T10:00:00.000Z",
    });
    mockLegAndExtras({ leg });

    render(<DailyDispatchPage />);
    await waitFor(() => expect(screen.getByText("LEG-SD")).toBeTruthy());
    expect(screen.getAllByText(/Ahmed Farouk \+ Bilal Khan/).length).toBeGreaterThanOrEqual(1);
    expect(screen.getByTestId("cancelled-by").textContent).toBe(
      "Cancelled by Agent One (agent): Group cancelled",
    );
  });

  it("shows company cancellation attribution with the reason", async () => {
    const leg = makeLeg({
      id: "leg-c", legCode: "LEG-C", status: "cancelled",
      cancelledBy: "u-ops", cancelledByName: "Ops Manager", cancelledByType: "company",
      cancelReason: "Weather conditions",
    });
    mockLegAndExtras({ leg });
    render(<DailyDispatchPage />);
    await waitFor(() => expect(screen.getByText("LEG-C")).toBeTruthy());
    expect(screen.getByTestId("cancelled-by").textContent).toBe(
      "Cancelled by Ops Manager (company): Weather conditions",
    );
  });

  it("opens the assignment history timeline with replaced old/new values, reason and actor", async () => {
    const leg = makeLeg({
      id: "leg-h", legCode: "LEG-HISTORY", status: "assigned", assignedBusCount: 1, assignedDriverCount: 1,
      assignments: [{ id: "a-1", busId: "bus-1", plateNumber: "BUS-1", driverId: "d-1", driverName: "Ahmed Farouk" }],
    });
    mockLegAndExtras({
      leg,
      history: [
        {
          id: "h-1", legId: "leg-h", assignmentId: "a-1", action: "replaced",
          busId: "bus-1", plateNumber: "ABC 123", driverId: "d-2", driverName: "Bilal Khan",
          secondDriverId: null, secondDriverName: null,
          partnerVehicleId: null, partnerPlate: null, partnerDriverId: null, partnerDriverName: null,
          partnerCompanyName: null, reason: "Driver apology", actorId: "u-1", actorName: "Ops Manager",
          snapshot: {
            old: { busId: "bus-1", busPlate: "ABC 123", driverId: "d-1", driverName: "Ahmed Farouk" },
            new: { busId: "bus-2", busPlate: "XYZ 789", driverId: "d-2", driverName: "Bilal Khan" },
          },
          createdAt: "2026-12-28T09:00:00.000Z",
        },
        {
          id: "h-2", legId: "leg-h", assignmentId: "a-1", action: "approved",
          busId: "bus-1", plateNumber: "ABC 123", driverId: "d-1", driverName: "Ahmed Farouk",
          secondDriverId: null, secondDriverName: null,
          partnerVehicleId: null, partnerPlate: null, partnerDriverId: null, partnerDriverName: null,
          partnerCompanyName: null, reason: null, actorId: "u-2", actorName: "Manager One",
          snapshot: { old: null, new: { busPlate: "ABC 123", driverName: "Ahmed Farouk" } },
          createdAt: "2026-12-27T09:00:00.000Z",
        },
      ],
    });

    render(<DailyDispatchPage />);
    await waitFor(() => expect(screen.getByText("LEG-HISTORY")).toBeTruthy());
    fireEvent.click(screen.getByRole("button", { name: /History/ }));

    const dialog = await screen.findByRole("dialog", { name: "Assignment history" });
    await waitFor(() => expect(within(dialog).getByText("Replaced")).toBeTruthy());
    expect(within(dialog).getByText("ABC 123 · Ahmed Farouk → XYZ 789 · Bilal Khan")).toBeTruthy();
    expect(within(dialog).getByText(/Reason: Driver apology/)).toBeTruthy();
    expect(within(dialog).getByText(/Ops Manager/)).toBeTruthy();
    expect(within(dialog).getByText("Approved")).toBeTruthy();
    const historyCall = mockFetch.mock.calls.find((c) => String(c[0]).includes("/operations/legs/leg-h/history"));
    expect(historyCall).toBeTruthy();
  });

  it("requests a change with old and new values side by side and submits only changed fields", async () => {
    const leg = makeLeg({
      id: "leg-1", legCode: "LEG-1", status: "assigned", assignedBusCount: 1, assignedDriverCount: 1,
      origin: "Jeddah", destination: "Makkah", paxPlanned: 50, pickupPoint: "Hotel A",
      assignments: [{ id: "a-1", busId: "bus-1", plateNumber: "BUS-1", driverId: "d-1", driverName: "Ahmed Farouk" }],
    });
    const posts: Array<{ url: string; body: any }> = [];
    mockLegAndExtras({
      leg,
      postHandler: (url, body) => {
        posts.push({ url, body });
        if (url.includes("/change-requests")) {
          return { ok: true, json: () => Promise.resolve({ success: true, data: { id: "req-new" } }) };
        }
        return null;
      },
    });

    render(<DailyDispatchPage />);
    await waitFor(() => expect(screen.getByText("LEG-1")).toBeTruthy());
    fireEvent.click(screen.getByRole("button", { name: /Request change/ }));

    const dialog = await screen.findByRole("dialog", { name: "Request a leg change" });
    const submit = within(dialog).getByRole("button", { name: "Submit request" }) as HTMLButtonElement;
    expect(submit.disabled).toBe(true);
    expect(within(dialog).getByLabelText("Departure time")).toHaveValue("09:00");
    expect(within(dialog).getByLabelText("Origin")).toHaveValue("Jeddah");

    fireEvent.change(within(dialog).getByLabelText("Departure time"), { target: { value: "10:30" } });
    expect(within(dialog).getByTestId("old-departureTime").textContent).toBe("09:00");
    expect(within(dialog).getByTestId("new-departureTime").textContent).toBe("10:30");
    expect(submit.disabled).toBe(false);

    fireEvent.change(within(dialog).getByLabelText("Reason for the request"), {
      target: { value: "Traffic plan" },
    });
    fireEvent.click(submit);

    await waitFor(() => expect(posts.length).toBeGreaterThan(0));
    const call = posts.find((p) => p.url.endsWith("/operations/legs/leg-1/change-requests"));
    expect(call).toBeTruthy();
    expect(call!.body).toEqual({ changes: { departureTime: "10:30" }, reason: "Traffic plan" });
  });

  it("lists pending change requests with old vs new side by side and accepts with a decision note", async () => {
    const leg = makeLeg({ id: "leg-1", legCode: "LEG-1", status: "assigned" });
    const pending = {
      id: "req-1", legId: "leg-1", legCode: "LEG-1", tripId: "trip-35", tripNumber: "TR-2026-0035",
      status: "pending", requestedBy: "u-disp", requestedByName: "Ops One", requestedByType: "company",
      reason: "Traffic plan",
      oldValues: { legDate: today, departureTime: "09:00", arrivalTime: "12:00", paxPlanned: 50, pickupPoint: "Hotel A", origin: "Jeddah", destination: "Makkah" },
      newValues: { legDate: today, departureTime: "10:30", arrivalTime: "12:00", paxPlanned: 50, pickupPoint: "Hotel A", origin: "Jeddah", destination: "Makkah" },
      createdAt: "2026-12-28T09:00:00.000Z",
    };
    const posts: Array<{ url: string; body: any }> = [];
    mockLegAndExtras({
      leg,
      changeRequests: [pending],
      postHandler: (url, body) => {
        posts.push({ url, body });
        if (url.includes("/operations/change-requests/req-1/accept")) {
          return { ok: true, json: () => Promise.resolve({ success: true, data: { id: "req-1", status: "accepted" } }) };
        }
        return null;
      },
    });

    render(<DailyDispatchPage />);
    await waitFor(() => expect(screen.getByText("Pending change requests (1)")).toBeTruthy());
    const row = document.querySelector('[data-change-request-id="req-1"]') as HTMLElement;
    expect(row).toBeTruthy();
    expect(within(row).getByText("09:00")).toBeTruthy();
    expect(within(row).getByText("10:30")).toBeTruthy();
    expect(within(row).getByText(/Reason: Traffic plan/)).toBeTruthy();
    expect(within(row).getByText(/Ops One/)).toBeTruthy();

    fireEvent.change(within(row).getByLabelText("Decision note (optional)"), {
      target: { value: "Approved by ops" },
    });
    fireEvent.click(within(row).getByRole("button", { name: "Accept" }));

    await waitFor(() => expect(posts.some((p) => p.url.endsWith("/operations/change-requests/req-1/accept"))).toBe(true));
    const acceptCall = posts.find((p) => p.url.endsWith("/operations/change-requests/req-1/accept"));
    expect(acceptCall!.body).toEqual({ decisionNote: "Approved by ops" });
  });

  it("rejects a pending change request and shows server errors", async () => {
    const leg = makeLeg({ id: "leg-1", legCode: "LEG-1", status: "assigned" });
    const pending = {
      id: "req-2", legId: "leg-1", legCode: "LEG-1", tripId: "trip-35", tripNumber: "TR-2026-0035",
      status: "pending", requestedBy: "u-disp", requestedByName: "Ops One", requestedByType: "company",
      reason: "Group asked",
      oldValues: { paxPlanned: 50, origin: "Jeddah", destination: "Makkah" },
      newValues: { paxPlanned: 45, origin: "Jeddah", destination: "Makkah" },
      createdAt: "2026-12-28T09:00:00.000Z",
    };
    const posts: Array<{ url: string; body: any }> = [];
    mockLegAndExtras({
      leg,
      changeRequests: [pending],
      postHandler: (url, body) => {
        posts.push({ url, body });
        if (url.includes("/operations/change-requests/req-2/reject")) {
          return { ok: false, status: 409, json: () => Promise.resolve({ success: false, error: { message: "This change request has already been decided" } }) };
        }
        return null;
      },
    });

    render(<DailyDispatchPage />);
    await waitFor(() => expect(screen.getByText("Pending change requests (1)")).toBeTruthy());
    const row = document.querySelector('[data-change-request-id="req-2"]') as HTMLElement;
    expect(within(row).getByText("50")).toBeTruthy();
    expect(within(row).getByText("45")).toBeTruthy();
    fireEvent.click(within(row).getByRole("button", { name: "Reject" }));

    await waitFor(() => expect(posts.some((p) => p.url.endsWith("/operations/change-requests/req-2/reject"))).toBe(true));
    expect(posts.find((p) => p.url.endsWith("/operations/change-requests/req-2/reject"))!.body).toEqual({});
    await waitFor(() => {
      expect(within(row).getByRole("alert").textContent).toContain("already been decided");
    });
  });
});

describe("DailyDispatchPage day counters, filters and stats (D22)", () => {
  function makeBoard(over: Record<string, any> = {}) {
    return {
      date: today,
      now: new Date().toISOString(),
      timezone: "Asia/Riyadh",
      counters: { all: 0, unassigned: 0, partly: 0, waitingApproval: 0, conflicts: 0, inProgress: 0, completed: 0 },
      stats: {
        totalVehicles: 5, freeVehicles: 2, totalDrivers: 4, freeDrivers: 3,
        remainingVehicleSlots: 0, remainingDriverSlots: 0, shortVehicles: 0, shortDrivers: 0,
      },
      nearestDays: { previous: null, next: null },
      buses: [],
      drivers: [],
      unassignedLegs: [],
      legs: [],
      ...over,
    };
  }

  function boardResponse(data: any) {
    return { ok: true, json: () => Promise.resolve({ success: true, data }) };
  }

  function boardParams(): URLSearchParams[] {
    return mockFetch.mock.calls
      .map(([url]) => new URL(String(url)))
      .filter((url) => url.pathname.endsWith("/dispatch-board"))
      .map((url) => url.searchParams);
  }

  function counterLegs() {
    return [
      makeLeg({
        id: "leg-u1", legCode: "LEG-UNASSIGNED", legNo: 1, status: "scheduled", requiredVehicleCount: 1,
        assignments: [], assignedBusCount: 0, assignedDriverCount: 0, legType: "ziyarah",
        departureTime: "09:00", arrivalTime: "10:00",
      }),
      makeLeg({
        id: "leg-p1", legCode: "LEG-PARTLY", legNo: 2, status: "scheduled", requiredVehicleCount: 2,
        assignments: [{ id: "a-p1", busId: "bus-p1", plateNumber: "BUS-11", driverId: "drv-p1", driverName: "Driver P", approvalStatus: "approved" }],
        assignedBusCount: 1, assignedDriverCount: 1, legType: "ziyarah",
        departureTime: "09:00", arrivalTime: "10:00",
      }),
      makeLeg({
        id: "leg-w1", legCode: "LEG-WAITING", legNo: 3, status: "scheduled", requiredVehicleCount: 1,
        assignments: [{ id: "a-w1", busId: "bus-w1", plateNumber: "BUS-77", driverId: "drv-w1", driverName: "Waiting Driver", approvalStatus: "proposed" }],
        assignedBusCount: 1, assignedDriverCount: 1, legType: "arrival",
        departureTime: "09:00", arrivalTime: "10:00",
      }),
      makeLeg({
        id: "leg-c1", legCode: "LEG-CONFLICT-A", legNo: 4, status: "scheduled", requiredVehicleCount: 1,
        assignments: [{ id: "a-c1", busId: "bus-c", plateNumber: "BUS-CC", driverId: "drv-c1", driverName: "Driver C1", approvalStatus: "approved" }],
        assignedBusCount: 1, assignedDriverCount: 1, legType: "ziyarah",
        departureTime: "10:00", arrivalTime: "12:00",
      }),
      makeLeg({
        id: "leg-c2", legCode: "LEG-CONFLICT-B", legNo: 5, status: "scheduled", requiredVehicleCount: 1,
        assignments: [{ id: "a-c2", busId: "bus-c", plateNumber: "BUS-CC", driverId: "drv-c2", driverName: "Driver C2", approvalStatus: "approved" }],
        assignedBusCount: 1, assignedDriverCount: 1, legType: "departure",
        departureTime: "11:00", arrivalTime: "13:00",
      }),
      makeLeg({
        id: "leg-r1", legCode: "LEG-RUNNING", legNo: 6, status: "en_route", requiredVehicleCount: 1,
        assignments: [{ id: "a-r1", busId: "bus-r", plateNumber: "BUS-RR", driverId: "drv-r", driverName: "Driver R", approvalStatus: "approved" }],
        assignedBusCount: 1, assignedDriverCount: 1, legType: "ziyarah",
        departureTime: "08:00", arrivalTime: "09:00",
      }),
      makeLeg({
        id: "leg-d1", legCode: "LEG-DONE", legNo: 7, status: "completed", requiredVehicleCount: 1,
        assignments: [{ id: "a-d1", busId: "bus-d", plateNumber: "BUS-DD", driverId: "drv-d", driverName: "Driver D", approvalStatus: "approved" }],
        assignedBusCount: 1, assignedDriverCount: 1, legType: "ziyarah",
        departureTime: "07:00", arrivalTime: "08:00",
      }),
    ];
  }

  it("filters the list when a counter is clicked and the counter numbers match the list", async () => {
    const board = makeBoard({
      counters: { all: 7, unassigned: 1, partly: 1, waitingApproval: 1, conflicts: 2, inProgress: 1, completed: 1 },
    });
    mockFetch.mockReset();
    mockFetch.mockImplementation((url: any) => {
      const target = String(url);
      if (target.includes("/dispatch-board")) return Promise.resolve(boardResponse(board));
      if (target.includes("/operations/dispatch")) return Promise.resolve(dispatchResponse(counterLegs()));
      return Promise.resolve(emptyResponse());
    });

    const { container } = render(<DailyDispatchPage />);
    await waitFor(() => expect(screen.getByText("LEG-UNASSIGNED")).toBeTruthy());
    expect(container.querySelectorAll("tbody tr")).toHaveLength(7);

    expect(screen.getByRole("button", { name: "All: 7" }).getAttribute("aria-pressed")).toBe("true");
    expect(screen.getByRole("button", { name: "Unassigned: 1" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Partly assigned: 1" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Waiting approval: 1" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Conflicts: 2" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "In progress: 1" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Completed: 1" })).toBeTruthy();

    // One click on Unassigned shows only the unassigned legs of the day.
    fireEvent.click(screen.getByRole("button", { name: "Unassigned: 1" }));
    await waitFor(() => expect(container.querySelectorAll("tbody tr")).toHaveLength(1));
    expect(screen.getByText("LEG-UNASSIGNED")).toBeTruthy();
    for (const code of ["LEG-PARTLY", "LEG-WAITING", "LEG-CONFLICT-A", "LEG-CONFLICT-B", "LEG-RUNNING", "LEG-DONE"]) {
      expect(screen.queryByText(code)).toBeNull();
    }
    expect(screen.getByRole("button", { name: "Unassigned: 1" }).getAttribute("aria-pressed")).toBe("true");

    fireEvent.click(screen.getByRole("button", { name: "Conflicts: 2" }));
    await waitFor(() => expect(container.querySelectorAll("tbody tr")).toHaveLength(2));
    expect(screen.getByText("LEG-CONFLICT-A")).toBeTruthy();
    expect(screen.getByText("LEG-CONFLICT-B")).toBeTruthy();
    expect(screen.queryByText("LEG-UNASSIGNED")).toBeNull();

    const singleMatches: Array<[string, string]> = [
      ["Partly assigned: 1", "LEG-PARTLY"],
      ["Waiting approval: 1", "LEG-WAITING"],
      ["In progress: 1", "LEG-RUNNING"],
      ["Completed: 1", "LEG-DONE"],
    ];
    for (const [name, code] of singleMatches) {
      fireEvent.click(screen.getByRole("button", { name }));
      await waitFor(() => expect(container.querySelectorAll("tbody tr")).toHaveLength(1));
      expect(screen.getByText(code)).toBeTruthy();
    }

    fireEvent.click(screen.getByRole("button", { name: "All: 7" }));
    await waitFor(() => expect(container.querySelectorAll("tbody tr")).toHaveLength(7));
  });

  it("filters by leg type, city, agent and searches group, driver and plate", async () => {
    const legs = [
      makeLeg({
        id: "leg-z", legCode: "LEG-ZIY", legNo: 1, status: "assigned", requiredVehicleCount: 1,
        legType: "ziyarah", routeType: "ziyarah", origin: "Jeddah", destination: "Makkah",
        agentName: "Agent Alpha", tripNumber: "TR-2026-0001", groupLeader: "Leader One",
        assignments: [{ id: "a-z", busId: "bus-z", plateNumber: "STU 9012", driverId: "drv-z", driverName: "Mohammed Ali", approvalStatus: "approved" }],
        assignedBusCount: 1, assignedDriverCount: 1, departureTime: "09:00", arrivalTime: "10:00",
      }),
      makeLeg({
        id: "leg-a", legCode: "LEG-ARR", legNo: 2, status: "scheduled", requiredVehicleCount: 1,
        legType: "arrival", routeType: "arrival", origin: "Madinah", destination: "Jeddah",
        agentName: "Agent Beta", tripNumber: "TR-2026-0002",
        assignments: [], assignedBusCount: 0, assignedDriverCount: 0,
        departureTime: "10:00", arrivalTime: "11:00",
      }),
      makeLeg({
        id: "leg-d", legCode: "LEG-DEP", legNo: 3, status: "scheduled", requiredVehicleCount: 1,
        legType: "departure", routeType: "departure", origin: "Makkah", destination: "Taif",
        agentName: "Agent Alpha", tripNumber: "TR-2026-0003",
        assignments: [], assignedBusCount: 0, assignedDriverCount: 0,
        departureTime: "11:00", arrivalTime: "12:00",
      }),
    ];
    const board = makeBoard({
      legs: [{ legId: "leg-z", legType: "ziyarah", groupNo: "GRP-77" }],
    });
    mockFetch.mockReset();
    mockFetch.mockImplementation((url: any) => {
      const target = String(url);
      if (target.includes("/dispatch-board")) return Promise.resolve(boardResponse(board));
      if (target.includes("/operations/dispatch")) return Promise.resolve(dispatchResponse(legs));
      return Promise.resolve(emptyResponse());
    });

    const { container } = render(<DailyDispatchPage />);
    await waitFor(() => expect(screen.getByText("LEG-ZIY")).toBeTruthy());
    expect(container.querySelectorAll("tbody tr")).toHaveLength(3);

    // Leg type filter + counters follow the filtered list.
    fireEvent.change(screen.getByLabelText("Leg type"), { target: { value: "arrival" } });
    await waitFor(() => expect(container.querySelectorAll("tbody tr")).toHaveLength(1));
    expect(screen.getByText("LEG-ARR")).toBeTruthy();
    expect(screen.queryByText("LEG-ZIY")).toBeNull();
    expect(screen.queryByText("LEG-DEP")).toBeNull();
    expect(screen.getByRole("button", { name: "All: 1" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Unassigned: 1" })).toBeTruthy();
    fireEvent.change(screen.getByLabelText("Leg type"), { target: { value: "" } });
    await waitFor(() => expect(container.querySelectorAll("tbody tr")).toHaveLength(3));

    // City filter matches origin OR destination.
    fireEvent.change(screen.getByLabelText("City"), { target: { value: "Makkah" } });
    await waitFor(() => expect(container.querySelectorAll("tbody tr")).toHaveLength(2));
    expect(screen.getByText("LEG-ZIY")).toBeTruthy();
    expect(screen.getByText("LEG-DEP")).toBeTruthy();
    expect(screen.queryByText("LEG-ARR")).toBeNull();
    fireEvent.change(screen.getByLabelText("City"), { target: { value: "" } });
    await waitFor(() => expect(container.querySelectorAll("tbody tr")).toHaveLength(3));

    // Agent filter.
    fireEvent.change(screen.getByLabelText("Agent"), { target: { value: "Agent Beta" } });
    await waitFor(() => expect(container.querySelectorAll("tbody tr")).toHaveLength(1));
    expect(screen.getByText("LEG-ARR")).toBeTruthy();
    fireEvent.change(screen.getByLabelText("Agent"), { target: { value: "" } });
    await waitFor(() => expect(container.querySelectorAll("tbody tr")).toHaveLength(3));

    // Search by group (merged from board legs), driver name and plate number.
    const searchInput = screen.getByPlaceholderText("Search by group, driver, plate, trip or leg serial");
    fireEvent.change(searchInput, { target: { value: "GRP-77" } });
    await waitFor(() => expect(container.querySelectorAll("tbody tr")).toHaveLength(1));
    expect(screen.getByText("LEG-ZIY")).toBeTruthy();

    fireEvent.change(searchInput, { target: { value: "Mohammed Ali" } });
    await waitFor(() => expect(container.querySelectorAll("tbody tr")).toHaveLength(1));
    expect(screen.getByText("LEG-ZIY")).toBeTruthy();

    fireEvent.change(searchInput, { target: { value: "STU 9012" } });
    await waitFor(() => expect(container.querySelectorAll("tbody tr")).toHaveLength(1));
    expect(screen.getByText("LEG-ZIY")).toBeTruthy();

    fireEvent.change(searchInput, { target: { value: "TR-2026-0002" } });
    await waitFor(() => expect(container.querySelectorAll("tbody tr")).toHaveLength(1));
    expect(screen.getByText("LEG-ARR")).toBeTruthy();

    fireEvent.change(searchInput, { target: { value: "" } });
    await waitFor(() => expect(container.querySelectorAll("tbody tr")).toHaveLength(3));
    // Search and the new filters are client-side: no extra dispatch refetch.
    expect(dispatchParams()).toHaveLength(1);
  });

  it("shows free fleet stats, the shortfall and a link to the timeline board", async () => {
    const board = makeBoard({
      stats: {
        totalVehicles: 5, freeVehicles: 2, totalDrivers: 4, freeDrivers: 3,
        remainingVehicleSlots: 4, remainingDriverSlots: 5, shortVehicles: 1, shortDrivers: 2,
      },
      nearestDays: { previous: "2026-12-20", next: "2026-12-30" },
    });
    mockFetch.mockReset();
    mockFetch.mockImplementation((url: any) => {
      const target = String(url);
      if (target.includes("/dispatch-board")) return Promise.resolve(boardResponse(board));
      if (target.includes("/operations/dispatch")) return Promise.resolve(dispatchResponse([]));
      return Promise.resolve(emptyResponse());
    });

    const { container } = render(<DailyDispatchPage />);
    expect(await screen.findByText("Free vehicles 2 / 5")).toBeTruthy();
    expect(screen.getByText("Free drivers 3 / 4")).toBeTruthy();
    const shortfall = screen.getByText("Short 1 vehicles, 2 drivers");
    expect(shortfall.className).toMatch(/statShortfall/);

    expect(boardParams()).toHaveLength(1);
    expect(boardParams()[0].get("date")).toBe(today);

    const link = screen.getByRole("link", { name: "Timeline board" });
    expect(link.getAttribute("href")).toBe(`/dashboard/trips/dispatch/board?date=${today}`);

    // Changing the selected day re-fetches the day board for that day (not the range start).
    const viewDate = container.querySelector<HTMLInputElement>('input[type="date"][aria-label]');
    expect(viewDate).toBeTruthy();
    fireEvent.change(viewDate!, { target: { value: "2026-12-01" } });
    await waitFor(() => expect(boardParams().some((p) => p.get("date") === "2026-12-01")).toBe(true));
  });

  it("uses the selected day for week-view stats, shows a day label and the day's free drivers", async () => {
    const board = makeBoard({
      date: "2027-01-10",
      stats: {
        totalVehicles: 3, freeVehicles: 1, totalDrivers: 2, freeDrivers: 0,
        remainingVehicleSlots: 4, remainingDriverSlots: 4, shortVehicles: 3, shortDrivers: 4,
      },
    });
    mockFetch.mockReset();
    mockFetch.mockImplementation((url: any) => {
      const target = String(url);
      if (target.includes("/dispatch-board")) return Promise.resolve(boardResponse(board));
      if (target.includes("/operations/dispatch")) return Promise.resolve(dispatchResponse([]));
      return Promise.resolve(emptyResponse());
    });

    const { container } = render(<DailyDispatchPage />);
    await waitFor(() => expect(boardParams()[0]?.get("date")).toBe(today));

    const viewDate = container.querySelector<HTMLInputElement>('input[type="date"][aria-label]');
    expect(viewDate).toBeTruthy();
    fireEvent.change(viewDate!, { target: { value: "2027-01-10" } });

    await waitFor(() => expect(boardParams().some((p) => p.get("date") === "2027-01-10")).toBe(true));
    expect(await screen.findByText("Free drivers 0 / 2")).toBeTruthy();
    const dayLabel = screen.getByTestId("stats-day-label");
    expect(dayLabel.textContent).toMatch(/^Counters for /);
    expect(dayLabel.textContent).toContain("2027");

    // Day view keeps the stats bar without the extra day label.
    fireEvent.click(screen.getByRole("button", { name: "Day" }));
    await waitFor(() => expect(screen.queryByTestId("stats-day-label")).toBeNull());
    expect(screen.getByText("Free drivers 0 / 2")).toBeTruthy();
  });

  it("refreshes the fleet stats board after a status change succeeds", async () => {
    const leg = makeLeg({ id: "leg-st", legCode: "LEG-STATUS", status: "scheduled" });
    let boardCalls = 0;
    mockFetch.mockReset();
    mockFetch.mockImplementation((url: any, init?: any) => {
      const target = String(url);
      if (target.includes("/dispatch-board")) {
        boardCalls += 1;
        return Promise.resolve(boardResponse(makeBoard({
          stats: {
            totalVehicles: 3, freeVehicles: boardCalls > 1 ? 1 : 2,
            totalDrivers: 2, freeDrivers: boardCalls > 1 ? 1 : 2,
            remainingVehicleSlots: 0, remainingDriverSlots: 0, shortVehicles: 0, shortDrivers: 0,
          },
        })));
      }
      if (target.includes("/operations/trip-legs/leg-st/status")) {
        expect(init?.method).toBe("PATCH");
        return Promise.resolve({
          ok: true,
          json: () => Promise.resolve({ success: true, data: { ...leg, status: "en_route" } }),
        });
      }
      if (target.includes("/operations/dispatch")) return Promise.resolve(dispatchResponse([leg]));
      return Promise.resolve(emptyResponse());
    });

    render(<DailyDispatchPage />);
    await waitFor(() => expect(screen.getByText("LEG-STATUS")).toBeTruthy());
    expect(await screen.findByText("Free vehicles 2 / 3")).toBeTruthy();
    const boardBefore = boardCalls;

    fireEvent.click(screen.getByRole("button", { name: "En Route" }));

    await waitFor(() => expect(boardCalls).toBeGreaterThan(boardBefore));
    expect(await screen.findByText("Free vehicles 1 / 3")).toBeTruthy();
    expect(screen.getByText("Free drivers 1 / 2")).toBeTruthy();
  });

  it("hides the shortfall message when free vehicles and drivers cover the day", async () => {
    const board = makeBoard({
      stats: {
        totalVehicles: 3, freeVehicles: 2, totalDrivers: 2, freeDrivers: 2,
        remainingVehicleSlots: 1, remainingDriverSlots: 1, shortVehicles: 0, shortDrivers: 0,
      },
    });
    mockFetch.mockReset();
    mockFetch.mockImplementation((url: any) => {
      const target = String(url);
      if (target.includes("/dispatch-board")) return Promise.resolve(boardResponse(board));
      if (target.includes("/operations/dispatch")) return Promise.resolve(dispatchResponse([makeLeg()]));
      return Promise.resolve(emptyResponse());
    });

    render(<DailyDispatchPage />);
    expect(await screen.findByText("Free vehicles 2 / 3")).toBeTruthy();
    expect(screen.getByText("Free drivers 2 / 2")).toBeTruthy();
    expect(screen.queryByText(/Short \d+ vehicles/)).toBeNull();
  });

  it("shows nearest earlier and later day buttons on an empty day and loads that day", async () => {
    const board = makeBoard({
      nearestDays: { previous: "2026-12-20", next: "2026-12-30" },
    });
    mockFetch.mockReset();
    mockFetch.mockImplementation((url: any) => {
      const target = String(url);
      if (target.includes("/dispatch-board")) return Promise.resolve(boardResponse(board));
      if (target.includes("/operations/dispatch")) return Promise.resolve(dispatchResponse([]));
      return Promise.resolve(emptyResponse());
    });

    render(<DailyDispatchPage />);
    const nearest = await screen.findByTestId("nearest-days");
    const prevBtn = within(nearest).getByRole("button", { name: /Last day with legs/ });
    const nextBtn = within(nearest).getByRole("button", { name: /Next day with legs/ });
    expect(prevBtn.textContent).toContain("Dec 20, 2026");
    expect(nextBtn.textContent).toContain("Dec 30, 2026");

    fireEvent.click(prevBtn);
    await waitFor(() => expect(
      dispatchParams().some((p) => p.get("startDate") === "2026-12-20" && p.get("endDate") === "2026-12-20"),
    ).toBe(true));
    await waitFor(() => expect(boardParams().some((p) => p.get("date") === "2026-12-20")).toBe(true));
  });

  it("keeps the dispatch list working when the board fetch fails", async () => {
    const leg = makeLeg({ id: "leg-res", legCode: "LEG-RESILIENT", legNo: 1, assignments: [] });
    mockFetch.mockReset();
    mockFetch.mockImplementation((url: any) => {
      const target = String(url);
      if (target.includes("/dispatch-board")) return Promise.reject(new Error("board unavailable"));
      if (target.includes("/operations/dispatch")) return Promise.resolve(dispatchResponse([leg]));
      return Promise.resolve(emptyResponse());
    });

    render(<DailyDispatchPage />);
    await waitFor(() => expect(screen.getByText("LEG-RESILIENT")).toBeTruthy());
    expect(screen.queryByTestId("dispatch-stats")).toBeNull();
    expect(screen.getByRole("button", { name: "All: 1" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Unassigned: 1" })).toBeTruthy();
  });
});
