import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import DailyDispatchPage from "@/app/dashboard/trips/dispatch/page";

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
