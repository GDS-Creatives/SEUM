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
  tripId: "trip-1",
  legCode: "TR-2026-0034-S1",
  legDate: today,
  departureTime: "08:00",
  arrivalTime: "10:00",
  origin: "JED",
  destination: "Makkah",
  pickupPoint: "Arrivals hall",
  status: "scheduled",
  preDelayStatus: null,
  paxPlanned: 45,
  paxActual: null,
  busPlate: "ABC 123",
  tripNumber: "TR-2026-0034",
  tripTitle: "Makkah Group Trip",
  groupLeader: "Ali Hassan",
  groupLeaderNo: "+966500000001",
  agentPhone: "+966500000002",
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

  it("shows On the Way action for scheduled legs", async () => {
    render(<DriverSchedulesPage />);
    await waitFor(() => expect(screen.getByRole("button", { name: "On the Way" })).toBeInTheDocument());
  });

  it("updates leg status on On the Way", async () => {
    window.prompt = vi.fn(() => undefined) as any;
    render(<DriverSchedulesPage />);
    await waitFor(() => expect(screen.getByRole("button", { name: "On the Way" })).toBeInTheDocument());
    fireEvent.click(screen.getByRole("button", { name: "On the Way" }));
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

  it("shows pickup point and group leader contact with a phone link", async () => {
    render(<DriverSchedulesPage />);
    await waitFor(() => expect(screen.getByText(/Arrivals hall/)).toBeInTheDocument());
    expect(screen.getByText(/Ali Hassan/)).toBeInTheDocument();
    const leaderPhone = screen.getByRole("link", { name: "+966500000001" });
    expect(leaderPhone).toHaveAttribute("href", "tel:+966500000001");
    expect(screen.getByRole("link", { name: "+966500000002" })).toHaveAttribute("href", "tel:+966500000002");
  });

  it("reports a delay with a reason and minutes converted to an ETA", async () => {
    window.prompt = vi.fn()
      .mockReturnValueOnce("Traffic jam")
      .mockReturnValueOnce("15") as any;
    render(<DriverSchedulesPage />);
    await waitFor(() => expect(screen.getByRole("button", { name: "Delay" })).toBeInTheDocument());
    fireEvent.click(screen.getByRole("button", { name: "Delay" }));

    await waitFor(() => expect(statusPatchCalls()).toHaveLength(1));
    const body = statusPatchCalls()[0].body;
    expect(body.status).toBe("delayed");
    expect(body.delayReason).toBe("Traffic jam");
    const eta = Date.parse(body.estimatedAt);
    expect(Number.isNaN(eta)).toBe(false);
    expect(eta).toBeGreaterThan(Date.now() + 14 * 60_000);
    expect(eta).toBeLessThan(Date.now() + 16 * 60_000);
  });

  it("lets a delayed leg resume from its pre-delay status", async () => {
    mockFetch.mockResolvedValueOnce({
      json: () => Promise.resolve({
        success: true,
        data: [{ ...baseLeg, status: "delayed", preDelayStatus: "picked_up" }],
      }),
    });
    render(<DriverSchedulesPage />);
    await waitFor(() => expect(screen.getByRole("button", { name: "Dropped Off" })).toBeInTheDocument());
  });

  it("creates an expense with valid fields and uploads the receipt photo", async () => {
    mockFetch.mockImplementation((url: string) => {
      if (String(url).includes("/drivers/me/legs")) {
        return Promise.resolve({ json: () => Promise.resolve({ success: true, data: [baseLeg] }) });
      }
      if (String(url).includes("/drivers/expenses/exp-1/receipt")) {
        return Promise.resolve({ json: () => Promise.resolve({ success: true, data: { id: "exp-1", receiptUrl: "/uploads/receipt.jpg" } }) });
      }
      if (String(url).endsWith("/drivers/expenses")) {
        return Promise.resolve({ json: () => Promise.resolve({ success: true, data: { id: "exp-1" } }) });
      }
      return Promise.resolve({ json: () => Promise.resolve({ success: true, data: [] }) });
    });

    render(<DriverSchedulesPage />);
    await waitFor(() => expect(screen.getByRole("button", { name: "Add Expense" })).toBeInTheDocument());
    fireEvent.click(screen.getByRole("button", { name: "Add Expense" }));

    const dialog = await screen.findByRole("dialog");
    expect(dialog).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("Amount (SAR)"), { target: { value: "25.5" } });
    fireEvent.change(screen.getByLabelText("Description"), { target: { value: "Parking at hotel" } });
    const file = new File(["receipt-bytes"], "receipt.jpg", { type: "image/jpeg" });
    fireEvent.change(screen.getByLabelText("Receipt photo"), { target: { files: [file] } });
    fireEvent.click(screen.getByRole("button", { name: "Save Expense" }));

    await waitFor(() => {
      const createCall = mockFetch.mock.calls.find(([url]) => String(url).endsWith("/drivers/expenses"));
      expect(createCall).toBeDefined();
      expect(JSON.parse(String(createCall![1]?.body))).toEqual({
        expense_category: "other",
        amount: 25.5,
        description: "Parking at hotel",
        date: today,
        trip_id: "trip-1",
        leg_id: "leg-1",
      });
    });

    await waitFor(() => {
      const receiptCall = mockFetch.mock.calls.find(([url]) => String(url).includes("/drivers/expenses/exp-1/receipt"));
      expect(receiptCall).toBeDefined();
      expect(receiptCall![1]?.method).toBe("POST");
      const body = receiptCall![1]?.body as FormData;
      expect(body).toBeInstanceOf(FormData);
      expect(body.get("receipt")).toBe(file);
      // Let the browser set the multipart boundary.
      expect((receiptCall![1]?.headers as Record<string, string>)["Content-Type"]).toBeUndefined();
    });
  });

  it("requires a receipt photo before creating the expense", async () => {
    render(<DriverSchedulesPage />);
    await waitFor(() => expect(screen.getByRole("button", { name: "Add Expense" })).toBeInTheDocument());
    fireEvent.click(screen.getByRole("button", { name: "Add Expense" }));
    await screen.findByRole("dialog");
    fireEvent.change(screen.getByLabelText("Amount (SAR)"), { target: { value: "10" } });
    fireEvent.change(screen.getByLabelText("Description"), { target: { value: "Toll" } });
    fireEvent.click(screen.getByRole("button", { name: "Save Expense" }));

    await waitFor(() => expect(screen.getByText("A receipt photo is required")).toBeInTheDocument());
    expect(mockFetch.mock.calls.some(([url]) => String(url).endsWith("/drivers/expenses"))).toBe(false);
  });
});

