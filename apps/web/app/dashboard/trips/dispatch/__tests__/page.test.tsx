import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import DailyDispatchPage from "@/app/dashboard/trips/dispatch/page";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn() }),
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

beforeEach(() => {
  vi.clearAllMocks();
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
