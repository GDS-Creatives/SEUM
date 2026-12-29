import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import VehiclesPage from "@/app/dashboard/fleet/vehicles/page";
import { dictionaries } from "@/lib/i18n";
import { assignmentChangesEn, assignmentChangesAr } from "@/lib/i18n/dict.assignmentChanges";

Object.assign(dictionaries.en, assignmentChangesEn);
Object.assign(dictionaries.ar, assignmentChangesAr);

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

describe("VehiclesPage — bus default drivers (D20)", () => {
  const BUS_WITH_DEFAULTS = {
    ...BUS,
    defaultDriverId: "drv-user-1",
    defaultSecondDriverId: "drv-user-2",
    defaultDriverName: "Ahmed Farouk",
    defaultSecondDriverName: "Bilal Khan",
  };
  const DRIVERS = [
    { id: "drv-user-1", name: "Ahmed Farouk", roles: ["driver"], is_active: true },
    { id: "drv-user-2", name: "Bilal Khan", roles: ["driver"], is_active: true },
  ];

  function installFetchWithDrivers(onPost?: (body: any) => void) {
    mockFetch.mockImplementation((input: any, init?: any) => {
      const url = String(input);
      if (url.includes("/users?")) {
        return Promise.resolve(jsonResponse({ success: true, data: DRIVERS }));
      }
      if (init?.method === "POST") {
        onPost?.(JSON.parse(String(init.body)));
        return Promise.resolve(jsonResponse({ success: true, data: { id: "bus-2" } }, 201));
      }
      return Promise.resolve(
        jsonResponse({
          success: true,
          data: [BUS_WITH_DEFAULTS],
          meta: { page: 1, pageSize: 20, total: 1, totalPages: 1 },
        }),
      );
    });
  }

  it("shows the default drivers in the bus row", async () => {
    installFetchWithDrivers();
    render(<VehiclesPage />);
    await waitFor(() => expect(screen.getByText("STU 9012")).toBeInTheDocument());
    expect(screen.getByText(/Ahmed Farouk \+ Bilal Khan/)).toBeInTheDocument();
  });

  it("creates a bus with a default driver and second driver selected from driver users", async () => {
    let posted: any = null;
    installFetchWithDrivers((body) => { posted = body; });
    render(<VehiclesPage />);
    await waitFor(() => expect(screen.getByText("STU 9012")).toBeInTheDocument());

    fireEvent.click(screen.getByRole("button", { name: /Add vehicle/i }));
    const heading = screen.getByRole("heading", { name: /Add Vehicle/i });
    const dialog = heading.closest("div")!.parentElement!;
    const driverSelect = screen.getByLabelText("Default driver") as HTMLSelectElement;
    const secondSelect = screen.getByLabelText("Default second driver") as HTMLSelectElement;
    expect(Array.from(driverSelect.options).map((o) => o.textContent)).toEqual([
      "No default driver", "Ahmed Farouk", "Bilal Khan",
    ]);
    expect(Array.from(secondSelect.options).map((o) => o.textContent)).toEqual([
      "No default second driver", "Ahmed Farouk", "Bilal Khan",
    ]);

    fireEvent.change(screen.getByPlaceholderText("e.g. ABC 1234"), { target: { value: "NEW 555" } });
    fireEvent.change(screen.getByPlaceholderText("e.g. Toyota"), { target: { value: "Toyota" } });
    fireEvent.change(screen.getByPlaceholderText("e.g. Coaster"), { target: { value: "Coaster" } });
    fireEvent.change(driverSelect, { target: { value: "drv-user-1" } });
    fireEvent.change(secondSelect, { target: { value: "drv-user-2" } });
    fireEvent.click(within(dialog).getByRole("button", { name: /Add Vehicle/i }));

    await waitFor(() => expect(posted).not.toBeNull());
    expect(posted.defaultDriverId).toBe("drv-user-1");
    expect(posted.defaultSecondDriverId).toBe("drv-user-2");
  });

  it("refuses to submit the same driver as both defaults", async () => {
    let posted: any = null;
    installFetchWithDrivers((body) => { posted = body; });
    render(<VehiclesPage />);
    await waitFor(() => expect(screen.getByText("STU 9012")).toBeInTheDocument());
    fireEvent.click(screen.getByRole("button", { name: /Add vehicle/i }));
    const heading = screen.getByRole("heading", { name: /Add Vehicle/i });
    const dialog = heading.closest("div")!.parentElement!;
    fireEvent.change(screen.getByPlaceholderText("e.g. ABC 1234"), { target: { value: "NEW 555" } });
    fireEvent.change(screen.getByPlaceholderText("e.g. Toyota"), { target: { value: "Toyota" } });
    fireEvent.change(screen.getByPlaceholderText("e.g. Coaster"), { target: { value: "Coaster" } });
    fireEvent.change(screen.getByLabelText("Default driver"), { target: { value: "drv-user-1" } });
    fireEvent.change(screen.getByLabelText("Default second driver"), { target: { value: "drv-user-1" } });
    fireEvent.click(within(dialog).getByRole("button", { name: /Add Vehicle/i }));
    expect(await screen.findByText(/Default second driver must be different/)).toBeInTheDocument();
    expect(posted).toBeNull();
  });
});
