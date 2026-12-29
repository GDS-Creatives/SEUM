import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, waitFor, within, fireEvent } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import NewBookingPage from "../../app/dashboard/bookings/new/page";
import BookingDetailPage from "../../app/dashboard/bookings/[id]/page";
import BookingsPage from "../../app/dashboard/bookings/page";

const mockPush = vi.fn();
const mockFetch = vi.fn();
global.fetch = mockFetch as any;

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: mockPush, replace: vi.fn() }) }));
vi.mock("next/link", () => ({
  default: ({ children, href, ...props }: any) => <a href={href} {...props}>{children}</a>,
}));

beforeEach(() => {
  vi.clearAllMocks();
  mockFetch.mockReset();
  localStorage.setItem("seum_access_token", "test-token");
});

afterEach(() => localStorage.clear());

function jsonRes(payload: any, status = 200) {
  return { ok: status < 400, status, json: async () => payload };
}

const CUSTOMER = {
  id: "c1", name: "Ahmed Al-Otaibi", phone: "0551234567", email: null,
  idNumber: null, isCompany: false, companyName: null,
};

const FLIGHT = {
  flightNo: "SV123", airline: "Saudia", from: "JED", to: "MED",
  date: "2026-12-20", time: "09:30", flightType: "arrival",
};
const HOTEL = { city: "Makkah", hotel: "Hilton", from: "2026-12-20", to: "2026-12-24" };

const PROGRAMME_BOOKING = {
  id: "pb1", tenantId: "t1", customerId: "c1", tripId: null as string | null,
  bookingReference: "BK-2026-0100", numberOfPassengers: 40, seatNumbers: [],
  totalAmount: 12000, paidAmount: 2000, balance: 10000, status: "draft",
  bookingDate: "2026-12-27", paymentStatus: "partial", notes: "VIP group",
  cancelReason: null, cancelledAt: null, refundedAt: null,
  createdAt: "2026-12-27", updatedAt: "2026-12-27",
  invoiceReference: null, quotationAmount: null, submittedAt: null, approvedAt: null,
  approvedBy: null, rejectedAt: null, rejectedBy: null, rejectionReason: null,
  channel: "internal", pickupLocation: null, destinationLocation: null,
  requestedDate: null, requestedTime: null, tripTypeRequested: null,
  bookingType: "programme", groupName: "Al Noor Group", groupNo: "G-12",
  nusukGroupNo: "NUS-9", supervisorName: "Supervisor Ali", supervisorPhone: "0500000000",
  flights: [FLIGHT], hotels: [HOTEL],
  programmeJson: { noOfPax: 40, vehicleType: "Bus", vehicleCount: 2 },
  shortageOverrideReason: null, shortageOverrideBy: null, shortageOverrideAt: null,
  language: "en", legsTotal: 0, legsAssigned: 0, arrivalDate: null, departureDate: null,
  tripNumber: null, tripStatus: null,
  customer: {
    id: "c1", name: "Al Noor Travels", phone: "0550000000", email: null,
    isCompany: true, companyName: "Al Noor Travels",
  },
  trip: {
    id: null, scheduledDate: null, scheduledStartTime: null, scheduledEndTime: null,
    status: null, tripType: null, busPlate: null, busMake: null, busModel: null,
    route: { name: null, origin: null, destination: null },
  },
};

const AVAILABILITY = {
  ok: false,
  legs: [
    {
      index: 0, legDate: "2026-12-20", departureTime: "08:00", arrivalTime: "10:00",
      routeType: "arrival", vehicleType: "Bus", paxPlanned: 40, requiredVehicles: 3,
      vehiclesAvailable: 1, driversAvailable: 2, vehiclesShort: 2, driversShort: 1,
      status: "not_available",
      reason: "Only 1 of 3 vehicles and 2 of 3 drivers are free on 20 Dec 08:00",
      alternatives: [
        { type: "time", label: "Depart at 10:00", legDate: "2026-12-20", departureTime: "10:00", available: 3 },
        { type: "partner", label: "Use a partner vehicle (2 available)", available: 2 },
      ],
    },
    {
      index: 1, legDate: "2026-12-24", departureTime: "15:00", arrivalTime: "17:00",
      routeType: "departure", vehicleType: "Bus", paxPlanned: 40, requiredVehicles: 3,
      vehiclesAvailable: 3, driversAvailable: 3, vehiclesShort: 0, driversShort: 0,
      status: "available", reason: null, alternatives: [],
    },
  ],
};

