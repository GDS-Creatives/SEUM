import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import DriverSheetPage from "@/app/dashboard/drivers/[id]/sheet/page";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), back: vi.fn(), forward: vi.fn(), refresh: vi.fn(), replace: vi.fn(), prefetch: vi.fn() }),
  useParams: () => ({ id: "driver-1" }),
  useSearchParams: () => new URLSearchParams(),
  usePathname: () => "/dashboard/drivers/driver-1/sheet",
}));

vi.mock("next/link", () => ({ default: ({ children, href, ...props }: any) => <a href={href} {...props}>{children}</a> }));

const mockFetch = vi.fn();
vi.stubGlobal("fetch", mockFetch);
vi.stubGlobal("localStorage", {
  getItem: () => "mock-token",
  setItem: () => {},
  removeItem: () => {},
});

const MOCK_SHEET = {
  driver: { id: "driver-1", name: "Driver One" },
  date: "2026-12-01",
  legs: [
    {
      legId: "leg-1",
      legCode: "TR-1-L1",
      legDate: "2026-12-01",
      departureTime: "10:00",
      arrivalTime: "12:00",
      origin: "Jeddah",
      destination: "Makkah",
      status: "scheduled",
      pax: 45,
      groupLeader: "Ali Hassan",
      groupLeaderNo: "+966500000001",
      agentPhone: "+966500000002",
      busId: "bus-1",
      busPlate: "ABC 123",
      driverName: "Driver One",
    },
  ],
};

beforeEach(() => {
  vi.clearAllMocks();
  mockFetch.mockResolvedValue({
    json: () => Promise.resolve({ success: true, data: MOCK_SHEET }),
  });
});

describe("DriverSheetPage", () => {
  it("renders the sheet title, driver and date", async () => {
    render(<DriverSheetPage />);
    await waitFor(() => {
      expect(screen.getByText("Driver Daily Sheet")).toBeDefined();
      expect(screen.getByText("Driver One")).toBeDefined();
      expect(screen.getByText("2026-12-01")).toBeDefined();
    });
  });

  it("renders the legs table with route, pax, bus and status", async () => {
    render(<DriverSheetPage />);
    await waitFor(() => {
      expect(screen.getByText("TR-1-L1")).toBeDefined();
      expect(screen.getByText(/Jeddah → Makkah/)).toBeDefined();
      expect(screen.getByText("45")).toBeDefined();
      expect(screen.getByText("ABC 123")).toBeDefined();
      expect(screen.getByText("Scheduled")).toBeDefined();
    });
  });

  it("shows group leader and agent phone on the leg", async () => {
    render(<DriverSheetPage />);
    await waitFor(() => {
      expect(screen.getByText(/Ali Hassan/)).toBeDefined();
      expect(screen.getByText(/\+966500000002/)).toBeDefined();
    });
  });

  it("shows empty state when no legs", async () => {
    mockFetch.mockResolvedValue({
      json: () => Promise.resolve({ success: true, data: { driver: { id: "driver-1", name: "Driver One" }, date: "2026-12-01", legs: [] } }),
    });
    render(<DriverSheetPage />);
    await waitFor(() => {
      expect(screen.getByText("No legs scheduled for this day")).toBeDefined();
    });
  });

  it("shows loading state initially", () => {
    mockFetch.mockImplementationOnce(() => new Promise(() => {}));
    render(<DriverSheetPage />);
    expect(screen.getByText("Loading driver profile...")).toBeDefined();
  });
});
