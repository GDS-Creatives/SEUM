import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import TripForm from "../TripForm";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
}));

vi.mock("next/link", () => ({
  default: ({ children, href, ...props }: any) => <a href={href} {...props}>{children}</a>,
}));

vi.mock("@/services/api", () => ({
  api: { get: vi.fn().mockResolvedValue({ minutes: null, estimated: true }) },
}));

const mockFetch = vi.fn();
vi.stubGlobal("fetch", mockFetch);

function reply(payload: unknown, ok = true) {
  return Promise.resolve({ ok, status: ok ? 200 : 422, json: async () => payload });
}

const trip35 = {
  id: "trip-35",
  status: "scheduled",
  vehicleType: "Bus",
  vehicleCount: "2",
  sellingPrice: "6500.00",
  agentId: null,
  agent: "",
  nationality: "",
  notes: "",
  tripTitle: "",
  groupLeader: "",
  groupLeaderNo: "",
  groups: [{ groupNo: "G1", noOfPax: 50 }],
  hotels: [
    { hotel: "TEST3 Makkah Hotel", city: "Makkah", from: "2026-12-20", to: "2026-12-23" },
    { hotel: "TEST3 Madinah Hotel", city: "Madinah", from: "2026-12-23", to: "2026-12-26" },
  ],
  flights: [
    { flightNo: "SV 801", airline: "Saudia", from: "Cairo", to: "Jeddah", date: "2026-12-20", time: "10:00", flightType: "arrival" },
    { flightNo: "SV 802", airline: "Saudia", from: "Jeddah", to: "Cairo", date: "2026-12-26", time: "18:00", flightType: "departure" },
  ],
  legs: [
    { origin: "Jeddah", destination: "TEST3 Makkah Hotel", legDate: "2026-12-20", departureTime: "11:30", routeType: "arrival", source: "auto" },
    { origin: "TEST3 Makkah Hotel", destination: "TEST3 Makkah Hotel ZIYARAH", legDate: "2026-12-21", departureTime: "07:00", routeType: "ziyarah", source: "auto" },
    { origin: "TEST3 Makkah Hotel", destination: "TEST3 Madinah Hotel", legDate: "2026-12-23", departureTime: "08:00", routeType: "transfer", source: "auto" },
    { origin: "TEST3 Madinah Hotel", destination: "TEST3 Madinah Hotel ZIYARAH", legDate: "2026-12-24", departureTime: "07:00", routeType: "ziyarah", source: "auto" },
    { origin: "TEST3 Madinah Hotel", destination: "JED", legDate: "2026-12-26", departureTime: "15:00", routeType: "departure", source: "auto" },
  ],
};

let previewResponse: () => Promise<any>;

beforeEach(() => {
  vi.clearAllMocks();
  localStorage.clear();
  localStorage.setItem("seum_access_token", "token");
  previewResponse = () => reply({
    success: true,
    data: {
      total: 5060,
      subtotal: 4400,
      vatAmount: 660,
      suggestedPrice: 4400,
      vatRate: 15,
      priceIncludesVat: false,
      unpriced: true,
      pricedLegCount: 4,
      legCount: 5,
      legs: [
        { origin: "Jeddah", destination: "TEST3 Makkah Hotel", fromCity: "Jeddah", toCity: "Makkah", legType: "arrival", priced: true, lineTotal: 1800 },
        { origin: "TEST3 Makkah Hotel", destination: "TEST3 Makkah Hotel ZIYARAH", fromCity: "Makkah", toCity: "Makkah", legType: "ziyarah", priced: true, lineTotal: 600 },
        { origin: "TEST3 Makkah Hotel", destination: "TEST3 Madinah Hotel", fromCity: "Makkah", toCity: "Madinah", legType: "intercity", priced: true, lineTotal: 4400 },
        { origin: "TEST3 Madinah Hotel", destination: "TEST3 Madinah Hotel ZIYARAH", fromCity: "Madinah", toCity: "Madinah", legType: "ziyarah", priced: true, lineTotal: 600 },
        { origin: "TEST3 Madinah Hotel", destination: "JED", fromCity: "Madinah", toCity: "Jeddah", legType: "departure", priced: false, lineTotal: null, message: "No active rate card for departure Madinah → Jeddah (Bus)" },
      ],
    },
  });
  mockFetch.mockImplementation((url: any, init?: any) => {
    const u = String(url);
    if (u.includes("/operations/trips/price-preview")) return previewResponse();
    if (u.includes("/operations/trips/trip-35")) return reply({ success: true, data: { trip: trip35 } });
    if (u.includes("/agents")) return reply({ success: true, data: [] });
    if (u.includes("/settings/company")) return reply({ success: true, data: {} });
    return reply({ success: true, data: [] });
  });
});

