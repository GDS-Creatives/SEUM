import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import LiveOperationsPage from "@/app/dashboard/live-operations/page";
import { dictionaries } from "@/lib/i18n";
import { liveOpsAr, liveOpsEn } from "@/lib/i18n/dict.liveOps";

// The orchestrator registers dict.liveOps in dictionaries.ts; mirror that merge
// here so the page's real `t()` resolves these keys in isolation.
Object.assign(dictionaries.en, liveOpsEn);
Object.assign(dictionaries.ar, liveOpsAr);

const mocks = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn() }));

vi.mock("@/services/api", () => ({
  api: { get: mocks.get, post: mocks.post },
}));

const ownVehicle = {
  busId: "bus-1",
  plateNumber: "BUS-101",
  vehicleType: "Bus",
  driverId: "drv-1",
  driverName: "Ahmed Ali",
  driverPhone: "+966500000001",
  secondDriverId: "drv-2",
  secondDriverName: "Omar Second",
  secondDriverPhone: "+966500000002",
  isPartner: false,
  partnerCompanyName: null,
};

const partnerVehicle = {
  busId: null,
  plateNumber: "PARTNER-9",
  vehicleType: "Coaster",
  driverId: "pd-1",
  driverName: "Partner Driver",
  driverPhone: "+966511111111",
  secondDriverId: null,
  secondDriverName: null,
  secondDriverPhone: null,
  isPartner: true,
  partnerCompanyName: "Al Safar Rentals",
};

const nextVehicle = {
  busId: "bus-next",
  plateNumber: "BUS-201",
  vehicleType: "Bus",
  driverId: "drv-next",
  driverName: "Next Driver",
  driverPhone: "+966520000001",
  secondDriverId: null,
  secondDriverName: null,
  secondDriverPhone: null,
  isPartner: false,
  partnerCompanyName: null,
};

function row(overrides: Record<string, any> = {}) {
  return {
    legId: "leg-1",
    legCode: "TR-2026-0034-L1",
    tripId: "trip-1",
    tripNumber: "TR-2026-0034",
    tripTitle: "Umrah Group",
    groupNo: "GRP-7",
    legDate: "2026-12-29",
    origin: "Jeddah",
    destination: "Makkah",
    departureTime: "11:00",
    arrivalTime: "13:30",
    effectiveStart: "2026-12-29T08:00:00.000Z",
    status: "en_route",
    paxPlanned: 40,
    paxActual: null,
    delayReason: null,
    requiredVehicles: 2,
    vehicles: [ownVehicle, partnerVehicle],
    lastPosition: {
      latitude: 21.42254,
      longitude: 39.82621,
      recordedAt: "2026-12-29T08:58:30.000Z",
      ageSeconds: 90,
      source: "vehicle_screen",
    },
    timeLeftSeconds: 5400,
    lateMinutes: 0,
    notClosed: false,
    ...overrides,
  };
}

const runningRow = row();

const delayedVehicle = {
  busId: "bus-delay",
  plateNumber: "BUS-DELAY",
  vehicleType: "Bus",
  driverId: "drv-delay",
  driverName: "Delayed Driver",
  driverPhone: "+966550000001",
  secondDriverId: null,
  secondDriverName: null,
  secondDriverPhone: null,
  isPartner: false,
  partnerCompanyName: null,
};

const delayedRow = row({
  legId: "leg-delayed-run",
  legCode: "TR-2026-0034-L3",
  status: "delayed",
  departureTime: "12:30",
  arrivalTime: "15:00",
  effectiveStart: "2026-12-29T09:30:00.000Z",
  groupNo: null,
  delayReason: "Heavy traffic",
  requiredVehicles: 1,
  vehicles: [delayedVehicle],
  lastPosition: null,
  timeLeftSeconds: 1800,
  lateMinutes: 0,
});

const lateVehicle = {
  busId: "bus-late",
  plateNumber: "BUS-LATE",
  vehicleType: "Bus",
  driverId: "drv-late",
  driverName: "Not Started Driver",
  driverPhone: "+966540000001",
  secondDriverId: null,
  secondDriverName: null,
  secondDriverPhone: null,
  isPartner: false,
  partnerCompanyName: null,
};