describe("NewBookingPage programme mode (D11)", () => {
  async function fillProgrammeForm() {
    await userEvent.click(screen.getByRole("button", { name: "Programme booking" }));
    await userEvent.type(screen.getByPlaceholderText("Search customers by name, phone or ID..."), "Ahmed");
    await waitFor(() => expect(screen.getByText("Ahmed Al-Otaibi")).toBeTruthy());
    await userEvent.click(screen.getByText("Ahmed Al-Otaibi"));
    fireEvent.change(screen.getByLabelText("Group name *"), { target: { value: "Al Noor Group" } });
    fireEvent.change(screen.getByLabelText("Group number"), { target: { value: "G-12" } });
    fireEvent.change(screen.getByLabelText("Nusuk group number"), { target: { value: "NUS-9" } });
    fireEvent.change(screen.getByLabelText("Flight no. 1"), { target: { value: "SV123" } });
    fireEvent.change(screen.getByLabelText("From 1"), { target: { value: "JED" } });
    fireEvent.change(screen.getByLabelText("To 1"), { target: { value: "MED" } });
    fireEvent.change(screen.getByLabelText("Date 1"), { target: { value: "2026-12-20" } });
    fireEvent.change(screen.getByLabelText("Time 1"), { target: { value: "09:30" } });
    fireEvent.change(screen.getByLabelText("City 1"), { target: { value: "Makkah" } });
    fireEvent.change(screen.getByLabelText("Hotel 1"), { target: { value: "Hilton" } });
    fireEvent.change(screen.getByLabelText("Check-in 1"), { target: { value: "2026-12-20" } });
    fireEvent.change(screen.getByLabelText("Check-out 1"), { target: { value: "2026-12-24" } });
    fireEvent.change(screen.getByLabelText("No. of pax *"), { target: { value: "40" } });
    const amountInputs = screen.getAllByPlaceholderText("0.00");
    fireEvent.change(amountInputs[0], { target: { value: "12000" } });
  }

  const DUPLICATE = {
    bookingId: "bk-old",
    bookingReference: "BK-2026-0005",
    status: "draft",
    groupName: "Al Noor Group",
    groupNo: "G-12",
    nusukGroupNo: "NUS-9",
    arrivalFlight: "SV123",
    arrivalDate: "2026-12-20",
    tripId: null,
    tripNumber: null,
    reasons: ["Same group number", "Same arrival flight on same date"],
  };

  function mockProgrammeApi(
    duplicates: any[],
    opts: { duplicateCheckFails?: boolean } = {},
  ) {
    let postCount = 0;
    mockFetch.mockImplementation((url: string, init?: any) => {
      const u = String(url);
      const method = init?.method || "GET";
      if (u.includes("/operations/trips")) {
        return Promise.resolve(jsonRes({ success: true, data: [], meta: { page: 1, pageSize: 100, total: 0, totalPages: 1 } }));
      }
      if (u.includes("/bookings/customers")) return Promise.resolve(jsonRes({ success: true, data: [CUSTOMER] }));
      if (u.includes("/bookings/duplicate-check")) {
        if (opts.duplicateCheckFails) return Promise.reject(new Error("network down"));
        return Promise.resolve(jsonRes({ success: true, data: { duplicates } }));
      }
      if (u.endsWith("/bookings") && method === "POST") {
        postCount += 1;
        return Promise.resolve(jsonRes({ success: true, data: { id: "pb1", bookingReference: "BK-2026-0100" } }, 201));
      }
      return Promise.resolve(jsonRes({ success: true, data: null }));
    });
    return { getPostCount: () => postCount };
  }

  it("shows a duplicate warning with the existing reference and reasons instead of saving (B35)", async () => {
    const api = mockProgrammeApi([DUPLICATE]);
    render(<NewBookingPage />);
    await fillProgrammeForm();

    await userEvent.click(screen.getByText("Create Booking"));

    expect(await screen.findByText("Possible duplicate booking")).toBeTruthy();
    expect(screen.getByText("BK-2026-0005")).toBeTruthy();
    expect(screen.getByText(/Same group number/)).toBeTruthy();
    expect(screen.getByText(/Same arrival flight on same date/)).toBeTruthy();
    expect(api.getPostCount()).toBe(0);
    expect(mockPush).not.toHaveBeenCalled();

    const dupCall = mockFetch.mock.calls.find((c: any[]) => String(c[0]).includes("/bookings/duplicate-check"));
    expect(dupCall).toBeTruthy();
    const dupUrl = String(dupCall![0]);
    expect(dupUrl).toContain("customerId=c1");
    expect(dupUrl).toContain("groupNo=G-12");
    expect(dupUrl).toContain("nusukGroupNo=NUS-9");
    expect(dupUrl).toContain("arrivalFlight=SV123");
    expect(dupUrl).toContain("arrivalDate=2026-12-20");

    // Cancel dismisses the warning without saving.
    await userEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(screen.queryByText("Possible duplicate booking")).toBeNull();
    expect(api.getPostCount()).toBe(0);
  }, 30000);

  it("links Open existing to the matching booking detail page (B35)", async () => {
    mockProgrammeApi([DUPLICATE]);
    render(<NewBookingPage />);
    await fillProgrammeForm();
    await userEvent.click(screen.getByText("Create Booking"));

    const link = await screen.findByRole("link", { name: "Open existing" });
    expect(link).toHaveAttribute("href", "/dashboard/bookings/bk-old");
  }, 30000);

  it("Create anyway bypasses the warning and saves the booking (B35)", async () => {
    const api = mockProgrammeApi([DUPLICATE]);
    render(<NewBookingPage />);
    await fillProgrammeForm();
    await userEvent.click(screen.getByText("Create Booking"));
    await screen.findByText("Possible duplicate booking");

    await userEvent.click(screen.getByRole("button", { name: "Create anyway" }));

    await waitFor(() => expect(mockPush).toHaveBeenCalledWith("/dashboard/bookings/pb1"));
    expect(api.getPostCount()).toBe(1);
    const duplicateCalls = mockFetch.mock.calls.filter((c: any[]) => String(c[0]).includes("/bookings/duplicate-check"));
    expect(duplicateCalls).toHaveLength(1);
    const postCall = mockFetch.mock.calls.find(
      (c: any[]) => String(c[0]).endsWith("/bookings") && c[1]?.method === "POST",
    );
    expect(postCall).toBeTruthy();
    const body = JSON.parse((postCall as any[])[1].body);
    expect(body.booking_type).toBe("programme");
    expect(body.group_no).toBe("G-12");
  }, 30000);

  it("posts directly when duplicate-check returns no matches (B35)", async () => {
    const api = mockProgrammeApi([]);
    render(<NewBookingPage />);
    await fillProgrammeForm();
    await userEvent.click(screen.getByText("Create Booking"));

    await waitFor(() => expect(mockPush).toHaveBeenCalledWith("/dashboard/bookings/pb1"));
    expect(api.getPostCount()).toBe(1);
    expect(screen.queryByText("Possible duplicate booking")).toBeNull();
    expect(mockFetch.mock.calls.some((c: any[]) => String(c[0]).includes("/bookings/duplicate-check"))).toBe(true);
  }, 30000);

  it("does not block saving when the duplicate-check request fails (B35)", async () => {
    const api = mockProgrammeApi([], { duplicateCheckFails: true });
    render(<NewBookingPage />);
    await fillProgrammeForm();
    await userEvent.click(screen.getByText("Create Booking"));

    await waitFor(() => expect(mockPush).toHaveBeenCalledWith("/dashboard/bookings/pb1"));
    expect(api.getPostCount()).toBe(1);
    expect(screen.queryByText("Possible duplicate booking")).toBeNull();
  }, 30000);

  it("posts a booking_type=programme booking with group, flights, hotels and vehicles", async () => {
    mockFetch.mockImplementation((url: string, init?: any) => {
      const u = String(url);
      if (u.includes("/operations/trips")) {
        return Promise.resolve(jsonRes({ success: true, data: [], meta: { page: 1, pageSize: 100, total: 0, totalPages: 1 } }));
      }
      if (u.includes("/bookings/customers")) return Promise.resolve(jsonRes({ success: true, data: [CUSTOMER] }));
      if (u.endsWith("/bookings") && init?.method === "POST") {
        return Promise.resolve(jsonRes({ success: true, data: { id: "pb1", bookingReference: "BK-2026-0100" } }, 201));
      }
      return Promise.resolve(jsonRes({ success: true, data: null }));
    });

    render(<NewBookingPage />);

    await userEvent.click(screen.getByRole("button", { name: "Programme booking" }));
    expect(screen.getByText("One booking for the whole programme — group, flights, hotels and vehicles.")).toBeTruthy();
    // Seat map, trip selector and passenger table are hidden for programme mode.
    expect(screen.queryByText("2. Trip & Seats")).toBeNull();
    expect(screen.queryByText("3. Passengers")).toBeNull();

    await userEvent.type(screen.getByPlaceholderText("Search customers by name, phone or ID..."), "Ahmed");
    await waitFor(() => expect(screen.getByText("Ahmed Al-Otaibi")).toBeTruthy());
    await userEvent.click(screen.getByText("Ahmed Al-Otaibi"));

    await userEvent.type(screen.getByLabelText("Group name *"), "Al Noor Group");
    await userEvent.type(screen.getByLabelText("Group number"), "G-12");
    await userEvent.type(screen.getByLabelText("Nusuk group number"), "NUS-9");
    await userEvent.type(screen.getByLabelText("Supervisor name"), "Supervisor Ali");
    await userEvent.type(screen.getByLabelText("Supervisor phone"), "0500000000");

    await userEvent.type(screen.getByLabelText("Flight no. 1"), "SV123");
    await userEvent.type(screen.getByLabelText("Airline 1"), "Saudia");
    await userEvent.type(screen.getByLabelText("From 1"), "JED");
    await userEvent.type(screen.getByLabelText("To 1"), "MED");
    fireEvent.change(screen.getByLabelText("Date 1"), { target: { value: "2026-12-20" } });
    fireEvent.change(screen.getByLabelText("Time 1"), { target: { value: "09:30" } });

    await userEvent.type(screen.getByLabelText("City 1"), "Makkah");
    await userEvent.type(screen.getByLabelText("Hotel 1"), "Hilton");
    fireEvent.change(screen.getByLabelText("Check-in 1"), { target: { value: "2026-12-20" } });
    fireEvent.change(screen.getByLabelText("Check-out 1"), { target: { value: "2026-12-24" } });

    await userEvent.selectOptions(screen.getByLabelText("Vehicle type"), "Coaster");
    fireEvent.change(screen.getByLabelText("Vehicles"), { target: { value: "2" } });
    fireEvent.change(screen.getByLabelText("No. of pax *"), { target: { value: "40" } });

    const amountInputs = screen.getAllByPlaceholderText("0.00");
    fireEvent.change(amountInputs[0], { target: { value: "12000" } });
    fireEvent.change(amountInputs[1], { target: { value: "2000" } });

    await userEvent.click(screen.getByText("Create Booking"));

    await waitFor(() => expect(mockPush).toHaveBeenCalledWith("/dashboard/bookings/pb1"));

    const postCall = mockFetch.mock.calls.find(
      (c: any[]) => String(c[0]).endsWith("/bookings") && c[1]?.method === "POST",
    );
    expect(postCall).toBeTruthy();
    const body = JSON.parse((postCall as any[])[1].body);
    expect(body.booking_type).toBe("programme");
    expect(body.customer_id).toBe("c1");
    expect(body.group_name).toBe("Al Noor Group");
    expect(body.group_no).toBe("G-12");
    expect(body.nusuk_group_no).toBe("NUS-9");
    expect(body.supervisor_name).toBe("Supervisor Ali");
    expect(body.supervisor_phone).toBe("0500000000");
    expect(body.flights).toHaveLength(1);
    expect(body.flights[0]).toMatchObject({
      flightNo: "SV123", airline: "Saudia", from: "JED", to: "MED",
      date: "2026-12-20", time: "09:30", flightType: "arrival",
    });
    expect(body.hotels).toHaveLength(1);
    expect(body.hotels[0]).toMatchObject({
      city: "Makkah", hotel: "Hilton", from: "2026-12-20", to: "2026-12-24",
    });
    expect(body.programme_json).toEqual({ noOfPax: 40, vehicleType: "Coaster", vehicleCount: 2 });
    expect(body.total_amount).toBe(12000);
    expect(body.paid_amount).toBe(2000);
    expect(body.seat_numbers).toBeUndefined();
    expect(body.trip_id).toBeUndefined();
  }, 30000);

  it("validates programme fields before submitting", async () => {
    mockFetch.mockResolvedValue(jsonRes({ success: true, data: [], meta: { page: 1, pageSize: 100, total: 0, totalPages: 1 } }));
    render(<NewBookingPage />);
    await userEvent.click(screen.getByRole("button", { name: "Programme booking" }));
    await userEvent.click(screen.getByText("Create Booking"));
    expect(screen.getByText("Select a customer first")).toBeTruthy();
  });
});

