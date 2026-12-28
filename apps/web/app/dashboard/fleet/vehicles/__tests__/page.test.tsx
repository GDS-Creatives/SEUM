import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import VehiclesPage from "@/app/dashboard/fleet/vehicles/page";

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }) }));

const mockFetch = vi.fn();
vi.stubGlobal("fetch", mockFetch);

const BUS = {
  id: "bus-1",
  plateNumber: "STU 9012",
  make: "Toyota",
  model: "Coaster",
  year: 2024,
  capacitySeated: 22,
  capacityStanding: 0,
  fuelType: "diesel",
  status: "active",
  assignedDepot: null,
  isActive: true,
  createdAt: "2026-01-01",
};

function jsonResponse(payload: unknown, status = 200) {
  return {
    ok: status < 400,
    status,
    json: () => Promise.resolve(payload),
  };
}

function installFetch(accountResponse: () => unknown) {
  mockFetch.mockImplementation((input: any, init?: any) => {
    const url = String(input);
    if (url.includes("/vehicle/accounts")) {
      return Promise.resolve(accountResponse());
    }
    if (init?.method === "POST") {
      return Promise.resolve(jsonResponse({ success: true, data: {} }));
    }
    return Promise.resolve(
      jsonResponse({
        success: true,
        data: [BUS],
        meta: { page: 1, pageSize: 20, total: 1, totalPages: 1 },
      }),
    );
  });
}

beforeEach(() => {
  mockFetch.mockReset();
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => (key === "seum_access_token" ? "test-token" : null),
    setItem: () => {},
    removeItem: () => {},
    clear: () => {},
  });
});

describe("VehiclesPage — vehicle screen account (D24)", () => {
  it("creates a screen account for a bus through POST /vehicle/accounts", async () => {
    installFetch(() =>
      jsonResponse(
        {
          success: true,
          data: {
            id: "user-9",
            email: "screen@bus.com",
            name: "Vehicle STU 9012",
            busId: "bus-1",
            busPlate: "STU 9012",
          },
        },
        201,
      ),
    );

    render(<VehiclesPage />);
    await waitFor(() => expect(screen.getByText("STU 9012")).toBeInTheDocument());

    fireEvent.click(screen.getByRole("button", { name: /Screen account/i }));

    expect(screen.getByText("Vehicle screen account")).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("Email *"), {
      target: { value: "screen@bus.com" },
    });
    fireEvent.change(screen.getByLabelText("Password *"), {
      target: { value: "secret123" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Create screen account" }));

    await waitFor(() =>
      expect(screen.getByText("Screen account created for screen@bus.com")).toBeInTheDocument(),
    );

    const call = mockFetch.mock.calls.find((c) => String(c[0]).includes("/vehicle/accounts"))!;
    expect(call).toBeTruthy();
    expect((call[1] as any).method).toBe("POST");
    expect(JSON.parse((call[1] as any).body)).toEqual({
      busId: "bus-1",
      email: "screen@bus.com",
      password: "secret123",
    });
  });

  it("shows the API error when the email already exists", async () => {
    installFetch(() =>
      jsonResponse(
        {
          success: false,
          error: { code: "CONFLICT", message: "A user with this email already exists" },
        },
        409,
      ),
    );

    render(<VehiclesPage />);
    await waitFor(() => expect(screen.getByText("STU 9012")).toBeInTheDocument());

    fireEvent.click(screen.getByRole("button", { name: /Screen account/i }));
    fireEvent.change(screen.getByLabelText("Email *"), {
      target: { value: "dup@bus.com" },
    });
    fireEvent.change(screen.getByLabelText("Password *"), {
      target: { value: "secret123" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Create screen account" }));

    await waitFor(() =>
      expect(screen.getByText("A user with this email already exists")).toBeInTheDocument(),
    );
  });
});
