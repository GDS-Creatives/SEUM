import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, render, screen, waitFor } from "@testing-library/react";
import VehicleScreenPage from "@/app/dashboard/vehicle/page";

const mockFetch = vi.fn();
vi.stubGlobal("fetch", mockFetch);

const company = { name: "SEUM Travel", logoUrl: null };
const bus = {
  id: "bus-1",
  plateNumber: "STU 9012",
  make: "Toyota",
  model: "Coaster",
  vehicleType: "Coaster",
};

const trip = {
  legId: "leg-1",
  legCode: "LEG-1",
  legNo: 1,
  legDate: "2026-12-29",
  tripId: "trip-1",
  tripNumber: "TR-2026-0001",
  status: "en_route",
  groupNo: "G-101",
  groupLeader: "Ali Hassan",
  flightNumber: "SV1234",
  flightAirline: "Saudia",
  origin: "Jeddah",
  destination: "Makkah",
  departureTime: "08:00:00",
  arrivalTime: "10:00:00",
  pickupAt: "2026-12-29T05:00:00.000Z",
  arrivalAt: "2026-12-29T07:00:00.000Z",
  startedAt: "2026-12-29T05:05:00.000Z",
  timeLeftSeconds: 3600,
  progressPercent: 48,
  drivers: ["Ahmed Khan", "Omar Ali"],
  bus,
  company,
  position: {
    latitude: 21.4858,
    longitude: 39.1925,
    accuracy: 12,
    recordedAt: "2026-12-29T05:59:30.000Z",
    ageSeconds: 30,
    source: "vehicle_screen",
  },
};

const tripPayload = {
  mode: "trip",
  now: "2026-12-29T06:00:00.000Z",
  bus,
  company,
  trip,
};

const welcomePayload = {
  mode: "welcome",
  now: "2026-12-29T06:00:00.000Z",
  bus,
  company,
  trip: null,
};