function mockDetailApi(opts: {
  booking?: any;
  availability?: any;
  holds?: any[];
  confirmHandler?: (body: any, call: number) => any;
  createHoldHandler?: (body: any) => any;
  extendHandler?: (id: string) => any;
  releaseHandler?: (id: string) => any;
} = {}) {
  let confirmCalls = 0;
  mockFetch.mockImplementation((url: string, init?: any) => {
    const u = String(url);
    const method = init?.method || "GET";
    if (u.includes("/bookings/pb1/availability")) {
      return Promise.resolve(jsonRes({ success: true, data: opts.availability || AVAILABILITY }));
    }
    if (u.includes("/bookings/pb1/history")) return Promise.resolve(jsonRes({ success: true, data: [] }));
    if (u.includes("/bookings/pb1/communications")) return Promise.resolve(jsonRes({ success: true, data: [] }));
    if (u.includes("/bookings/pb1/confirm-programme") && method === "POST") {
      const body = JSON.parse(init?.body || "{}");
      const response = opts.confirmHandler ? opts.confirmHandler(body, confirmCalls) : null;
      confirmCalls += 1;
      return Promise.resolve(response || jsonRes({ success: true, data: opts.booking || PROGRAMME_BOOKING }));
    }
    if (u.includes("/vehicle-holds/") && u.endsWith("/extend") && method === "POST") {
      const id = u.split("/vehicle-holds/")[1].split("/extend")[0];
      return Promise.resolve(jsonRes({ success: true, data: opts.extendHandler ? opts.extendHandler(id) : opts.holds?.[0] }));
    }
    if (u.includes("/vehicle-holds/") && u.endsWith("/release") && method === "POST") {
      const id = u.split("/vehicle-holds/")[1].split("/release")[0];
      return Promise.resolve(jsonRes({ success: true, data: opts.releaseHandler ? opts.releaseHandler(id) : opts.holds?.[0] }));
    }
    if (u.includes("/vehicle-holds") && method === "POST") {
      const body = JSON.parse(init?.body || "{}");
      return Promise.resolve(jsonRes({ success: true, data: opts.createHoldHandler ? opts.createHoldHandler(body) : [] }, 201));
    }
    if (u.includes("/vehicle-holds") && method === "GET") {
      return Promise.resolve(jsonRes({ success: true, data: opts.holds || [] }));
    }
    if (u.endsWith("/bookings/pb1") && method === "GET") {
      return Promise.resolve(jsonRes({ success: true, data: opts.booking || PROGRAMME_BOOKING }));
    }
    return Promise.resolve(jsonRes({ success: true, data: null }));
  });
}

