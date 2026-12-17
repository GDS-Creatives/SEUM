import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import TripDetailPage from "@/app/dashboard/trips/[id]/page";
import { translate } from "@/lib/i18n";
import { storeTripScheduleWarnings } from "@/lib/tripScheduleWarnings";

vi.mock("next/navigation", () => ({
  useParams: () => ({ id: "trip-1" }),
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
}));

vi.mock("next/link", () => ({
  default: ({ children, href, ...props }: any) => <a href={href} {...props}>{children}</a>,
}));

vi.mock("@/components/TripTimeline", () => ({ default: () => null }));
vi.mock("@/components/ProgressRing", () => ({ default: () => null }));
vi.mock("@/components/BulkAssignModal", () => ({ default: () => null }));

const mockFetch = vi.fn();
vi.stubGlobal("fetch", mockFetch);

const tripResponse = {
  success: true,
  data: {
    trip: { id: "trip-1", tripNumber: "TR-1", tripTitle: "VAT basis test", status: "scheduled", legs: [] },
    passengers: [],
  },
};

const financialsResponse = {
  success: true,
  data: {
    summary: {
      revenueBasis: "posted",
      expectedRevenue: 0,
      postedRevenue: 12000,
      vatTotal: 1800,
      totalPaid: 0,
      balanceDue: 13800,
      postedExpenses: 0,
      totalAllowances: 0,
      profit: 12000,
      postedInvoiceCount: 0,
      draftInvoiceCount: 3,
    },
    invoices: [
      { id: "inv-1", invoiceNumber: "INV-1", status: "draft", posted: false, revenueExVat: 4000, priceIncludesVat: true },
      { id: "inv-2", invoiceNumber: "INV-2", status: "draft", posted: false, revenueExVat: 4000, priceIncludesVat: false },
      { id: "inv-3", invoiceNumber: "INV-3", status: "draft", posted: false, revenueExVat: 4000, priceIncludesVat: null },
    ],
    expenses: [],
    allowances: [],
  },
};

beforeEach(() => {
  vi.clearAllMocks();
  try { sessionStorage.clear(); } catch {}
  vi.stubGlobal("localStorage", {
    getItem: () => "mock-token",
    setItem: () => {},
    removeItem: () => {},
  });
  mockFetch.mockImplementation((url: any) => {
    const payload = String(url).includes("/trip-profitability/") ? financialsResponse : tripResponse;
    return Promise.resolve({ json: () => Promise.resolve(payload) });
  });
});

describe("TripDetailPage invoice VAT basis", () => {
  it("renders inclusive, exclusive, and company-default invoice bases", async () => {
    render(<TripDetailPage />);

    expect(await screen.findByText("Prices include VAT")).toBeInTheDocument();
    expect(screen.getByText("VAT added")).toBeInTheDocument();
    expect(screen.getByText("Company default")).toBeInTheDocument();
    expect(screen.getByRole("columnheader", { name: "VAT basis" })).toBeInTheDocument();
  });

  it("provides Arabic labels for all three bases", () => {
    expect(translate("ar", "trips.detail.vatIncluded")).toBe("الأسعار تشمل ضريبة القيمة المضافة");
    expect(translate("ar", "trips.detail.vatAdded")).toBe("تضاف ضريبة القيمة المضافة");
    expect(translate("ar", "trips.detail.vatCompanyDefault")).toBe("الإعداد الافتراضي للشركة");
  });
});

