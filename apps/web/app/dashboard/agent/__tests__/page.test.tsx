import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import AgentPortalPage from "@/app/dashboard/agent/page";

const mockFetch = vi.fn();
vi.stubGlobal("fetch", mockFetch);

const profile = {
  id: "agent-1",
  name: "Al Noor Travel",
  companyName: "Al Noor Travel Co",
  displayName: "Al Noor Travel Co",
  phone: "+966500000001",
  email: "agent@example.com",
  address: "Riyadh",
};

const leg = {
  id: "leg-1",
  legNo: 1,
  legCode: "TR-2026-0001-1",
  origin: "Jeddah",
  destination: "Makkah",
  legDate: "2026-12-20",
  departureTime: "08:00",
  arrivalTime: "10:00",
  pickupAt: null,
  landingTime: null,
  status: "en_route",
  preDelayStatus: null,
  delayReason: null,
  estimatedAt: null,
  startedAt: "2026-12-20T08:05:00Z",
  completedAt: null,
  paxPlanned: 45,
  paxActual: null,
  flightNumber: null,
  flightAirline: null,
  vehicles: [{ plateNumber: "BUS-1", vehicleType: "Bus", driverName: "Driver One" }],
  vehicleCount: 1,
  manifestAvailable: true,
};

const trip = {
  id: "trip-1",
  tripNumber: "TR-2026-0001",
  tripTitle: "Umrah Group",
  scheduledDate: "2026-12-20",
  scheduledStartTime: "08:00",
  noOfPax: 45,
  status: "in_progress",
  programStatus: "confirmed",
  opsStatus: "in_progress",
  closingStatus: "open",
  vehicleType: "Bus",
  vehicleCount: 1,
  groupLeader: "Ali Hassan",
  groupLeaderNo: "+966511111111",
  sellingPrice: 5000,
  legs: [leg],
  legSummary: { total: 1, scheduled: 0, inProgress: 1, completed: 0, delayed: 0, cancelled: 0 },
};

const invoice = {
  id: "inv-1",
  invoiceNumber: "INV-2026-0001",
  customerName: "Al Noor Travel",
  invoiceDate: "2026-12-10",
  dueDate: "2026-12-25",
  subtotal: 1000,
  taxAmount: 150,
  total: 1150,
  paidAmount: 500,
  balance: 650,
  status: "issued",
  notes: null,
  referenceTripIds: ["trip-1"],
  lineCount: 1,
  createdAt: "2026-12-10T10:00:00Z",
};

const payment = {
  id: "payment-1",
  invoiceId: "inv-1",
  invoiceNumber: "INV-2026-0001",
  invoiceStatus: "issued",
  amount: 500,
  method: "bank_transfer",
  reference: "TX-1",
  receivedAt: "2026-12-12",
  notes: "Part payment",
  createdAt: "2026-12-12T10:00:00Z",
};

const invoiceDetail = {
  ...invoice,
  lineItems: [
    { id: "line-1", description: "Umrah transport", quantity: 1, unitPrice: 1000, total: 1000, vatRate: 15, vatAmount: 150 },
  ],
  payments: [payment],
};

const booking = {
  id: "booking-1",
  bookingReference: "BK-2026-0001",
  bookingType: "programme",
  status: "confirmed",
  paymentStatus: "partial",
  tripId: "trip-1",
  tripNumber: "TR-2026-0001",
  tripTitle: "Umrah Group",
  groupName: "Umrah Group A",
  groupNo: "GRP-1",
  nusukGroupNo: "NSK-9",
  numberOfPassengers: 45,
  totalAmount: 5000,
  paidAmount: 2000,
  balance: 3000,
  legsTotal: 4,
  legsAssigned: 2,
  arrivalDate: "2026-12-20",
  departureDate: "2026-12-24",
  flights: [],
  hotels: [],
  bookingDate: "2026-12-01T10:00:00Z",
  notes: null,
  createdAt: "2026-12-01T10:00:00Z",
};

const pendingRequest = {
  id: "req-1",
  requestType: "new_booking",
  status: "pending",
  bookingId: null,
  tripId: null,
  bookingReference: null,
  tripNumber: null,
  payload: { groupName: "Ramadan Group", noOfPax: 30 },
  reason: null,
  decisionNote: null,
  decidedAt: null,
  createdAt: "2026-12-27T09:00:00Z",
};

function jsonResponse(data: any) {
  return Promise.resolve({
    ok: true,
    status: 200,
    headers: { get: () => "application/json" },
    json: () => Promise.resolve({ success: true, data }),
  });
}

function pdfResponse(filename: string) {
  return Promise.resolve({
    ok: true,
    status: 200,
    headers: { get: (name: string) => (name.toLowerCase() === "content-disposition" ? `attachment; filename="${filename}"` : null) },
    blob: () => Promise.resolve(new Blob(["%PDF-1.4"])),
  });
}

