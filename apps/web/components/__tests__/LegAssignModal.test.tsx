import { describe, it, expect, vi, beforeEach } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import LegAssignModal from "../LegAssignModal";

const mockFetch = vi.fn();
vi.stubGlobal("fetch", mockFetch);

function ok(data: unknown) {
  return Promise.resolve({ ok: true, json: async () => ({ success: true, data }) });
}

const leg = {
  id: "leg-1",
  tripId: "trip-1",
  legDate: "2027-01-15",
  departureTime: "10:00",
  arrivalTime: "12:00",
  routeType: "arrival",
  vehicleType: "Bus",
  requiredVehicleCount: 1,
  passengerCount: 30,
  origin: "Jeddah",
  destination: "Makkah",
  assignments: [],
};

beforeEach(() => {
  mockFetch.mockReset();
  localStorage.setItem("seum_access_token", "test-token");
  mockFetch.mockImplementation((url: string) => {
    if (url.includes("/operations/buses/availability")) {
      return ok([{ id: "bus-1", plateNumber: "BUS-1", vehicleType: "Bus", capacitySeated: 45, status: "available" }]);
    }
    if (url.includes("/operations/drivers/availability")) {
      return ok({
        drivers: [
          {
            id: "d1",
            name: "Ahmed Farouk",
            availability: "available",
            licenseStatus: "valid",
            licenseLabel: "License valid until 2030-01-01",
            medicalStatus: "expired",
            medicalLabel: "Medical fitness expired on 2025-12-31",
            medicalFitnessExpiry: "2025-12-31",
          },
          {
            id: "d2",
            name: "Bilal Khan",
            availability: "available",
            licenseStatus: "valid",
            licenseLabel: "License valid until 2030-01-01",
            medicalStatus: "valid",
            medicalLabel: "Medical fitness valid until 2030-01-01",
          },
        ],
      });
    }
    return ok([]);
  });
});

describe("LegAssignModal medical fitness (B14)", () => {
  it("blocks a driver with expired medical fitness in the driver list", async () => {
    render(<LegAssignModal open onClose={() => {}} onAssigned={() => {}} leg={leg} />);

    const expired = (await screen.findByRole("option", {
      name: /Ahmed Farouk · Medical fitness expired on 2025-12-31/,
    })) as HTMLOptionElement;
    expect(expired.disabled).toBe(true);

    const valid = screen.getByRole("option", { name: /Bilal Khan · Available/ }) as HTMLOptionElement;
    expect(valid.disabled).toBe(false);
  });
});

