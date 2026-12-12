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
              legs: [
                { id: "l1", legCode: "TR-2026-0001-S1", origin: "Makkah", destination: "Madinah", status: "completed" },
                { id: "l2", legCode: "TR-2026-0001-S2", origin: "Madinah", destination: "Jeddah", status: "scheduled" },
              ],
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

  it("calls fleet API when 'Out of Dispatch' is clicked", async () => {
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
  });

  it("calls suggest-vehicles API when 'Suggest Replacement' is clicked", async () => {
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
