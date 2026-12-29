import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import DispatchBoardPage from "@/app/dashboard/trips/dispatch/board/page";
import { dictionaries } from "@/lib/i18n";
import { dispatchBoardAr, dispatchBoardEn } from "@/lib/i18n/dict.dispatchBoard";

// The orchestrator registers dict.dispatchBoard in dictionaries.ts; mirror that
// merge here so the page's real `t()` resolves these keys in isolation.
Object.assign(dictionaries.en, dispatchBoardEn);
Object.assign(dictionaries.ar, dispatchBoardAr);

const nav = vi.hoisted(() => ({
  searchParams: new URLSearchParams(),
  replace: vi.fn(),
  push: vi.fn(),
}));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ replace: nav.replace, push: nav.push }),
  useSearchParams: () => nav.searchParams,
}));

const mocks = vi.hoisted(() => ({
  get: vi.fn(),
  post: vi.fn(),
  patch: vi.fn(),
}));

vi.mock("@/services/api", () => ({
  api: { get: mocks.get, post: mocks.post, patch: mocks.patch },
}));

const TODAY = new Date(Date.now() + 3 * 60 * 60 * 1000).toISOString().slice(0, 10);
const YESTERDAY = new Date(Date.now() + 3 * 60 * 60 * 1000 - 86400000).toISOString().slice(0, 10);
const DAY_START = Date.parse(`${TODAY}T00:00:00+03:00`);
const DAY_END = DAY_START + 86400000;

function at(hour: number, minute = 0): string {
  return new Date(DAY_START + (hour * 60 + minute) * 60000).toISOString();
}

function makeBoard(over: Record<string, any> = {}) {
  const unassignedLeg = {
    legId: "leg-unassigned", legCode: "TR-5-S1", legNo: 1, tripId: "trip-5", tripNumber: "TR-2026-0005",
    tripTitle: "Umrah Group", groupNo: "GRP-5", agentName: "Agent Co", legType: "ziyarah",
    origin: "Jeddah", destination: "Makkah", legDate: TODAY, departureTime: "14:00", arrivalTime: "16:00",
    startAt: at(14), endAt: at(16), status: "scheduled", paxPlanned: 40, requiredVehicles: 1,
    vehicleType: "Bus", assignments: [],
  };
  const busyLeg = {
    legId: "leg-busy", legCode: "TR-9-S1", legNo: 1, tripId: "trip-9", tripNumber: "TR-2026-0009",
    tripTitle: "Group 9", groupNo: "GRP-9", agentName: "Agent Co", legType: "ziyarah",
    origin: "Makkah", destination: "Jeddah", legDate: TODAY, departureTime: "09:30", arrivalTime: "11:30",
    startAt: at(9, 30), endAt: at(11, 30), status: "assigned", paxPlanned: 25, requiredVehicles: 1,
    vehicleType: "Bus",
    assignments: [{
      id: "as-busy", busId: "bus-busy", plateNumber: "BUS-202", vehicleType: "Bus",
      driverId: "drv-busy", driverName: "Saeed Busy",
      secondDriverId: null, secondDriverName: null, partnerVehicleId: null, partnerPlate: null,
      partnerDriverId: null, partnerDriverName: null, partnerCompanyName: null, approvalStatus: "approved",
    }],
  };
  const proposedLeg = {
    legId: "leg-prop", legCode: "TR-7-S1", legNo: 1, tripId: "trip-7", tripNumber: "TR-2026-0007",
    tripTitle: "Group 7", groupNo: "GRP-7", agentName: "Agent Co", legType: "ziyarah",
    origin: "Jeddah", destination: "Madinah", legDate: TODAY, departureTime: "09:00", arrivalTime: "11:00",
    startAt: at(9), endAt: at(11), status: "scheduled", paxPlanned: 30, requiredVehicles: 1,
    vehicleType: "Bus",
    assignments: [{
      id: "as-prop", busId: "bus-prop", plateNumber: "BUS-404", vehicleType: "Bus",
      driverId: null, driverName: null,
      secondDriverId: null, secondDriverName: null, partnerVehicleId: null, partnerPlate: null,
      partnerDriverId: null, partnerDriverName: null, partnerCompanyName: null, approvalStatus: "proposed",
    }],
  };
  const buses = [
    {
      id: "bus-free", plateNumber: "BUS-101", make: "Toyota", model: "Coaster", vehicleType: "Bus",
      capacitySeated: 50, status: "active", readinessStatus: "ready", defaultDriverId: "drv-free",
      available: true, blocks: [],
    },
    {
      id: "bus-busy", plateNumber: "BUS-202", make: null, model: null, vehicleType: "Bus",
      capacitySeated: 50, status: "active", readinessStatus: "ready", defaultDriverId: null,
      available: false,
      blocks: [{
        id: "leg:leg-busy:bus:bus-busy", kind: "leg", legId: "leg-busy", assignmentId: "as-busy",
        busId: "bus-busy", label: "TR-9-S1", origin: "Makkah", destination: "Jeddah",
        startAt: at(9, 30), endAt: at(11, 30), status: "assigned", legType: "ziyarah", approvalStatus: "approved",
      }],
    },
    {
      id: "bus-maint", plateNumber: "BUS-303", make: null, model: null, vehicleType: "Bus",
      capacitySeated: 50, status: "active", readinessStatus: "ready", defaultDriverId: null,
      available: false,
      blocks: [{
        id: "maintenance:mt-1", kind: "maintenance", busId: "bus-maint",
        label: "Maintenance: oil_change", startAt: new Date(DAY_START).toISOString(), endAt: new Date(DAY_END).toISOString(),
      }],
    },
    {
      id: "bus-prop", plateNumber: "BUS-404", make: null, model: null, vehicleType: "Bus",
      capacitySeated: 50, status: "active", readinessStatus: "ready", defaultDriverId: null,
      available: false,
      blocks: [{
        id: "leg:leg-prop:bus:bus-prop", kind: "leg", legId: "leg-prop", assignmentId: "as-prop",
        busId: "bus-prop", label: "TR-7-S1", origin: "Jeddah", destination: "Madinah",
        startAt: at(9), endAt: at(11), status: "scheduled", legType: "ziyarah", approvalStatus: "proposed",
      }],
    },
  ];
  const drivers = [
    {
      id: "drv-free", name: "Ahmed Free", baseCity: "Jeddah", onLeave: false, leave: null,
      available: true, blocks: [],
    },
    {
      id: "drv-busy", name: "Saeed Busy", baseCity: "Makkah", onLeave: false, leave: null,
      available: false,
      blocks: [{
        id: "leg:leg-busy:driver:drv-busy:main", kind: "leg", legId: "leg-busy", assignmentId: "as-busy",
        driverId: "drv-busy", role: "driver", label: "TR-9-S1", origin: "Makkah", destination: "Jeddah",
        startAt: at(9, 30), endAt: at(11, 30), status: "assigned", legType: "ziyarah", approvalStatus: "approved",
      }],
    },
    {
      id: "drv-leave", name: "Khalid Leave", baseCity: "Jeddah", onLeave: true,
      leave: { id: "lv-1", startDate: TODAY, endDate: TODAY, type: "annual" },
      available: false,
      blocks: [{
        id: "leave:lv-1", kind: "leave", driverId: "drv-leave", label: "Leave",
        startAt: new Date(DAY_START).toISOString(), endAt: new Date(DAY_END).toISOString(),
      }],
    },
  ];
  return {
    date: TODAY,
    now: new Date().toISOString(),
    timezone: "Asia/Riyadh",
    counters: { all: 3, unassigned: 1, partly: 0, waitingApproval: 1, conflicts: 0, inProgress: 0, completed: 0 },
    stats: {
      totalVehicles: 3, freeVehicles: 1, totalDrivers: 3, freeDrivers: 1,
      remainingVehicleSlots: 1, remainingDriverSlots: 1, shortVehicles: 0, shortDrivers: 0,
    },
    nearestDays: { previous: "2026-12-20", next: "2026-12-30" },
    buses,
    drivers,
    unassignedLegs: [unassignedLeg],
    legs: [unassignedLeg, busyLeg, proposedLeg],
    ...over,
  };
}