describe("LegAssignModal vehicle suggestions (B12)", () => {
  const leg50 = {
    ...leg,
    requiredVehicleCount: 2,
    passengerCount: 50,
  };

  function mockWithSuggestion(suggestion: unknown) {
    mockFetch.mockImplementation((url: string) => {
      if (url.includes("/operations/trips/suggest-vehicles")) return ok(suggestion);
      if (url.includes("/operations/buses/availability")) {
        return ok([
          { id: "bus-a", plateNumber: "STU 9012", vehicleType: "Bus", capacitySeated: 45, status: "available" },
          { id: "bus-b", plateNumber: "XYZ 5678", vehicleType: "Bus", capacitySeated: 45, status: "available" },
        ]);
      }
      if (url.includes("/operations/drivers/availability")) {
        return ok({ drivers: [{ id: "d2", name: "Bilal Khan", availability: "available", licenseStatus: "valid", medicalStatus: "valid" }] });
      }
      return ok([]);
    });
  }

  it("fills multiple slots with the combined suggested set", async () => {
    mockWithSuggestion({
      pax: 50,
      enoughCapacity: true,
      totalSeats: 90,
      best: null,
      suggestedSet: [
        { id: "bus-a", plateNumber: "STU 9012", vehicleType: "Bus", seats: 45 },
        { id: "bus-b", plateNumber: "XYZ 5678", vehicleType: "Bus", seats: 45 },
      ],
      suggestedVehicles: [
        { id: "bus-a", plateNumber: "STU 9012", vehicleType: "Bus", seats: 45 },
        { id: "bus-b", plateNumber: "XYZ 5678", vehicleType: "Bus", seats: 45 },
      ],
      message: null,
    });

    render(<LegAssignModal open onClose={() => {}} onAssigned={() => {}} leg={leg50} />);
    const button = await screen.findByRole("button", { name: "Suggest vehicles" });
    await screen.findAllByRole("option", { name: /STU 9012/ });
    fireEvent.click(button);

    expect(await screen.findByText("Suggested 2 vehicles with 90 seats for 50 passengers.")).toBeInTheDocument();

    const selects = screen.getAllByRole("combobox") as HTMLSelectElement[];
    expect(selects[0].value).toBe("bus-a");
    expect(selects[2].value).toBe("bus-b");
    const suggestCall = mockFetch.mock.calls.find((c) => String(c[0]).includes("/operations/trips/suggest-vehicles"));
    expect(String(suggestCall?.[0])).toContain("pax=50");
    expect(String(suggestCall?.[0])).toContain("vehicleType=Bus");
  });

  it("shows the server message when no free bus has enough capacity", async () => {
    mockWithSuggestion({
      pax: 50,
      enoughCapacity: false,
      totalSeats: 29,
      best: null,
      suggestedSet: [],
      suggestedVehicles: [{ id: "bus-a", plateNumber: "STU 9012", vehicleType: "Bus", seats: 29 }],
      message: "Insufficient combined capacity: 29 seats across 1 free vehicle(s) for 50 passengers",
    });

    render(<LegAssignModal open onClose={() => {}} onAssigned={() => {}} leg={leg50} />);
    const button = await screen.findByRole("button", { name: "Suggest vehicles" });
    fireEvent.click(button);

    expect(await screen.findByText(/Insufficient combined capacity: 29 seats/)).toBeInTheDocument();
  });

  it("fills the remaining required slots from other free buses (B12 note)", async () => {
    const leg40 = { ...leg, requiredVehicleCount: 2, passengerCount: 40 };
    mockWithSuggestion({
      pax: 40,
      enoughCapacity: true,
      totalSeats: 98,
      best: { id: "bus-a", plateNumber: "STU 9012", vehicleType: "Bus", seats: 53 },
      suggestedSet: [
        { id: "bus-a", plateNumber: "STU 9012", vehicleType: "Bus", seats: 53 },
      ],
      suggestedVehicles: [
        { id: "bus-a", plateNumber: "STU 9012", vehicleType: "Bus", seats: 53 },
        { id: "bus-b", plateNumber: "XYZ 5678", vehicleType: "Bus", seats: 45 },
      ],
      message: null,
    });

    render(<LegAssignModal open onClose={() => {}} onAssigned={() => {}} leg={leg40} />);
    const button = await screen.findByRole("button", { name: "Suggest vehicles" });
    await screen.findAllByRole("option", { name: /STU 9012/ });
    fireEvent.click(button);

    // One 53-seat bus covers 40 pax, but the leg needs 2 vehicles, so suggest
    // extends with the other free bus to fill slot 2.
    expect(await screen.findByText("Suggested 2 vehicles with 98 seats for 40 passengers.")).toBeInTheDocument();
    const selects = screen.getAllByRole("combobox") as HTMLSelectElement[];
    expect(selects[0].value).toBe("bus-a");
    expect(selects[2].value).toBe("bus-b");
  });

  it("explains when not enough free buses fill every required slot (B12 note)", async () => {
    const leg40 = { ...leg, requiredVehicleCount: 2, passengerCount: 40 };
    mockWithSuggestion({
      pax: 40,
      enoughCapacity: true,
      totalSeats: 53,
      best: { id: "bus-a", plateNumber: "STU 9012", vehicleType: "Bus", seats: 53 },
      suggestedSet: [
        { id: "bus-a", plateNumber: "STU 9012", vehicleType: "Bus", seats: 53 },
      ],
      suggestedVehicles: [
        { id: "bus-a", plateNumber: "STU 9012", vehicleType: "Bus", seats: 53 },
      ],
      message: null,
    });

    render(<LegAssignModal open onClose={() => {}} onAssigned={() => {}} leg={leg40} />);
    const button = await screen.findByRole("button", { name: "Suggest vehicles" });
    await screen.findAllByRole("option", { name: /STU 9012/ });
    fireEvent.click(button);

    // Only one free bus for a 2-vehicle leg: slot 1 fills and the shortfall is explained.
    expect(await screen.findByText(/requires 2 vehicle\(s\) but only 1 can be suggested/)).toBeInTheDocument();
    const selects = screen.getAllByRole("combobox") as HTMLSelectElement[];
    expect(selects[0].value).toBe("bus-a");
  });
});

