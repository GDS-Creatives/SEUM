import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import TripDetailPage from "@/app/dashboard/trips/[id]/page";
import { translate } from "@/lib/i18n";
import { storeTripScheduleWarnings } from "@/lib/tripScheduleWarnings";

const mockPush = vi.hoisted(() => vi.fn());

vi.mock("next/navigation", () => ({
  useParams: () => ({ id: "trip-1" }),
  useRouter: () => ({ push: mockPush, replace: vi.fn() }),
}));

vi.mock("next/link", () => ({
  default: ({ children, href, ...props }: any) => <a href={href} {...props}>{children}</a>,
}));

vi.mock("@/components/TripTimeline", () => ({ default: () => null }));
vi.mock("@/components/ProgressRing", () => ({ default: () => null }));
vi.mock("@/components/BulkAssignModal", () => ({ default: () => null }));

const mockFetch = vi.fn();
const mockPrint = vi.fn();
vi.stubGlobal("fetch", mockFetch);
vi.stubGlobal("print", mockPrint);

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

describe("TripDetailPage finance VAT (B15)", () => {
  it("shows the draft invoice VAT beside expected revenue so revenue + VAT = balance due", async () => {
    const draftFinancials = {
      success: true,
      data: {
        summary: {
          revenueBasis: "expected",
          expectedRevenue: 4500,
          postedRevenue: 0,
          vatTotal: 675,
          vatRate: 15,
          totalPaid: 0,
          balanceDue: 5175,
          postedExpenses: 0,
          totalAllowances: 0,
          partnerCosts: 0,
          profit: 4500,
          postedInvoiceCount: 0,
          draftInvoiceCount: 1,
        },
        invoices: [
          { id: "inv-20", invoiceNumber: "INV-2026-0020", status: "draft", posted: false, revenueExVat: 4500, priceIncludesVat: null },
        ],
        expenses: [],
        allowances: [],
        partnerAssignments: [],
      },
    };
    mockFetch.mockImplementation((url: any) => {
      const payload = String(url).includes("/trip-profitability/") ? draftFinancials : tripResponse;
      return Promise.resolve({ json: () => Promise.resolve(payload) });
    });

    render(<TripDetailPage />);

    expect(await screen.findByText(/Expected Revenue/)).toBeInTheDocument();
    expect(screen.getByText("VAT (15%)")).toBeInTheDocument();
    expect(screen.getByText("SAR 675.00")).toBeInTheDocument();
    expect(screen.getByText("SAR 5,175.00")).toBeInTheDocument();
    // 4,500 appears as expected revenue and on the draft-invoice row.
    expect(screen.getAllByText("SAR 4,500.00").length).toBeGreaterThan(0);
  });
});

