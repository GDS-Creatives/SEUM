import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, waitFor, fireEvent } from "@testing-library/react";
import BreakdownsPage from "@/app/dashboard/maintenance/breakdowns/page";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), back: vi.fn(), forward: vi.fn(), refresh: vi.fn(), replace: vi.fn(), prefetch: vi.fn() }),
  useParams: () => ({}),
  useSearchParams: () => new URLSearchParams(),
  usePathname: () => "/dashboard/maintenance/breakdowns",
}));

vi.mock("next/link", () => ({ default: ({ children, href, ...props }: any) => <a href={href} {...props}>{children}</a> }));

const mockFetch = vi.fn();
vi.stubGlobal("fetch", mockFetch);

const MOCK_BUSES = [
  { id: "b1", plateNumber: "ABC 1234", make: "Toyota", model: "Coaster", seats: 29, status: "active" },
  { id: "b2", plateNumber: "XYZ 5678", make: "Hino", model: "RK", seats: 45, status: "active" },
];

const MOCK_TRIPS = [
  { id: "t1", tripNumber: "TR-2026-0001", origin: "Makkah", destination: "Madinah" },
  { id: "t2", tripNumber: "TR-2026-0002", origin: "Jeddah", destination: "Airport" },
];

const MOCK_BREAKDOWNS = [
  {
    id: "bd1", busId: "b1", tripId: "t1", breakdownType: "engine_failure",
    severity: "critical", status: "reported", location: "Route 40 — KM 210",
    createdAt: "2026-12-10T10:00:00Z",
    bus: { plateNumber: "ABC 1234", make: "Toyota", model: "Coaster" },
    route: { name: "Makkah — Madinah" },
  },
  {
    id: "bd2", busId: "b2", tripId: null, breakdownType: "tire_blowout",
    severity: "high", status: "dispatched", location: "Jeddah Highway",
    createdAt: "2026-12-10T12:00:00Z",
    bus: { plateNumber: "XYZ 5678", make: "Hino", model: "RK" },
    dispatchedMechanic: "Ali — Al Wadi Garage",
  },
];

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubGlobal("localStorage", {
    getItem: () => "mock-token", setItem: () => {}, removeItem: () => {},
  });
  mockFetch.mockImplementation((url: string) => {
    if (url.includes("/maintenance/breakdowns")) {
      return Promise.resolve({ json: () => Promise.resolve({ success: true, data: MOCK_BREAKDOWNS, meta: { total: 2 } }) });
    }
    if (url.includes("/fleet/buses")) {
      return Promise.resolve({ json: () => Promise.resolve({ success: true, data: MOCK_BUSES }) });
    }
    if (url.includes("/operations/trips")) {
      return Promise.resolve({ json: () => Promise.resolve({ success: true, data: MOCK_TRIPS }) });
    }
    return Promise.resolve({ json: () => Promise.resolve({ success: true, data: [] }) });
  });
});