describe("LegAssignModal assignment UX (B13)", () => {
  const leg50 = {
    ...leg,
    requiredVehicleCount: 2,
    passengerCount: 50,
  };

  beforeEach(() => {
    mockFetch.mockImplementation((url: string) => {
      if (url.includes("/operations/buses/availability")) {
        return ok([
          { id: "bus-53", plateNumber: "STU 9012", vehicleType: "Bus", capacitySeated: 53, status: "available" },
          { id: "bus-45", plateNumber: "XYZ 5678", vehicleType: "Bus", capacitySeated: 45, status: "available" },
        ]);
      }
      if (url.includes("/operations/drivers/availability")) {
        return ok({
          drivers: [
            { id: "d1", name: "Ahmed Farouk", availability: "available", licenseStatus: "valid", medicalStatus: "valid" },
            { id: "d2", name: "Bilal Khan", availability: "available", licenseStatus: "valid", medicalStatus: "valid" },
          ],
        });
      }
      if (url.includes("/operations/trip-legs/")) return ok({});
      return ok([]);
    });
  });

  async function renderReady() {
    const utils = render(
      <LegAssignModal open onClose={() => {}} onAssigned={() => {}} leg={leg50} />,
    );
    await screen.findAllByRole("option", { name: /STU 9012/ });
    await screen.findAllByRole("option", { name: /Ahmed Farouk/ });
    return utils;
  }

  it("checks capacity against the total of all slots", async () => {
    await renderReady();
    const selects = screen.getAllByRole("combobox") as HTMLSelectElement[];

    fireEvent.change(selects[0], { target: { value: "bus-53" } });
    fireEvent.change(selects[1], { target: { value: "d1" } });
    fireEvent.change(selects[2], { target: { value: "bus-45" } });
    fireEvent.change(selects[3], { target: { value: "d2" } });

    // 53 + 45 = 98 seats for 50 passengers: no shortfall warning.
    expect(screen.queryByText(/Capacity \d+ below 50 passengers/)).not.toBeInTheDocument();
  });

  it("shows the combined capacity shortfall once when selected buses cannot carry all pax", async () => {
    await renderReady();
    const selects = screen.getAllByRole("combobox") as HTMLSelectElement[];

    fireEvent.change(selects[0], { target: { value: "bus-45" } });
    fireEvent.change(selects[1], { target: { value: "d1" } });

    expect(screen.getAllByText("Capacity 45 below 50 passengers")).toHaveLength(1);
  });

  it("shows submit errors next to the Assign button and clears them when the form changes", async () => {
    await renderReady();
    const selects = screen.getAllByRole("combobox") as HTMLSelectElement[];

    fireEvent.change(selects[0], { target: { value: "bus-53" } });
    fireEvent.change(selects[1], { target: { value: "d1" } });
    fireEvent.change(selects[2], { target: { value: "bus-45" } });
    fireEvent.change(selects[3], { target: { value: "d1" } });

    const assignBtn = screen.getByRole("button", { name: "Assign" });
    fireEvent.click(assignBtn);

    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("The same driver cannot be assigned to two slots");
    // The alert lives in the fixed footer next to the Assign button, not below the slots.
    expect(assignBtn.parentElement?.parentElement).toContainElement(alert);

    fireEvent.change(selects[3], { target: { value: "d2" } });
    await waitFor(() => {
      expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    });
  });

  it("keeps the override box visible after removing a slot below the required count", async () => {
    await renderReady();
    const selects = screen.getAllByRole("combobox") as HTMLSelectElement[];
    fireEvent.change(selects[0], { target: { value: "bus-53" } });
    fireEvent.change(selects[1], { target: { value: "d1" } });

    // Delete slot 2: one filled slot remains for two required vehicles.
    const deleteButtons = screen.getAllByRole("button", { name: "Delete" });
    fireEvent.click(deleteButtons[1]);

    const override = screen.getByPlaceholderText("Why are not all slots filled?");
    expect(override).toBeInTheDocument();
    const assignBtn = screen.getByRole("button", { name: "Assign" });
    expect(assignBtn).toBeDisabled();

    fireEvent.change(override, { target: { value: "Second bus unavailable" } });
    expect(assignBtn).toBeEnabled();
  });
});

