import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import DispatchPlanModal from "@/components/DispatchPlanModal";

const { t } = vi.hoisted(() => ({ t: (key: string) => key }));

vi.mock("@/lib/i18n", () => ({
  useLanguage: () => ({
    lang: "en",
    dir: "ltr",
    t,
    setLang: () => {},
    toggleLang: () => {},
  }),
}));

const mockFetch = vi.fn();
vi.stubGlobal("fetch", mockFetch);

const DATE = "2099-01-15";

const planPayload = () => ({
  success: true,
  data: {
    date: DATE,
    generatedAt: "2099-01-14T10:00:00.000Z",
    plan: {
      date: DATE,
      legs: [
        {
          legId: "leg-1",
          tripId: "trip-1",
          tripNumber: "TR-001",
          tripTitle: "Trip One",
          legNo: 1,
          legCode: "TR-001-L1",
          legDate: DATE,
          departureTime: "08:00",
          arrivalTime: "10:00",
          origin: "Jeddah",
          destination: "Makkah",
          passengerCount: 40,
          requiredVehicles: 1,
          vehicleType: "Bus",
          existingSlots: [],
          slots: [
            {
              slotIndex: 0,
              overallSlotIndex: 0,
              busId: "bus-1",
              plateNumber: "BUS-1",
              vehicleType: "Bus",
              capacitySeated: 50,
              driverId: "drv-1",
              driverName: "Ahmed",
              deadheadKm: 12,
              keptPair: true,
              keptBus: true,
              keptDriver: true,
            },
          ],
          emptyKm: 12,
        },
      ],
      unassigned: [
        {
          legId: "leg-2",
          tripId: "trip-2",
          tripNumber: "TR-002",
          legCode: "TR-002-L1",
          legNo: 1,
          legDate: DATE,
          departureTime: "13:00",
          arrivalTime: "15:00",
          origin: "Jeddah",
          destination: "Makkah",
          passengerCount: 30,
          requiredVehicles: 1,
          vehicleType: "Bus",
          missingSlots: 1,
          code: "no_driver",
          reason: "No available driver",
        },
      ],
      alreadyAssigned: [],
      emptyKmBefore: 0,
      emptyKmAfter: 12,
      totalProposedSlots: 1,
    },
    options: {
      buses: [
        { id: "bus-1", plateNumber: "BUS-1", vehicleType: "Bus", capacitySeated: 50, blocked: false, blockedReason: null },
        { id: "bus-2", plateNumber: "BUS-2", vehicleType: "Bus", capacitySeated: 44, blocked: false, blockedReason: null },
      ],
      drivers: [
        { id: "drv-1", name: "Ahmed", blocked: false, blockedReason: null },
        { id: "drv-2", name: "Bilal", blocked: false, blockedReason: null },
      ],
    },
  },
});

function setup(options: { approveResponse?: any; planResponse?: any } = {}) {
  const onClose = vi.fn();
  const onApproved = vi.fn();
  mockFetch.mockReset();
  mockFetch.mockImplementation((url: any, init: any) => {
    if (String(url).includes("/dispatch-plan/approve")) {
      return Promise.resolve({
        json: () => Promise.resolve(options.approveResponse || { success: true, data: { approvedLegs: 1 } }),
      });
    }
    return Promise.resolve({ json: () => Promise.resolve(options.planResponse || planPayload()) });
  });
  render(
    <DispatchPlanModal open date={DATE} onClose={onClose} onApproved={onApproved} />,
  );
  return { onClose, onApproved };
}

function approveCall(): any[] | undefined {
  return mockFetch.mock.calls.find(([url]) => String(url).includes("/dispatch-plan/approve"));
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubGlobal("localStorage", {
    getItem: () => "mock-token",
    setItem: () => {},
    removeItem: () => {},
  });
});