function installFetch(overrides: Record<string, any> = {}) {
  mockFetch.mockImplementation((input: any, init?: any) => {
    const url = String(input);
    for (const [needle, handler] of Object.entries(overrides)) {
      if (url.includes(needle)) return handler(url, init);
    }
    if (url.endsWith("/agent/me")) return jsonResponse(profile);
    if (url.includes("/agent/me/trips/trip-1/confirmation/pdf")) return pdfResponse("confirmation-TR-2026-0001.pdf");
    if (url.includes("/agent/me/trips")) return jsonResponse([trip]);
    if (url.includes("/agent/me/bookings")) return jsonResponse([booking]);
    if (url.endsWith("/agent/me/requests") && init?.method === "POST") {
      return jsonResponse({
        id: "req-2",
        requestType: "new_booking",
        status: "pending",
        bookingId: null,
        tripId: null,
        bookingReference: null,
        tripNumber: null,
        payload: JSON.parse(init.body || "{}").payload || {},
        reason: null,
        decisionNote: null,
        decidedAt: null,
        createdAt: "2026-12-28T10:00:00Z",
      });
    }
    if (url.includes("/agent/me/requests/req-1/cancel")) {
      return jsonResponse({ ...pendingRequest, status: "cancelled" });
    }
    if (url.includes("/agent/me/requests")) return jsonResponse([pendingRequest]);
    if (url.includes("/agent/me/invoices/inv-1/pdf")) return pdfResponse("invoice-INV-2026-0001.pdf");
    if (url.includes("/agent/me/invoices/inv-1")) return jsonResponse(invoiceDetail);
    if (url.includes("/agent/me/invoices")) return jsonResponse([invoice]);
    if (url.includes("/agent/me/payments")) return jsonResponse({ data: [payment], summary: { count: 1, totalAmount: 500 } });
    if (url.includes("/agent/me/legs/leg-1/manifest/pdf")) return pdfResponse("manifest-TR-2026-0001-1.pdf");
    return jsonResponse(null);
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubGlobal("localStorage", {
    getItem: () => "mock-token",
    setItem: () => {},
    removeItem: () => {},
  });
  (URL as any).createObjectURL = vi.fn(() => "blob:test");
  (URL as any).revokeObjectURL = vi.fn();
  vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
  installFetch();
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("AgentPortalPage", () => {
  it("loads the agent profile, stats and own trips with live leg status", async () => {
    render(<AgentPortalPage />);
    await waitFor(() => expect(screen.getByText("TR-2026-0001")).toBeInTheDocument());
    expect(screen.getByText(/Al Noor Travel Co/)).toBeInTheDocument();
    expect(screen.getByText("On the way")).toBeInTheDocument();
    expect(screen.getByText((content) => content.includes("Jeddah") && content.includes("Makkah"))).toBeInTheDocument();
    expect(screen.getByText((content) => content.includes("BUS-1") && content.includes("Driver One"))).toBeInTheDocument();
    expect(screen.getByText("Live now")).toBeInTheDocument();
    expect(screen.getByText("SAR 1,150.00")).toBeInTheDocument();
    expect(screen.getByText("SAR 650.00")).toBeInTheDocument();
  });

  it("toggles legs visibility", async () => {
    render(<AgentPortalPage />);
    await waitFor(() => expect(screen.getByText("TR-2026-0001-1")).toBeInTheDocument());
    fireEvent.click(screen.getByRole("button", { name: /Hide legs/ }));
    expect(screen.queryByText("TR-2026-0001-1")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /Show legs/ }));
    expect(screen.getByText("TR-2026-0001-1")).toBeInTheDocument();
  });

  it("downloads a leg manifest PDF", async () => {
    render(<AgentPortalPage />);
    await waitFor(() => expect(screen.getByRole("button", { name: /Manifest PDF/ })).toBeInTheDocument());
    fireEvent.click(screen.getByRole("button", { name: /Manifest PDF/ }));
    await waitFor(() =>
      expect(mockFetch.mock.calls.some(([url]) => String(url).includes("/agent/me/legs/leg-1/manifest/pdf"))).toBe(true),
    );
    await waitFor(() => expect(HTMLAnchorElement.prototype.click).toHaveBeenCalled());
    expect((URL as any).createObjectURL).toHaveBeenCalled();
  });

  it("shows invoices, downloads invoice PDF and expands line items/payments", async () => {
    render(<AgentPortalPage />);
    await waitFor(() => expect(screen.getByText("TR-2026-0001")).toBeInTheDocument());
    fireEvent.click(screen.getByRole("tab", { name: /Invoices/ }));
    await waitFor(() => expect(screen.getByText("INV-2026-0001")).toBeInTheDocument());

    fireEvent.click(screen.getByRole("button", { name: /Download invoice PDF/ }));
    await waitFor(() =>
      expect(mockFetch.mock.calls.some(([url]) => String(url).includes("/agent/me/invoices/inv-1/pdf"))).toBe(true),
    );

    fireEvent.click(screen.getByRole("button", { name: "Details" }));
    await waitFor(() => expect(screen.getByText("Umrah transport")).toBeInTheDocument());
    expect(screen.getByText("TX-1")).toBeInTheDocument();
    expect(screen.getByText("bank_transfer")).toBeInTheDocument();
  });

  it("shows payments with total received", async () => {
    render(<AgentPortalPage />);
    await waitFor(() => expect(screen.getByText("TR-2026-0001")).toBeInTheDocument());
    fireEvent.click(screen.getByRole("tab", { name: /Payments/ }));
    await waitFor(() => expect(screen.getByText("bank_transfer")).toBeInTheDocument());
    expect(screen.getByText("TX-1")).toBeInTheDocument();
    expect(screen.getByText("Part payment")).toBeInTheDocument();
    expect(screen.getAllByText("SAR 500.00").length).toBeGreaterThan(0);
  });

  it("shows an error with retry when loading fails", async () => {
    mockFetch.mockResolvedValueOnce({
      ok: false,
      status: 500,
      json: () => Promise.resolve({ success: false, error: { message: "Portal unavailable" } }),
    });
    render(<AgentPortalPage />);
    await waitFor(() => expect(screen.getByText("Portal unavailable")).toBeInTheDocument());
    installFetch();
    fireEvent.click(screen.getByRole("button", { name: /Try again/ }));
    await waitFor(() => expect(screen.getByText("TR-2026-0001")).toBeInTheDocument());
  });

  it("shows own bookings with legs assigned/total, dates, payment and downloads the programme confirmation PDF", async () => {
    render(<AgentPortalPage />);
    await waitFor(() => expect(screen.getByText("TR-2026-0001")).toBeInTheDocument());

    fireEvent.click(screen.getByRole("tab", { name: /Bookings/ }));
    await waitFor(() => expect(screen.getByText("BK-2026-0001")).toBeInTheDocument());
    expect(screen.getByText((c) => c.includes("Umrah Group A"))).toBeInTheDocument();
    expect(screen.getByText((c) => c.includes("2/4"))).toBeInTheDocument();
    expect(screen.getByText((c) => c.includes("Partially paid"))).toBeInTheDocument();
    expect(screen.getByText("SAR 3,000.00")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /Confirmation PDF/ }));
    await waitFor(() =>
      expect(
        mockFetch.mock.calls.some(([url]) => String(url).includes("/agent/me/trips/trip-1/confirmation/pdf")),
      ).toBe(true),
    );
  });

  it("downloads the programme confirmation PDF from a trip card", async () => {
    render(<AgentPortalPage />);
    await waitFor(() => expect(screen.getByRole("button", { name: /Confirmation PDF/ })).toBeInTheDocument());
    fireEvent.click(screen.getByRole("button", { name: /Confirmation PDF/ }));
    await waitFor(() =>
      expect(
        mockFetch.mock.calls.some(([url]) => String(url).includes("/agent/me/trips/trip-1/confirmation/pdf")),
      ).toBe(true),
    );
  });

  it("lists own requests, submits a new booking request and cancels a pending request", async () => {
    render(<AgentPortalPage />);
    await waitFor(() => expect(screen.getByText("TR-2026-0001")).toBeInTheDocument());

    fireEvent.click(screen.getByRole("tab", { name: /Requests/ }));
    await waitFor(() => expect(screen.getByText((c) => c.includes("Ramadan Group"))).toBeInTheDocument());

    fireEvent.change(screen.getByLabelText("Group name"), { target: { value: "Eid Group" } });
    fireEvent.change(screen.getByLabelText("Passengers"), { target: { value: "25" } });
    fireEvent.click(screen.getByRole("button", { name: /Submit request/ }));

    await waitFor(() =>
      expect(
        mockFetch.mock.calls.some(
          ([url, init]) =>
            String(url).endsWith("/agent/me/requests") &&
            init?.method === "POST" &&
            String(init.body).includes("Eid Group"),
        ),
      ).toBe(true),
    );
    await waitFor(() =>
      expect(screen.getByText("Your request was sent to the office for approval.")).toBeInTheDocument(),
    );

    fireEvent.click(screen.getAllByRole("button", { name: /Cancel request/ })[1]);
    await waitFor(() =>
      expect(
        mockFetch.mock.calls.some(([url]) => String(url).includes("/agent/me/requests/req-1/cancel")),
      ).toBe(true),
    );
    await waitFor(() => expect(screen.getByText("Cancelled")).toBeInTheDocument());
  });
});