function dragAndDrop(source: Element, target: Element) {
  fireEvent.dragStart(source);
  fireEvent.dragOver(target);
  fireEvent.drop(target);
}

function busRow(container: HTMLElement, id: string): HTMLElement {
  return container.querySelector(`[data-bus-row="${id}"]`) as HTMLElement;
}

function driverRow(container: HTMLElement, id: string): HTMLElement {
  return container.querySelector(`[data-driver-row="${id}"]`) as HTMLElement;
}

function makeTurnOrder(over: Record<string, any> = {}) {
  return {
    legId: "leg-unassigned",
    policy: "return_turn",
    drivers: [
      {
        driverId: "drv-free", name: "Ahmed Free", phone: null, baseCity: "Jeddah",
        inPickupCity: true, lastLegAt: null, daysSinceLastLeg: null, legsCount: 0,
        available: true, turnPosition: 1, reason: null, unavailableReason: null,
      },
      {
        driverId: "drv-busy", name: "Saeed Busy", phone: null, baseCity: "Makkah",
        inPickupCity: false, lastLegAt: null, daysSinceLastLeg: null, legsCount: 0,
        available: false, turnPosition: null, reason: "Already assigned", unavailableReason: "Already assigned",
      },
    ],
    ...over,
  };
}

let currentBoard: any;
let turnOrderByLeg: Record<string, any>;

function handleGet(url: string) {
  const target = String(url);
  const match = target.match(/\/operations\/legs\/([^/]+)\/driver-turn-order$/);
  if (match) {
    const legId = decodeURIComponent(match[1]);
    const order = turnOrderByLeg[legId];
    if (order === null) return Promise.reject(new Error("turn order unavailable"));
    return Promise.resolve(order || makeTurnOrder({ legId }));
  }
  return Promise.resolve(currentBoard);
}

function setBoard(board: any) {
  currentBoard = board;
}

function boardGetCalls(): number {
  return mocks.get.mock.calls.filter(([url]) => String(url).includes("/dispatch-board")).length;
}

function turnOrderCalls(legId?: string): number {
  return mocks.get.mock.calls.filter(([url]) => {
    const target = String(url);
    if (!target.includes("/driver-turn-order")) return false;
    return legId ? target.includes(`/operations/legs/${legId}/driver-turn-order`) : true;
  }).length;
}

beforeEach(() => {
  vi.clearAllMocks();
  nav.searchParams = new URLSearchParams();
  nav.replace.mockReset();
  mocks.get.mockReset();
  mocks.post.mockReset();
  mocks.patch.mockReset();
  currentBoard = makeBoard();
  turnOrderByLeg = {};
  mocks.get.mockImplementation(handleGet);
  mocks.post.mockResolvedValue({
    leg: { assignments: [{ id: "as-new", busId: "bus-free", driverId: "drv-free", approvalStatus: "approved" }] },
  });
  mocks.patch.mockResolvedValue({
    leg: { assignments: [{ id: "as-prop", busId: "bus-free", approvalStatus: "proposed" }] },
  });
});

