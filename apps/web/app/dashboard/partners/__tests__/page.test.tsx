import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import PartnersPage from "@/app/dashboard/partners/page";
import { translate } from "@/lib/i18n";

const mockFetch = vi.fn();
vi.stubGlobal("fetch", mockFetch);

const partner = {
  id: "company-1",
  name: "Al Safar Rentals",
  contactName: "Saleh",
  contactPhone: "+966500000000",
  contactEmail: "ops@alsafar.example",
  isActive: true,
  vehicles: [{ id: "v-1", plateNumber: "PARTNER-1", vehicleType: "Bus", capacitySeated: 45, isActive: true }],
  drivers: [{ id: "d-1", name: "Partner Driver", phone: "+966511111111", licenseExpiry: "2027-12-31", isActive: true }],
  vehicleCount: 1,
  driverCount: 1,
};

function ok(data: any) {
  return Promise.resolve({ json: () => Promise.resolve({ success: true, data }) });
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubGlobal("localStorage", {
    getItem: () => "mock-token",
    setItem: () => {},
    removeItem: () => {},
  });
  vi.stubGlobal("confirm", () => true);
  mockFetch.mockImplementation((url: any, init?: any) => {
    const u = String(url);
    if (init?.method === "POST" && u.endsWith("/operations/partners")) {
      return ok({ ...partner, id: "company-2", name: "New Partner" });
    }
    if (init?.method === "POST" && u.includes("/vehicles")) {
      return ok({ id: "v-2", plateNumber: "NEW-1", capacitySeated: 30, isActive: true });
    }
    if (init?.method === "POST" && u.includes("/drivers")) {
      return ok({ id: "d-2", name: "New Driver", isActive: true });
    }
    return ok([partner]);
  });
});

describe("D8 PartnersPage", () => {
  it("lists partner companies with their vehicles and drivers", async () => {
    render(<PartnersPage />);
    expect(await screen.findByText("Al Safar Rentals")).toBeInTheDocument();
    expect(screen.getByText(/PARTNER-1/)).toBeInTheDocument();
    expect(screen.getByText(/Partner Driver/)).toBeInTheDocument();
    expect(screen.getByText("Vehicles (1)")).toBeInTheDocument();
    expect(screen.getByText("Drivers (1)")).toBeInTheDocument();
  });

  it("creates a partner company", async () => {
    render(<PartnersPage />);
    await screen.findByText("Al Safar Rentals");
    fireEvent.click(screen.getByRole("button", { name: "Add Partner" }));
    fireEvent.change(screen.getByLabelText("Company name"), { target: { value: "New Partner" } });
    fireEvent.click(screen.getByRole("button", { name: "Save partner" }));

    await waitFor(() => {
      const posts = mockFetch.mock.calls.filter(([url, init]) =>
        String(url).endsWith("/operations/partners") && init?.method === "POST"
      );
      expect(posts).toHaveLength(1);
      expect(JSON.parse(posts[0][1].body)).toEqual({
        name: "New Partner",
        contactName: null,
        contactPhone: null,
        contactEmail: null,
      });
    });
  });

  it("adds a vehicle and a driver to a partner company", async () => {
    render(<PartnersPage />);
    await screen.findByText("Al Safar Rentals");

    fireEvent.change(screen.getByPlaceholderText("Plate number"), { target: { value: "NEW-1" } });
    fireEvent.change(screen.getByPlaceholderText("Seats"), { target: { value: "30" } });
    fireEvent.click(screen.getByRole("button", { name: "Add vehicle" }));
    await waitFor(() => {
      const post = mockFetch.mock.calls.find(([url, init]) =>
        String(url).endsWith("/operations/partners/company-1/vehicles") && init?.method === "POST"
      );
      expect(post).toBeTruthy();
      expect(JSON.parse(post![1].body)).toEqual({ plateNumber: "NEW-1", vehicleType: null, capacitySeated: 30 });
    });

    fireEvent.change(screen.getByPlaceholderText("Driver name"), { target: { value: "New Driver" } });
    fireEvent.click(screen.getByRole("button", { name: "Add driver" }));
    await waitFor(() => {
      const post = mockFetch.mock.calls.find(([url, init]) =>
        String(url).endsWith("/operations/partners/company-1/drivers") && init?.method === "POST"
      );
      expect(post).toBeTruthy();
      expect(JSON.parse(post![1].body)).toMatchObject({ name: "New Driver", phone: null, licenseNumber: null });
    });
  });

  it("adds a vehicle with a type chosen from the list (D8 note)", async () => {
    render(<PartnersPage />);
    await screen.findByText("Al Safar Rentals");

    fireEvent.change(screen.getByPlaceholderText("Plate number"), { target: { value: "NEW-2" } });
    fireEvent.change(screen.getByLabelText("Vehicle type"), { target: { value: "Coaster" } });
    fireEvent.change(screen.getByPlaceholderText("Seats"), { target: { value: "22" } });
    fireEvent.click(screen.getByRole("button", { name: "Add vehicle" }));
    await waitFor(() => {
      const post = mockFetch.mock.calls.find(([url, init]) =>
        String(url).endsWith("/operations/partners/company-1/vehicles") && init?.method === "POST"
      );
      expect(post).toBeTruthy();
      expect(JSON.parse(post![1].body)).toEqual({ plateNumber: "NEW-2", vehicleType: "Coaster", capacitySeated: 22 });
    });
  });

  it("validates required names before submitting", async () => {
    render(<PartnersPage />);
    await screen.findByText("Al Safar Rentals");
    fireEvent.click(screen.getByRole("button", { name: "Add Partner" }));
    fireEvent.click(screen.getByRole("button", { name: "Save partner" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Company name is required");

    fireEvent.click(screen.getByRole("button", { name: "Add vehicle" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Plate number is required");

    fireEvent.click(screen.getByRole("button", { name: "Add driver" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Driver name is required");
  });

  it("provides Arabic labels for the partners page", () => {
    expect(translate("ar", "partners.title")).toBe("شركات الشركاء");
    expect(translate("ar", "partners.vehicles")).toBe("المركبات");
    expect(translate("ar", "partners.drivers")).toBe("السائقون");
    expect(translate("ar", "nav.items./dashboard/partners")).toBe("الشركاء");
  });
});