function mockTripWithLeg(leg: any, patchResponse: any = { success: true, data: { leg: { id: leg.id } } }) {
  mockFetch.mockImplementation((url: any) => {
    const u = String(url);
    if (u.includes("/trip-profitability/")) {
      return Promise.resolve({ json: () => Promise.resolve(financialsResponse) });
    }
    if (u.endsWith("/flight")) {
      return Promise.resolve({ json: () => Promise.resolve(patchResponse) });
    }
    const payload = {
      success: true,
      data: {
        trip: {
          id: "trip-1",
          tripNumber: "TR-1",
          tripTitle: "Flight sync",
          status: "scheduled",
          flights: [
            {
              flightType: leg.routeType,
              flightNo: leg.flightNumber || "SV123",
              airline: leg.flightAirline || "Saudia",
              date: "2026-12-20",
              time: "14:30",
              from: "JED",
              to: "MED",
            },
          ],
          legs: [leg],
        },
        passengers: [],
      },
    };
    return Promise.resolve({ json: () => Promise.resolve(payload) });
  });
}

function patchCallsFor(legId: string) {
  return mockFetch.mock.calls.filter(
    ([url, init]) => String(url).endsWith(`/operations/trip-legs/${legId}/flight`) && init?.method === "PATCH",
  );
}

function tripGetCount() {
  return mockFetch.mock.calls.filter(([url]) => String(url).endsWith("/operations/trips/trip-1")).length;
}

