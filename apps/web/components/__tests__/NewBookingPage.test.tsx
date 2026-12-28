import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import NewBookingPage from "../../app/dashboard/bookings/new/page";

const mockPush = vi.fn();
const mockFetch = vi.fn();
global.fetch = mockFetch;
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: mockPush }) }));

beforeEach(() => {
  vi.clearAllMocks();
  // Drop any queued mockResolvedValueOnce entries left behind by a previous test.
  mockFetch.mockReset();
  localStorage.setItem("seum_access_token", "test-token");
});

afterEach(() => localStorage.clear());

const FUTURE_DATE = "2099-08-20";

const TRIP = {
  id: "tr1",
  tripType: "single",
  tripNumber: "TR-2026-0101",
  scheduledDate: FUTURE_DATE,
  scheduledStartTime: "08:00:00",
  status: "scheduled",
  routeName: "Jeddah-Makkah",
  origin: "Jeddah",
  destination: "Makkah",
  busPlate: "SEUM-100",
  driverName: "Mohammed Ali",
  tripTitle: "Umrah Group A",
  noOfPax: 50,
  legCount: 1,
};

const LEG_ROUTE_TRIP = {
  ...TRIP,
  id: "tr5",
  tripNumber: "TR-2026-0103",
  tripTitle: "Leg Route Group",
  scheduledDate: "2099-09-01",
  scheduledStartTime: "09:30:00",
  routeName: null,
  origin: "Riyadh",
  destination: "Dammam",
  busPlate: "STU 9012",
  driverName: null,
};

const EN_ROUTE_TRIP = {
  ...TRIP,
  id: "tr3",
  tripNumber: "TR-2026-0102",
  tripTitle: "Started Trip",
  status: "en_route",
  scheduledDate: "2099-08-21",
};

const PAST_TRIP = {
  ...TRIP,
  id: "tr4",
  tripNumber: "TR-2026-0001",
  tripTitle: "Old Trip",
  scheduledDate: "2020-01-01",
};

const COMPLETED_TRIP = {
  ...TRIP,
  id: "tr2",
  tripNumber: "TR-2026-0002",
  tripTitle: "Completed Trip",
  status: "completed",
};

const CUSTOMER = {
  id: "c1",
  name: "Ahmed Al-Otaibi",
  phone: "0551234567",
  email: null,
  idNumber: null,
  isCompany: false,
  companyName: null,
};

const AVAILABILITY = {
  tripId: "tr1",
  capacity: 10,
  occupied: [2],
  available: [1, 3, 4, 5, 6, 7, 8, 9, 10],
  bookedCount: 1,
};

const CREATED = {
  id: "bk1",
  bookingReference: "BK-2026-0001",
  status: "pending",
};

const TRIPS_RESPONSE = {
  success: true,
  data: [TRIP, COMPLETED_TRIP, EN_ROUTE_TRIP, PAST_TRIP, LEG_ROUTE_TRIP],
  meta: { page: 1, pageSize: 100, total: 5, totalPages: 1 },
};

