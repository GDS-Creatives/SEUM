import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import DriverSchedulesPage from "@/app/dashboard/schedules/page";
import { enqueueItem, getQueue, saveLegsSnapshot } from "@/lib/driverOffline";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn() }),
}));

if (typeof globalThis.crypto === "undefined" || typeof globalThis.crypto.randomUUID !== "function") {
  vi.stubGlobal("crypto", {
    ...(typeof globalThis.crypto === "undefined" ? {} : globalThis.crypto),
    randomUUID: () => `uuid-${Math.random().toString(36).slice(2)}-${Date.now().toString(36)}`,
  });
}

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

function setOnline(value: boolean) {
  Object.defineProperty(window.navigator, "onLine", { configurable: true, value });
}

function legsGetCalls(): number {
  return mockFetch.mock.calls.filter(([url]) => String(url).includes("/drivers/me/legs")).length;
}

function expenseCreateCalls(): any[] {
  return mockFetch.mock.calls.filter(([url]) => String(url).endsWith("/drivers/expenses"));
}

function receiptUploadCalls(expenseId = "exp-1"): any[] {
  return mockFetch.mock.calls.filter(([url]) => String(url).includes(`/drivers/expenses/${expenseId}/receipt`));
}

beforeEach(() => {
  vi.clearAllMocks();
  window.localStorage.clear();
  window.localStorage.setItem("seum_user", JSON.stringify({ id: "driver-1", email: "driver@example.test" }));
  setOnline(true);
  mockFetch.mockReset();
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

describe("DriverSchedulesPage offline mode (D29)", () => {
  it("loads today's and tomorrow's legs from the saved snapshot with an offline banner", async () => {
    const tomorrowLeg = { ...baseLeg, legId: "leg-tmr", legCode: "TR-2026-0034-S2", legDate: tomorrow };
    saveLegsSnapshot([baseLeg, tomorrowLeg]);
    setOnline(false);
    mockFetch.mockRejectedValue(new TypeError("Failed to fetch"));

    render(<DriverSchedulesPage />);
    await waitFor(() => expect(screen.getByText("TR-2026-0034-S1")).toBeInTheDocument());
    expect(screen.getByText("TR-2026-0034-S2")).toBeInTheDocument();
    expect(screen.getByText("Today")).toBeInTheDocument();
    expect(screen.getByText("Tomorrow")).toBeInTheDocument();
    expect(screen.getByText((content) => content.includes("Offline — showing saved schedule"))).toBeInTheDocument();
    expect(screen.getByText("Offline")).toBeInTheDocument();
  });

  it("still shows the error screen for a real server error when online", async () => {
    saveLegsSnapshot([baseLeg]);
    mockFetch.mockResolvedValue({
      status: 500,
      json: () => Promise.resolve({ success: false, error: { message: "Server down" } }),
    });
    render(<DriverSchedulesPage />);
    await waitFor(() => expect(screen.getByText("Server down")).toBeInTheDocument());
    expect(screen.queryByText("TR-2026-0034-S1")).toBeNull();
  });

  it("queues a status change on the phone while offline without calling the API", async () => {
    render(<DriverSchedulesPage />);
    await waitFor(() => expect(screen.getByRole("button", { name: "On the Way" })).toBeInTheDocument());
    const callsBefore = mockFetch.mock.calls.length;

    setOnline(false);
    fireEvent(window, new Event("offline"));
    fireEvent.click(screen.getByRole("button", { name: "On the Way" }));

    await waitFor(() => expect(screen.getByText("Waiting to send (1)")).toBeInTheDocument());
    expect(screen.getByText("Start leg TR-2026-0034-S1")).toBeInTheDocument();
    expect(screen.getByText("Saved on phone — will be sent when online")).toBeInTheDocument();
    expect(screen.getByText("Waiting")).toBeInTheDocument();
    expect(screen.getByText("will send when online")).toBeInTheDocument();
    expect(statusPatchCalls()).toHaveLength(0);
    expect(mockFetch.mock.calls.length).toBe(callsBefore);

    const queued = getQueue();
    expect(queued).toHaveLength(1);
    expect(queued[0]).toMatchObject({
      kind: "status",
      legId: "leg-1",
      legCode: "TR-2026-0034-S1",
      label: "Start leg TR-2026-0034-S1",
      payload: { status: "en_route" },
      baseStatus: "scheduled",
      baseLegDate: today,
      baseDepartureTime: "08:00",
      basePickupPoint: "Arrivals hall",
      baseBusPlate: "ABC 123",
      state: "pending",
    });
    expect(Number.isNaN(Date.parse(queued[0].occurredAt))).toBe(false);
    // Optimistic progression: the next action is immediately available.
    expect(await screen.findByRole("button", { name: "Arrived at Pickup" })).toBeInTheDocument();
  });

  it("sends queued statuses with their real time when the connection returns and reloads legs", async () => {
    render(<DriverSchedulesPage />);
    await waitFor(() => expect(screen.getByRole("button", { name: "On the Way" })).toBeInTheDocument());

    setOnline(false);
    fireEvent(window, new Event("offline"));
    fireEvent.click(screen.getByRole("button", { name: "On the Way" }));
    await waitFor(() => expect(getQueue()).toHaveLength(1));
    const queued = getQueue()[0];

    let serverStatus = "scheduled";
    mockFetch.mockImplementation((url: string, init?: any) => {
      const target = String(url);
      if (target.includes("/drivers/me/legs")) {
        return Promise.resolve({
          json: () => Promise.resolve({ success: true, data: [{ ...baseLeg, status: serverStatus }] }),
        });
      }
      if (target.includes("/drivers/legs/leg-1/status") && init?.method === "PATCH") {
        serverStatus = JSON.parse(String(init.body)).status;
        return Promise.resolve({ json: () => Promise.resolve({ success: true, data: {} }) });
      }
      return Promise.resolve({ json: () => Promise.resolve({ success: true, data: [] }) });
    });
    const legsBefore = legsGetCalls();

    setOnline(true);
    fireEvent(window, new Event("online"));

    await waitFor(() => expect(statusPatchCalls()).toHaveLength(1));
    expect(statusPatchCalls()[0].body).toEqual({ status: "en_route", occurredAt: queued.occurredAt });
    await waitFor(() => expect(screen.queryByText("Waiting to send (1)")).toBeNull());
    expect(getQueue()).toEqual([]);
    expect(screen.getByText("Waiting updates sent to the office")).toBeInTheDocument();
    await waitFor(() => expect(legsGetCalls()).toBeGreaterThanOrEqual(legsBefore + 2));
    expect(await screen.findByRole("button", { name: "Arrived at Pickup" })).toBeInTheDocument();
    expect(screen.queryByText("Offline")).toBeNull();
  });

  it("queues on a network failure while online and flushes via Send now", async () => {
    render(<DriverSchedulesPage />);
    await waitFor(() => expect(screen.getByRole("button", { name: "On the Way" })).toBeInTheDocument());

    let failPatch = true;
    let serverStatus = "scheduled";
    mockFetch.mockImplementation((url: string, init?: any) => {
      const target = String(url);
      if (target.includes("/drivers/legs/leg-1/status") && init?.method === "PATCH") {
        if (failPatch) return Promise.reject(new TypeError("Failed to fetch"));
        serverStatus = JSON.parse(String(init.body)).status;
        return Promise.resolve({ json: () => Promise.resolve({ success: true, data: {} }) });
      }
      if (target.includes("/drivers/me/legs")) {
        return Promise.resolve({
          json: () => Promise.resolve({ success: true, data: [{ ...baseLeg, status: serverStatus }] }),
        });
      }
      return Promise.resolve({ json: () => Promise.resolve({ success: true, data: [] }) });
    });

    fireEvent.click(screen.getByRole("button", { name: "On the Way" }));
    await waitFor(() => expect(screen.getByText("Waiting to send (1)")).toBeInTheDocument());
    expect(screen.getByText("Saved on phone — will be sent when online")).toBeInTheDocument();
    expect(getQueue()).toHaveLength(1);
    const queued = getQueue()[0];
    const patchesBefore = statusPatchCalls().length;

    failPatch = false;
    fireEvent.click(screen.getByRole("button", { name: "Send now" }));
    await waitFor(() => expect(statusPatchCalls()).toHaveLength(patchesBefore + 1));
    const sentBody = statusPatchCalls()[statusPatchCalls().length - 1].body;
    expect(sentBody).toEqual({ status: "en_route", occurredAt: queued.occurredAt });
    await waitFor(() => expect(screen.queryByText("Waiting to send (1)")).toBeNull());
    expect(getQueue()).toEqual([]);
  });

  it("marks a queued update as Conflict when the office changed the leg and lets the driver discard it", async () => {
    render(<DriverSchedulesPage />);
    await waitFor(() => expect(screen.getByRole("button", { name: "On the Way" })).toBeInTheDocument());
    setOnline(false);
    fireEvent(window, new Event("offline"));
    fireEvent.click(screen.getByRole("button", { name: "On the Way" }));
    await waitFor(() => expect(getQueue()).toHaveLength(1));

    mockFetch.mockImplementation((url: string) => {
      const target = String(url);
      if (target.includes("/drivers/me/legs")) {
        return Promise.resolve({
          json: () => Promise.resolve({ success: true, data: [{ ...baseLeg, status: "completed" }] }),
        });
      }
      return Promise.resolve({ json: () => Promise.resolve({ success: true, data: {} }) });
    });

    setOnline(true);
    fireEvent(window, new Event("online"));

    await waitFor(() => expect(getQueue()[0]?.state).toBe("conflict"));
    expect(statusPatchCalls()).toHaveLength(0);
    await waitFor(() => expect(screen.getByText("Conflict")).toBeInTheDocument());
    expect(screen.getByText(/Office changed this leg to completed/)).toBeInTheDocument();
    expect(getQueue()[0].error).toMatch(/not applied/);
    expect(screen.getByText("Waiting to send (1)")).toBeInTheDocument();
    expect(screen.getByText("Some updates were not sent — the office changed the leg")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Discard" }));
    await waitFor(() => expect(getQueue()).toEqual([]));
    expect(screen.queryByText("Waiting to send (1)")).toBeNull();
    expect(screen.queryByText("Conflict")).toBeNull();
  });

  it("queues an expense with its receipt offline and replays it exactly once", async () => {
    render(<DriverSchedulesPage />);
    await waitFor(() => expect(screen.getByRole("button", { name: "Add Expense" })).toBeInTheDocument());

    setOnline(false);
    fireEvent(window, new Event("offline"));
    fireEvent.click(screen.getByRole("button", { name: "Add Expense" }));
    await screen.findByRole("dialog");
    fireEvent.change(screen.getByLabelText("Category"), { target: { value: "fuel" } });
    fireEvent.change(screen.getByLabelText("Amount (SAR)"), { target: { value: "150" } });
    fireEvent.change(screen.getByLabelText("Description"), { target: { value: "Fuel fill" } });
    const file = new File(["receipt-bytes"], "receipt.jpg", { type: "image/jpeg" });
    fireEvent.change(screen.getByLabelText("Receipt photo"), { target: { files: [file] } });
    fireEvent.click(screen.getByRole("button", { name: "Save Expense" }));

    await waitFor(() => expect(screen.getByText("Waiting to send (1)")).toBeInTheDocument());
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(screen.getByText("Saved on phone — will be sent when online")).toBeInTheDocument();
    const queued = getQueue();
    expect(queued).toHaveLength(1);
    expect(queued[0]).toMatchObject({
      kind: "expense",
      label: "Expense 150 SAR — Fuel",
      payload: {
        expense_category: "fuel",
        amount: 150,
        description: "Fuel fill",
        date: today,
        trip_id: "trip-1",
        leg_id: "leg-1",
      },
      state: "pending",
    });
    const expenseItem = queued[0];
    expect(expenseItem.kind).toBe("expense");
    const clientEventId = expenseItem.kind === "expense" ? expenseItem.clientEventId : undefined;
    expect(typeof clientEventId).toBe("string");
    expect((clientEventId || "").length).toBeGreaterThan(0);
    if (expenseItem.kind === "expense") {
      expect(expenseItem.receipt?.name).toBe("receipt.jpg");
      expect(expenseItem.receipt?.dataUrl.startsWith("data:")).toBe(true);
      expect(expenseItem.receiptOmitted).toBeUndefined();
    }
    expect(screen.getByText("Expense 150 SAR — Fuel")).toBeInTheDocument();
    expect(expenseCreateCalls()).toHaveLength(0);

    let createCount = 0;
    let receiptCount = 0;
    mockFetch.mockImplementation((url: string) => {
      const target = String(url);
      if (target.includes("/drivers/me/legs")) {
        return Promise.resolve({ json: () => Promise.resolve({ success: true, data: [baseLeg] }) });
      }
      if (target.endsWith("/drivers/expenses")) {
        createCount += 1;
        return Promise.resolve({ json: () => Promise.resolve({ success: true, data: { id: "exp-1" } }) });
      }
      if (target.includes("/drivers/expenses/exp-1/receipt")) {
        receiptCount += 1;
        return Promise.resolve({
          json: () => Promise.resolve({ success: true, data: { id: "exp-1", receiptUrl: "/uploads/receipt.jpg" } }),
        });
      }
      return Promise.resolve({ json: () => Promise.resolve({ success: true, data: {} }) });
    });

    setOnline(true);
    fireEvent(window, new Event("online"));

    await waitFor(() => expect(createCount).toBe(1));
    await waitFor(() => expect(receiptCount).toBe(1));
    await waitFor(() => expect(screen.queryByText("Waiting to send (1)")).toBeNull());
    expect(getQueue()).toEqual([]);
    expect(expenseCreateCalls()).toHaveLength(1);
    expect(receiptUploadCalls()).toHaveLength(1);

    const createBody = JSON.parse(String(expenseCreateCalls()[0][1]?.body));
    expect(createBody).toEqual({
      expense_category: "fuel",
      amount: 150,
      description: "Fuel fill",
      date: today,
      trip_id: "trip-1",
      leg_id: "leg-1",
      clientEventId,
    });
    expect(createBody.date).toBe(expenseItem.occurredAt.slice(0, 10));

    const receiptInit = receiptUploadCalls()[0][1];
    expect(receiptInit?.method).toBe("POST");
    const form = receiptInit?.body as FormData;
    expect(form).toBeInstanceOf(FormData);
    const uploaded = form.get("receipt") as File;
    expect(uploaded?.name).toBe("receipt.jpg");
    expect(uploaded?.size).toBe(file.size);

    // A second online event must not duplicate the expense or the receipt.
    const legsBefore = legsGetCalls();
    fireEvent(window, new Event("online"));
    await waitFor(() => expect(legsGetCalls()).toBeGreaterThan(legsBefore));
    expect(createCount).toBe(1);
    expect(receiptCount).toBe(1);
    expect(expenseCreateCalls()).toHaveLength(1);
    expect(receiptUploadCalls()).toHaveLength(1);
  });

  it("shows a note when a queued expense was saved without its receipt", async () => {
    const at = new Date().toISOString();
    enqueueItem({
      kind: "expense",
      legId: "leg-1",
      legCode: baseLeg.legCode,
      label: "Expense 150 SAR — Fuel",
      payload: {
        expense_category: "fuel",
        amount: 150,
        description: "Fuel fill",
        date: today,
        trip_id: "trip-1",
        leg_id: "leg-1",
      },
      occurredAt: at,
      receiptOmitted: true,
      createdAt: at,
    });
    render(<DriverSchedulesPage />);
    await waitFor(() => expect(screen.getByText("Waiting to send (1)")).toBeInTheDocument());
    expect(screen.getByText("Expense 150 SAR — Fuel")).toBeInTheDocument();
    expect(screen.getByText(/Receipt photo was too large to save on the phone/)).toBeInTheDocument();
  });
});