describe("DriverSchedulesPage leg receipt (D27)", () => {
  it("confirms receipt from the leg card and shows the received time", async () => {
    const receivedAt = "2026-12-29T09:15:00.000Z";
    const receiptCalls: Array<{ url: string; method: string }> = [];
    mockFetch.mockReset();
    mockFetch.mockImplementation((url: any, init?: any) => {
      const target = String(url);
      if (target.includes("/operations/drivers/legs/leg-1/received")) {
        receiptCalls.push({ url: target, method: String(init?.method || "") });
        return Promise.resolve({
          json: () => Promise.resolve({ success: true, data: { legId: "leg-1", driverReceivedAt: receivedAt } }),
        });
      }
      if (target.includes("/drivers/me/legs")) {
        return Promise.resolve({ json: () => Promise.resolve({ success: true, data: [baseLeg] }) });
      }
      return Promise.resolve({ json: () => Promise.resolve({ success: true, data: [] }) });
    });

    render(<DriverSchedulesPage />);
    await waitFor(() => expect(screen.getByRole("button", { name: "Received" })).toBeInTheDocument());
    fireEvent.click(screen.getByRole("button", { name: "Received" }));

    await waitFor(() => expect(receiptCalls).toHaveLength(1));
    expect(receiptCalls[0].method).toBe("POST");
    expect(receiptCalls[0].url).toContain("/operations/drivers/legs/leg-1/received");
    await waitFor(() => expect(screen.getByText(/Received ✓/)).toBeInTheDocument());
    expect(screen.queryByRole("button", { name: "Received" })).toBeNull();
  });

  it("shows a green Received label and no button when already confirmed", async () => {
    mockFetch.mockResolvedValueOnce({
      json: () => Promise.resolve({
        success: true,
        data: [{ ...baseLeg, driverReceivedAt: "2026-12-29T09:15:00.000Z" }],
      }),
    });
    render(<DriverSchedulesPage />);
    await waitFor(() => expect(screen.getByText(/Received ✓/)).toBeInTheDocument());
    expect(screen.queryByRole("button", { name: "Received" })).toBeNull();
  });

  it("hides the receipt action on completed and cancelled legs", async () => {
    mockFetch.mockResolvedValueOnce({
      json: () => Promise.resolve({
        success: true,
        data: [
          { ...baseLeg, legId: "leg-done", legCode: "DONE-LEG", status: "completed", driverReceivedAt: null },
          { ...baseLeg, legId: "leg-cancel", legCode: "CANCEL-LEG", status: "cancelled", driverReceivedAt: null },
        ],
      }),
    });
    render(<DriverSchedulesPage />);
    await waitFor(() => expect(screen.getByText("DONE-LEG")).toBeInTheDocument());
    expect(screen.getByText("CANCEL-LEG")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Received" })).toBeNull();
    expect(screen.queryByText(/Received/)).toBeNull();
  });
});