describe("TripForm rate-card suggestion (B6)", () => {
  it("sends trip hotels, shows unpriced legs and updates the selling price", async () => {
    render(<TripForm mode="edit" tripId="trip-35" />);

    const button = await screen.findByRole("button", { name: /Suggest from rate cards/i });
    fireEvent.click(button);

    expect(await screen.findByText("Rate cards priced 4 of 5 legs; some routes have no rate card.")).toBeInTheDocument();
    expect(screen.getByText("Leg 5 has no rate card: TEST3 Madinah Hotel → JED")).toBeInTheDocument();
    // B19: the field keeps the entered (VAT-exclusive) basis; the VAT-inclusive
    // total is shown separately instead of being written back as the price.
    expect((screen.getByPlaceholderText("e.g. 4500") as HTMLInputElement).value).toBe("4400");
    expect(screen.getByText("VAT SAR 660.00 added on top — total SAR 5,060.00.")).toBeInTheDocument();

    const call = mockFetch.mock.calls.find((c) => String(c[0]).includes("/operations/trips/price-preview"));
    expect(call).toBeTruthy();
    const body = JSON.parse(String(call![1].body));
    expect(body.hotels).toEqual([
      { hotel: "TEST3 Makkah Hotel", city: "Makkah" },
      { hotel: "TEST3 Madinah Hotel", city: "Madinah" },
    ]);
    expect(body.legs).toHaveLength(5);
    expect(body.legs[2]).toMatchObject({ origin: "TEST3 Makkah Hotel", destination: "TEST3 Madinah Hotel", routeType: "transfer" });
  });

  it("keeps a VAT-inclusive suggestion gross and shows the VAT portion (B19)", async () => {
    previewResponse = () => reply({
      success: true,
      data: {
        total: 5060,
        subtotal: 4400,
        vatAmount: 660,
        suggestedPrice: 5060,
        vatRate: 15,
        priceIncludesVat: true,
        unpriced: false,
        pricedLegCount: 5,
        legCount: 5,
        legs: [],
      },
    });

    render(<TripForm mode="edit" tripId="trip-35" />);
    const button = await screen.findByRole("button", { name: /Suggest from rate cards/i });
    fireEvent.click(button);

    expect(await screen.findByText("Rate cards suggest SAR 5,060.00 — editable.")).toBeInTheDocument();
    expect(screen.getByText("Includes VAT SAR 660.00.")).toBeInTheDocument();
    expect((screen.getByPlaceholderText("e.g. 4500") as HTMLInputElement).value).toBe("5060");
  });

  it("stores the draft-invoice outcome for the trip page after saving a price (B2)", async () => {
    mockFetch.mockImplementation((url: any, init?: any) => {
      const u = String(url);
      if (u.includes("/operations/trips/trip-35") && init?.method === "PATCH") {
        return reply({
          success: true,
          data: { id: "trip-35", invoiceSync: { status: "updated", invoiceNumber: "INV-2026-0020" } },
        });
      }
      if (u.includes("/operations/trips/trip-35")) return reply({ success: true, data: { trip: trip35 } });
      if (u.includes("/agents")) return reply({ success: true, data: [] });
      if (u.includes("/settings/company")) return reply({ success: true, data: {} });
      return reply({ success: true, data: [] });
    });

    render(<TripForm mode="edit" tripId="trip-35" />);
    fireEvent.click(await screen.findByRole("button", { name: "Save Changes" }));

    await waitFor(() => {
      const raw = sessionStorage.getItem("seum_trip_invoice_sync_trip-35");
      expect(raw).toBeTruthy();
      expect(JSON.parse(String(raw))).toEqual({ status: "updated", invoiceNumber: "INV-2026-0020" });
    });
  });

  it("shows leg time changes and asks before saving (B17)", async () => {
    const patches: any[] = [];
    mockFetch.mockImplementation((url: any, init?: any) => {
      const u = String(url);
      if (u.includes("/operations/trips/trip-35") && init?.method === "PATCH") {
        const body = JSON.parse(String(init.body));
        patches.push(body);
        if (!body.confirmLegTimeChanges) {
          return reply({
            success: false,
            error: {
              code: "LEG_TIME_CHANGES_CONFIRMATION_REQUIRED",
              message: "Leg pickup times will change.",
              details: {
                changes: [{
                  legId: "l1", legCode: "TR-2026-0035-S1", origin: "Jeddah", destination: "Makkah",
                  before: { legDate: "2026-12-20", departureTime: "11:30", arrivalTime: null },
                  after: { legDate: "2026-12-20", departureTime: "11:20", arrivalTime: null },
                  assigned: true,
                }],
              },
            },
          }, false);
        }
        return reply({ success: true, data: { id: "trip-35" } });
      }
      if (u.includes("/operations/trips/trip-35")) return reply({ success: true, data: { trip: trip35 } });
      if (u.includes("/agents")) return reply({ success: true, data: [] });
      if (u.includes("/settings/company")) return reply({ success: true, data: {} });
      return reply({ success: true, data: [] });
    });

    render(<TripForm mode="edit" tripId="trip-35" />);
    fireEvent.click(await screen.findByRole("button", { name: "Save Changes" }));

    expect(await screen.findByText("Pickup times will change")).toBeInTheDocument();
    expect(screen.getByText(/11:30 → 2026-12-20 11:20 \(assigned\)/)).toBeInTheDocument();
    expect(patches).toHaveLength(1);
    expect(patches[0].confirmLegTimeChanges).toBeUndefined();

    fireEvent.click(screen.getByRole("button", { name: "Save with new times" }));

    await waitFor(() => expect(patches).toHaveLength(2));
    expect(patches[1].confirmLegTimeChanges).toBe(true);
  });

  it("shows a price-preview error next to the suggestion button", async () => {
    previewResponse = () => reply({
      success: false,
      error: { message: "Invalid route type transfer" },
    }, false);

    render(<TripForm mode="edit" tripId="trip-35" />);
    const button = await screen.findByRole("button", { name: /Suggest from rate cards/i });
    fireEvent.click(button);

    await waitFor(() => {
      expect(screen.getByRole("alert")).toHaveTextContent("Invalid route type transfer");
    });
  });
});
