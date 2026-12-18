import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen } from "@testing-library/react";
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