describe("LegAssignModal partner vehicles (B30)", () => {
  const legWithPartner = {
    ...leg,
    requiredVehicleCount: 2,
    passengerCount: 50,
    assignments: [
      {
        id: "a1",
        tripLegId: "leg-1",
        busId: "bus-53",
        plateNumber: "STU 9012",
        capacitySeated: 53,
        driverId: "d1",
        driverName: "Ahmed Farouk",
        isPartner: false,
      },
      {
        id: "a2",
        tripLegId: "leg-1",
        busId: null,
        plateNumber: "TEST 7777",
        capacitySeated: 30,
        driverId: null,
        driverName: "Partner Driver",
        isPartner: true,
        partnerCompanyId: "pc-1",
        partnerCompanyName: "Al Safar Rentals",
        partnerVehicleId: "pv-1",
        partnerDriverId: "pd-1",
        partnerDriverName: "Partner Driver",
      },
    ],
  };

  beforeEach(() => {
    mockFetch.mockImplementation((url: string) => {
      if (url.includes("/operations/buses/availability")) {
        return ok([
          { id: "bus-53", plateNumber: "STU 9012", vehicleType: "Bus", capacitySeated: 53, status: "available" },
          { id: "bus-45", plateNumber: "XYZ 5678", vehicleType: "Bus", capacitySeated: 45, status: "available" },
        ]);
      }
      if (url.includes("/operations/drivers/availability")) {
        return ok({
          drivers: [
            { id: "d1", name: "Ahmed Farouk", availability: "available", licenseStatus: "valid", medicalStatus: "valid" },
          ],
        });
      }
      if (url.includes("/operations/trip-legs/")) return ok({});
      return ok([]);
    });
  });

  it("shows the partner vehicle and driver as a filled read-only Partner slot and submits only regular slots", async () => {
    render(<LegAssignModal open onClose={() => {}} onAssigned={() => {}} leg={legWithPartner} />);
    await screen.findAllByRole("option", { name: /STU 9012/ });
    await screen.findAllByRole("option", { name: /Ahmed Farouk/ });

    // Partner row is rendered with badge, plate, company and driver.
    expect(screen.getByText("Partner")).toBeInTheDocument();
    expect(screen.getByText("TEST 7777")).toBeInTheDocument();
    expect(screen.getByText("Al Safar Rentals")).toBeInTheDocument();
    expect(screen.getByText("Partner Driver")).toBeInTheDocument();

    // Only the regular slot has bus/driver dropdowns.
    expect(screen.getAllByRole("combobox")).toHaveLength(2);

    // Partner + regular slot cover 2 of 2 required: no override needed and no
    // capacity shortfall (53 + 30 = 83 seats for 50 pax).
    expect(screen.queryByPlaceholderText("Why are not all slots filled?")).not.toBeInTheDocument();
    expect(screen.queryByText(/Capacity \d+ below 50 passengers/)).not.toBeInTheDocument();
    const assignBtn = screen.getByRole("button", { name: "Assign" });
    expect(assignBtn).toBeEnabled();

    fireEvent.click(assignBtn);

    await waitFor(() => {
      expect(
        mockFetch.mock.calls.some((c) => String(c[0]).includes("/operations/trip-legs/leg-1/assign-slots")),
      ).toBe(true);
    });
    const assignCall = mockFetch.mock.calls.find((c) =>
      String(c[0]).includes("/operations/trip-legs/leg-1/assign-slots"),
    );
    const body = JSON.parse(String(assignCall?.[1]?.body));
    expect(body.slots).toEqual([{ slotIndex: 0, busId: "bus-53", driverId: "d1" }]);
    expect(body.overrideReason).toBeUndefined();
  });

  it("submits an empty slot list when the own-fleet slot is removed from a partner leg (B30)", async () => {
    const onAssigned = vi.fn();
    render(<LegAssignModal open onClose={() => {}} onAssigned={onAssigned} leg={legWithPartner} />);
    await screen.findAllByRole("option", { name: /STU 9012/ });
    await screen.findAllByRole("option", { name: /Ahmed Farouk/ });

    // Remove the regular (own-fleet) slot; only the read-only Partner slot remains.
    fireEvent.click(screen.getByRole("button", { name: "Delete" }));

    // 1 of 2 required filled -> override reason box appears.
    const override = await screen.findByPlaceholderText("Why are not all slots filled?");
    fireEvent.change(override, { target: { value: "Partner vehicle covers the leg" } });

    const assignBtn = screen.getByRole("button", { name: "Assign" });
    expect(assignBtn).toBeEnabled();
    fireEvent.click(assignBtn);

    await waitFor(() => {
      expect(
        mockFetch.mock.calls.some((c) => String(c[0]).includes("/operations/trip-legs/leg-1/assign-slots")),
      ).toBe(true);
    });
    const assignCall = mockFetch.mock.calls.find((c) =>
      String(c[0]).includes("/operations/trip-legs/leg-1/assign-slots"),
    );
    const body = JSON.parse(String(assignCall?.[1]?.body));
    expect(body.slots).toEqual([]);
    expect(body.overrideReason).toBe("Partner vehicle covers the leg");
  });
});