describe("Dispatch timeline board (D19) rendering", () => {
  it("renders 24 hour columns, bus/driver rows, blocks and unassigned legs", async () => {
    const base = makeBoard();
    const conflictBlock = {
      id: "leg:leg-c:bus:bus-busy", kind: "conflict", legId: "leg-c", assignmentId: "as-c",
      busId: "bus-busy", label: "TR-9-S2", origin: "Jeddah", destination: "Taif",
      startAt: at(10), endAt: at(12), status: "scheduled", legType: "ziyarah", approvalStatus: "approved",
      conflictWithLegId: "leg-busy", conflictWithLegCode: "TR-9-S1",
    };
    const board = makeBoard({
      buses: base.buses.map((bus: any) => (bus.id === "bus-busy" ? { ...bus, blocks: [...bus.blocks, conflictBlock] } : bus)),
    });
    setBoard(board);

    const { container } = render(<DispatchBoardPage />);
    await waitFor(() => expect(mocks.get).toHaveBeenCalledWith(`/dispatch-board?date=${TODAY}`));

    expect(await screen.findByRole("heading", { name: "Timeline board" })).toBeTruthy();
    expect(screen.getByRole("link", { name: /Dispatch table/ }).getAttribute("href")).toBe("/dashboard/trips/dispatch");

    // 24 hour axis labels (00:00 .. 23:00).
    expect(screen.getAllByText(/^\d{2}:00$/)).toHaveLength(24);
    expect(screen.getByText("00:00")).toBeTruthy();
    expect(screen.getByText("23:00")).toBeTruthy();

    // Bus rows.
    const freeRow = busRow(container, "bus-free");
    expect(within(freeRow).getByText("BUS-101")).toBeTruthy();
    expect(within(freeRow).getByText("Bus")).toBeTruthy();

    // Maintenance block + badge on BUS-303.
    const maintRow = busRow(container, "bus-maint");
    expect(maintRow.getAttribute("data-available")).toBe("false");
    const maintenanceBlock = maintRow.querySelector('[data-block-kind="maintenance"]') as HTMLElement;
    expect(maintenanceBlock).toBeTruthy();
    expect(within(maintenanceBlock).getByText("Maintenance")).toBeTruthy();
    expect(maintenanceBlock.getAttribute("title")).toBe("Maintenance: oil_change");
    expect(within(maintRow).getAllByText("Maintenance")).toHaveLength(2);

    // Conflict block shows Conflict label + which leg conflicts (tooltip/data attr).
    const busyRow = busRow(container, "bus-busy");
    const conflictEl = busyRow.querySelector('[data-block-kind="conflict"]') as HTMLElement;
    expect(conflictEl).toBeTruthy();
    expect(conflictEl.getAttribute("data-conflict-with")).toBe("leg-busy");
    expect(conflictEl.getAttribute("title")).toContain("Conflict with TR-9-S1");
    expect(within(conflictEl).getByText("Conflict")).toBeTruthy();

    // Proposed block is draggable and labelled Proposed.
    const proposedBlock = container.querySelector('[data-bus-row="bus-prop"] [data-approval-status="proposed"]') as HTMLElement;
    expect(proposedBlock).toBeTruthy();
    expect(proposedBlock.getAttribute("draggable")).toBe("true");
    expect(within(proposedBlock).getByText("Proposed")).toBeTruthy();
    expect(within(proposedBlock).getByText("TR-7-S1")).toBeTruthy();

    // Driver rows: free driver, busy driver block, on-leave driver with Leave block.
    const freeDriver = driverRow(container, "drv-free");
    expect(within(freeDriver).getByText("Ahmed Free")).toBeTruthy();
    expect(within(freeDriver).getByText("Jeddah")).toBeTruthy();
    expect(freeDriver.getAttribute("data-available")).toBe("true");
    const busyDriver = driverRow(container, "drv-busy");
    expect(within(busyDriver).getByText("TR-9-S1")).toBeTruthy();
    const leaveDriver = driverRow(container, "drv-leave");
    expect(within(leaveDriver).getByText("On leave")).toBeTruthy();
    const leaveBlock = leaveDriver.querySelector('[data-block-kind="leave"]') as HTMLElement;
    expect(leaveBlock).toBeTruthy();
    expect(within(leaveBlock).getByText("Leave")).toBeTruthy();

    // Unassigned legs panel.
    const panel = screen.getByRole("region", { name: "Unassigned legs" });
    expect(within(panel).getByText("Unassigned legs (1)")).toBeTruthy();
    const card = panel.querySelector('[data-drag-kind="leg"][data-leg-id="leg-unassigned"]') as HTMLElement;
    expect(card).toBeTruthy();
    expect(card.getAttribute("draggable")).toBe("true");
    expect(within(card).getByText("TR-5-S1")).toBeTruthy();
    expect(within(card).getByText("Jeddah → Makkah")).toBeTruthy();
    expect(within(card).getByText("Pax 40")).toBeTruthy();
    expect(within(card).getByText("Vehicles 1")).toBeTruthy();
    expect(within(card).getByText("Group GRP-5")).toBeTruthy();

    // Legend is visible.
    expect(screen.getByText("Legend")).toBeTruthy();
  });

  it("uses the ?date= query parameter on first load", async () => {
    nav.searchParams = new URLSearchParams("date=2026-12-20");
    setBoard(makeBoard({ date: "2026-12-20" }));
    render(<DispatchBoardPage />);
    await waitFor(() => expect(mocks.get).toHaveBeenCalledWith("/dispatch-board?date=2026-12-20"));
    expect((screen.getByLabelText("Date") as HTMLInputElement).value).toBe("2026-12-20");
  });

  it("shows the current-time line only when the selected day is today in Riyadh", async () => {
    const first = render(<DispatchBoardPage />);
    await screen.findByText("TR-5-S1");
    expect(screen.getAllByTestId("now-line").length).toBeGreaterThan(0);
    first.unmount();

    nav.searchParams = new URLSearchParams(`date=${YESTERDAY}`);
    setBoard(makeBoard({ date: YESTERDAY }));
    render(<DispatchBoardPage />);
    await screen.findByText("TR-5-S1");
    expect(screen.queryAllByTestId("now-line")).toHaveLength(0);
  });
});

