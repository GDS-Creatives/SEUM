import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import RateCardsCard from "@/app/dashboard/company/settings/RateCardsCard";

const mocks = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn(), patch: vi.fn(), delete: vi.fn() }));
vi.mock("@/services/api", () => ({ api: { get: mocks.get, post: mocks.post, patch: mocks.patch, delete: mocks.delete } }));

const season = {
  id: "s-1", name: "Normal", nameEn: "Normal", nameAr: "العادي",
  startDate: "2027-01-01", endDate: "2027-01-31", isRecurring: false,
  hijriStart: null, hijriEnd: null, priority: 0, isActive: true,
};
const card = {
  id: "rc-1", legType: "arrival", fromCity: "Jeddah", toCity: "Makkah",
  vehicleType: "Bus", seasonId: "s-1", agentId: "agent-1", pricePerVehicle: 450,
  currency: "SAR", isActive: true,
};
let rows: (typeof card)[] = [];

beforeEach(() => {
  vi.clearAllMocks();
  rows = [card];
  mocks.get.mockImplementation((url: string) => {
    if (url.startsWith("/operations/rate-cards")) return Promise.resolve(rows);
    if (url.startsWith("/operations/seasons")) return Promise.resolve([season]);
    if (url.startsWith("/agents")) return Promise.resolve([{ id: "agent-1", companyName: "SEUM DEMO" }]);
    if (url.startsWith("/settings/locations")) return Promise.resolve([{ id: "loc-jed", name: "Jeddah", code: "JED", city: "Jeddah" }]);
    return Promise.resolve([]);
  });
  mocks.post.mockResolvedValue(card);
  mocks.patch.mockResolvedValue(card);
  mocks.delete.mockResolvedValue({ id: "rc-1" });
  vi.stubGlobal("confirm", vi.fn(() => true));
});

describe("RateCardsCard", () => {
  it("lists rate cards with route, season, agent and price", async () => {
    render(<RateCardsCard />);
    expect(await screen.findByText("Jeddah → Makkah")).toBeInTheDocument();
    expect(screen.getByRole("cell", { name: "Normal" })).toBeInTheDocument();
    expect(screen.getByRole("cell", { name: "SEUM DEMO" })).toBeInTheDocument();
    expect(screen.getByText("450 SAR")).toBeInTheDocument();
  });

  it("adds a rate card with season and agent overrides", async () => {
    render(<RateCardsCard />);
    await screen.findByText("Jeddah → Makkah");
    fireEvent.change(screen.getByLabelText("From city / location"), { target: { value: "Madinah" } });
    fireEvent.change(screen.getByLabelText("To city / location"), { target: { value: "JED" } });
    fireEvent.change(screen.getByLabelText("Price per vehicle (SAR)"), { target: { value: "500" } });
    fireEvent.change(screen.getByLabelText("Season"), { target: { value: "s-1" } });
    fireEvent.change(screen.getByLabelText("Agent"), { target: { value: "agent-1" } });
    fireEvent.click(screen.getByRole("button", { name: "Add rate card" }));

    await waitFor(() => expect(mocks.post).toHaveBeenCalledWith("/operations/rate-cards", expect.objectContaining({
      legType: "arrival", fromCity: "Madinah", toCity: "JED", vehicleType: "Bus",
      seasonId: "s-1", agentId: "agent-1", pricePerVehicle: 500, currency: "SAR", isActive: true,
    })));
    expect(await screen.findByText("Rate card saved.")).toBeInTheDocument();
  });

  it("blocks a negative price before calling the API", async () => {
    render(<RateCardsCard />);
    await screen.findByText("Jeddah → Makkah");
    fireEvent.change(screen.getByLabelText("From city / location"), { target: { value: "Jeddah" } });
    fireEvent.change(screen.getByLabelText("To city / location"), { target: { value: "Makkah" } });
    fireEvent.change(screen.getByLabelText("Price per vehicle (SAR)"), { target: { value: "-1" } });
    fireEvent.click(screen.getByRole("button", { name: "Add rate card" }));

    expect(await screen.findByRole("alert")).toHaveTextContent("Price must be zero or a positive number.");
    expect(mocks.post).not.toHaveBeenCalled();
  });

  it("edits a rate card price", async () => {
    render(<RateCardsCard />);
    fireEvent.click(await screen.findByRole("button", { name: "Edit rate card rc-1" }));
    fireEvent.change(screen.getByLabelText("Price per vehicle (SAR)"), { target: { value: "475" } });
    fireEvent.click(screen.getByRole("button", { name: "Save rate card" }));

    await waitFor(() => expect(mocks.patch).toHaveBeenCalledWith("/operations/rate-cards/rc-1", expect.objectContaining({
      pricePerVehicle: 475, fromCity: "Jeddah", toCity: "Makkah",
    })));
  });

  it("deletes a rate card after confirmation", async () => {
    render(<RateCardsCard />);
    fireEvent.click(await screen.findByRole("button", { name: "Delete rate card rc-1" }));

    await waitFor(() => expect(mocks.delete).toHaveBeenCalledWith("/operations/rate-cards/rc-1"));
    await waitFor(() => expect(screen.queryByText("Jeddah → Makkah")).not.toBeInTheDocument());
  });
});