function apiResponse(data: unknown) {
  return {
    ok: true,
    status: 200,
    json: () => Promise.resolve({ success: true, data }),
  };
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

afterEach(() => {
  vi.useRealTimers();
});

describe("VehicleScreenPage (D24)", () => {
  it("renders the running trip with bilingual labels, bus, driver and route", async () => {
    mockFetch.mockImplementation((input: any) => {
      const url = String(input);
      if (url.includes("/vehicle/current")) return Promise.resolve(apiResponse(tripPayload));
      if (url.includes("/vehicle/position")) return Promise.resolve(apiResponse({ saved: true }));
      return Promise.resolve(apiResponse(null));
    });

    render(<VehicleScreenPage />);

    await waitFor(() => expect(screen.getByText("STU 9012")).toBeInTheDocument());

    expect(screen.getByText("SEUM Travel")).toBeInTheDocument();
    expect(screen.getByText("TR-2026-0001")).toBeInTheDocument();
    expect(screen.getByText("Ahmed Khan · Omar Ali")).toBeInTheDocument();
    expect(screen.getByText("Jeddah")).toBeInTheDocument();
    expect(screen.getByText("Makkah")).toBeInTheDocument();
    expect(screen.getByText("FROM / من")).toBeInTheDocument();
    expect(screen.getByText("TO / إلى")).toBeInTheDocument();
    expect(screen.getByText("TIME LEFT / الوقت المتبقي")).toBeInTheDocument();
    expect(screen.getByText("GROUP / المجموعة")).toBeInTheDocument();
    expect(screen.getByText("G-101")).toBeInTheDocument();
    expect(screen.getByText("FLIGHT / الطيران")).toBeInTheDocument();
    expect(screen.getByText("SV1234 · Saudia")).toBeInTheDocument();
    expect(screen.getByText("DRIVER / السائق")).toBeInTheDocument();
    expect(screen.getByText(/Departure \/ المغادرة 08:00/)).toBeInTheDocument();
    expect(screen.getByTestId("vehicle-clock").textContent).toMatch(/\d{2}:\d{2}:\d{2}/);
    expect(screen.getByRole("progressbar")).toBeInTheDocument();

    const map = screen.getByTestId("vehicle-map");
    expect(map.getAttribute("src")).toContain("openstreetmap.org/export/embed.html");
    expect(map.getAttribute("src")).toContain("marker=21.4858%2C39.1925");

    // Touch-free: the passenger display exposes no controls.
    expect(screen.queryByRole("button")).toBeNull();
    expect(screen.queryByRole("link")).toBeNull();

    // Polls GET /vehicle/current with the bearer token.
    const currentCall = mockFetch.mock.calls.find((call) => String(call[0]).includes("/vehicle/current"));
    expect(currentCall).toBeTruthy();
    expect((currentCall as any)[1].headers.Authorization).toBe("Bearer test-token");
  });

  it("shows the schedule placeholder when no GPS position is available yet", async () => {
    mockFetch.mockImplementation((input: any) => {
      const url = String(input);
      if (url.includes("/vehicle/current")) {
        return Promise.resolve(apiResponse({ ...tripPayload, trip: { ...trip, position: null } }));
      }
      return Promise.resolve(apiResponse({ saved: true }));
    });

    render(<VehicleScreenPage />);
    await waitFor(() =>
      expect(
        screen.getByText("Waiting for GPS position… / بانتظار إشارة تحديد الموقع…"),
      ).toBeInTheDocument(),
    );
    expect(screen.queryByTestId("vehicle-map")).toBeNull();
  });

  it("renders the welcome state when there is no trip", async () => {
    mockFetch.mockImplementation((input: any) => {
      const url = String(input);
      if (url.includes("/vehicle/current")) return Promise.resolve(apiResponse(welcomePayload));
      return Promise.resolve(apiResponse({ saved: true }));
    });

    render(<VehicleScreenPage />);

    await waitFor(() =>
      expect(
        screen.getByText("No trip right now / لا توجد رحلة حالياً"),
      ).toBeInTheDocument(),
    );
    expect(screen.getByText("STU 9012")).toBeInTheDocument();
    expect(screen.getByText("SEUM Travel")).toBeInTheDocument();
    expect(screen.queryByText("FROM / من")).toBeNull();
  });

  it("hides the trip and shows the offline notice with the last update time after 2 minutes without a refresh", async () => {
    vi.useFakeTimers({
      shouldAdvanceTime: true,
      now: new Date("2026-12-29T06:00:00.000Z"),
    });

    let failCurrent = false;
    mockFetch.mockImplementation((input: any) => {
      const url = String(input);
      if (url.includes("/vehicle/current")) {
        if (failCurrent) return Promise.reject(new Error("network down"));
        return Promise.resolve(apiResponse(tripPayload));
      }
      return Promise.resolve(apiResponse({ saved: true }));
    });

    render(<VehicleScreenPage />);
    await waitFor(() => expect(screen.getByText("Jeddah")).toBeInTheDocument());
    expect(screen.queryByText(/Connection lost/)).toBeNull();

    failCurrent = true;
    await act(async () => {
      await vi.advanceTimersByTimeAsync(125_000);
    });

    expect(screen.getByText("Connection lost / انقطع الاتصال")).toBeInTheDocument();
    expect(
      screen.getByText(/Last update \d{2}:\d{2} \/ آخر تحديث \d{2}:\d{2}/),
    ).toBeInTheDocument();
    // The stale trip is removed from the screen, not left visible.
    expect(screen.queryByText("Jeddah")).toBeNull();
    expect(screen.queryByText("STU 9012")).toBeNull();
    expect(screen.queryByText("TR-2026-0001")).toBeNull();
  });

  it("keeps the trip on screen before the 2 minute staleness threshold", async () => {
    vi.useFakeTimers({
      shouldAdvanceTime: true,
      now: new Date("2026-12-29T06:00:00.000Z"),
    });

    let failCurrent = false;
    mockFetch.mockImplementation((input: any) => {
      const url = String(input);
      if (url.includes("/vehicle/current")) {
        if (failCurrent) return Promise.reject(new Error("network down"));
        return Promise.resolve(apiResponse(tripPayload));
      }
      return Promise.resolve(apiResponse({ saved: true }));
    });

    render(<VehicleScreenPage />);
    await waitFor(() => expect(screen.getByText("Jeddah")).toBeInTheDocument());

    failCurrent = true;
    await act(async () => {
      await vi.advanceTimersByTimeAsync(60_000);
    });

    expect(screen.queryByText(/Connection lost/)).toBeNull();
    expect(screen.getByText("Jeddah")).toBeInTheDocument();
  });

  it("posts the device GPS position to /vehicle/position", async () => {
    const getCurrentPosition = vi.fn((success: PositionCallback) => {
      success({
        coords: { latitude: 21.5, longitude: 39.2, accuracy: 12, speed: 10, heading: 90 },
      } as any);
    });
    const originalGeo = Object.getOwnPropertyDescriptor(window.navigator, "geolocation");
    Object.defineProperty(window.navigator, "geolocation", {
      value: { getCurrentPosition },
      configurable: true,
    });

    try {
      mockFetch.mockImplementation((input: any) => {
        const url = String(input);
        if (url.includes("/vehicle/current")) return Promise.resolve(apiResponse(tripPayload));
        if (url.includes("/vehicle/position")) return Promise.resolve(apiResponse({ saved: true }));
        return Promise.resolve(apiResponse(null));
      });

      render(<VehicleScreenPage />);
      await waitFor(() =>
        expect(
          mockFetch.mock.calls.some((call) => String(call[0]).includes("/vehicle/position")),
        ).toBe(true),
      );

      const positionCall = mockFetch.mock.calls.find((call) => String(call[0]).includes("/vehicle/position"))!;
      expect((positionCall[1] as any).method).toBe("POST");
      expect((positionCall[1] as any).headers.Authorization).toBe("Bearer test-token");
      const body = JSON.parse((positionCall[1] as any).body);
      expect(body).toMatchObject({
        latitude: 21.5,
        longitude: 39.2,
        accuracy: 12,
        speedKmh: 36,
        heading: 90,
      });
      expect(getCurrentPosition).toHaveBeenCalled();
    } finally {
      if (originalGeo) {
        Object.defineProperty(window.navigator, "geolocation", originalGeo);
      } else {
        delete (window.navigator as any).geolocation;
      }
    }
  });
});