describe("Dispatch timeline board (D19) drag and drop", () => {
  it("assigns an unassigned leg when dropped on a free bus and refreshes the board", async () => {
    const { container } = render(<DispatchBoardPage />);
    const card = await waitFor(() => {
      const el = container.querySelector('[data-drag-kind="leg"][data-leg-id="leg-unassigned"]') as HTMLElement;
      expect(el).toBeTruthy();
      return el;
    });

    dragAndDrop(card, busRow(container, "bus-free"));

    await waitFor(() => expect(mocks.post).toHaveBeenCalledTimes(1));
    expect(mocks.post).toHaveBeenCalledWith("/operations/trip-legs/leg-unassigned/assign-slots", {
      slots: [{ slotIndex: 0, busId: "bus-free", driverId: "drv-free" }],
      allowPartial: true,
    });
    expect(turnOrderCalls("leg-unassigned")).toBe(1);
    const status = await screen.findByRole("status");
    expect(status.textContent).toContain("TR-5-S1 assigned to BUS-101");
    await waitFor(() => expect(boardGetCalls()).toBe(2));
  });

  it("falls back to the first free driver when the bus default driver is unavailable", async () => {
    const base = makeBoard();
    setBoard(makeBoard({
      buses: base.buses.map((bus: any) => (bus.id === "bus-free" ? { ...bus, defaultDriverId: "drv-busy" } : bus)),
    }));
    const { container } = render(<DispatchBoardPage />);
    const card = await waitFor(() => {
      const el = container.querySelector('[data-drag-kind="leg"][data-leg-id="leg-unassigned"]') as HTMLElement;
      expect(el).toBeTruthy();
      return el;
    });

    dragAndDrop(card, busRow(container, "bus-free"));

    await waitFor(() => expect(mocks.post).toHaveBeenCalledWith("/operations/trip-legs/leg-unassigned/assign-slots", {
      slots: [{ slotIndex: 0, busId: "bus-free", driverId: "drv-free" }],
      allowPartial: true,
    }));
  });

  it("refuses a drop on a busy bus with the reason and does not call the assign API", async () => {
    const { container } = render(<DispatchBoardPage />);
    const card = await waitFor(() => {
      const el = container.querySelector('[data-drag-kind="leg"][data-leg-id="leg-unassigned"]') as HTMLElement;
      expect(el).toBeTruthy();
      return el;
    });

    dragAndDrop(card, busRow(container, "bus-busy"));

    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain("BUS-202");
    expect(alert.textContent).toContain("TR-9-S1");
    expect(alert.textContent).toContain("busy");
    expect(mocks.post).not.toHaveBeenCalled();
    // Board data is refreshed after a refusal too.
    await waitFor(() => expect(boardGetCalls()).toBe(2));
  });

  it("refuses a drop on a bus under maintenance or of the wrong vehicle type", async () => {
    const { container } = render(<DispatchBoardPage />);
    const card = await waitFor(() => {
      const el = container.querySelector('[data-drag-kind="leg"][data-leg-id="leg-unassigned"]') as HTMLElement;
      expect(el).toBeTruthy();
      return el;
    });

    dragAndDrop(card, busRow(container, "bus-maint"));
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain("BUS-303");
    expect(alert.textContent).toContain("maintenance");
    expect(mocks.post).not.toHaveBeenCalled();
  });

  it("refuses a vehicle type mismatch with the reason", async () => {
    const base = makeBoard();
    setBoard(makeBoard({
      buses: base.buses.map((bus: any) => (bus.id === "bus-free" ? { ...bus, vehicleType: "Hiace" } : bus)),
    }));
    const { container } = render(<DispatchBoardPage />);
    const card = await waitFor(() => {
      const el = container.querySelector('[data-drag-kind="leg"][data-leg-id="leg-unassigned"]') as HTMLElement;
      expect(el).toBeTruthy();
      return el;
    });

    dragAndDrop(card, busRow(container, "bus-free"));
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain("Hiace");
    expect(alert.textContent).toContain("Bus");
    expect(mocks.post).not.toHaveBeenCalled();
  });

  it("shows the server refusal message when the assign API rejects the drop", async () => {
    mocks.post.mockRejectedValueOnce(new Error("Seats below pax by 10 — provide a capacity override reason or assign a larger bus"));
    const { container } = render(<DispatchBoardPage />);
    const card = await waitFor(() => {
      const el = container.querySelector('[data-drag-kind="leg"][data-leg-id="leg-unassigned"]') as HTMLElement;
      expect(el).toBeTruthy();
      return el;
    });

    dragAndDrop(card, busRow(container, "bus-free"));

    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain("Seats below pax by 10");
    await waitFor(() => expect(boardGetCalls()).toBe(2));
  });

  it("reports a proposed assignment when approval is required by company settings", async () => {
    mocks.post.mockResolvedValueOnce({
      leg: { assignments: [{ id: "as-new", busId: "bus-free", driverId: "drv-free", approvalStatus: "proposed" }] },
    });
    const { container } = render(<DispatchBoardPage />);
    const card = await waitFor(() => {
      const el = container.querySelector('[data-drag-kind="leg"][data-leg-id="leg-unassigned"]') as HTMLElement;
      expect(el).toBeTruthy();
      return el;
    });

    dragAndDrop(card, busRow(container, "bus-free"));

    const status = await screen.findByRole("status");
    expect(status.textContent).toContain("TR-5-S1 proposed to BUS-101");
    expect(status.textContent).toContain("waiting for approval");
  });

  it("keeps existing slots when assigning a second vehicle to the same leg", async () => {
    const base = makeBoard();
    const partialLeg = {
      legId: "leg-partial", legCode: "TR-8-S1", legNo: 2, tripId: "trip-8", tripNumber: "TR-2026-0008",
      tripTitle: "Group 8", groupNo: "GRP-8", agentName: "Agent Co", legType: "ziyarah",
      origin: "Jeddah", destination: "Makkah", legDate: TODAY, departureTime: "13:00", arrivalTime: "15:00",
      startAt: at(13), endAt: at(15), status: "scheduled", paxPlanned: 80, requiredVehicles: 2,
      vehicleType: "Bus",
      assignments: [{
        id: "as-old", busId: "bus-busy", plateNumber: "BUS-202", vehicleType: "Bus",
        driverId: "drv-busy", driverName: "Saeed Busy",
        secondDriverId: null, secondDriverName: null, partnerVehicleId: null, partnerPlate: null,
        partnerDriverId: null, partnerDriverName: null, partnerCompanyName: null, approvalStatus: "approved",
      }],
    };
    setBoard(makeBoard({
      ...base,
      unassignedLegs: [partialLeg],
      legs: [...base.legs, partialLeg],
    }));
    const { container } = render(<DispatchBoardPage />);
    const card = await waitFor(() => {
      const el = container.querySelector('[data-drag-kind="leg"][data-leg-id="leg-partial"]') as HTMLElement;
      expect(el).toBeTruthy();
      return el;
    });

    dragAndDrop(card, busRow(container, "bus-free"));

    await waitFor(() => expect(mocks.post).toHaveBeenCalledWith("/operations/trip-legs/leg-partial/assign-slots", {
      slots: [
        { slotIndex: 0, busId: "bus-busy", driverId: "drv-busy" },
        { slotIndex: 1, busId: "bus-free", driverId: "drv-free" },
      ],
      allowPartial: true,
    }));
  });

  it("picks the first available driver from the leg's turn order, skipping expired drivers and the bus default", async () => {
    const base = makeBoard();
    setBoard(makeBoard({
      buses: base.buses.map((bus: any) => (bus.id === "bus-free" ? { ...bus, defaultDriverId: "drv-ahmed" } : bus)),
      drivers: [
        ...base.drivers,
        {
          id: "drv-ahmed", name: "Ahmed Farouk", baseCity: null, onLeave: false, leave: null,
          available: false, unavailableReason: "Licence expired on 2026-09-19", blocks: [],
        },
        {
          id: "drv-mohammed", name: "Mohammed Ali", baseCity: null, onLeave: false, leave: null,
          available: true, unavailableReason: null, blocks: [],
        },
      ],
    }));
    turnOrderByLeg = {
      "leg-unassigned": {
        legId: "leg-unassigned",
        policy: "return_turn",
        drivers: [
          {
            driverId: "drv-mohammed", name: "Mohammed Ali", phone: null, baseCity: null,
            inPickupCity: false, lastLegAt: null, daysSinceLastLeg: null, legsCount: 0,
            available: true, turnPosition: 1, reason: "first turn", unavailableReason: null,
          },
          {
            driverId: "drv-free", name: "Ahmed Free", phone: null, baseCity: "Jeddah",
            inPickupCity: true, lastLegAt: null, daysSinceLastLeg: null, legsCount: 0,
            available: true, turnPosition: 2, reason: "second turn", unavailableReason: null,
          },
          {
            driverId: "drv-ahmed", name: "Ahmed Farouk", phone: null, baseCity: null,
            inPickupCity: false, lastLegAt: null, daysSinceLastLeg: null, legsCount: 0,
            available: false, turnPosition: null, reason: "Licence expired on 2026-09-19",
            unavailableReason: "Licence expired on 2026-09-19",
          },
        ],
      },
    };
    const { container } = render(<DispatchBoardPage />);
    const card = await waitFor(() => {
      const el = container.querySelector('[data-drag-kind="leg"][data-leg-id="leg-unassigned"]') as HTMLElement;
      expect(el).toBeTruthy();
      return el;
    });

    dragAndDrop(card, busRow(container, "bus-free"));

    await waitFor(() => expect(mocks.post).toHaveBeenCalledWith("/operations/trip-legs/leg-unassigned/assign-slots", {
      slots: [{ slotIndex: 0, busId: "bus-free", driverId: "drv-mohammed" }],
      allowPartial: true,
    }));
    expect(turnOrderCalls("leg-unassigned")).toBe(1);
  });

  it("falls back to available board drivers when the driver turn-order fetch fails", async () => {
    turnOrderByLeg = { "leg-unassigned": null };
    const base = makeBoard();
    setBoard(makeBoard({
      drivers: [
        {
          id: "drv-ahmed", name: "Ahmed Farouk", baseCity: null, onLeave: false, leave: null,
          available: false, unavailableReason: "Licence expired on 2026-09-19", blocks: [],
        },
        ...base.drivers,
      ],
    }));
    const { container } = render(<DispatchBoardPage />);
    const card = await waitFor(() => {
      const el = container.querySelector('[data-drag-kind="leg"][data-leg-id="leg-unassigned"]') as HTMLElement;
      expect(el).toBeTruthy();
      return el;
    });

    dragAndDrop(card, busRow(container, "bus-free"));

    await waitFor(() => expect(mocks.post).toHaveBeenCalledWith("/operations/trip-legs/leg-unassigned/assign-slots", {
      slots: [{ slotIndex: 0, busId: "bus-free", driverId: "drv-free" }],
      allowPartial: true,
    }));
  });

  it("refuses a bus drop when the turn order has no available driver", async () => {
    turnOrderByLeg = {
      "leg-unassigned": {
        legId: "leg-unassigned",
        policy: "return_turn",
        drivers: [
          {
            driverId: "drv-ahmed", name: "Ahmed Farouk", phone: null, baseCity: null,
            inPickupCity: false, lastLegAt: null, daysSinceLastLeg: null, legsCount: 0,
            available: false, turnPosition: null, reason: "Licence expired on 2026-09-19",
            unavailableReason: "Licence expired on 2026-09-19",
          },
        ],
      },
    };
    const { container } = render(<DispatchBoardPage />);
    const card = await waitFor(() => {
      const el = container.querySelector('[data-drag-kind="leg"][data-leg-id="leg-unassigned"]') as HTMLElement;
      expect(el).toBeTruthy();
      return el;
    });

    dragAndDrop(card, busRow(container, "bus-free"));

    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain("No free driver is available for bus BUS-101");
    expect(mocks.post).not.toHaveBeenCalled();
    await waitFor(() => expect(boardGetCalls()).toBe(2));
  });

  it("refuses dropping a leg on an expired-licence driver row with the reason", async () => {
    const base = makeBoard();
    setBoard(makeBoard({
      drivers: [
        ...base.drivers,
        {
          id: "drv-ahmed", name: "Ahmed Farouk", baseCity: "Jeddah", onLeave: false, leave: null,
          available: false, unavailableReason: "Licence expired on 2026-09-19", blocks: [],
        },
      ],
    }));
    const { container } = render(<DispatchBoardPage />);
    const card = await waitFor(() => {
      const el = container.querySelector('[data-drag-kind="leg"][data-leg-id="leg-unassigned"]') as HTMLElement;
      expect(el).toBeTruthy();
      return el;
    });
    const expiredRow = driverRow(container, "drv-ahmed");
    expect(expiredRow.getAttribute("data-available")).toBe("false");
    expect(within(expiredRow).getByText("Unavailable")).toBeTruthy();

    dragAndDrop(card, expiredRow);

    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain("Ahmed Farouk");
    expect(alert.textContent).toContain("Licence expired on 2026-09-19");
    expect(mocks.post).not.toHaveBeenCalled();
    await waitFor(() => expect(boardGetCalls()).toBe(2));
  });

  it("saves a partial assignment for a 2-vehicle leg, keeps it droppable, then completes on the second drop", async () => {
    const base = makeBoard();
    const freeBus2 = {
      ...base.buses[0], id: "bus-free-2", plateNumber: "BUS-102", defaultDriverId: null,
    };
    const twoVehicleLeg = {
      legId: "leg-two", legCode: "TR-2036-S1", legNo: 1, tripId: "trip-36", tripNumber: "TR-2026-0036",
      tripTitle: "Group 36", groupNo: "GRP-36", agentName: "Agent Co", legType: "ziyarah",
      origin: "Jeddah", destination: "Makkah", legDate: TODAY, departureTime: "09:00", arrivalTime: "11:00",
      startAt: at(9), endAt: at(11), status: "scheduled", paxPlanned: 60, requiredVehicles: 2,
      vehicleType: "Bus", assignments: [],
    };
    const assignmentOne = {
      id: "as-two-1", busId: "bus-free", plateNumber: "BUS-101", vehicleType: "Bus",
      driverId: "drv-mohammed", driverName: "Mohammed Ali",
      secondDriverId: null, secondDriverName: null, partnerVehicleId: null, partnerPlate: null,
      partnerDriverId: null, partnerDriverName: null, partnerCompanyName: null, approvalStatus: "approved",
    };
    const assignmentTwo = {
      ...assignmentOne,
      id: "as-two-2", busId: "bus-free-2", plateNumber: "BUS-102", driverId: "drv-omar", driverName: "Omar Hassan",
    };
    const extraDrivers = [
      {
        id: "drv-mohammed", name: "Mohammed Ali", baseCity: null, onLeave: false, leave: null,
        available: true, unavailableReason: null, blocks: [],
      },
      {
        id: "drv-omar", name: "Omar Hassan", baseCity: null, onLeave: false, leave: null,
        available: true, unavailableReason: null, blocks: [],
      },
      {
        id: "drv-ahmed", name: "Ahmed Farouk", baseCity: null, onLeave: false, leave: null,
        available: false, unavailableReason: "Licence expired on 2026-09-19", blocks: [],
      },
    ];
    const turnOrderForTwo = {
      legId: "leg-two",
      policy: "return_turn",
      drivers: [
        {
          driverId: "drv-mohammed", name: "Mohammed Ali", phone: null, baseCity: null,
          inPickupCity: false, lastLegAt: null, daysSinceLastLeg: null, legsCount: 0,
          available: true, turnPosition: 1, reason: "first turn", unavailableReason: null,
        },
        {
          driverId: "drv-omar", name: "Omar Hassan", phone: null, baseCity: null,
          inPickupCity: false, lastLegAt: null, daysSinceLastLeg: null, legsCount: 0,
          available: true, turnPosition: 2, reason: "second turn", unavailableReason: null,
        },
        {
          driverId: "drv-ahmed", name: "Ahmed Farouk", phone: null, baseCity: null,
          inPickupCity: false, lastLegAt: null, daysSinceLastLeg: null, legsCount: 0,
          available: false, turnPosition: null, reason: "Licence expired on 2026-09-19",
          unavailableReason: "Licence expired on 2026-09-19",
        },
      ],
    };
    const initialBoard = makeBoard({
      buses: [...base.buses, freeBus2],
      drivers: [...base.drivers, ...extraDrivers],
      unassignedLegs: [twoVehicleLeg],
      legs: [...base.legs, twoVehicleLeg],
    });
    const afterFirstBoard = makeBoard({
      buses: [
        {
          ...base.buses[0],
          available: false,
          blocks: [{
            id: "leg:leg-two:bus:bus-free", kind: "leg", legId: "leg-two", assignmentId: "as-two-1",
            busId: "bus-free", label: "TR-2036-S1", origin: "Jeddah", destination: "Makkah",
            startAt: at(9), endAt: at(11), status: "scheduled", legType: "ziyarah", approvalStatus: "approved",
          }],
        },
        freeBus2,
      ],
      drivers: [...base.drivers, ...extraDrivers],
      unassignedLegs: [{ ...twoVehicleLeg, assignments: [assignmentOne] }],
      legs: [...base.legs, { ...twoVehicleLeg, assignments: [assignmentOne] }],
    });
    const afterSecondBoard = makeBoard({
      buses: [...base.buses, freeBus2],
      drivers: [...base.drivers, ...extraDrivers],
      unassignedLegs: [],
      legs: [...base.legs, { ...twoVehicleLeg, status: "assigned", assignments: [assignmentOne, assignmentTwo] }],
    });
    let boardCall = 0;
    mocks.get.mockImplementation((url: string) => {
      const target = String(url);
      if (target.includes("/driver-turn-order")) return Promise.resolve(turnOrderForTwo);
      boardCall += 1;
      return Promise.resolve(boardCall === 1 ? initialBoard : boardCall === 2 ? afterFirstBoard : afterSecondBoard);
    });
    mocks.post
      .mockResolvedValueOnce({
        leg: { assignments: [assignmentOne], requiredVehicleCount: 2 },
        warnings: [],
        slots: 1,
      })
      .mockResolvedValueOnce({
        leg: { assignments: [assignmentOne, assignmentTwo], requiredVehicleCount: 2 },
        warnings: [],
        slots: 2,
      });

    const { container } = render(<DispatchBoardPage />);
    const card = await waitFor(() => {
      const el = container.querySelector('[data-drag-kind="leg"][data-leg-id="leg-two"]') as HTMLElement;
      expect(el).toBeTruthy();
      return el;
    });

    dragAndDrop(card, busRow(container, "bus-free"));

    await waitFor(() => expect(mocks.post).toHaveBeenCalledTimes(1));
    expect(mocks.post).toHaveBeenNthCalledWith(1, "/operations/trip-legs/leg-two/assign-slots", {
      slots: [{ slotIndex: 0, busId: "bus-free", driverId: "drv-mohammed" }],
      allowPartial: true,
    });
    const partialBanner = await screen.findByRole("status");
    expect(partialBanner.textContent).toContain("Saved partial assignment: 1 of 2 vehicles");
    expect(partialBanner.textContent).not.toContain("assigned to BUS-101");
    await waitFor(() => expect(boardGetCalls()).toBe(2));

    const reloadedCard = await waitFor(() => {
      const el = container.querySelector('[data-drag-kind="leg"][data-leg-id="leg-two"]') as HTMLElement;
      expect(el).toBeTruthy();
      expect(within(el).getByText("1 / 2 assigned")).toBeTruthy();
      return el;
    });
    expect(reloadedCard.getAttribute("draggable")).toBe("true");

    dragAndDrop(reloadedCard, busRow(container, "bus-free-2"));

    await waitFor(() => expect(mocks.post).toHaveBeenCalledTimes(2));
    expect(mocks.post).toHaveBeenNthCalledWith(2, "/operations/trip-legs/leg-two/assign-slots", {
      slots: [
        { slotIndex: 0, busId: "bus-free", driverId: "drv-mohammed" },
        { slotIndex: 1, busId: "bus-free-2", driverId: "drv-omar" },
      ],
      allowPartial: true,
    });
    await waitFor(() => {
      expect(screen.getByRole("status").textContent).toContain("TR-2036-S1 assigned to BUS-102");
    });
  });

  it("assigns a leg dropped on a free driver using the first free compatible bus", async () => {
    const { container } = render(<DispatchBoardPage />);
    const card = await waitFor(() => {
      const el = container.querySelector('[data-drag-kind="leg"][data-leg-id="leg-unassigned"]') as HTMLElement;
      expect(el).toBeTruthy();
      return el;
    });

    dragAndDrop(card, driverRow(container, "drv-free"));

    await waitFor(() => expect(mocks.post).toHaveBeenCalledWith("/operations/trip-legs/leg-unassigned/assign-slots", {
      slots: [{ slotIndex: 0, busId: "bus-free", driverId: "drv-free" }],
      allowPartial: true,
    }));
    const status = await screen.findByRole("status");
    expect(status.textContent).toContain("TR-5-S1 assigned to BUS-101");
  });

  it("refuses a drop on a driver on leave or with no free compatible bus", async () => {
    const { container } = render(<DispatchBoardPage />);
    const card = await waitFor(() => {
      const el = container.querySelector('[data-drag-kind="leg"][data-leg-id="leg-unassigned"]') as HTMLElement;
      expect(el).toBeTruthy();
      return el;
    });

    dragAndDrop(card, driverRow(container, "drv-leave"));
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain("Khalid Leave");
    expect(alert.textContent).toContain("on leave");
    expect(mocks.post).not.toHaveBeenCalled();
    await waitFor(() => expect(boardGetCalls()).toBe(2));
  });

  it("refuses a driver drop when no free compatible bus exists", async () => {
    const base = makeBoard();
    setBoard(makeBoard({
      buses: base.buses.map((bus: any) => (bus.id === "bus-free" ? { ...bus, vehicleType: "Hiace" } : bus)),
    }));
    const { container } = render(<DispatchBoardPage />);
    const card = await waitFor(() => {
      const el = container.querySelector('[data-drag-kind="leg"][data-leg-id="leg-unassigned"]') as HTMLElement;
      expect(el).toBeTruthy();
      return el;
    });

    dragAndDrop(card, driverRow(container, "drv-free"));
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain("No free compatible bus");
    expect(alert.textContent).toContain("Ahmed Free");
    expect(mocks.post).not.toHaveBeenCalled();
  });

  it("moves a proposed assignment block onto another free bus via PATCH", async () => {
    const { container } = render(<DispatchBoardPage />);
    const proposedBlock = await waitFor(() => {
      const el = container.querySelector('[data-bus-row="bus-prop"] [data-approval-status="proposed"]') as HTMLElement;
      expect(el).toBeTruthy();
      return el;
    });

    dragAndDrop(proposedBlock, busRow(container, "bus-free"));

    await waitFor(() => expect(mocks.patch).toHaveBeenCalledTimes(1));
    expect(mocks.patch).toHaveBeenCalledWith("/operations/trip-legs/leg-prop/assignments/as-prop", { busId: "bus-free" });
    const status = await screen.findByRole("status");
    expect(status.textContent).toContain("TR-7-S1 proposal moved to BUS-101");
    await waitFor(() => expect(boardGetCalls()).toBe(2));
  });

  it("refuses moving a proposal onto a busy bus", async () => {
    const { container } = render(<DispatchBoardPage />);
    const proposedBlock = await waitFor(() => {
      const el = container.querySelector('[data-bus-row="bus-prop"] [data-approval-status="proposed"]') as HTMLElement;
      expect(el).toBeTruthy();
      return el;
    });

    dragAndDrop(proposedBlock, busRow(container, "bus-busy"));

    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain("BUS-202");
    expect(alert.textContent).toContain("TR-9-S1");
    expect(mocks.patch).not.toHaveBeenCalled();
    await waitFor(() => expect(boardGetCalls()).toBe(2));
  });

  it("explains that a proposed assignment can only move to another bus", async () => {
    const { container } = render(<DispatchBoardPage />);
    const proposedBlock = await waitFor(() => {
      const el = container.querySelector('[data-bus-row="bus-prop"] [data-approval-status="proposed"]') as HTMLElement;
      expect(el).toBeTruthy();
      return el;
    });

    dragAndDrop(proposedBlock, driverRow(container, "drv-free"));

    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain("only be moved to another bus");
    expect(mocks.patch).not.toHaveBeenCalled();
  });
});