describe("TripDetailPage invoice sync notices (B2)", () => {
  it("shows when the draft invoice was refreshed after a price edit", async () => {
    sessionStorage.setItem("seum_trip_invoice_sync_trip-1", JSON.stringify({ status: "updated", invoiceNumber: "INV-2026-0020" }));

    render(<TripDetailPage />);

    expect(await screen.findByText("Draft invoice INV-2026-0020 was updated to match the trip price.")).toBeInTheDocument();
  });

  it("warns that an issued invoice needs a credit note after a price edit", async () => {
    sessionStorage.setItem("seum_trip_invoice_sync_trip-1", JSON.stringify({ status: "credit_note_required", invoiceNumber: "INV-2026-0020" }));

    render(<TripDetailPage />);

    expect(await screen.findByText("Invoice INV-2026-0020 is already issued. Issue a credit note to correct the price.")).toBeInTheDocument();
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

const splitLeg = {
  id: "leg-split",
  legNo: 1,
  legCode: "TR-88-S1",
  origin: "Jeddah Airport",
  destination: "Makkah Hotel",
  legDate: "2026-12-20",
  departureTime: "09:30",
  arrivalTime: "11:00",
  status: "assigned",
  paxPlanned: 60,
  passengerCount: 60,
  assignments: [
    { id: "assign-1", busId: "bus-1", plateNumber: "BUS-1", driverName: "Driver One" },
    { id: "assign-2", busId: "bus-2", plateNumber: "BUS-2", driverName: "Driver Two" },
  ],
};

const splitTripResponse = {
  success: true,
  data: {
    trip: {
      id: "trip-1",
      tripNumber: "TR-88",
      tripTitle: "Group transfer",
      status: "scheduled",
      legs: [splitLeg],
    },
    passengers: [],
  },
};

const countManifest = {
  leg: {
    id: "leg-split",
    legCode: "TR-88-S1",
    legNo: 1,
    tripId: "trip-1",
    tripNumber: "TR-88",
    tripTitle: "Group transfer",
    origin: "Jeddah Airport",
    destination: "Makkah Hotel",
    legDate: "2026-12-20",
    departureTime: "09:30",
    arrivalTime: "11:00",
    paxPlanned: 60,
    passengerCount: 60,
    groupLeader: "Group Leader",
    groupLeaderNo: "+966500000000",
    agentName: "Agent One",
  },
  passengers: [],
  vehicles: [
    {
      assignmentId: "assign-1", busId: "bus-1", plateNumber: "BUS-1", make: "Yutong", model: "ZK6122",
      vehicleType: "Bus", capacitySeated: 50, driverId: "driver-1", driverName: "Driver One",
      passengerCount: 20, passengers: [],
    },
    {
      assignmentId: "assign-2", busId: "bus-2", plateNumber: "BUS-2", make: "King Long", model: "XMQ",
      vehicleType: "Bus", capacitySeated: 50, driverId: "driver-2", driverName: "Driver Two",
      passengerCount: 40, passengers: [],
    },
  ],
  totalAllocated: 60,
  totalPassengers: 60,
  fullyAllocated: true,
};

function mockVehicleManifestApi(getManifest: any, putResponse: any) {
  mockFetch.mockImplementation((url: any, init?: any) => {
    const u = String(url);
    if (u.includes("/trip-profitability/")) {
      return Promise.resolve({ json: () => Promise.resolve(financialsResponse) });
    }
    if (u.endsWith("/operations/trip-legs/leg-split/vehicle-manifest")) {
      const payload = init?.method === "PUT" ? putResponse : { success: true, data: getManifest };
      return Promise.resolve({ json: () => Promise.resolve(payload) });
    }
    return Promise.resolve({ json: () => Promise.resolve(splitTripResponse) });
  });
}

function vehicleManifestPutCalls() {
  return mockFetch.mock.calls.filter(
    ([url, init]) => String(url).endsWith("/operations/trip-legs/leg-split/vehicle-manifest") && init?.method === "PUT",
  );
}

describe("TripDetailPage per-vehicle passenger manifests", () => {
  it("splits 60 passengers 35/25 across two buses and prints both saved manifests", async () => {
    const savedManifest = {
      ...countManifest,
      vehicles: [
        { ...countManifest.vehicles[0], passengerCount: 35 },
        { ...countManifest.vehicles[1], passengerCount: 25 },
      ],
      totalAllocated: 60,
      totalPassengers: 60,
      fullyAllocated: true,
    };
    mockVehicleManifestApi(countManifest, { success: true, data: savedManifest });
    render(<TripDetailPage />);

    fireEvent.click(await screen.findByRole("button", { name: "Split passengers" }));
    expect(await screen.findByRole("dialog", { name: "Split passengers across vehicles" })).toBeInTheDocument();
    const bus1Input = await screen.findByLabelText("Passenger count for BUS-1");
    const bus2Input = screen.getByLabelText("Passenger count for BUS-2");
    expect(bus1Input).toHaveValue(20);
    expect(bus2Input).toHaveValue(40);

    fireEvent.click(screen.getByRole("button", { name: "Split evenly" }));
    expect(bus1Input).toHaveValue(30);
    expect(bus2Input).toHaveValue(30);
    fireEvent.change(bus1Input, { target: { value: "35" } });
    fireEvent.change(bus2Input, { target: { value: "25" } });
    expect(screen.getByText("Allocated: 60 / 60")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Print vehicle manifests" })).toBeDisabled();

    fireEvent.click(screen.getByRole("button", { name: "Save allocation" }));
    await waitFor(() => expect(vehicleManifestPutCalls()).toHaveLength(1));
    const [putUrl, putInit] = vehicleManifestPutCalls()[0];
    expect(String(putUrl)).toContain("/operations/trip-legs/leg-split/vehicle-manifest");
    expect(putInit.headers).toMatchObject({
      "Content-Type": "application/json",
      Authorization: "Bearer mock-token",
    });
    expect(JSON.parse(putInit.body)).toEqual({
      allocations: [
        { assignmentId: "assign-1", passengerCount: 35 },
        { assignmentId: "assign-2", passengerCount: 25 },
      ],
    });

    // D6 note: a successful save shows an explicit confirmation.
    expect(await screen.findByText("Passenger allocation saved.")).toBeInTheDocument();

    const bus1Manifest = screen.getByTestId("vehicle-manifest-assign-1");
    const bus2Manifest = screen.getByTestId("vehicle-manifest-assign-2");
    expect(await within(bus1Manifest).findByText("Vehicle passengers: 35")).toBeInTheDocument();
    expect(within(bus1Manifest).getByText("Driver One")).toBeInTheDocument();
    expect(within(bus1Manifest).getByText("35 passengers allocated by count; individual names were not assigned.")).toBeInTheDocument();
    expect(within(bus1Manifest).getByText("Total across buses: 60")).toBeInTheDocument();
    expect(within(bus2Manifest).getByText("Vehicle passengers: 25")).toBeInTheDocument();
    expect(within(bus2Manifest).getByText("Driver Two")).toBeInTheDocument();
    expect(within(bus2Manifest).getByText("25 passengers allocated by count; individual names were not assigned.")).toBeInTheDocument();
    expect(within(bus2Manifest).getByText("Total across buses: 60")).toBeInTheDocument();

    const printButton = screen.getByRole("button", { name: "Print vehicle manifests" });
    expect(printButton).toBeEnabled();
    fireEvent.click(printButton);
    expect(mockPrint).toHaveBeenCalledTimes(1);
  });

  it("allocates named passengers with passengerIds and prints the selected names per vehicle", async () => {
    const passengers = [
      { id: "pax-1", passengerName: "Alice Ahmad", passengerIdNumber: "ID-1", contactNumber: "+966501", seatNumber: "1A", bookingReference: "BK-1" },
      { id: "pax-2", passengerName: "Bob Badr", passengerIdNumber: "ID-2", contactNumber: "+966502", seatNumber: "2A", bookingReference: "BK-2" },
      { id: "pax-3", passengerName: "Carol Kamal", passengerIdNumber: "ID-3", contactNumber: "+966503", seatNumber: "1B", bookingReference: "BK-3" },
    ];
    const namedManifest = {
      ...countManifest,
      leg: { ...countManifest.leg, paxPlanned: 3, passengerCount: 3 },
      passengers,
      vehicles: [
        { ...countManifest.vehicles[0], passengerCount: 3, passengers },
        { ...countManifest.vehicles[1], passengerCount: 0, passengers: [] },
      ],
      totalAllocated: 3,
      totalPassengers: 3,
      fullyAllocated: true,
    };
    const savedNamedManifest = {
      ...namedManifest,
      vehicles: [
        { ...namedManifest.vehicles[0], passengerCount: 2, passengers: [passengers[0], passengers[2]] },
        { ...namedManifest.vehicles[1], passengerCount: 1, passengers: [passengers[1]] },
      ],
    };
    mockVehicleManifestApi(namedManifest, { success: true, data: savedNamedManifest });
    render(<TripDetailPage />);

    fireEvent.click(await screen.findByRole("button", { name: "Split passengers" }));
    fireEvent.click(await screen.findByRole("button", { name: "By passenger name" }));
    expect(await screen.findByLabelText("Vehicle for Alice Ahmad")).toHaveValue("assign-1");
    fireEvent.change(screen.getByLabelText("Vehicle for Bob Badr"), { target: { value: "assign-2" } });
    expect(screen.getByText("Allocated: 3 / 3")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Save allocation" }));

    await waitFor(() => expect(vehicleManifestPutCalls()).toHaveLength(1));
    expect(JSON.parse(vehicleManifestPutCalls()[0][1].body)).toEqual({
      allocations: [
        { assignmentId: "assign-1", passengerIds: ["pax-1", "pax-3"] },
        { assignmentId: "assign-2", passengerIds: ["pax-2"] },
      ],
    });

    const bus1Manifest = screen.getByTestId("vehicle-manifest-assign-1");
    const bus2Manifest = screen.getByTestId("vehicle-manifest-assign-2");
    expect(await within(bus1Manifest).findByText("Alice Ahmad")).toBeInTheDocument();
    expect(within(bus1Manifest).getByText("Carol Kamal")).toBeInTheDocument();
    expect(within(bus1Manifest).queryByText("Bob Badr")).not.toBeInTheDocument();
    expect(within(bus1Manifest).getByText("Vehicle passengers: 2")).toBeInTheDocument();
    expect(within(bus1Manifest).getByText("BK-1")).toBeInTheDocument();
    expect(within(bus2Manifest).getByText("Bob Badr")).toBeInTheDocument();
    expect(within(bus2Manifest).queryByText("Alice Ahmad")).not.toBeInTheDocument();
    expect(within(bus2Manifest).getByText("Vehicle passengers: 1")).toBeInTheDocument();
    expect(within(bus2Manifest).getByText("Total across buses: 3")).toBeInTheDocument();
  });

  it("validates the allocation total and keeps server errors visible", async () => {
    mockVehicleManifestApi(countManifest, { success: false, error: { message: "Capacity exceeded on BUS-1" } });
    render(<TripDetailPage />);

    fireEvent.click(await screen.findByRole("button", { name: "Split passengers" }));
    const bus1Input = await screen.findByLabelText("Passenger count for BUS-1");
    const bus2Input = screen.getByLabelText("Passenger count for BUS-2");
    fireEvent.change(bus1Input, { target: { value: "35" } });
    fireEvent.change(bus2Input, { target: { value: "35" } });
    fireEvent.click(screen.getByRole("button", { name: "Save allocation" }));

    expect(await screen.findByRole("alert")).toHaveTextContent("Allocated 70 passengers, but this leg has 60");
    expect(vehicleManifestPutCalls()).toHaveLength(0);

    fireEvent.change(bus2Input, { target: { value: "25" } });
    fireEvent.click(screen.getByRole("button", { name: "Save allocation" }));
    await waitFor(() => expect(vehicleManifestPutCalls()).toHaveLength(1));
    expect(await screen.findByRole("alert")).toHaveTextContent("Capacity exceeded on BUS-1");
    expect(screen.getByRole("dialog", { name: "Split passengers across vehicles" })).toBeInTheDocument();
  });

  it("provides Arabic labels for vehicle splitting and manifests", () => {
    expect(translate("ar", "trips.detail.splitPassengers")).toBe("توزيع الركاب");
    expect(translate("ar", "trips.detail.splitByName")).toBe("حسب اسم الراكب");
    expect(translate("ar", "trips.detail.totalAcrossBuses")).toBe("الإجمالي عبر الحافلات");
    expect(translate("ar", "trips.detail.printVehicleManifests")).toBe("طباعة كشوف المركبات");
  });
});

describe("TripDetailPage D8 partner vehicles", () => {
  const partnerLeg = {
    id: "leg-partner",
    legNo: 1,
    legCode: "TR-1-S1",
    origin: "JED",
    destination: "Makkah",
    legDate: "2026-12-20",
    departureTime: "08:00",
    arrivalTime: "10:00",
    routeType: "transfer",
    status: "assigned",
    paxPlanned: 40,
    assignments: [{
      id: "assign-partner",
      busId: null,
      plateNumber: "PARTNER-1",
      driverId: null,
      driverName: "Partner Driver",
      isPartner: true,
      partnerCompanyId: "company-1",
      partnerCompanyName: "Al Safar Rentals",
      partnerVehicleId: "pvehicle-1",
      partnerDriverId: "pdriver-1",
      partnerCost: 850,
      partnerCurrency: "SAR",
    }],
  };

  const partnerFinancials = {
    success: true,
    data: {
      summary: {
        revenueBasis: "expected",
        expectedRevenue: 4000,
        postedRevenue: 0,
        vatTotal: 0,
        totalPaid: 0,
        balanceDue: 0,
        postedExpenses: 0,
        totalAllowances: 0,
        partnerCosts: 850,
        profit: 3150,
        postedInvoiceCount: 0,
        draftInvoiceCount: 0,
      },
      invoices: [],
      expenses: [],
      allowances: [],
      partnerAssignments: [{
        id: "assign-partner",
        legCode: "TR-1-S1",
        partnerCompanyName: "Al Safar Rentals",
        plateNumber: "PARTNER-1",
        driverName: "Partner Driver",
        cost: 850,
        currency: "SAR",
      }],
    },
  };

  function mockPartnerApi(postResponse: any = { success: true, data: { assignmentId: "new-assign" } }) {
    mockFetch.mockImplementation((url: any, init?: any) => {
      const u = String(url);
      if (u.includes("/trip-profitability/")) {
        return Promise.resolve({ json: () => Promise.resolve(partnerFinancials) });
      }
      if (u.endsWith("/operations/partners")) {
        return Promise.resolve({
          json: () => Promise.resolve({
            success: true,
            data: [{
              id: "company-1",
              name: "Al Safar Rentals",
              vehicles: [{ id: "pvehicle-1", plateNumber: "PARTNER-1", vehicleType: "Bus", capacitySeated: 45 }],
              drivers: [{ id: "pdriver-1", name: "Partner Driver", phone: "+966500000000" }],
              vehicleCount: 1,
              driverCount: 1,
            }],
          }),
        });
      }
      if (u.includes("/partner-assignments") && init?.method === "POST") {
        return Promise.resolve({ json: () => Promise.resolve(postResponse) });
      }
      return Promise.resolve({
        json: () => Promise.resolve({
          success: true,
          data: {
            trip: {
              id: "trip-1",
              tripNumber: "TR-1",
              tripTitle: "Partner trip",
              status: "scheduled",
              legs: [partnerLeg],
            },
            passengers: [],
          },
        }),
      });
    });
  }

  it("shows partner badge, partner leg cost and partner cost in trip financials", async () => {
    mockPartnerApi();
    render(<TripDetailPage />);

    expect(await screen.findByText(/PARTNER-1 · Partner Driver/)).toBeInTheDocument();
    expect(screen.getAllByText("Partner").length).toBeGreaterThan(0);
    expect(screen.getByText("Partner vehicle costs")).toBeInTheDocument();
    expect(screen.getByText("Al Safar Rentals")).toBeInTheDocument();
    expect(screen.getByText("Partner costs")).toBeInTheDocument();
    expect(screen.getAllByText(/SAR 850\.00/).length).toBeGreaterThan(0);
  });

  it("assigns a partner vehicle with cost per leg from the leg action", async () => {
    mockPartnerApi();
    render(<TripDetailPage />);

    fireEvent.click(await screen.findByRole("button", { name: "Partner vehicle" }));
    const dialog = await screen.findByRole("dialog", { name: "Assign partner (rented) vehicle" });
    expect(within(dialog).getByLabelText("Partner company")).toHaveValue("company-1");
    expect(within(dialog).getByLabelText("Partner vehicle")).toHaveValue("pvehicle-1");
    expect(within(dialog).getByLabelText("Partner driver")).toHaveValue("pdriver-1");
    fireEvent.change(within(dialog).getAllByLabelText("Cost per leg")[0], { target: { value: "850.5" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Assign partner vehicle" }));

    await waitFor(() => {
      const posts = mockFetch.mock.calls.filter(([url, init]) =>
        String(url).endsWith("/operations/trip-legs/leg-partner/partner-assignments") && init?.method === "POST"
      );
      expect(posts).toHaveLength(1);
      expect(JSON.parse(posts[0][1].body)).toEqual({
        partnerVehicleId: "pvehicle-1",
        partnerDriverId: "pdriver-1",
        costPerLeg: 850.5,
        currency: "SAR",
        notes: null,
      });
    });
  });

  it("refreshes trip financials after assigning a partner vehicle (B22)", async () => {
    const legBefore = { ...partnerLeg, assignments: [] };
    const emptyFinancials = {
      success: true,
      data: {
        ...partnerFinancials.data,
        summary: { ...partnerFinancials.data.summary, partnerCosts: 0, profit: 4000 },
        partnerAssignments: [],
      },
    };
    let financialsCalls = 0;
    mockFetch.mockImplementation((url: any, init?: any) => {
      const u = String(url);
      if (u.includes("/trip-profitability/")) {
        financialsCalls += 1;
        return Promise.resolve({
          json: () => Promise.resolve(financialsCalls === 1 ? emptyFinancials : partnerFinancials),
        });
      }
      if (u.endsWith("/operations/partners")) {
        return Promise.resolve({
          json: () => Promise.resolve({
            success: true,
            data: [{
              id: "company-1",
              name: "Al Safar Rentals",
              vehicles: [{ id: "pvehicle-1", plateNumber: "PARTNER-1", vehicleType: "Bus", capacitySeated: 45 }],
              drivers: [{ id: "pdriver-1", name: "Partner Driver", phone: "+966500000000" }],
              vehicleCount: 1,
              driverCount: 1,
            }],
          }),
        });
      }
      if (u.includes("/partner-assignments") && init?.method === "POST") {
        return Promise.resolve({ json: () => Promise.resolve({ success: true, data: { assignmentId: "new-assign" } }) });
      }
      return Promise.resolve({
        json: () => Promise.resolve({
          success: true,
          data: {
            trip: {
              id: "trip-1",
              tripNumber: "TR-1",
              tripTitle: "Partner trip",
              status: "scheduled",
              legs: [init?.method === "POST" ? partnerLeg : legBefore],
            },
            passengers: [],
          },
        }),
      });
    });

    render(<TripDetailPage />);

    expect(await screen.findByText("No partner vehicle costs")).toBeInTheDocument();
    fireEvent.click(await screen.findByRole("button", { name: "Partner vehicle" }));
    const dialog = await screen.findByRole("dialog", { name: "Assign partner (rented) vehicle" });
    fireEvent.change(within(dialog).getAllByLabelText("Cost per leg")[0], { target: { value: "850" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Assign partner vehicle" }));

    await waitFor(() => expect(financialsCalls).toBeGreaterThanOrEqual(2));
    expect(await screen.findByText("Al Safar Rentals")).toBeInTheDocument();
    expect(screen.queryByText("No partner vehicle costs")).toBeNull();
    expect(screen.getAllByText(/SAR 850\.00/).length).toBeGreaterThan(0);
    expect(screen.getAllByText(/SAR 3,150\.00/).length).toBeGreaterThan(0);
  });

  it("validates cost per leg before submitting a partner assignment", async () => {
    mockPartnerApi();
    render(<TripDetailPage />);

    fireEvent.click(await screen.findByRole("button", { name: "Partner vehicle" }));
    const dialog = await screen.findByRole("dialog", { name: "Assign partner (rented) vehicle" });
    fireEvent.click(within(dialog).getByRole("button", { name: "Assign partner vehicle" }));
    expect(await within(dialog).findByRole("alert")).toHaveTextContent("Enter a valid cost per leg");
    expect(mockFetch.mock.calls.filter(([, init]) => init?.method === "POST")).toHaveLength(0);
  });

  it("provides Arabic labels for partner assignment and costs", () => {
    expect(translate("ar", "trips.detail.assignPartner")).toBe("مركبة شريك");
    expect(translate("ar", "trips.detail.partnerCost")).toBe("التكلفة لكل رحلة");
    expect(translate("ar", "trips.detail.partnerCostSummary")).toBe("تكاليف الشركاء");
  });
});

describe("TripDetailPage trip action errors (B26)", () => {
  const refusalResponse = {
    success: false,
    error: {
      message: "Cannot complete this trip: 5 leg(s) are still open. Complete or cancel every leg first.",
    },
  };

  const tripWithOpenLegs = {
    success: true,
    data: {
      trip: {
        id: "trip-1",
        tripNumber: "TR-2026-0035",
        tripTitle: "Open leg trip",
        status: "en_route",
        legs: [
          { id: "leg-1", legNo: 1, legCode: "TR-2026-0035-S1", origin: "Jeddah Airport", destination: "Makkah Hotel", legDate: "2026-12-27", departureTime: "07:00", status: "completed", paxPlanned: 40, paxActual: 40, assignments: [] },
          { id: "leg-2", legNo: 2, legCode: "TR-2026-0035-S2", origin: "Makkah Hotel", destination: "Mina", legDate: "2026-12-27", departureTime: "09:00", status: "scheduled", paxPlanned: 40, assignments: [] },
          { id: "leg-3", legNo: 3, legCode: "TR-2026-0035-S3", origin: "Mina", destination: "Arafat", legDate: "2026-12-27", departureTime: "11:00", status: "assigned", paxPlanned: 40, assignments: [{ id: "a-1", plateNumber: "BUS-1", driverName: "Driver One" }] },
          { id: "leg-4", legNo: 4, legCode: "TR-2026-0035-S4", origin: "Arafat", destination: "Muzdalifah", legDate: "2026-12-27", departureTime: "13:00", status: "en_route", paxPlanned: 40, assignments: [] },
          { id: "leg-5", legNo: 5, legCode: "TR-2026-0035-S5", origin: "Muzdalifah", destination: "Makkah Hotel", legDate: "2026-12-28", departureTime: "06:00", status: "at_pickup", paxPlanned: 40, assignments: [] },
          { id: "leg-6", legNo: 6, legCode: "TR-2026-0035-S6", origin: "Makkah Hotel", destination: "Jeddah Airport", legDate: "2026-12-28", departureTime: "10:00", status: "picked_up", paxPlanned: 40, assignments: [] },
        ],
      },
      passengers: [],
    },
  };

  it("shows the server refusal message beside the button and lists only the open legs, without alert()", async () => {
    const alertSpy = vi.spyOn(window, "alert").mockImplementation(() => {});
    try {
      mockFetch.mockImplementation((url: any, init?: any) => {
        const u = String(url);
        if (u.includes("/trip-profitability/")) {
          return Promise.resolve({ json: () => Promise.resolve(financialsResponse) });
        }
        if (u.endsWith("/operations/trips/trip-1/complete") && init?.method === "POST") {
          return Promise.resolve({ json: () => Promise.resolve(refusalResponse) });
        }
        return Promise.resolve({ json: () => Promise.resolve(tripWithOpenLegs) });
      });

      render(<TripDetailPage />);
      fireEvent.click(await screen.findByRole("button", { name: "Complete Trip" }));

      const alert = await screen.findByRole("alert");
      expect(alert).toHaveTextContent("Cannot complete this trip: 5 leg(s) are still open. Complete or cancel every leg first.");
      expect(alert).toHaveTextContent("Open legs");

      const items = within(alert).getAllByRole("listitem");
      expect(items).toHaveLength(5);
      expect(items[0]).toHaveTextContent("TR-2026-0035-S2");
      expect(items[0]).toHaveTextContent("Makkah Hotel → Mina");
      expect(items[0]).toHaveTextContent("2026");
      expect(items[0]).toHaveTextContent("Scheduled");
      expect(items[1]).toHaveTextContent("TR-2026-0035-S3");
      expect(items[1]).toHaveTextContent("Assigned");
      expect(items[2]).toHaveTextContent("TR-2026-0035-S4");
      expect(items[2]).toHaveTextContent("En Route");
      expect(items[3]).toHaveTextContent("TR-2026-0035-S5");
      expect(items[3]).toHaveTextContent("At pickup");
      expect(items[4]).toHaveTextContent("TR-2026-0035-S6");
      expect(items[4]).toHaveTextContent("Picked up");
      expect(alert).not.toHaveTextContent("TR-2026-0035-S1");

      expect(alertSpy).not.toHaveBeenCalled();
      const completePosts = mockFetch.mock.calls.filter(
        ([url, init]) => String(url).endsWith("/operations/trips/trip-1/complete") && init?.method === "POST",
      );
      expect(completePosts).toHaveLength(1);
    } finally {
      alertSpy.mockRestore();
    }
  });

  it("links an unassigned leg to Dispatch with the leg id selected", async () => {
    const unassignedLegTrip = {
      success: true,
      data: {
        trip: {
          id: "trip-1",
          tripNumber: "TR-2026-0035",
          tripTitle: "Dispatch link trip",
          status: "scheduled",
          legs: [
            { id: "leg-2", legNo: 2, legCode: "TR-2026-0035-S2", origin: "Makkah Hotel", destination: "Mina", legDate: "2026-12-27", departureTime: "09:00", status: "scheduled", paxPlanned: 40, assignments: [] },
          ],
        },
        passengers: [],
      },
    };
    mockFetch.mockImplementation((url: any) => {
      const payload = String(url).includes("/trip-profitability/") ? financialsResponse : unassignedLegTrip;
      return Promise.resolve({ json: () => Promise.resolve(payload) });
    });

    render(<TripDetailPage />);
    fireEvent.click(await screen.findByText("Open in Dispatch"));
    expect(mockPush).toHaveBeenCalledWith("/dashboard/trips/dispatch?tripId=trip-1&legId=leg-2");
  });

  it("provides Arabic label for open legs", () => {
    expect(translate("ar", "trips.detail.openLegsTitle")).toBe("المراحل المفتوحة");
  });
});

describe("TripDetailPage D23 work orders, programme confirmation and automatic messages", () => {
  const docLeg = {
    id: "leg-1",
    legNo: 1,
    legCode: "TR-2026-0035-S1",
    origin: "Jeddah Airport",
    destination: "Makkah Hotel",
    legDate: "2026-12-20",
    departureTime: "08:00",
    arrivalTime: "10:00",
    routeType: "transfer",
    status: "scheduled",
    paxPlanned: 40,
    assignments: [],
  };

  const docTripResponse = {
    success: true,
    data: {
      trip: {
        id: "trip-1",
        tripNumber: "TR-2026-0035",
        tripTitle: "D23 documents trip",
        status: "scheduled",
        legs: [docLeg],
      },
      passengers: [],
    },
  };

  const driverSentMessage = {
    id: "msg-driver",
    tripId: "trip-1",
    tripLegId: "leg-1",
    eventKey: "time_changed:leg:leg-1:wo2:2026-12-20T06:00:00.000Z",
    eventType: "time_changed",
    recipientType: "driver",
    recipientKey: "user:driver-1",
    recipientName: "Driver One",
    channel: "in_app",
    status: "sent",
    error: null,
    language: "en",
    documentVersion: 2,
    payload: {},
    createdAt: "2026-12-29T10:00:00.000Z",
    attempts: 1,
  };

  const agentFailedMessage = {
    id: "msg-agent",
    tripId: "trip-1",
    tripLegId: "leg-1",
    eventKey: "time_changed:leg:leg-1:wo2:2026-12-20T06:00:00.000Z",
    eventType: "time_changed",
    recipientType: "agent",
    recipientKey: "customer:agent-1",
    recipientName: "ABC Travel Co",
    channel: "email",
    status: "failed",
    error: "Email delivery failed",
    language: "en",
    documentVersion: 2,
    payload: {},
    createdAt: "2026-12-29T10:01:00.000Z",
    attempts: 1,
  };

  function pdfFileResponse(filename?: string) {
    return Promise.resolve({
      ok: true,
      status: 200,
      headers: {
        get: (name: string) =>
          filename && String(name).toLowerCase() === "content-disposition"
            ? `attachment; filename="${filename}"`
            : null,
      },
      blob: () => Promise.resolve(new Blob(["%PDF-1.4"])),
    });
  }

  function jsonOk(data: any) {
    return Promise.resolve({
      ok: true,
      status: 200,
      headers: { get: () => "application/json" },
      json: () => Promise.resolve({ success: true, data }),
    });
  }

  function jsonFail(message: string, status = 500) {
    return Promise.resolve({
      ok: false,
      status,
      headers: { get: () => "application/json" },
      json: () => Promise.resolve({ success: false, error: { message } }),
    });
  }

  function installDocFetch(opts: {
    messages?: () => any;
    resend?: () => any;
    workOrderPdf?: () => any;
    programmePdf?: () => any;
  } = {}) {
    mockFetch.mockImplementation((url: any, init?: any) => {
      const u = String(url);
      if (u.includes("/trip-profitability/")) {
        return Promise.resolve({ json: () => Promise.resolve(financialsResponse) });
      }
      if (u.endsWith("/leg-documents/legs/leg-1/work-order/pdf")) {
        return opts.workOrderPdf ? opts.workOrderPdf() : pdfFileResponse();
      }
      if (u.endsWith("/leg-documents/trips/trip-1/programme-confirmation/pdf")) {
        return opts.programmePdf ? opts.programmePdf() : pdfFileResponse();
      }
      if (u.endsWith("/leg-documents/legs/leg-1/messages")) {
        return opts.messages ? opts.messages() : jsonOk([]);
      }
      if (/\/leg-documents\/messages\/[^/]+\/resend$/.test(u) && init?.method === "POST") {
        return opts.resend ? opts.resend() : jsonOk({});
      }
      return Promise.resolve({ json: () => Promise.resolve(docTripResponse) });
    });
  }

  let clickSpy: any;
  let clickedDownload = "";

  beforeEach(() => {
    clickedDownload = "";
    (URL as any).createObjectURL = vi.fn(() => "blob:doc");
    (URL as any).revokeObjectURL = vi.fn();
    clickSpy = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (this: HTMLAnchorElement) {
      clickedDownload = this.download;
    });
  });

  afterEach(() => {
    clickSpy.mockRestore();
  });

  it("downloads the leg work order PDF with the fallback filename", async () => {
    installDocFetch();
    render(<TripDetailPage />);

    fireEvent.click(await screen.findByRole("button", { name: "Work order PDF" }));

    await waitFor(() =>
      expect(
        mockFetch.mock.calls.some(([url]) => String(url).endsWith("/leg-documents/legs/leg-1/work-order/pdf")),
      ).toBe(true),
    );
    await waitFor(() => expect(clickSpy).toHaveBeenCalled());
    expect(clickedDownload).toBe("work-order-TR-2026-0035-S1.pdf");
    expect((URL as any).createObjectURL).toHaveBeenCalled();
    expect((URL as any).revokeObjectURL).toHaveBeenCalled();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("downloads the programme confirmation PDF from the trip header", async () => {
    installDocFetch();
    render(<TripDetailPage />);

    fireEvent.click(await screen.findByRole("button", { name: "Programme confirmation PDF" }));

    await waitFor(() =>
      expect(
        mockFetch.mock.calls.some(([url]) =>
          String(url).endsWith("/leg-documents/trips/trip-1/programme-confirmation/pdf"),
        ),
      ).toBe(true),
    );
    await waitFor(() => expect(clickSpy).toHaveBeenCalled());
    expect(clickedDownload).toBe("programme-confirmation-TR-2026-0035.pdf");
    expect((URL as any).createObjectURL).toHaveBeenCalled();
  });

  it("shows an inline error when a PDF download fails", async () => {
    installDocFetch({
      workOrderPdf: () => Promise.resolve({ ok: false, status: 500, headers: { get: () => null } }),
    });
    render(<TripDetailPage />);

    fireEvent.click(await screen.findByRole("button", { name: "Work order PDF" }));

    expect(await screen.findByRole("alert")).toHaveTextContent("Could not download the PDF.");
    expect(clickSpy).not.toHaveBeenCalled();
  });

  it("toggles the message log, fetches messages and renders recipient, status and version", async () => {
    installDocFetch({ messages: () => jsonOk([driverSentMessage, agentFailedMessage]) });
    render(<TripDetailPage />);

    fireEvent.click(await screen.findByRole("button", { name: "Messages" }));

    await waitFor(() =>
      expect(
        mockFetch.mock.calls.some(([url]) => String(url).endsWith("/leg-documents/legs/leg-1/messages")),
      ).toBe(true),
    );

    const panel = await screen.findByTestId("leg-messages-leg-1");
    expect(within(panel).getByText("Automatic messages")).toBeInTheDocument();
    expect(within(panel).getAllByText("Time changed")).toHaveLength(2);
    expect(within(panel).getByText("Driver")).toBeInTheDocument();
    expect(within(panel).getByText("Driver One")).toBeInTheDocument();
    expect(within(panel).getByText("Agent")).toBeInTheDocument();
    expect(within(panel).getByText("ABC Travel Co")).toBeInTheDocument();
    expect(within(panel).getByText("In-app")).toBeInTheDocument();
    expect(within(panel).getByText("Email")).toBeInTheDocument();
    expect(within(panel).getAllByText("Version 2")).toHaveLength(2);
    expect(within(panel).getByText("Sent")).toBeInTheDocument();
    expect(within(panel).getByText("Failed")).toBeInTheDocument();
    expect(within(panel).getByText("Email delivery failed")).toBeInTheDocument();
    expect(within(panel).getByRole("button", { name: "Resend" })).toBeInTheDocument();

    // The toggle closes the panel again.
    fireEvent.click(screen.getByRole("button", { name: "Hide messages" }));
    expect(screen.queryByTestId("leg-messages-leg-1")).not.toBeInTheDocument();
  });

  it("shows the empty state when no messages have been sent", async () => {
    installDocFetch({ messages: () => jsonOk([]) });
    render(<TripDetailPage />);

    fireEvent.click(await screen.findByRole("button", { name: "Messages" }));

    const panel = await screen.findByTestId("leg-messages-leg-1");
    expect(await within(panel).findByText("No messages have been sent for this leg yet.")).toBeInTheDocument();
  });

  it("shows an inline error when the message log fails to load", async () => {
    installDocFetch({ messages: () => jsonFail("boom") });
    render(<TripDetailPage />);

    fireEvent.click(await screen.findByRole("button", { name: "Messages" }));

    const panel = await screen.findByTestId("leg-messages-leg-1");
    expect(await within(panel).findByRole("alert")).toHaveTextContent("Could not load the message log.");
  });

  it("resends a failed message, posts to the resend endpoint and refreshes the log", async () => {
    let messagesCalls = 0;
    const resentMessage = {
      ...agentFailedMessage,
      status: "sent",
      error: null,
      attempts: 2,
      payload: { attempts: [{ at: "2026-12-29T10:05:00.000Z", by: "manager-1", status: "sent" }] },
    };
    installDocFetch({
      messages: () => {
        messagesCalls += 1;
        return jsonOk(messagesCalls === 1 ? [agentFailedMessage] : [resentMessage]);
      },
      resend: () => jsonOk(resentMessage),
    });
    render(<TripDetailPage />);

    fireEvent.click(await screen.findByRole("button", { name: "Messages" }));
    const panel = await screen.findByTestId("leg-messages-leg-1");
    const resendButton = await within(panel).findByRole("button", { name: "Resend" });
    expect(within(panel).getByText("Failed")).toBeInTheDocument();

    fireEvent.click(resendButton);

    await waitFor(() => {
      const post = mockFetch.mock.calls.find(
        ([url, init]) =>
          String(url).endsWith("/leg-documents/messages/msg-agent/resend") && init?.method === "POST",
      );
      expect(post).toBeTruthy();
      expect(JSON.parse(post![1].body)).toEqual({});
    });

    await waitFor(() => expect(messagesCalls).toBe(2));
    await waitFor(() =>
      expect(within(panel).queryByRole("button", { name: "Resend" })).not.toBeInTheDocument(),
    );
    expect(within(panel).getByText("Sent again")).toBeInTheDocument();
    expect(within(panel).getByText("2 attempts")).toBeInTheDocument();
    expect(within(panel).queryByText("Email delivery failed")).not.toBeInTheDocument();
  });

  it("keeps the failed row and shows an inline error when resend fails", async () => {
    installDocFetch({
      messages: () => jsonOk([agentFailedMessage]),
      resend: () => jsonFail("Mail server down"),
    });
    render(<TripDetailPage />);

    fireEvent.click(await screen.findByRole("button", { name: "Messages" }));
    const panel = await screen.findByTestId("leg-messages-leg-1");
    fireEvent.click(await within(panel).findByRole("button", { name: "Resend" }));

    expect(await within(panel).findByText("Could not resend the message.")).toBeInTheDocument();
    expect(within(panel).getByText("Failed")).toBeInTheDocument();
    expect(within(panel).getByRole("button", { name: "Resend" })).toBeInTheDocument();
  });

  it("provides Arabic labels for D23 document actions and the message log", () => {
    expect(translate("ar", "legDocuments.workOrderPdf")).toBe("ملف أمر العمل PDF");
    expect(translate("ar", "legDocuments.programmeConfirmationPdf")).toBe("ملف تأكيد البرنامج PDF");
    expect(translate("ar", "legDocuments.messagesButton")).toBe("الرسائل");
    expect(translate("ar", "legDocuments.messagesTitle")).toBe("الرسائل التلقائية");
    expect(translate("ar", "legDocuments.statusFailed")).toBe("فشلت");
    expect(translate("ar", "legDocuments.eventTimeChanged")).toBe("تغيير الوقت");
  });
});
