import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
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

const MOCK_LEGS = [
  {
    id: "l1", tripId: "t1", tripNumber: "TR-2026-0001", legCode: "TR-2026-0001-S1",
    legDate: "2026-07-20", departureTime: "08:00:00",
    origin: "Makkah", destination: "Madinah",
    status: "scheduled", assignedBusCount: 1, assignedDriverCount: 1,
    assignments: [{ id: "a1", plateNumber: "ABC 123", busId: "b1", driverName: "Ahmed Khan" }],
  },
  {
    id: "l2", tripId: "t2", tripNumber: "TR-2026-0002", legCode: "TR-2026-0002-S1",
    legDate: "2026-07-20", departureTime: "09:30:00",
    origin: "Jeddah", destination: "Airport",
    status: "en_route", assignedBusCount: 0, assignedDriverCount: 0,
    assignments: [],
  },
];

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubGlobal("localStorage", {
    getItem: () => "mock-token", setItem: () => {}, removeItem: () => {},
  });
  mockFetch.mockResolvedValue({
    json: () => Promise.resolve({ success: true, data: MOCK_LEGS, meta: { total: 2, page: 1, pageSize: 20 } }),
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

  it("renders leg rows in the table", async () => {
    render(<TripsPage />);
    await waitFor(() => {
      expect(screen.getByText("Makkah")).toBeDefined();
      expect(screen.getByText("Madinah")).toBeDefined();
      expect(screen.getByText("ABC 123")).toBeDefined();
      expect(screen.getByText("Ahmed Khan")).toBeDefined();
      expect(screen.getByText("Jeddah")).toBeDefined();
      expect(screen.getByText("Airport")).toBeDefined();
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

  it("shows empty state when no legs", async () => {
    mockFetch.mockResolvedValue({
      json: () => Promise.resolve({ success: true, data: [], meta: { total: 0, page: 1, pageSize: 20 } }),
    });
    render(<TripsPage />);
    await waitFor(() => {
      expect(screen.getByText("No legs scheduled for this period.")).toBeDefined();
    });
  });

  it("shows loading state initially", () => {
    mockFetch.mockImplementationOnce(() => new Promise(() => {}));
    render(<TripsPage />);
    expect(screen.getByText("Loading...")).toBeDefined();
  });
});