describe("BookingDetailPage programme availability & confirm (D11/D12)", () => {
  it("renders per-leg availability results, alternatives and the shortage override confirm flow", async () => {
    const confirmedBooking = {
      ...PROGRAMME_BOOKING,
      status: "confirmed",
      tripId: "trip-new",
      tripNumber: "TR-2026-0101",
      legsTotal: 2,
      legsAssigned: 0,
      arrivalDate: "2026-12-20",
      departureDate: "2026-12-24",
      shortageOverrideReason: "Client approved partner buses",
      trip: { ...PROGRAMME_BOOKING.trip, id: "trip-new", scheduledDate: "2026-12-20", status: "scheduled" },
    };
    mockDetailApi({
      confirmHandler: (body) => {
        if (!body.shortageOverrideReason) {
          return jsonRes({
            success: false,
            error: {
              code: "CONFLICT",
              message: "Vehicle or driver shortage for this programme",
              details: [{
                field: "legs[0]",
                message: "Leg 1 (2026-12-20): Only 1 of 3 vehicles and 2 of 3 drivers are free on 20 Dec 08:00",
              }],
            },
          }, 409);
        }
        return jsonRes({ success: true, data: confirmedBooking });
      },
    });

    render(<BookingDetailPage params={{ id: "pb1" }} />);

    // Programme section renders group, supervisor, flights and hotels.
    expect(await screen.findByText("Al Noor Group")).toBeInTheDocument();
    expect(screen.getAllByText("G-12").length).toBeGreaterThan(0);
    expect(screen.getAllByText("NUS-9").length).toBeGreaterThan(0);
    expect(screen.getAllByText("Supervisor Ali").length).toBeGreaterThan(0);
    expect(screen.getAllByText("SV123").length).toBeGreaterThan(0);
    expect(screen.getAllByText("Hilton").length).toBeGreaterThan(0);

    // Check availability.
    await userEvent.click(screen.getByRole("button", { name: /Check availability/ }));
    const leg0 = await screen.findByTestId("availability-leg-0");
    expect(within(leg0).getByText("Not available")).toBeInTheDocument();
    expect(within(leg0).getByText(/Only 1 of 3 vehicles and 2 of 3 drivers are free on 20 Dec 08:00/)).toBeInTheDocument();
    expect(within(leg0).getByText("Vehicles: 1/3 (Short: 2)")).toBeInTheDocument();
    expect(within(leg0).getByText("Drivers: 2/3 (Short: 1)")).toBeInTheDocument();
    expect(within(leg0).getByText("Depart at 10:00")).toBeInTheDocument();
    expect(within(leg0).getByText("Use a partner vehicle (2 available)")).toBeInTheDocument();
    const leg1 = screen.getByTestId("availability-leg-1");
    expect(within(leg1).getByText("Available")).toBeInTheDocument();

    // First confirm: 409 shortage -> override panel.
    await userEvent.click(screen.getByRole("button", { name: "Confirm booking" }));
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("Leg 1 (2026-12-20): Only 1 of 3 vehicles and 2 of 3 drivers are free on 20 Dec 08:00");
    expect(within(alert).getByLabelText("Override reason *")).toBeInTheDocument();

    const confirmCalls = () => mockFetch.mock.calls.filter(
      (c: any[]) => String(c[0]).includes("/bookings/pb1/confirm-programme") && c[1]?.method === "POST",
    );
    expect(confirmCalls()).toHaveLength(1);
    expect(JSON.parse(confirmCalls()[0][1].body)).toEqual({});

    await userEvent.type(within(alert).getByLabelText("Override reason *"), "Client approved partner buses");
    await userEvent.click(within(alert).getByRole("button", { name: "Confirm with override" }));

    await waitFor(() => expect(confirmCalls()).toHaveLength(2));
    expect(JSON.parse(confirmCalls()[1][1].body)).toEqual({ shortageOverrideReason: "Client approved partner buses" });
    expect(await screen.findByText("Programme booking confirmed — trip created.")).toBeInTheDocument();
    const openTrip = screen.getByRole("link", { name: /Open Trip/ });
    expect(openTrip).toHaveAttribute("href", "/dashboard/trips/trip-new");
    expect(screen.getByText("confirmed")).toBeInTheDocument();
  }, 30000);
});

