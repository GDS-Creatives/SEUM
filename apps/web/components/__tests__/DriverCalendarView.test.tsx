import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import DriverCalendarView from "@/components/DriverCalendarView";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), back: vi.fn(), forward: vi.fn(), refresh: vi.fn(), replace: vi.fn(), prefetch: vi.fn() }),
  useParams: () => ({}),
  useSearchParams: () => new URLSearchParams(),
  usePathname: () => "/dashboard/trips/dispatch",
}));

vi.mock("next/link", () => ({ default: ({ children, href, ...props }: any) => <a href={href} {...props}>{children}</a> }));

const mockFetch = vi.fn();
vi.stubGlobal("fetch", mockFetch);
vi.stubGlobal("localStorage", {
  getItem: () => "mock-token",
  setItem: () => {},
  removeItem: () => {},
});

const MOCK_DRIVERS = {
  startDate: "2026-12-01",
  endDate: "2026-12-07",
  drivers: [
    {
      id: "u-1",
      driverId: "d-1",
      employeeCode: "E101",
      name: "Driver One",
      email: "one@seum.com",
      licenseStatus: "valid",
      licenseLabel: null,
      driverStatus: "active",
      legs: [
        {
          legId: "leg-1",
          legCode: "TR-1-L1",
          legDate: "2026-12-02",
          departureTime: "10:00",
          arrivalTime: "12:00",
          origin: "Jeddah",
          destination: "Makkah",
          status: "scheduled",
          tripNumber: "TR-2026-0033",
          busPlate: "ABC 123",
        },
      ],
      leaves: [
        {
          leaveId: "lv-1",
          leaveType: "annual",
          startDate: "2026-12-04",
          endDate: "2026-12-05",
          reason: "Vacation",
        },
      ],
      busyDateCount: 3,
      totalDaysInRange: 7,
    },
    {
      id: "u-2",
      driverId: "d-2",
      employeeCode: "E102",
      name: "Driver Two",
      email: "two@seum.com",
      licenseStatus: "valid",
      licenseLabel: null,
      driverStatus: "active",
      legs: [],
      leaves: [],
      busyDateCount: 0,
      totalDaysInRange: 7,
    },
  ],
};

beforeEach(() => {
  vi.clearAllMocks();
  mockFetch.mockResolvedValue({
    json: () => Promise.resolve({ success: true, data: MOCK_DRIVERS }),
  });
});

describe("DriverCalendarView", () => {
  it("renders the calendar title and driver names", async () => {
    render(<DriverCalendarView startDate="2026-12-01" endDate="2026-12-07" />);
    await waitFor(() => {
      expect(screen.getByText(/Driver Availability Calendar/)).toBeDefined();
      expect(screen.getByText("Driver One")).toBeDefined();
      expect(screen.getByText("Driver Two")).toBeDefined();
    });
  });

  it("shows Available badge for drivers with no leg/leave on a day", async () => {
    render(<DriverCalendarView startDate="2026-12-01" endDate="2026-12-07" />);
    await waitFor(() => {
      // Driver Two has no legs/leaves → all days Available
      const availBadges = screen.getAllByText("Available");
      expect(availBadges.length).toBeGreaterThan(0);
    });
  });

  it("shows Busy badge on a leg day", async () => {
    render(<DriverCalendarView startDate="2026-12-01" endDate="2026-12-07" />);
    await waitFor(() => {
      expect(screen.getByText("Busy")).toBeDefined();
    });
  });

  it("shows On Leave badge on leave days", async () => {
    render(<DriverCalendarView startDate="2026-12-01" endDate="2026-12-07" />);
    await waitFor(() => {
      expect(screen.getAllByText("On Leave").length).toBeGreaterThan(0);
    });
  });

  it("shows empty state when no drivers", async () => {
    mockFetch.mockResolvedValue({
      json: () => Promise.resolve({ success: true, data: { drivers: [] } }),
    });
    render(<DriverCalendarView startDate="2026-12-01" endDate="2026-12-07" />);
    await waitFor(() => {
      expect(screen.getByText("No drivers found")).toBeDefined();
    });
  });

  it("shows loading state initially", () => {
    mockFetch.mockImplementationOnce(() => new Promise(() => {}));
    render(<DriverCalendarView startDate="2026-12-01" endDate="2026-12-07" />);
    expect(screen.getByText(/Loading driver calendar/)).toBeDefined();
  });
});