describe("Dispatch timeline board (D19) empty day and date navigation", () => {
  it("shows nearest earlier/later day buttons on an empty day and navigates to them", async () => {
    const shiftDays = (iso: string, days: number) =>
      new Date(Date.parse(`${iso}T12:00:00Z`) + days * 86400000).toISOString().slice(0, 10);
    const labelFor = (iso: string) =>
      new Intl.DateTimeFormat("en-US", { month: "short", day: "2-digit", year: "numeric", timeZone: "UTC" })
        .format(new Date(`${iso}T12:00:00Z`));
    const previousDay = shiftDays(TODAY, -4);
    const nextDay = shiftDays(TODAY, 4);
    setBoard(makeBoard({
      legs: [],
      unassignedLegs: [],
      nearestDays: { previous: previousDay, next: nextDay },
    }));
    render(<DispatchBoardPage />);

    const empty = await screen.findByTestId("empty-day");
    expect(empty.textContent).toContain("No legs are scheduled on this day.");
    const prevBtn = within(empty).getByRole("button", { name: /Last day with legs/ });
    const nextBtn = within(empty).getByRole("button", { name: /Next day with legs/ });
    expect(prevBtn.textContent).toContain(labelFor(previousDay));
    expect(nextBtn.textContent).toContain(labelFor(nextDay));

    fireEvent.click(nextBtn);
    await waitFor(() => expect(nav.replace).toHaveBeenCalledWith(`/dashboard/trips/dispatch/board?date=${nextDay}`));
    await waitFor(() => expect(mocks.get).toHaveBeenCalledWith(`/dispatch-board?date=${nextDay}`));
    expect((screen.getByLabelText("Date") as HTMLInputElement).value).toBe(nextDay);
  });

  it("navigates with the previous/next day arrows", async () => {
    render(<DispatchBoardPage />);
    await screen.findByText("TR-5-S1");

    fireEvent.click(screen.getByRole("button", { name: "Next day" }));
    const tomorrow = new Date(DAY_START + 86400000 + 3 * 3600000).toISOString().slice(0, 10);
    await waitFor(() => expect(nav.replace).toHaveBeenCalledWith(`/dashboard/trips/dispatch/board?date=${tomorrow}`));
    await waitFor(() => expect(mocks.get).toHaveBeenCalledWith(`/dispatch-board?date=${tomorrow}`));
  });
});
