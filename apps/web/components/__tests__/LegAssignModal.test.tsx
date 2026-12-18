import { describe, it, expect, vi, beforeEach } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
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
});
