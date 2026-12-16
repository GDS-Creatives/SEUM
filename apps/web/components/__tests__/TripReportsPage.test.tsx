import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import TripReportsPage from "@/app/dashboard/trips/reports/page";

const mockFetch = vi.fn();
vi.stubGlobal("fetch", mockFetch);
// Downloads use a temporary anchor; jsdom cannot navigate to blob URLs.
vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
vi.stubGlobal("localStorage", {
  getItem: () => "mock-token",
  setItem: () => {},
  removeItem: () => {},
});

const REPORT = {
  summary: {
    total_trips: 3, total_legs: 3, scheduled: 0, en_route: 0, completed: 2,
    delayed: 1, cancelled: 0, completion_rate: 66.7, delay_rate: 33.3, on_time_rate: 75,
  },
  drivers: [],
  routes: [],
  buses: [],
  delaysByReason: [
    { reason: "Traffic", delayedLegs: 1, totalDelayMinutes: 15, avgDelayMinutes: 15 },
  ],
  emptyKm: {
    estimated: true,
    totalEmptyKm: 120,
    totalEmptyLegs: 2,
    unestimatedLegs: 1,
    rows: [{ busId: "b1", plateNumber: "ABC 123", emptyLegs: 2, emptyKm: 120, unestimatedLegs: 1 }],
  },
  profit: {
    totals: { tripCount: 1, revenue: 6000, expenses: 1500, profit: 4500, marginPercent: 75 },
    agents: [
      { agentName: "Agent One", tripCount: 1, revenue: 6000, expenses: 1500, profit: 4500, marginPercent: 75 },
    ],
    trips: [
      { tripId: "t1", tripNumber: "TR-1", tripTitle: "Umrah group", scheduledDate: "2026-12-01", routeName: "JED → MAK", agentName: "Agent One", revenue: 6000, expenses: 1500, profit: 4500, marginPercent: 75 },
    ],
  },
};

beforeEach(() => {
  vi.clearAllMocks();
  mockFetch.mockImplementation((url: string) => {
    if (String(url).includes("/operations/reports/unbilled")) {
      return Promise.resolve({ json: () => Promise.resolve({ success: true, data: [] }) });
    }
    if (String(url).includes("/operations/reports/export")) {
      return Promise.resolve({ blob: () => Promise.resolve(new Blob(["report"])) });
    }
    return Promise.resolve({ json: () => Promise.resolve({ success: true, data: REPORT }) });
  });
  Object.defineProperty(URL, "createObjectURL", { configurable: true, value: vi.fn(() => "blob:report") });
  Object.defineProperty(URL, "revokeObjectURL", { configurable: true, value: vi.fn() });
});

describe("TripReportsPage D10 operations metrics", () => {
  it("shows on-time pickup, estimated empty km and profit in the summary", async () => {
    render(<TripReportsPage />);
    await waitFor(() => expect(screen.getByText("On-Time Pickup Rate")).toBeInTheDocument());
    expect(screen.getByText("75%")).toBeInTheDocument();
    expect(screen.getByText("120 km")).toBeInTheDocument();
    expect(screen.getByText("Net Profit")).toBeInTheDocument();
  });

  it("shows delays grouped by reason", async () => {
    render(<TripReportsPage />);
    await waitFor(() => expect(screen.getByRole("button", { name: /Delay Reasons/ })).toBeInTheDocument());
    fireEvent.click(screen.getByRole("button", { name: /Delay Reasons/ }));
    expect(await screen.findByText("Traffic")).toBeInTheDocument();
    expect(screen.getAllByText("15 min").length).toBeGreaterThanOrEqual(2);
  });

  it("shows estimated empty kilometres per bus", async () => {
    render(<TripReportsPage />);
    await waitFor(() => expect(screen.getByRole("button", { name: "Empty KM" })).toBeInTheDocument());
    fireEvent.click(screen.getByRole("button", { name: "Empty KM" }));
    expect(await screen.findByText("ABC 123")).toBeInTheDocument();
    expect(screen.getByText(/Estimated deadhead movement/)).toBeInTheDocument();
  });

  it("shows profit per agent and per trip", async () => {
    render(<TripReportsPage />);
    await waitFor(() => expect(screen.getByRole("button", { name: "Profit" })).toBeInTheDocument());
    fireEvent.click(screen.getByRole("button", { name: "Profit" }));
    expect(await screen.findByText("Profit per Agent")).toBeInTheDocument();
    expect(screen.getAllByText("Agent One").length).toBeGreaterThanOrEqual(2);
    expect(screen.getByText("TR-1")).toBeInTheDocument();
    expect(screen.getByText("Profit per Trip")).toBeInTheDocument();
  });

  it("downloads the full report as Excel and PDF", async () => {
    render(<TripReportsPage />);
    await waitFor(() => expect(screen.getByText("On-Time Pickup Rate")).toBeInTheDocument());

    fireEvent.click(screen.getByRole("button", { name: /Export/ }));
    fireEvent.click(screen.getByRole("button", { name: "Full Operations Report (Excel)" }));
    await waitFor(() => {
      expect(mockFetch).toHaveBeenCalledWith(
        expect.stringContaining("format=xlsx"),
        expect.any(Object)
      );
    });

    fireEvent.click(screen.getByRole("button", { name: /Export/ }));
    fireEvent.click(screen.getByRole("button", { name: "Full Operations Report (PDF)" }));
    await waitFor(() => {
      expect(mockFetch).toHaveBeenCalledWith(
        expect.stringContaining("format=pdf"),
        expect.any(Object)
      );
    });
    expect(URL.createObjectURL).toHaveBeenCalledTimes(2);
  });
});