describe("BookingDetailPage vehicle holds (D13)", () => {
  it("shows a ticking countdown and extends/releases an active hold", async () => {
    const expiresAt = new Date(Date.now() + 3600000 + 5000).toISOString();
    const hold = {
      id: "h1", tenantId: "t1", bookingId: "pb1", tripId: null,
      legLabel: "Leg 1 · arrival", legDate: "2026-12-20",
      departureTime: "08:00", arrivalTime: "10:00",
      vehicleType: "Bus", vehicleCount: 3, busIds: [],
      expiresAt, status: "active", createdBy: "u1",
      createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(), remainingSeconds: 3605,
    };
    mockDetailApi({
      holds: [hold],
      extendHandler: () => ({
        ...hold,
        expiresAt: new Date(Date.now() + 3 * 3600000 + 5000).toISOString(),
        remainingSeconds: 10805,
      }),
      releaseHandler: () => ({ ...hold, status: "released", remainingSeconds: 0 }),
    });

    render(<BookingDetailPage params={{ id: "pb1" }} />);

    const holdEl = await screen.findByTestId("hold-h1");
    const countdown = within(holdEl).getByText(/Expires in/);
    const initialText = countdown.textContent || "";
    const parseSeconds = (text: string) => {
      const match = text.match(/(\d+):(\d{2}):(\d{2})|(\d{2}):(\d{2})/);
      if (!match) return 0;
      if (match[1] != null) return Number(match[1]) * 3600 + Number(match[2]) * 60 + Number(match[3]);
      return Number(match[4]) * 60 + Number(match[5]);
    };
    const initialSeconds = parseSeconds(initialText);
    expect(initialSeconds).toBeGreaterThan(3590);
    expect(initialSeconds).toBeLessThanOrEqual(3605);

    // Countdown ticks down every second.
    await waitFor(() => {
      const nowText = within(holdEl).getByText(/Expires in/).textContent || "";
      expect(parseSeconds(nowText)).toBeLessThan(initialSeconds);
    }, { timeout: 3000 });

    // Extend (+ default minutes).
    await userEvent.click(within(holdEl).getByRole("button", { name: "Extend" }));
    await waitFor(() => {
      const extendCalls = mockFetch.mock.calls.filter(
        (c: any[]) => String(c[0]).endsWith("/vehicle-holds/h1/extend") && c[1]?.method === "POST",
      );
      expect(extendCalls).toHaveLength(1);
    });
    await waitFor(() => {
      const extendedText = within(holdEl).getByText(/Expires in/).textContent || "";
      expect(parseSeconds(extendedText)).toBeGreaterThan(initialSeconds + 3000);
    });

    // Release.
    await userEvent.click(within(holdEl).getByRole("button", { name: "Release" }));
    await waitFor(() => {
      const releaseCalls = mockFetch.mock.calls.filter(
        (c: any[]) => String(c[0]).endsWith("/vehicle-holds/h1/release") && c[1]?.method === "POST",
      );
      expect(releaseCalls).toHaveLength(1);
    });
    await waitFor(() => {
      expect(within(holdEl).queryByRole("button", { name: "Extend" })).toBeNull();
      expect(within(holdEl).getByText("released")).toBeInTheDocument();
    });
  }, 20000);

  it("holds the vehicles for every availability leg", async () => {
    mockDetailApi({
      createHoldHandler: (body: any) => body.legs.map((leg: any, i: number) => ({
        id: `new-hold-${i}`, tenantId: "t1", bookingId: "pb1", tripId: null,
        legLabel: leg.leg_label, legDate: leg.leg_date,
        departureTime: leg.departure_time, arrivalTime: leg.arrival_time,
        vehicleType: leg.vehicle_type, vehicleCount: leg.vehicle_count, busIds: [],
        expiresAt: new Date(Date.now() + 7200000).toISOString(),
        status: "active", createdBy: "u1",
        createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(),
        remainingSeconds: 7200,
      })),
    });

    render(<BookingDetailPage params={{ id: "pb1" }} />);
    await screen.findByText("Al Noor Group");

    await userEvent.click(screen.getByRole("button", { name: /Check availability/ }));
    await screen.findByTestId("availability-leg-0");

    await userEvent.click(screen.getByRole("button", { name: /Hold vehicles/ }));

    await waitFor(() => {
      const post = mockFetch.mock.calls.find(
        (c: any[]) => String(c[0]).endsWith("/vehicle-holds") && c[1]?.method === "POST",
      );
      expect(post).toBeTruthy();
      const body = JSON.parse(post![1].body);
      expect(body.booking_id).toBe("pb1");
      expect(body.legs).toHaveLength(2);
      expect(body.legs[0]).toMatchObject({
        leg_date: "2026-12-20",
        departure_time: "08:00",
        arrival_time: "10:00",
        vehicle_type: "Bus",
        vehicle_count: 3,
      });
      expect(body.legs[1]).toMatchObject({
        leg_date: "2026-12-24",
        vehicle_count: 3,
      });
    });
    expect(await screen.findByTestId("hold-new-hold-0")).toBeInTheDocument();
    expect(screen.getByText("Vehicles held.")).toBeInTheDocument();
  }, 20000);
});