describe("BreakdownsPage", () => {
  it("renders the page title", async () => {
    render(<BreakdownsPage />);
    await waitFor(() => {
      expect(screen.getByText("Breakdowns & Emergency Repair")).toBeDefined();
    });
  });

  it("renders breakdown rows with bus, type, severity, status", async () => {
    render(<BreakdownsPage />);
    await waitFor(() => {
      expect(screen.getByText("ABC 1234")).toBeDefined();
      expect(screen.getByText("Engine Failure")).toBeDefined();
      expect(screen.getAllByText("critical").length).toBeGreaterThanOrEqual(1);
      expect(screen.getAllByText("Reported").length).toBeGreaterThanOrEqual(1);
      expect(screen.getByText("XYZ 5678")).toBeDefined();
      expect(screen.getByText("Tire Blowout")).toBeDefined();
      expect(screen.getAllByText("Dispatched").length).toBeGreaterThanOrEqual(1);
    });
  });

  it("shows workflow action buttons on each breakdown row", async () => {
    render(<BreakdownsPage />);
    await waitFor(() => {
      const outOfDispatchButtons = screen.getAllByText("Out of Dispatch");
      expect(outOfDispatchButtons.length).toBeGreaterThanOrEqual(2);
      const suggestButtons = screen.getAllByText("Suggest Replacement");
      expect(suggestButtons.length).toBeGreaterThanOrEqual(2);
    });
  });

  it("shows 'Show Legs' button only for breakdowns with a trip", async () => {
    render(<BreakdownsPage />);
    await waitFor(() => {
      const showLegsButtons = screen.getAllByText("Show Legs");
      // Only bd1 has a tripId; bd2 does not.
      expect(showLegsButtons.length).toBe(1);
    });
  });

  it("expands affected legs when 'Show Legs' is clicked", async () => {
    mockFetch.mockImplementation((url: string) => {
      if (url.includes("/operations/trips/t1")) {
        return Promise.resolve({
          json: () => Promise.resolve({
            success: true,
            data: {
              trip: {
                id: "t1",
                legs: [
                  { id: "l1", legCode: "TR-2026-0001-S1", origin: "Makkah", destination: "Madinah", status: "completed" },
                  { id: "l2", legCode: "TR-2026-0001-S2", origin: "Madinah", destination: "Jeddah", status: "scheduled" },
                ],
              },
              passengers: [],
            },
          }),
        });
      }
      if (url.includes("/maintenance/breakdowns")) {
        return Promise.resolve({ json: () => Promise.resolve({ success: true, data: MOCK_BREAKDOWNS, meta: { total: 2 } }) });
      }
      if (url.includes("/fleet/buses")) {
        return Promise.resolve({ json: () => Promise.resolve({ success: true, data: MOCK_BUSES }) });
      }
      return Promise.resolve({ json: () => Promise.resolve({ success: true, data: [] }) });
    });

    render(<BreakdownsPage />);
    await waitFor(() => {
      expect(screen.getByText("Show Legs")).toBeDefined();
    });
    fireEvent.click(screen.getByText("Show Legs"));
    await waitFor(() => {
      expect(screen.getByText("Affected Legs")).toBeDefined();
      expect(screen.getByText("TR-2026-0001-S1")).toBeDefined();
      expect(screen.getByText("TR-2026-0001-S2")).toBeDefined();
    });
  });

  it("shows trip selector on the report tab", async () => {
    render(<BreakdownsPage />);
    await waitFor(() => {
      expect(screen.getByText("Breakdowns")).toBeDefined();
    });
    fireEvent.click(screen.getByText("Report Breakdown"));
    await waitFor(() => {
      // The trip selector should be a <select>, not a text input.
      const tripSelect = document.querySelector('select[name="trip_id"]');
      expect(tripSelect).toBeDefined();
    });
  });

  it("sends the canonical maintenance status when 'Out of Dispatch' is clicked (B18)", async () => {
    render(<BreakdownsPage />);
    await waitFor(() => {
      expect(screen.getAllByText("Out of Dispatch").length).toBeGreaterThanOrEqual(1);
    });
    fireEvent.click(screen.getAllByText("Out of Dispatch")[0]);
    await waitFor(() => {
      expect(mockFetch).toHaveBeenCalledWith(
        expect.stringContaining("/fleet/buses/b1"),
        expect.objectContaining({ method: "PATCH" }),
      );
    });
    const call = mockFetch.mock.calls.find((c) => String(c[0]).includes("/fleet/buses/b1") && c[1]?.method === "PATCH");
    expect(JSON.parse(String(call![1].body))).toEqual({ status: "maintenance" });
  });

  it("shows the server error when 'Out of Dispatch' is rejected (B18)", async () => {
    mockFetch.mockImplementation((url: string, init?: any) => {
      if (url.includes("/fleet/buses/b1") && init?.method === "PATCH") {
        return Promise.resolve({ ok: false, json: () => Promise.resolve({ success: false, error: { message: "Invalid bus status" } }) });
      }
      if (url.includes("/maintenance/breakdowns")) {
        return Promise.resolve({ json: () => Promise.resolve({ success: true, data: MOCK_BREAKDOWNS, meta: { total: 2 } }) });
      }
      if (url.includes("/fleet/buses")) {
        return Promise.resolve({ json: () => Promise.resolve({ success: true, data: MOCK_BUSES }) });
      }
      return Promise.resolve({ json: () => Promise.resolve({ success: true, data: [] }) });
    });

    render(<BreakdownsPage />);
    await waitFor(() => expect(screen.getAllByText("Out of Dispatch").length).toBeGreaterThanOrEqual(1));
    fireEvent.click(screen.getAllByText("Out of Dispatch")[0]);

    expect(await screen.findByRole("alert")).toHaveTextContent("Invalid bus status");
  });

  it("filters the report trip list by the selected bus (B8)", async () => {
    render(<BreakdownsPage />);
    await waitFor(() => expect(screen.getByText("Report Breakdown")).toBeDefined());
    fireEvent.click(screen.getByText("Report Breakdown"));

    await waitFor(() => {
      expect(mockFetch.mock.calls.some((c) => String(c[0]).includes("/operations/trips?") && String(c[0]).includes("busId=b1"))).toBe(true);
    });

    const busSelect = document.querySelector('select[name="bus_id"]') as HTMLSelectElement;
    fireEvent.change(busSelect, { target: { value: "b2" } });

    await waitFor(() => {
      expect(mockFetch.mock.calls.some((c) => String(c[0]).includes("/operations/trips?") && String(c[0]).includes("busId=b2"))).toBe(true);
    });
    const tripSelect = document.querySelector('select[name="trip_id"]') as HTMLSelectElement;
    expect(tripSelect.value).toBe("");
  });

  it("calls suggest-vehicles API when 'Suggest Replacement' is clicked", async () => {
    mockFetch.mockImplementation((url: string) => {
      if (url.includes("/operations/trips/t1")) {
        return Promise.resolve({
          json: () => Promise.resolve({
            success: true,
            data: {
              trip: {
                id: "t1",
                legs: [{
                  id: "l2", legCode: "TR-2026-0001-S2", origin: "Madinah", destination: "Jeddah",
                  status: "scheduled", legDate: "2026-12-20", departureTime: "08:00",
                  arrivalTime: "10:00", paxPlanned: 10, vehicleType: "Coaster",
                }],
              },
              passengers: [],
            },
          }),
        });
      }
      if (url.includes("/maintenance/breakdowns")) {
        return Promise.resolve({ json: () => Promise.resolve({ success: true, data: MOCK_BREAKDOWNS, meta: { total: 2 } }) });
      }
      if (url.includes("/fleet/buses")) {
        return Promise.resolve({ json: () => Promise.resolve({ success: true, data: MOCK_BUSES }) });
      }
      return Promise.resolve({ json: () => Promise.resolve({ success: true, data: [] }) });
    });

    render(<BreakdownsPage />);
    await waitFor(() => {
      expect(screen.getAllByText("Suggest Replacement").length).toBeGreaterThanOrEqual(1);
    });
    fireEvent.click(screen.getAllByText("Suggest Replacement")[0]);
    await waitFor(() => {
      expect(mockFetch).toHaveBeenCalledWith(
        expect.stringContaining("/operations/trips/suggest-vehicles"),
        expect.any(Object),
      );
    });
    const call = mockFetch.mock.calls.find((c) => String(c[0]).includes("/operations/trips/suggest-vehicles"));
    expect(String(call![0])).toContain("pax=10");
    expect(String(call![0])).toContain("legDate=2026-12-20");
    expect(String(call![0])).toContain("excludeLegId=l2");
  });

  it("creates a linked maintenance order from a breakdown", async () => {
    render(<BreakdownsPage />);
    await waitFor(() => {
      expect(screen.getAllByText("Create Maintenance Order").length).toBeGreaterThanOrEqual(1);
    });
    fireEvent.click(screen.getAllByText("Create Maintenance Order")[0]);
    await waitFor(() => {
      expect(mockFetch).toHaveBeenCalledWith(
        expect.stringContaining("/maintenance/breakdowns/bd1/maintenance-order"),
        expect.objectContaining({ method: "POST" }),
      );
    });
  });

  it("links the breakdown row to its maintenance order", async () => {
    mockFetch.mockImplementation((url: string) => {
      if (url.includes("/maintenance/breakdowns")) {
        return Promise.resolve({
          json: () => Promise.resolve({
            success: true,
            data: [{
              ...MOCK_BREAKDOWNS[0],
              maintenanceTaskId: "mt1",
              maintenanceTask: { id: "mt1", status: "scheduled" },
            }],
            meta: { total: 1 },
          }),
        });
      }
      if (url.includes("/fleet/buses")) {
        return Promise.resolve({ json: () => Promise.resolve({ success: true, data: MOCK_BUSES }) });
      }
      if (url.includes("/operations/trips")) {
        return Promise.resolve({ json: () => Promise.resolve({ success: true, data: MOCK_TRIPS }) });
      }
      return Promise.resolve({ json: () => Promise.resolve({ success: true, data: [] }) });
    });
    render(<BreakdownsPage />);
    await waitFor(() => {
      const link = screen.getByText(/Maintenance Order/).closest("a");
      expect(link?.getAttribute("href")).toBe("/dashboard/maintenance/mt1");
    });
  });

  it("reassigns a replacement bus on an affected leg", async () => {
    const legs = [
      { id: "l1", legCode: "TR-2026-0001-S1", origin: "Makkah", destination: "Madinah", status: "completed" },
      {
        id: "l2", tripId: "t1", legCode: "TR-2026-0001-S2", origin: "Madinah", destination: "Jeddah",
        status: "scheduled", legDate: "2026-12-20", departureTime: "08:00", arrivalTime: "10:00",
        requiredVehicleCount: 1, passengerCount: 10, vehicleType: "Coaster",
        assignments: [{ id: "a1", busId: "b1", driverId: "drv1", plateNumber: "ABC 1234" }],
      },
    ];
    mockFetch.mockImplementation((url: string) => {
      if (url.includes("/operations/trips/t1")) {
        return Promise.resolve({ json: () => Promise.resolve({ success: true, data: { trip: { id: "t1", legs }, passengers: [] } }) });
      }
      if (url.includes("/operations/buses/availability")) {
        return Promise.resolve({
          json: () => Promise.resolve({
            success: true,
            data: [
              { id: "b1", plateNumber: "ABC 1234", make: "Toyota", model: "Coaster", vehicleType: "Coaster", capacitySeated: 29, is_active: true, status: "in_maintenance" },
              { id: "b2", plateNumber: "XYZ 5678", make: "Hino", model: "RK", vehicleType: "Coaster", capacitySeated: 45, is_active: true, status: "available" },
            ],
          }),
        });
      }
      if (url.includes("/operations/drivers/availability")) {
        return Promise.resolve({
          json: () => Promise.resolve({
            success: true,
            data: { drivers: [{ id: "drv1", name: "Salem", availability: "available", licenseStatus: "valid" }] },
          }),
        });
      }
      if (url.includes("/operations/trip-legs/l2/assign-slots")) {
        return Promise.resolve({ json: () => Promise.resolve({ success: true, data: {} }) });
      }
      if (url.includes("/maintenance/breakdowns")) {
        return Promise.resolve({ json: () => Promise.resolve({ success: true, data: MOCK_BREAKDOWNS, meta: { total: 2 } }) });
      }
      if (url.includes("/fleet/buses")) {
        return Promise.resolve({ json: () => Promise.resolve({ success: true, data: MOCK_BUSES }) });
      }
      return Promise.resolve({ json: () => Promise.resolve({ success: true, data: [] }) });
    });

    render(<BreakdownsPage />);
    await waitFor(() => expect(screen.getByText("Show Legs")).toBeDefined());
    fireEvent.click(screen.getByText("Show Legs"));
    await waitFor(() => expect(screen.getByText("TR-2026-0001-S2")).toBeDefined());

    fireEvent.click(screen.getByText("Reassign"));
    await waitFor(() => expect(screen.getByText("Edit Leg Assignment")).toBeDefined());
    const dialog = screen.getByRole("dialog");
    const selects = dialog.querySelectorAll("select");
    fireEvent.change(selects[0], { target: { value: "b2" } });
    // D18: replacing an existing assignment now requires a reason.
    fireEvent.change(document.getElementById("leg-assign-change-reason")!, { target: { value: "breakdown" } });
    fireEvent.click(screen.getByRole("button", { name: "Assign" }));

    await waitFor(() => {
      const call = mockFetch.mock.calls.find((c) => String(c[0]).includes("/operations/trip-legs/l2/assign-slots"));
      expect(call).toBeDefined();
      expect(call![1]).toEqual(expect.objectContaining({ method: "POST" }));
      expect(JSON.parse(call![1].body)).toEqual({
        slots: [{ slotIndex: 0, busId: "b2", driverId: "drv1", secondDriverId: null }],
        changeReason: "Breakdown",
      });
    });
  });

  it("shows a readable trip label without an empty route (B17)", async () => {
    mockFetch.mockImplementation((url: string) => {
      if (url.includes("/maintenance/breakdowns")) {
        return Promise.resolve({ json: () => Promise.resolve({ success: true, data: MOCK_BREAKDOWNS, meta: { total: 2 } }) });
      }
      if (url.includes("/fleet/buses")) {
        return Promise.resolve({ json: () => Promise.resolve({ success: true, data: MOCK_BUSES }) });
      }
      if (url.includes("/operations/trips")) {
        return Promise.resolve({
          json: () => Promise.resolve({
            success: true,
            data: [{
              id: "t35", tripNumber: "TR-2026-0035", tripTitle: "Umrah group",
              origin: null, destination: null, scheduledDate: "2026-12-20",
            }],
          }),
        });
      }
      return Promise.resolve({ json: () => Promise.resolve({ success: true, data: [] }) });
    });

    render(<BreakdownsPage />);
    await waitFor(() => expect(screen.getByText("Report Breakdown")).toBeDefined());
    fireEvent.click(screen.getByText("Report Breakdown"));

    await waitFor(() => {
      const tripSelect = document.querySelector('select[name="trip_id"]') as HTMLSelectElement;
      const options = Array.from(tripSelect.options).map((o) => o.textContent);
      expect(options).toContain("TR-2026-0035 — Umrah group");
      expect(options.some((o) => o?.includes("→"))).toBe(false);
      expect(options).toContain("Select a trip (optional)");
    });
  });

  it("shows empty state when no breakdowns", async () => {
    mockFetch.mockImplementation((url: string) => {
      if (url.includes("/maintenance/breakdowns")) {
        return Promise.resolve({ json: () => Promise.resolve({ success: true, data: [], meta: { total: 0 } }) });
      }
      if (url.includes("/fleet/buses")) {
        return Promise.resolve({ json: () => Promise.resolve({ success: true, data: MOCK_BUSES }) });
      }
      return Promise.resolve({ json: () => Promise.resolve({ success: true, data: [] }) });
    });
    render(<BreakdownsPage />);
    await waitFor(() => {
      expect(screen.getByText("No breakdown reports — report one to get started.")).toBeDefined();
    });
  });
});