describe("DispatchPlanModal", () => {
  it("loads and renders the proposal, existing assignments and unassigned reasons", async () => {
    setup();
    await waitFor(() => expect(screen.getByText(/TR-001-L1/)).toBeTruthy());
    expect(screen.getByText("trips.dispatch.planKeptPair")).toBeTruthy();
    expect(screen.getByText(/TR-002-L1/)).toBeTruthy();
    expect(screen.getByText(/trips.dispatch.planReasonNoDriver/)).toBeTruthy();
    expect(mockFetch.mock.calls[0][0]).toContain(`/operations/dispatch-plan?date=${DATE}`);
  });

  it("swaps a bus and a driver before approval", async () => {
    const { onApproved } = setup();
    await waitFor(() => expect(screen.getByText(/TR-001-L1/)).toBeTruthy());

    fireEvent.change(screen.getByLabelText("trips.dispatch.colBus TR-001-L1 1"), {
      target: { value: "bus-2" },
    });
    fireEvent.change(screen.getByLabelText("trips.dispatch.colDriver TR-001-L1 1"), {
      target: { value: "drv-2" },
    });
    fireEvent.click(screen.getByRole("button", { name: "trips.dispatch.planApprove" }));

    await waitFor(() => expect(onApproved).toHaveBeenCalledTimes(1));
    const call = approveCall();
    expect(call).toBeTruthy();
    const body = JSON.parse(call![1].body);
    expect(body.date).toBe(DATE);
    expect(body.legs).toEqual([
      { legId: "leg-1", slots: [{ busId: "bus-2", driverId: "drv-2" }] },
    ]);
  });

  it("skips a leg and refuses an empty approval", async () => {
    setup();
    await waitFor(() => expect(screen.getByText(/TR-001-L1/)).toBeTruthy());

    fireEvent.click(screen.getByRole("button", { name: "trips.dispatch.planSkip" }));
    const approve = screen.getByRole("button", { name: "trips.dispatch.planApprove" }) as HTMLButtonElement;
    expect(approve.disabled).toBe(true);

    fireEvent.click(screen.getByRole("button", { name: "trips.dispatch.planInclude" }));
    expect((screen.getByRole("button", { name: "trips.dispatch.planApprove" }) as HTMLButtonElement).disabled).toBe(false);
  });

  it("shows the partial-plan shortage warning and approves the covered slots (B23)", async () => {
    const partial: any = planPayload();
    partial.data.plan.legs[0].requiredVehicles = 2;
    partial.data.plan.legs[0].passengerCount = 40;
    partial.data.plan.legs[0].shortage = {
      missingVehicles: 1,
      code: "short_driver",
      availableDrivers: 1,
      availableBuses: 2,
      reason: "Only 1 driver(s) available for this leg; 2 needed.",
    };
    const { onApproved } = setup({ planResponse: partial });
    await waitFor(() => expect(screen.getByText(/TR-001-L1/)).toBeTruthy());
    expect(screen.getByText(/trips.dispatch.planPartialShortage/)).toBeTruthy();
    expect(screen.getByText(/trips.dispatch.planReasonShortDriver/)).toBeTruthy();
    expect(screen.queryByText(/trips.dispatch.planPartialSeatsShort/)).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "trips.dispatch.planApprove" }));
    await waitFor(() => expect(onApproved).toHaveBeenCalledTimes(1));
    const call = approveCall();
    const body = JSON.parse(call![1].body);
    expect(body.legs).toEqual([{ legId: "leg-1", slots: [{ busId: "bus-1", driverId: "drv-1" }] }]);
  });

  it("warns when a partial plan does not cover every seat (B23)", async () => {
    const partial: any = planPayload();
    partial.data.plan.legs[0].requiredVehicles = 2;
    partial.data.plan.legs[0].passengerCount = 90;
    partial.data.plan.legs[0].slots[0].capacitySeated = 50;
    partial.data.plan.legs[0].shortage = {
      missingVehicles: 1,
      code: "short_driver",
      availableDrivers: 1,
      availableBuses: 2,
      reason: "Only 1 driver(s) available for this leg; 2 needed.",
    };
    setup({ planResponse: partial });
    await waitFor(() => expect(screen.getByText(/TR-001-L1/)).toBeTruthy());
    expect(screen.getByText(/trips.dispatch.planPartialShortage/)).toBeTruthy();
    expect(screen.getByText(/trips.dispatch.planPartialSeatsShort/)).toBeTruthy();
  });

  it("shows server validation errors without closing the review", async () => {
    const { onApproved } = setup({
      approveResponse: {
        success: false,
        error: { message: "The plan no longer satisfies the dispatch rules", details: [{ message: "Seats below pax" }] },
      },
    });
    await waitFor(() => expect(screen.getByText(/TR-001-L1/)).toBeTruthy());

    fireEvent.click(screen.getByRole("button", { name: "trips.dispatch.planApprove" }));

    await waitFor(() => expect(screen.getByText("Seats below pax")).toBeTruthy());
    expect(onApproved).not.toHaveBeenCalled();
  });

  it("shows proposal load errors", async () => {
    setup({
      planResponse: {
        success: false,
        error: { message: "Cannot propose or approve a dispatch plan for a past date" },
      },
    });
    await waitFor(() => expect(
      screen.getByText("Cannot propose or approve a dispatch plan for a past date"),
    ).toBeTruthy());
    expect(screen.queryByRole("button", { name: "trips.dispatch.planApprove" })?.hasAttribute("disabled")).toBe(true);
  });
});
