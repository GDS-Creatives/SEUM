import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import AgentRequestsPage from "@/app/dashboard/agent-requests/page";

const mockFetch = vi.fn();
vi.stubGlobal("fetch", mockFetch);

const newBookingRequest = {
  id: "req-1",
  requestType: "new_booking",
  status: "pending",
  agentId: "agent-1",
  agentName: "Al Noor Travel Co",
  bookingId: null,
  tripId: null,
  bookingReference: null,
  tripNumber: null,
  requestedByName: "Agent Login",
  payload: { groupName: "Umrah Group B", groupNo: "GRP-7", noOfPax: 20, vehicleType: "Bus", notes: "Airport pickup" },
  reason: null,
  decisionNote: null,
  decidedAt: null,
  createdAt: "2026-12-27T09:00:00Z",
};

const changeRequest = {
  id: "req-2",
  requestType: "change_request",
  status: "pending",
  agentId: "agent-2",
  agentName: "Gulf Tours",
  bookingId: "booking-9",
  tripId: null,
  bookingReference: "BK-2026-0009",
  tripNumber: null,
  requestedByName: "Gulf Login",
  payload: { changes: "Move pickup to 09:00" },
  reason: "Flight delayed",
  decisionNote: null,
  decidedAt: null,
  createdAt: "2026-12-27T11:00:00Z",
};

function jsonResponse(data: any) {
  return Promise.resolve({
    ok: true,
    status: 200,
    headers: { get: () => "application/json" },
    json: () => Promise.resolve({ success: true, data }),
  });
}

function installFetch(requests: any[] = [newBookingRequest, changeRequest]) {
  mockFetch.mockImplementation((input: any, init?: any) => {
    const url = String(input);
    if (url.includes("/agent-requests/req-1/approve") && init?.method === "POST") {
      return jsonResponse({ ...newBookingRequest, status: "approved", decisionNote: "Looks good", bookingId: "booking-created" });
    }
    if (url.includes("/agent-requests/req-2/reject") && init?.method === "POST") {
      const body = JSON.parse(init.body || "{}");
      return jsonResponse({ ...changeRequest, status: "rejected", decisionNote: body.decisionNote });
    }
    if (url.includes("/agent-requests")) return jsonResponse(requests);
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
  installFetch();
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("AgentRequestsPage", () => {
  it("lists requests from agents with payload details", async () => {
    render(<AgentRequestsPage />);
    await waitFor(() => expect(screen.getByText("Al Noor Travel Co")).toBeInTheDocument());
    expect(screen.getByText("Gulf Tours")).toBeInTheDocument();
    expect(screen.getByText("BK-2026-0009")).toBeInTheDocument();
    expect(screen.getByText((c) => c.includes("Umrah Group B"))).toBeInTheDocument();
    expect(screen.getByText((c) => c.includes("Move pickup to 09:00"))).toBeInTheDocument();
    expect(screen.getAllByText("Pending approval").length).toBeGreaterThanOrEqual(2);
  });

  it("filters requests by status", async () => {
    render(<AgentRequestsPage />);
    await waitFor(() => expect(screen.getByText("Al Noor Travel Co")).toBeInTheDocument());

    fireEvent.click(screen.getByRole("button", { name: "Approved" }));
    expect(screen.getByText("No agent requests found.")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "All" }));
    expect(screen.getByText("Al Noor Travel Co")).toBeInTheDocument();
  });

  it("approves a pending request with a note", async () => {
    render(<AgentRequestsPage />);
    await waitFor(() => expect(screen.getByText("Al Noor Travel Co")).toBeInTheDocument());

    const noteInputs = screen.getAllByPlaceholderText(/Add a note for the agent/);
    fireEvent.change(noteInputs[0], { target: { value: "Looks good" } });
    fireEvent.click(screen.getAllByRole("button", { name: "Approve" })[0]);

    await waitFor(() =>
      expect(
        mockFetch.mock.calls.some(
          ([url, init]) =>
            String(url).includes("/agent-requests/req-1/approve") &&
            init?.method === "POST" &&
            String(init.body).includes("Looks good"),
        ),
      ).toBe(true),
    );
    await waitFor(() => expect(screen.getByText("Request approved.")).toBeInTheDocument());
    expect(screen.getAllByText("Approved").length).toBeGreaterThanOrEqual(2);
  });

  it("requires a note before rejecting and then rejects with the note", async () => {
    render(<AgentRequestsPage />);
    await waitFor(() => expect(screen.getByText("Al Noor Travel Co")).toBeInTheDocument());

    fireEvent.click(screen.getAllByRole("button", { name: "Reject" })[1]);
    await waitFor(() => expect(screen.getByText("Enter a note before rejecting.")).toBeInTheDocument());
    expect(mockFetch.mock.calls.some(([, init]) => init?.method === "POST")).toBe(false);

    const freshInputs = screen.getAllByPlaceholderText(/Add a note for the agent/);
    fireEvent.change(freshInputs[1], { target: { value: "Not possible on that date" } });
    fireEvent.click(screen.getAllByRole("button", { name: "Reject" })[1]);

    await waitFor(() =>
      expect(
        mockFetch.mock.calls.some(
          ([url, init]) =>
            String(url).includes("/agent-requests/req-2/reject") &&
            init?.method === "POST" &&
            String(init.body).includes("Not possible on that date"),
        ),
      ).toBe(true),
    );
    await waitFor(() => expect(screen.getByText("Request rejected.")).toBeInTheDocument());
  });
});
