import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import DriverSchedulesPage from "@/app/dashboard/schedules/page";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn() }),
}));

const mockFetch = vi.fn();
vi.stubGlobal("fetch", mockFetch);

const today = new Date().toISOString().slice(0, 10);
const tomorrow = new Date(Date.now() + 86400000).toISOString().slice(0, 10);

const baseLeg = {
  legId: "leg-1",
  legCode: "TR-2026-0034-S1",
  legDate: today,
  departureTime: "08:00",
  arrivalTime: "10:00",
  origin: "JED",
  destination: "Makkah",
  status: "scheduled",
  paxPlanned: 45,
  paxActual: null,
  busPlate: "ABC 123",
  tripNumber: "TR-2026-0034",
  tripTitle: "Makkah Group Trip",
};

function driverLegsParams(): URLSearchParams[] {
  return mockFetch.mock.calls
    .map(([url]) => new URL(String(url)))
    .filter((url) => url.pathname.endsWith("/drivers/me/legs"))
    .map((url) => url.searchParams);
}

function statusPatchCalls(): Array<{ id: string; body: any }> {
  return mockFetch.mock.calls
    .filter(([url]) => String(url).includes("/drivers/legs/") && String(url).includes("/status"))
    .map(([url, init]) => ({
      id: String(url).match(/legs\/([^/]+)\/status/)?.[1] || "",
      body: JSON.parse(String(init?.body)),
    }));
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubGlobal("localStorage", {
    getItem: () => "mock-token",
    setItem: () => {},
    removeItem: () => {},
  });
  mockFetch.mockResolvedValue({
    json: () => Promise.resolve({ success: true, data: [baseLeg] }),
  });
  window.alert = vi.fn() as any;
  const mockPrompt = vi.fn() as unknown as (message?: string | undefined, _default?: string | undefined) => string | null;
  (mockPrompt as any).mockReturnValue("2");
  window.prompt = mockPrompt;
});

describe("DriverSchedulesPage", () => {
  it("fetches the driver's own legs (backend defaults dates)", async () => {
    render(<DriverSchedulesPage />);
    await waitFor(() => expect(driverLegsParams()).toHaveLength(1));
    // Backend getDriverLegs defaults to today..tomorrow; no query params needed.
    const params = driverLegsParams()[0];
    expect(params.has("startDate")).toBe(false);
    expect(params.has("endDate")).toBe(false);
  });

  it("renders each leg with route, time, bus and pax", async () => {
    render(<DriverSchedulesPage />);
    await waitFor(() => expect(screen.getByText("TR-2026-0034-S1")).toBeInTheDocument());
    // Route arrow may split text nodes; match with a function.
    expect(await screen.findByText((content) => String(content).includes("JED") && String(content).includes("Makkah"))).toBeInTheDocument();
    expect(await screen.findByText((content) => String(content).includes("08:00") && String(content).includes("10:00"))).toBeInTheDocument();
    expect(await screen.findByText((content) => String(content).includes("ABC 123"))).toBeInTheDocument();
    expect(await screen.findByText((content) => String(content).includes("45"))).toBeInTheDocument();
  });

  it("shows Start Leg action for scheduled legs", async () => {
    render(<DriverSchedulesPage />);
    await waitFor(() => expect(screen.getByRole("button", { name: "Start Leg" })).toBeInTheDocument());
  });

  it("updates leg status on Start Leg", async () => {
    window.prompt = vi.fn(() => undefined) as any;
    render(<DriverSchedulesPage />);
    await waitFor(() => expect(screen.getByRole("button", { name: "Start Leg" })).toBeInTheDocument());
    fireEvent.click(screen.getByRole("button", { name: "Start Leg" }));
    await waitFor(() => expect(statusPatchCalls()).toHaveLength(1));
    expect(statusPatchCalls()[0].body).toEqual({ status: "en_route" });
  });

  it("prompts for pax actual on Picked Up", async () => {
    window.prompt = vi.fn(() => "38");
    const pickedLeg = { ...baseLeg, status: "at_pickup", legId: "leg-2", legCode: "TR-2026-0034-S2" };
    mockFetch.mockResolvedValueOnce({
      json: () => Promise.resolve({ success: true, data: [baseLeg, pickedLeg] }),
    });
    render(<DriverSchedulesPage />);
    await waitFor(() => expect(screen.getByRole("button", { name: "Picked Up" })).toBeInTheDocument());
    fireEvent.click(screen.getByRole("button", { name: "Picked Up" }));
    await waitFor(() => expect(statusPatchCalls()).toHaveLength(1));
    expect(statusPatchCalls()[0].body).toMatchObject({ status: "picked_up", paxActual: 38 });
  });

  it("shows no legs message when empty", async () => {
    mockFetch.mockResolvedValueOnce({
      json: () => Promise.resolve({ success: true, data: [] }),
    });
    render(<DriverSchedulesPage />);
    await waitFor(() => expect(screen.getByText("No legs scheduled")).toBeInTheDocument());
  });

  it("refreshes legs on refresh button click", async () => {
    render(<DriverSchedulesPage />);
    await waitFor(() => expect(driverLegsParams()).toHaveLength(1));
    fireEvent.click(screen.getByRole("button", { name: /Refresh/ }));
    await waitFor(() => expect(driverLegsParams()).toHaveLength(2));
  });

  it("groups legs by today and tomorrow", async () => {
    const tmrLeg = { ...baseLeg, legId: "leg-tmr", legDate: tomorrow, status: "completed" };
    mockFetch.mockResolvedValueOnce({
      json: () => Promise.resolve({ success: true, data: [baseLeg, tmrLeg] }),
    });
    render(<DriverSchedulesPage />);
    await waitFor(() => expect(screen.getByText("Today")).toBeInTheDocument());
    await waitFor(() => expect(screen.getByText("Tomorrow")).toBeInTheDocument());
  });
});