describe("TripDetailPage flight time update", () => {
  const arrivalLeg = {
    id: "leg-arr",
    legNo: 1,
    legCode: "TR-1-S1",
    origin: "JED",
    destination: "Makkah Hotel",
    legDate: "2026-12-20",
    departureTime: "15:00",
    routeType: "arrival",
    status: "scheduled",
    flightNumber: "SV123",
    flightAirline: "Saudia",
    assignments: [],
    paxPlanned: 40,
  };

  const departureLeg = {
    id: "leg-dep",
    legNo: 2,
    legCode: "TR-1-S2",
    origin: "Makkah Hotel",
    destination: "MED",
    legDate: "2026-12-22",
    departureTime: "07:30",
    routeType: "departure",
    status: "scheduled",
    flightNumber: "SV789",
    flightAirline: "Saudia",
    assignments: [],
    paxPlanned: 40,
  };

  it("updates arrival landing time, sends metadata, and refreshes the trip", async () => {
    mockTripWithLeg(arrivalLeg);
    render(<TripDetailPage />);

    fireEvent.click(await screen.findByRole("button", { name: "Update flight time" }));
    const landingInput = screen.getByLabelText("Landing date & time");
    expect(landingInput).toHaveValue("2026-12-20T14:30");

    fireEvent.change(landingInput, { target: { value: "2026-12-20T15:00" } });
    fireEvent.change(screen.getByLabelText("Flight No"), { target: { value: "SV456" } });
    fireEvent.change(screen.getByLabelText("Airline"), { target: { value: "Flynas" } });

    const getsBefore = tripGetCount();
    fireEvent.click(screen.getByRole("button", { name: "Save flight time" }));

    await waitFor(() => expect(patchCallsFor("leg-arr")).toHaveLength(1));
    expect(JSON.parse(patchCallsFor("leg-arr")[0][1].body)).toEqual({
      flightNumber: "SV456",
      flightAirline: "Flynas",
      landingTime: "2026-12-20T15:00",
    });
    await waitFor(() => {
      expect(screen.queryByRole("button", { name: "Save flight time" })).not.toBeInTheDocument();
      expect(tripGetCount()).toBeGreaterThan(getsBefore);
    });
  });

  it("sends flightTime for a departure leg and displays backend errors", async () => {
    mockTripWithLeg(departureLeg);
    const { unmount } = render(<TripDetailPage />);

    fireEvent.click(await screen.findByRole("button", { name: "Update flight time" }));
    const flightTimeInput = screen.getByLabelText("Flight date & time");
    expect(flightTimeInput).toHaveValue("2026-12-20T14:30");
    fireEvent.change(flightTimeInput, { target: { value: "2026-12-22T11:15" } });
    fireEvent.click(screen.getByRole("button", { name: "Save flight time" }));

    await waitFor(() => expect(patchCallsFor("leg-dep")).toHaveLength(1));
    expect(JSON.parse(patchCallsFor("leg-dep")[0][1].body)).toEqual({
      flightNumber: "SV789",
      flightAirline: "Saudia",
      flightTime: "2026-12-22T11:15",
    });
    await waitFor(() => expect(screen.queryByRole("button", { name: "Save flight time" })).not.toBeInTheDocument());
    unmount();

    mockTripWithLeg(departureLeg, { success: false, error: { message: "Cannot edit a leg on a closed trip" } });
    render(<TripDetailPage />);
    fireEvent.click(await screen.findByRole("button", { name: "Update flight time" }));
    fireEvent.click(screen.getByRole("button", { name: "Save flight time" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Cannot edit a leg on a closed trip");
    expect(screen.getByRole("button", { name: "Save flight time" })).toBeInTheDocument();
  });

  it("shows bus and driver clash warnings after saving a clashing flight time and lets dispatch dismiss them", async () => {
    mockTripWithLeg(arrivalLeg, {
      success: true,
      data: {
        leg: { id: "leg-arr" },
        scheduleConflicts: [
          {
            code: "bus_clash", busId: "bus-1", plateNumber: "ABC-123",
            legId: "leg-other", legCode: "TR-9-S2", tripId: "trip-9", tripNumber: "TR-9",
            legDate: "2026-12-20", departureTime: "14:30", arrivalTime: "16:00",
            origin: "Jeddah", destination: "Makkah", message: "bus clash",
          },
          {
            code: "driver_clash", driverId: "drv-1", driverName: "Ahmed Ali",
            legId: "leg-other", legCode: "TR-9-S2", tripId: "trip-9", tripNumber: "TR-9",
            legDate: "2026-12-20", departureTime: "14:30", arrivalTime: "16:00",
            origin: "Jeddah", destination: "Makkah", message: "driver clash",
          },
        ],
      },
    });
    render(<TripDetailPage />);

    fireEvent.click(await screen.findByRole("button", { name: "Update flight time" }));
    fireEvent.change(screen.getByLabelText("Landing date & time"), { target: { value: "2026-12-20T13:30" } });
    fireEvent.click(screen.getByRole("button", { name: "Save flight time" }));

    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("Flight time saved — pickup clashes with another leg");
    expect(alert).toHaveTextContent("Bus ABC-123 is already assigned to TR-9 · TR-9-S2 (2026-12-20 14:30, Jeddah → Makkah)");
    expect(alert).toHaveTextContent("Driver Ahmed Ali is already assigned to TR-9 · TR-9-S2 (2026-12-20 14:30, Jeddah → Makkah)");

    fireEvent.click(screen.getByRole("button", { name: "Dismiss" }));
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("shows schedule warnings stored by the trip edit form and clears them once taken", async () => {
    storeTripScheduleWarnings("trip-1", [{
      code: "bus_clash", busId: "bus-1", plateNumber: "XYZ-999",
      legId: "leg-other", legCode: "TR-7-S1", tripId: "trip-7", tripNumber: "TR-7",
      legDate: "2026-12-21", departureTime: "09:00", origin: "Makkah", destination: "Madinah",
    }]);
    mockTripWithLeg(arrivalLeg);
    render(<TripDetailPage />);

    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("Bus XYZ-999 is already assigned to TR-7 · TR-7-S1 (2026-12-21 09:00, Makkah → Madinah)");
    expect(sessionStorage.getItem("seum_trip_schedule_warnings_trip-1")).toBeNull();
  });

  it("provides Arabic labels for schedule clash warnings", () => {
    expect(translate("ar", "trips.detail.scheduleClashTitle")).toContain("يتعارض");
    expect(translate("ar", "trips.detail.busClash")).toContain("{{resource}}");
    expect(translate("ar", "trips.detail.driverClash")).toContain("{{resource}}");
    expect(translate("ar", "trips.detail.dismissWarning")).toBe("إغلاق");
  });
});