const lateRow = row({
  legId: "leg-late",
  legCode: "TR-2026-0036-L1",
  tripId: "trip-36",
  tripNumber: "TR-2026-0036",
  tripTitle: "Late Group",
  groupNo: null,
  status: "scheduled",
  departureTime: "08:00",
  arrivalTime: "10:00",
  effectiveStart: "2026-12-29T05:00:00.000Z",
  paxPlanned: 25,
  requiredVehicles: 1,
  vehicles: [lateVehicle],
  lastPosition: {
    latitude: 21.3,
    longitude: 39.7,
    recordedAt: "2026-12-29T08:55:00.000Z",
    ageSeconds: 300,
    source: "driver_phone",
  },
  timeLeftSeconds: 0,
  lateMinutes: 25,
  notClosed: false,
});

const nextRow = row({
  legId: "leg-2",
  legCode: "TR-2026-0034-L2",
  status: "scheduled",
  departureTime: "13:00",
  arrivalTime: "15:00",
  effectiveStart: "2026-12-29T10:00:00.000Z",
  groupNo: null,
  paxPlanned: 45,
  requiredVehicles: 1,
  vehicles: [nextVehicle],
  lastPosition: null,
  timeLeftSeconds: 2700,
  lateMinutes: 0,
});

const unassignedRow = row({
  legId: "leg-3",
  legCode: "TR-2026-0035-L1",
  tripId: "trip-35",
  tripNumber: "TR-2026-0035",
  tripTitle: "Ramadan Group",
  groupNo: null,
  status: "scheduled",
  departureTime: "16:00",
  arrivalTime: "18:00",
  effectiveStart: "2026-12-29T13:00:00.000Z",
  paxPlanned: 30,
  requiredVehicles: 1,
  vehicles: [],
  lastPosition: null,
  timeLeftSeconds: 7200,
  lateMinutes: 0,
});

const oldVehicle = {
  busId: "bus-old",
  plateNumber: "BUS-OLD",
  vehicleType: "Bus",
  driverId: "drv-old",
  driverName: "Old Driver",
  driverPhone: "+966530000001",
  secondDriverId: null,
  secondDriverName: null,
  secondDriverPhone: null,
  isPartner: false,
  partnerCompanyName: null,
};

const notClosedRow = row({
  legId: "leg-4",
  legCode: "TR-2026-0020-L1",
  tripId: "trip-20",
  tripNumber: "TR-2026-0020",
  tripTitle: "Old Group",
  groupNo: null,
  legDate: "2026-12-21",
  status: "scheduled",
  departureTime: "09:00",
  arrivalTime: "11:00",
  effectiveStart: "2026-12-21T06:00:00.000Z",
  vehicles: [oldVehicle],
  lastPosition: null,
  timeLeftSeconds: 0,
  lateMinutes: 0,
  notClosed: true,
});

function payload(overrides: Record<string, any> = {}) {
  return {
    date: "2026-12-29",
    now: "2026-12-29T09:00:00.000Z",
    timezone: "Asia/Riyadh",
    summary: { runningNow: 2, late: 1, next2h: 1, unassigned: 1, notClosed: 1 },
    runningNow: [runningRow, delayedRow],
    late: [lateRow],
    next2h: [nextRow],
    unassigned: [unassignedRow],
    notClosed: [notClosedRow],
    ...overrides,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.get.mockResolvedValue(payload());
  mocks.post.mockResolvedValue({ closed: 1, legIds: ["leg-4"] });
});

afterEach(() => {
  vi.useRealTimers();
});