describe("NewBookingPage", () => {
  it("requests only bookable future trips and filters out past or started trips (B28)", async () => {
    mockFetch.mockResolvedValueOnce({ ok: true, json: async () => TRIPS_RESPONSE });
    render(<NewBookingPage />);
    expect(screen.getByText("New Booking")).toBeTruthy();

    await waitFor(() =>
      expect(screen.getByRole("option", { name: /TR-2026-0101/ })).toBeTruthy()
    );

    const url = String(mockFetch.mock.calls[0][0]);
    expect(url).toContain("/operations/trips?");
    expect(url).toContain("bookable=true");
    expect(url).toContain("pageSize=100");

    // Trip number, title and route are shown in the option label.
    const tripOption = screen.getByRole("option", { name: /TR-2026-0101/ });
    expect(tripOption.textContent).toContain("Umrah Group A");
    expect(tripOption.textContent).toContain("Jeddah → Makkah");

    // Past, started (en_route) and completed trips must not be offered.
    expect(screen.queryByRole("option", { name: /TR-2026-0102/ })).toBeNull();
    expect(screen.queryByRole("option", { name: /TR-2026-0001/ })).toBeNull();
    expect(screen.queryByRole("option", { name: /TR-2026-0002/ })).toBeNull();

    // Route derived from legs is shown instead of "null → null".
    const legRouteOption = screen.getByRole("option", { name: /TR-2026-0103/ });
    expect(legRouteOption.textContent).toContain("Riyadh → Dammam");
    expect(legRouteOption.textContent).not.toContain("null");
  });

  it("shows the derived leg route and trip details in the selected trip summary (B28)", async () => {
    mockFetch
      .mockResolvedValueOnce({ ok: true, json: async () => TRIPS_RESPONSE })
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          success: true,
          data: { tripId: "tr5", capacity: 53, occupied: [], available: [], bookedCount: 0 },
        }),
      });
    render(<NewBookingPage />);
    await waitFor(() => expect(screen.getByRole("option", { name: /TR-2026-0103/ })).toBeTruthy());

    await userEvent.selectOptions(screen.getByRole("combobox"), "tr5");

    await waitFor(() => expect(screen.getAllByText("Riyadh → Dammam").length).toBeGreaterThanOrEqual(1));
    expect(screen.queryByText(/null/)).toBeNull();
    expect(screen.getByText("TR-2026-0103")).toBeTruthy();
    expect(screen.getByText("Leg Route Group")).toBeTruthy();
  });

  it("shows an empty state when no future scheduled trips are bookable", async () => {
    mockFetch.mockResolvedValueOnce({
      ok: true,
      json: async () => ({
        success: true,
        data: [EN_ROUTE_TRIP, PAST_TRIP, COMPLETED_TRIP],
        meta: { page: 1, pageSize: 100, total: 3, totalPages: 1 },
      }),
    });
    render(<NewBookingPage />);
    await waitFor(() =>
      expect(screen.getByText("No bookable trips found. Scheduled trips will appear here.")).toBeTruthy()
    );
    expect(screen.queryByRole("combobox")).toBeNull();
  });

  it("marks group passengers as occupied seats in the seat map (B28)", async () => {
    const groupOccupied = Array.from({ length: 50 }, (_, i) => i + 1);
    mockFetch
      .mockResolvedValueOnce({ ok: true, json: async () => TRIPS_RESPONSE })
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          success: true,
          data: {
            tripId: "tr1",
            capacity: 53,
            occupied: groupOccupied,
            available: [51, 52, 53],
            bookedCount: 50,
            groupPax: 50,
          },
        }),
      });
    render(<NewBookingPage />);
    await waitFor(() => expect(screen.getByRole("option", { name: /TR-2026-0101/ })).toBeTruthy());

    await userEvent.selectOptions(screen.getByRole("combobox"), "tr1");

    await waitFor(() => expect(screen.getByRole("button", { name: "Seat 51 available" })).toBeTruthy());
    expect(screen.getByRole("button", { name: "Seat 1 occupied" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Seat 50 occupied" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Seat 53 available" })).toBeTruthy();
    expect(screen.getAllByRole("button", { name: /available$/ })).toHaveLength(3);
    expect(screen.getByText("0 of 53 seats selected")).toBeTruthy();
  });

  it("creates a booking through the full flow", async () => {
    mockFetch
      .mockResolvedValueOnce({ ok: true, json: async () => TRIPS_RESPONSE })
      .mockResolvedValueOnce({ ok: true, json: async () => ({ success: true, data: [CUSTOMER] }) })
      .mockResolvedValueOnce({ ok: true, json: async () => ({ success: true, data: AVAILABILITY }) })
      .mockResolvedValueOnce({ ok: true, json: async () => ({ success: true, data: CREATED }) });

    render(<NewBookingPage />);

    await waitFor(() => expect(screen.getByRole("option", { name: /TR-2026-0101/ })).toBeTruthy());

    const searchInput = screen.getByPlaceholderText("Search customers by name, phone or ID...");
    await userEvent.type(searchInput, "Ahmed");
    await waitFor(() => expect(screen.getByText("Ahmed Al-Otaibi")).toBeTruthy());
    await userEvent.click(screen.getByText("Ahmed Al-Otaibi"));

    await userEvent.selectOptions(screen.getByRole("combobox"), "tr1");
    await waitFor(() => expect(screen.getByRole("button", { name: "Seat 5 available" })).toBeTruthy());
    expect(screen.getByRole("button", { name: "Seat 2 occupied" })).toBeTruthy();

    await userEvent.click(screen.getByRole("button", { name: "Seat 5 available" }));
    await waitFor(() =>
      expect(screen.getByPlaceholderText("Passenger name")).toBeTruthy()
    );
    await userEvent.type(screen.getByPlaceholderText("Passenger name"), "Ahmed Al-Otaibi");
    await userEvent.type(screen.getAllByPlaceholderText("0.00")[0], "400");
    await userEvent.click(screen.getByText("Create Booking"));

    await waitFor(() => expect(mockPush).toHaveBeenCalledWith("/dashboard/bookings/bk1"));

    const postCall = mockFetch.mock.calls.find((c: any) => c[1]?.method === "POST");
    expect(postCall).toBeTruthy();
    const body = JSON.parse((postCall as any[])[1].body);
    expect(body.customer_id).toBe("c1");
    expect(body.trip_id).toBe("tr1");
    expect(body.seat_numbers).toEqual([5]);
    expect(body.passengers[0].passenger_name).toBe("Ahmed Al-Otaibi");
    expect(body.total_amount).toBe(400);
  }, 30000);

  it("blocks submission without customer, trip or seats", async () => {
    mockFetch.mockResolvedValueOnce({ ok: true, json: async () => TRIPS_RESPONSE });
    render(<NewBookingPage />);
    await waitFor(() => expect(screen.getByRole("option", { name: /TR-2026-0101/ })).toBeTruthy());
    await userEvent.click(screen.getByText("Create Booking"));
    expect(screen.getByText("Select a customer first")).toBeTruthy();
  });
});