describe("Bookings list programme summary (D11)", () => {
  it("shows type, legs assigned/total and arrival/departure dates for programme bookings", async () => {
    const row = {
      ...PROGRAMME_BOOKING,
      status: "confirmed",
      tripId: "trip-1",
      legsTotal: 5,
      legsAssigned: 2,
      arrivalDate: "2026-12-20",
      departureDate: "2026-12-24",
      tripNumber: "TR-2026-0101",
      tripStatus: "scheduled",
      trip: {
        ...PROGRAMME_BOOKING.trip,
        id: "trip-1",
        scheduledDate: "2026-12-20",
        scheduledStartTime: "08:00:00",
        status: "scheduled",
        route: { name: null, origin: "JED", destination: "Makkah" },
      },
    };
    mockFetch.mockResolvedValueOnce(jsonRes({
      success: true,
      data: [row],
      meta: { page: 1, pageSize: 25, total: 1, totalPages: 1 },
    }));

    render(<BookingsPage />);
    await waitFor(() => expect(screen.getByText("BK-2026-0100")).toBeInTheDocument());
    expect(screen.getAllByText(/Programme/).length).toBeGreaterThan(0);
    expect(screen.getByText("2/5")).toBeInTheDocument();
    expect(screen.getByText("Dec 20, 2026")).toBeInTheDocument();
    expect(screen.getByText(/Dec 24, 2026/)).toBeInTheDocument();
    expect(screen.getByText("Al Noor Group")).toBeInTheDocument();
    expect(screen.getByText("partial")).toBeInTheDocument();
  });
});
