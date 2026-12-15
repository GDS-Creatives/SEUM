import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, waitFor, fireEvent } from "@testing-library/react";
import TripsPage from "@/app/dashboard/trips/page";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), back: vi.fn(), forward: vi.fn(), refresh: vi.fn(), replace: vi.fn(), prefetch: vi.fn() }),
  useParams: () => ({}),
  useSearchParams: () => new URLSearchParams(),
  usePathname: () => "/dashboard/trips",
}));

vi.mock("next/link", () => ({ default: ({ children, href, ...props }: any) => <a href={href} {...props}>{children}</a> }));

const mockFetch = vi.fn();
vi.stubGlobal("fetch", mockFetch);

const progress = (totalLegs: number, completedLegs: number, assignedLegs: number) => ({
  totalLegs, completedLegs, assignedLegs, cancelledLegs: 0,
  completionPercent: totalLegs ? Math.round((completedLegs / totalLegs) * 100) : 0,
  assignmentPercent: totalLegs ? Math.round((assignedLegs / totalLegs) * 100) : 0,
});

// One row per trip: a five-leg trip must still appear once.
const MOCK_TRIPS = [
  {
    id: "t1", tripNumber: "TR-2026-0001", scheduledDate: "2026-07-20",
    scheduledStartTime: "08:00:00", origin: "Makkah", destination: "Madinah",
    status: "scheduled", busPlate: "ABC 123", driverName: "Ahmed Khan",
    vehicleCount: 2, legCount: 3, progress: progress(3, 1, 3),
  },
  {
    id: "t2", tripNumber: "TR-2026-0002", scheduledDate: "2026-07-21",
    scheduledStartTime: "09:30:00", origin: "Jeddah", destination: "Airport",
    status: "en_route", busPlate: null, driverName: null,
    vehicleCount: 1, legCount: 1, progress: progress(1, 0, 0),
  },
];

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubGlobal("localStorage", {
    getItem: () => "mock-token", setItem: () => {}, removeItem: () => {},
  });
  mockFetch.mockImplementation((url: string) => {
    if (String(url).includes("/agents")) {
      return Promise.resolve({
        json: () => Promise.resolve({
          success: true,
          data: [{ id: "agent-1", companyName: "Al-Rihla Travel" }],
          meta: { total: 1, page: 1, pageSize: 100 },
        }),
      });
    }
    return Promise.resolve({
      json: () => Promise.resolve({ success: true, data: MOCK_TRIPS, meta: { total: 2, page: 1, pageSize: 20 } }),
    });
  });
});

describe("TripsPage", () => {
  it("renders the page title", async () => {
    render(<TripsPage />);
    await waitFor(() => {
      expect(screen.getByText("Trips")).toBeDefined();
      expect(screen.getByText("Manage scheduled trips and operations")).toBeDefined();
    });
  });

  it("renders New Trip and Calendar buttons", async () => {
    render(<TripsPage />);
    await waitFor(() => {
      expect(screen.getByText("New Trip")).toBeDefined();
      expect(screen.getByText("Calendar")).toBeDefined();
    });
  });

  it("renders one trip-level row per trip, not per leg", async () => {
    render(<TripsPage />);
    await waitFor(() => {
      expect(screen.getByText("TR-2026-0001")).toBeDefined();
      expect(screen.getByText("Makkah")).toBeDefined();
      expect(screen.getByText(/Madinah/)).toBeDefined();
      expect(screen.getByText("ABC 123")).toBeDefined();
      expect(screen.getByText("Ahmed Khan")).toBeDefined();
      expect(screen.getByText(/1\/3/)).toBeDefined();
      expect(screen.getByText("TR-2026-0002")).toBeDefined();
      expect(screen.getAllByText("Jeddah").length).toBe(1);
      // The list request must target the trip-level endpoint.
      const tripCall = mockFetch.mock.calls.find((c) => String(c[0]).includes("/operations/trips"));
      expect(tripCall).toBeDefined();
    });
  });

  it("renders date-range and agent filters and sends them to the API", async () => {
    render(<TripsPage />);
    await waitFor(() => {
      expect(screen.getByLabelText("From date")).toBeDefined();
      expect(screen.getByLabelText("To date")).toBeDefined();
      expect(screen.getByLabelText("Agent")).toBeDefined();
      expect(screen.getByText("Al-Rihla Travel")).toBeDefined();
    });

    fireEvent.change(screen.getByLabelText("From date"), { target: { value: "2026-07-01" } });
    fireEvent.change(screen.getByLabelText("To date"), { target: { value: "2026-07-31" } });
    fireEvent.change(screen.getByLabelText("Agent"), { target: { value: "agent-1" } });

    await waitFor(() => {
      const urls = mockFetch.mock.calls.map((c) => String(c[0]));
      expect(urls.some((u) => u.includes("startDate=2026-07-01") && u.includes("endDate=2026-07-31") && u.includes("agentId=agent-1"))).toBe(true);
    });
  });

  it("renders status indicators", async () => {
    render(<TripsPage />);
    await waitFor(() => {
      const scheduled = screen.getAllByText(/scheduled/i);
      expect(scheduled.length).toBeGreaterThanOrEqual(1);
      const enRoute = screen.getAllByText(/en route/i);
      expect(enRoute.length).toBeGreaterThanOrEqual(1);
    });
  });

  it("shows empty state when no trips", async () => {
    mockFetch.mockResolvedValue({
      json: () => Promise.resolve({ success: true, data: [], meta: { total: 0, page: 1, pageSize: 20 } }),
    });
    render(<TripsPage />);
    await waitFor(() => {
      expect(screen.getByText("No trips found")).toBeDefined();
    });
  });

  it("shows loading state initially", () => {
    mockFetch.mockImplementationOnce(() => new Promise(() => {}));
    render(<TripsPage />);
    expect(screen.getByText("Loading...")).toBeDefined();
  });
});