describe("D25 LiveOperationsPage", () => {
  it("renders a running leg with driver call links, last position and time left", async () => {
    render(<LiveOperationsPage />);

    expect(await screen.findByText("TR-2026-0034-L1")).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Running now" })).toBeInTheDocument();

    // Running legs never show a "Late X min" badge.
    const runningCard = screen.getByText("TR-2026-0034-L1").closest("article") as HTMLElement;
    expect(within(runningCard).getByText("En route")).toBeInTheDocument();
    expect(within(runningCard).queryByText(/Late \d+ min/)).toBeNull();

    // A delayed running leg keeps its "Delayed" status badge and is not late.
    const delayedCard = screen.getByText("TR-2026-0034-L3").closest("article") as HTMLElement;
    expect(delayedCard).toBeTruthy();
    expect(within(delayedCard).getByText("Delayed")).toBeInTheDocument();
    expect(within(delayedCard).queryByText(/Late \d+ min/)).toBeNull();

    // Bus plates, partner tag, drivers and phone call buttons.
    expect(screen.getByText("BUS-101")).toBeInTheDocument();
    expect(screen.getByText("PARTNER-9")).toBeInTheDocument();
    expect(screen.getByText(/Partner · Al Safar Rentals/)).toBeInTheDocument();

    const callPrimary = screen.getByLabelText("Call Ahmed Ali");
    expect(callPrimary).toHaveAttribute("href", "tel:+966500000001");
    const callSecond = screen.getByLabelText("Call Omar Second");
    expect(callSecond).toHaveAttribute("href", "tel:+966500000002");
    const callPartner = screen.getByLabelText("Call Partner Driver");
    expect(callPartner).toHaveAttribute("href", "tel:+966511111111");

    // Last position: rounded coordinates, age and source label.
    const positionLine = screen.getByText(/21\.4225, 39\.8262/);
    expect(positionLine).toHaveTextContent("1m ago");
    expect(positionLine).toHaveTextContent("Vehicle screen");

    // Time left until scheduled arrival (5400 s -> 1h 30m).
    expect(screen.getByText("Time left 1h 30m")).toBeInTheDocument();

    // Header shows the last refresh time and the Riyadh date is requested.
    const riyadhToday = new Date(Date.now() + 3 * 60 * 60 * 1000).toISOString().slice(0, 10);
    expect(screen.getByText(/Updated \d{2}:\d{2}:\d{2}/)).toBeInTheDocument();
    expect(mocks.get).toHaveBeenCalledWith(expect.stringMatching(/^\/live-operations\?date=\d{4}-\d{2}-\d{2}$/));
    expect(mocks.get.mock.calls[0][0]).toBe(`/live-operations?date=${riyadhToday}`);
  });

  it("renders the Late (not started) section with minutes late, driver call button and last position", async () => {
    render(<LiveOperationsPage />);

    expect(await screen.findByText("TR-2026-0036-L1")).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Late (not started)" })).toBeInTheDocument();

    const lateCard = screen.getByText("TR-2026-0036-L1").closest("article") as HTMLElement;
    expect(lateCard).toBeTruthy();
    expect(within(lateCard).getByText("Late 25 min")).toBeInTheDocument();
    expect(within(lateCard).getByText("Scheduled")).toBeInTheDocument();
    expect(within(lateCard).getByText("BUS-LATE")).toBeInTheDocument();
    expect(within(lateCard).getByLabelText("Call Not Started Driver")).toHaveAttribute(
      "href",
      "tel:+966540000001",
    );
    const latePosition = within(lateCard).getByText(/21\.3000, 39\.7000/);
    expect(latePosition).toHaveTextContent("5m ago");
    expect(latePosition).toHaveTextContent("Driver phone");
    // A late not-started leg has no normal countdown.
    expect(within(lateCard).queryByText(/Starts in/)).toBeNull();
    expect(within(lateCard).queryByText(/Time left/)).toBeNull();

    // The late leg is not rendered in Running now (and running cards have no late badge).
    const runningCard = screen.getByText("TR-2026-0034-L1").closest("article") as HTMLElement;
    expect(within(runningCard).queryByText(/Late \d+ min/)).toBeNull();
    expect(screen.getAllByText("Late 25 min")).toHaveLength(1);
  });

  it("renders next 2 hours, unassigned and not-closed (earlier days) sections", async () => {
    render(<LiveOperationsPage />);
    await screen.findByText("TR-2026-0034-L1");

    // Next 2 hours: time until start + driver call link.
    const nextCard = screen.getByText("TR-2026-0034-L2").closest("article") as HTMLElement;
    expect(nextCard).toBeTruthy();
    expect(within(nextCard).getByText("Starts in 45m")).toBeInTheDocument();
    expect(within(nextCard).getByLabelText("Call Next Driver")).toHaveAttribute("href", "tel:+966520000001");
    expect(screen.getByRole("heading", { name: "Next 2 hours" })).toBeInTheDocument();

    // Unassigned: warning badge + no position yet.
    const unassignedCard = screen.getByText("TR-2026-0035-L1").closest("article") as HTMLElement;
    expect(unassignedCard).toBeTruthy();
    expect(within(unassignedCard).getByText("No vehicle assigned")).toBeInTheDocument();
    expect(within(unassignedCard).getByText("No position yet")).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Unassigned" })).toBeInTheDocument();

    // Not closed (earlier days): warning section, date and badge.
    expect(screen.getByRole("heading", { name: "Not closed (earlier days)" })).toBeInTheDocument();
    const oldCard = screen.getByText("TR-2026-0020-L1").closest("article") as HTMLElement;
    expect(oldCard).toBeTruthy();
    expect(within(oldCard).getByText("Not closed")).toBeInTheDocument();
    expect(within(oldCard).getByText("No position yet")).toBeInTheDocument();
    expect(within(oldCard).getByText(/Dec 21, 2026/)).toBeInTheDocument();
  });

  it("polls again after 30 seconds and keeps requesting the selected date", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-29T09:00:00Z"));
    mocks.get.mockResolvedValue(payload());

    render(<LiveOperationsPage />);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(mocks.get).toHaveBeenCalledTimes(1);
    expect(mocks.get).toHaveBeenCalledWith("/live-operations?date=2026-12-29");

    // Nothing extra before 30 seconds.
    await act(async () => {
      await vi.advanceTimersByTimeAsync(29_000);
    });
    expect(mocks.get).toHaveBeenCalledTimes(1);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(1_000);
    });
    expect(mocks.get).toHaveBeenCalledTimes(2);
    expect(mocks.get.mock.calls[1][0]).toBe("/live-operations?date=2026-12-29");

    // A third poll fires another 30 seconds later.
    await act(async () => {
      await vi.advanceTimersByTimeAsync(30_000);
    });
    expect(mocks.get).toHaveBeenCalledTimes(3);
  });

  it("refetches when the date changes and on manual refresh", async () => {
    render(<LiveOperationsPage />);
    await screen.findByText("TR-2026-0034-L1");

    fireEvent.change(screen.getByLabelText("Date"), { target: { value: "2026-12-20" } });
    await waitFor(() =>
      expect(mocks.get).toHaveBeenCalledWith("/live-operations?date=2026-12-20"),
    );

    await waitFor(() => expect(screen.getByRole("button", { name: "Refresh" })).not.toBeDisabled());
    const callsBefore = mocks.get.mock.calls.length;
    fireEvent.click(screen.getByRole("button", { name: "Refresh" }));
    await waitFor(() => expect(mocks.get.mock.calls.length).toBe(callsBefore + 1));
    expect(mocks.get.mock.calls[mocks.get.mock.calls.length - 1][0]).toBe(
      "/live-operations?date=2026-12-20",
    );
  });

  it("shows an error banner on failure and keeps the last data visible", async () => {
    mocks.get
      .mockResolvedValueOnce(payload())
      .mockRejectedValueOnce(new Error("Network down"));

    render(<LiveOperationsPage />);
    await screen.findByText("TR-2026-0034-L1");
    await waitFor(() => expect(screen.getByRole("button", { name: "Refresh" })).not.toBeDisabled());

    fireEvent.click(screen.getByRole("button", { name: "Refresh" }));

    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("Could not load live operations");
    expect(alert).toHaveTextContent("Network down");
    // Previous rows stay on screen.
    expect(screen.getByText("TR-2026-0034-L1")).toBeInTheDocument();
    expect(screen.getByText("Late 25 min")).toBeInTheDocument();
  });

  it("renders empty states for every section", async () => {
    mocks.get.mockResolvedValue(
      payload({
        summary: { runningNow: 0, late: 0, next2h: 0, unassigned: 0, notClosed: 0 },
        runningNow: [],
        late: [],
        next2h: [],
        unassigned: [],
        notClosed: [],
      }),
    );

    render(<LiveOperationsPage />);

    expect(await screen.findByText("No legs are running right now.")).toBeInTheDocument();
    expect(screen.getByText("No legs are past their pickup time without starting.")).toBeInTheDocument();
    expect(screen.getByText("No legs start in the next 2 hours.")).toBeInTheDocument();
    expect(screen.getByText("All legs on this date have a vehicle assigned.")).toBeInTheDocument();
    expect(screen.getByText("No earlier legs are left open.")).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Running now" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Late (not started)" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Not closed (earlier days)" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Close all old legs/ })).toBeNull();
  });

  it("closes old legs in bulk with the selected date and reason, reloads and shows the notice", async () => {
    mocks.get
      .mockResolvedValueOnce(payload())
      .mockResolvedValueOnce(
        payload({
          date: "2026-12-20",
          notClosed: [row({ ...notClosedRow, legId: "leg-4" })],
        }),
      )
      .mockResolvedValueOnce(
        payload({
          date: "2026-12-20",
          summary: { runningNow: 0, late: 1, next2h: 0, unassigned: 1, notClosed: 0 },
          notClosed: [],
        }),
      );

    render(<LiveOperationsPage />);
    await screen.findByText("TR-2026-0020-L1");

    fireEvent.change(screen.getByLabelText("Date"), { target: { value: "2026-12-20" } });
    await waitFor(() =>
      expect(mocks.get).toHaveBeenCalledWith("/live-operations?date=2026-12-20"),
    );

    fireEvent.click(screen.getByRole("button", { name: "Close all old legs (1)" }));

    const reasonInput = screen.getByLabelText("Reason");
    expect(reasonInput).toHaveValue("Old unclosed legs closed in bulk");
    expect(screen.getByText(/Close all old unclosed legs before 2026-12-20/)).toBeInTheDocument();

    // Cancel hides the inline confirmation without posting.
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(screen.queryByLabelText("Reason")).toBeNull();
    expect(mocks.post).not.toHaveBeenCalled();

    // Reopen, edit the reason and confirm.
    fireEvent.click(screen.getByRole("button", { name: "Close all old legs (1)" }));
    fireEvent.change(screen.getByLabelText("Reason"), { target: { value: "  Archived old trips  " } });
    fireEvent.click(screen.getByRole("button", { name: "Confirm close" }));

    await waitFor(() =>
      expect(mocks.post).toHaveBeenCalledWith("/live-operations/close-legs", {
        olderThanDate: "2026-12-20",
        reason: "Archived old trips",
      }),
    );
    expect(await screen.findByRole("status")).toHaveTextContent("Closed old legs: 1");
    await waitFor(() =>
      expect(screen.queryByText("TR-2026-0020-L1")).toBeNull(),
    );
    expect(mocks.get.mock.calls[mocks.get.mock.calls.length - 1][0]).toBe(
      "/live-operations?date=2026-12-20",
    );
    expect(screen.getByText("No earlier legs are left open.")).toBeInTheDocument();
  });

  it("shows an error and keeps the confirmation open when closing old legs fails", async () => {
    mocks.get.mockResolvedValueOnce(payload());
    mocks.post.mockRejectedValueOnce(new Error("Forbidden"));

    render(<LiveOperationsPage />);
    await screen.findByText("TR-2026-0020-L1");

    fireEvent.click(screen.getByRole("button", { name: "Close all old legs (1)" }));
    fireEvent.click(screen.getByRole("button", { name: "Confirm close" }));

    expect(await screen.findByText("Could not close old legs. Forbidden")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Confirm close" })).toBeInTheDocument();
    expect(screen.getByText("TR-2026-0020-L1")).toBeInTheDocument();
  });
});
