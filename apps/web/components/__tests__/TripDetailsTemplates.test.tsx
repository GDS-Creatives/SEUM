import { describe, it, expect, vi, beforeEach } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { dictionaries } from "@/lib/i18n/dictionaries";
import { tripDetailsEn, tripDetailsAr } from "@/lib/i18n/dict.tripDetails";
import TripForm from "@/app/dashboard/trips/_components/TripForm";
import TripDetailPage from "@/app/dashboard/trips/[id]/page";
import TripImportPage from "@/app/dashboard/trips/import/page";
import LegAssignModal from "../LegAssignModal";

Object.assign(dictionaries.en, tripDetailsEn);
Object.assign(dictionaries.ar, tripDetailsAr);

const mockPush = vi.hoisted(() => vi.fn());

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: mockPush, replace: vi.fn(), refresh: vi.fn(), back: vi.fn() }),
  useParams: () => ({ id: "trip-1" }),
  useSearchParams: () => new URLSearchParams(),
  usePathname: () => "/dashboard/trips/new",
}));

vi.mock("next/link", () => ({
  default: ({ children, href, ...props }: any) => <a href={href} {...props}>{children}</a>,
}));

vi.mock("@/services/api", () => ({
  api: { get: vi.fn().mockResolvedValue({ minutes: null, estimated: true }) },
}));

vi.mock("@/components/TripTimeline", () => ({ default: () => null }));
vi.mock("@/components/ProgressRing", () => ({ default: () => null }));
vi.mock("@/components/BulkAssignModal", () => ({ default: () => null }));

const mockFetch = vi.fn();
vi.stubGlobal("fetch", mockFetch);

function reply(payload: any, ok = true, status = ok ? 200 : 422) {
  return Promise.resolve({ ok, status, json: async () => payload });
}

beforeEach(() => {
  vi.clearAllMocks();
  try { localStorage.clear(); } catch {}
  localStorage.setItem("seum_access_token", "token");
});

describe("D14/D15 TripForm templates, mixed requirements & save checks", () => {
  const templates = [
    { id: "full_programme", code: "full_programme", name: "Full Programme", isBuiltIn: true, payload: {} },
  ];

  function mockCommon(extra?: (url: string, init?: any) => any) {
    return mockFetch.mockImplementation((url: any, init?: any) => {
      const u = String(url);
      const custom = extra?.(u, init);
      if (custom) return custom;
      if (u.endsWith("/trip-templates") && (!init?.method || init.method === "GET")) {
        return reply({ success: true, data: templates });
      }
      if (u.includes("/agents")) return reply({ success: true, data: [] });
      if (u.includes("/settings/company")) return reply({ success: true, data: {} });
      if (u.includes("/operations/trips/price-preview")) return reply({ success: true, data: {} });
      return reply({ success: true, data: [] });
    });
  }

  it("builds legs from a template, keeps hand-edited legs and shows mixed vehicle requirements", async () => {
    const buildBodies: any[] = [];
    mockCommon((u, init) => {
      if (u.includes("/trip-templates/full_programme/build") && init?.method === "POST") {
        buildBodies.push(JSON.parse(String(init.body)));
        return reply({
          success: true,
          data: {
            template: { id: "full_programme", name: "Full Programme" },
            keptManualCount: 1,
            legs: [
              {
                origin: "Jeddah", destination: "Hilton Makkah", legDate: "2026-12-20", departureTime: "16:00",
                arrivalTime: "17:00", routeType: "arrival", source: "auto", paxPlanned: 60,
                vehicleRequirements: [{ vehicleType: "Bus", count: 1 }, { vehicleType: "Hiace", count: 1 }],
                luggage: "2 bags", pickupPoint: "Terminal 1 gate", flightTerminal: "T1",
                stops: [{ name: "Meeqat", time: "16:10" }],
              },
              {
                origin: "Makkah", destination: "Extra Stop", legDate: "2026-12-21", departureTime: "15:00",
                source: "manual", vehicleRequirements: [{ vehicleType: "Bus", count: 1 }],
              },
            ],
          },
        });
      }
      return null;
    });

    render(<TripForm />);
    await screen.findByRole("option", { name: /Full Programme/ });
    // Start with a manual leg to verify it is passed through and kept.
    fireEvent.click(screen.getByRole("button", { name: /Add Leg/i }));
    fireEvent.change(screen.getByLabelText("Choose a template"), { target: { value: "full_programme" } });
    fireEvent.click(screen.getByRole("button", { name: /Rebuild legs/ }));

    expect(await screen.findByText("Template built 2 leg(s); kept 1 hand-edited leg(s).")).toBeInTheDocument();
    expect(buildBodies).toHaveLength(1);
    expect(buildBodies[0].startDate).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(buildBodies[0].currentLegs.length).toBe(1);
    expect(buildBodies[0].currentLegs[0].source).toBe("manual");

    expect(screen.getByDisplayValue(/Jeddah/)).toBeInTheDocument();
    expect(screen.getByDisplayValue("Extra Stop")).toBeInTheDocument();
    expect(screen.getAllByText(/1 Bus \+ 1 Hiace/).length).toBeGreaterThan(0);
  });

  it("saves mixed per-leg vehicle requirements (1 Bus + 1 Hiace) and sends expectedUpdatedAt on edit", async () => {
    const patches: any[] = [];
    const trip = {
      id: "trip-35", status: "scheduled", vehicleType: "Bus", vehicleCount: "2",
      sellingPrice: "6500.00", agentId: null, agent: "", nationality: "", notes: "",
      tripTitle: "Group", groupLeader: "", groupLeaderNo: "",
      updatedAt: "2026-12-20T08:00:00.000Z",
      groups: [{ groupNo: "G1", noOfPax: 60 }],
      hotels: [{ hotel: "Hilton", city: "Makkah", from: "2026-12-20", to: "2026-12-23" }],
      flights: [{ flightNo: "SV1", airline: "Saudia", from: "Cairo", to: "Jeddah", date: "2026-12-20", time: "10:00", flightType: "arrival", terminal: "T1", pax: 30 }],
      legs: [{
        id: "leg-1", origin: "Jeddah", destination: "Hilton", legDate: "2026-12-20", departureTime: "11:30",
        arrivalTime: "13:00", routeType: "arrival", source: "auto", paxPlanned: 60,
        luggage: "2 bags", specialRequests: "wheelchair",
        stops: [{ name: "Meeqat", time: "12:00" }],
        pickupPoint: "T1 gate", pickupMapLink: "https://maps.example/x", flightTerminal: "T1",
        vehicleRequirements: [{ vehicleType: "Bus", count: 1 }, { vehicleType: "Hiace", count: 1 }],
      }],
    };
    mockFetch.mockImplementation((url: any, init?: any) => {
      const u = String(url);
      if (u.includes("/operations/trips/trip-35") && init?.method === "PATCH") {
        patches.push(JSON.parse(String(init.body)));
        return reply({ success: true, data: { id: "trip-35" } });
      }
      if (u.includes("/operations/trips/trip-35")) return reply({ success: true, data: { trip } });
      if (u.includes("/agents")) return reply({ success: true, data: [] });
      if (u.includes("/settings/company")) return reply({ success: true, data: {} });
      if (u.endsWith("/trip-templates")) return reply({ success: true, data: templates });
      return reply({ success: true, data: [] });
    });

    render(<TripForm mode="edit" tripId="trip-35" />);
    await screen.findByRole("button", { name: "Save Changes" });
    expect(screen.getAllByText(/1 Bus \+ 1 Hiace/).length).toBeGreaterThan(0);

    fireEvent.click(screen.getByRole("button", { name: "Save Changes" }));
    await waitFor(() => expect(patches).toHaveLength(1));
    expect(patches[0].expectedUpdatedAt).toBe("2026-12-20T08:00:00.000Z");
    expect(patches[0].legs[0].vehicleRequirements).toEqual([
      { vehicleType: "Bus", count: 1 },
      { vehicleType: "Hiace", count: 1 },
    ]);
    expect(patches[0].legs[0].vehicleType).toBe("Bus");
    expect(patches[0].legs[0].requiredVehicleCount).toBe(2);
    expect(patches[0].legs[0].luggage).toBe("2 bags");
    expect(patches[0].legs[0].specialRequests).toBe("wheelchair");
    expect(patches[0].legs[0].stops).toEqual([{ name: "Meeqat", time: "12:00" }]);
    expect(patches[0].legs[0].pickupPoint).toBe("T1 gate");
    expect(patches[0].legs[0].flightTerminal).toBe("T1");
    expect(patches[0].flights[0].terminal).toBe("T1");
    expect(patches[0].flights[0].pax).toBe(30);
  });

  it("warns about a duplicate trip before create and continues only after confirmation", async () => {
    const created: any[] = [];
    mockFetch.mockImplementation((url: any, init?: any) => {
      const u = String(url);
      if (u.includes("/trip-templates/full_programme/build") && init?.method === "POST") {
        return reply({
          success: true,
          data: {
            template: { id: "full_programme", name: "Full Programme" },
            keptManualCount: 0,
            legs: [{ origin: "Jeddah", destination: "Makkah", legDate: "2026-12-20", departureTime: "10:00", source: "auto", vehicleRequirements: [{ vehicleType: "Bus", count: 1 }] }],
          },
        });
      }
      if (u.endsWith("/trip-templates")) return reply({ success: true, data: templates });
      if (u.includes("/agents")) {
        return reply({ success: true, data: [{ id: "agent-1", companyName: "Al-Noor Travels", name: "Al-Noor", displayName: "Al-Noor Travels", phone: "050" }] });
      }
      if (u.includes("/settings/company")) return reply({ success: true, data: {} });
      if (u.includes("/trip-planning/duplicate-check")) {
        expect(u).toContain("agentId=agent-1");
        expect(u).toContain("groupNo=G-12");
        return reply({
          success: true,
          data: {
            duplicates: [{
              tripId: "trip-old", tripNumber: "TR-2026-0007", tripTitle: "Umrah Group",
              agentName: "Al-Noor Travels", reasons: ["Same group number (G-12)"],
            }],
          },
        });
      }
      if (u.endsWith("/operations/trips") && init?.method === "POST") {
        created.push(JSON.parse(String(init.body)));
        return reply({ success: true, data: { id: "trip-new" } }, true, 201);
      }
      return reply({ success: true, data: [] });
    });

    render(<TripForm />);
    await screen.findByRole("option", { name: /Full Programme/ });
    fireEvent.change(screen.getByLabelText("Choose a template"), { target: { value: "full_programme" } });
    fireEvent.click(screen.getByRole("button", { name: /Build legs from template/ }));
    await screen.findByText(/Template built 1 leg/);

    // Link an agent via the search dropdown.
    const agentInput = screen.getByPlaceholderText(/Search company agent/);
    fireEvent.change(agentInput, { target: { value: "Al-Noor" } });
    const agentOption = await screen.findByRole("button", { name: /Al-Noor Travels/ });
    fireEvent.mouseDown(agentOption);

    // Set a group number.
    const groupNoLabel = screen.getByText("Group No");
    const groupNoInput = groupNoLabel.parentElement?.querySelector("input") as HTMLInputElement;
    fireEvent.change(groupNoInput, { target: { value: "G-12" } });

    fireEvent.click(screen.getByRole("button", { name: /Generate Trip Estimate/ }));

    expect(await screen.findByText(/Possible duplicate trip/)).toBeInTheDocument();
    const link = screen.getByRole("link", { name: "TR-2026-0007" });
    expect(link).toHaveAttribute("href", "/dashboard/trips/trip-old");
    expect(screen.getByText(/Same group number \(G-12\)/)).toBeInTheDocument();
    expect(created).toHaveLength(0);

    fireEvent.click(screen.getByRole("button", { name: "Continue anyway" }));
    await waitFor(() => expect(created).toHaveLength(1));
    expect(created[0].legs[0].origin).toBe("Jeddah");
  });

  it("shows the edit conflict message with a reload hint when PATCH returns 409", async () => {
    const conflictMsg = "This trip was changed by Sara Ahmed at 2026-12-20T08:00:00.000Z. Reload the trip before saving.";
    const trip = {
      id: "trip-35", status: "scheduled", vehicleType: "Bus", updatedAt: "2026-12-20T07:00:00.000Z",
      groups: [{ groupNo: "G1", noOfPax: 10 }],
      flights: [], hotels: [],
      legs: [{ origin: "Jeddah", destination: "Makkah", legDate: "2026-12-20", departureTime: "08:00", source: "manual", vehicleRequirements: [{ vehicleType: "Bus", count: 1 }] }],
    };
    const patches: any[] = [];
    mockFetch.mockImplementation((url: any, init?: any) => {
      const u = String(url);
      if (u.includes("/operations/trips/trip-35") && init?.method === "PATCH") {
        patches.push(JSON.parse(String(init.body)));
        return reply({ success: false, error: { message: conflictMsg, statusCode: 409 } }, false, 409);
      }
      if (u.includes("/operations/trips/trip-35")) return reply({ success: true, data: { trip } });
      if (u.includes("/agents")) return reply({ success: true, data: [] });
      if (u.includes("/settings/company")) return reply({ success: true, data: {} });
      if (u.endsWith("/trip-templates")) return reply({ success: true, data: templates });
      return reply({ success: true, data: [] });
    });

    render(<TripForm mode="edit" tripId="trip-35" />);
    await screen.findByRole("button", { name: "Save Changes" });
    fireEvent.click(screen.getByRole("button", { name: "Save Changes" }));

    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent(conflictMsg);
    expect(alert).toHaveTextContent(/Another user saved changes/);
    expect(patches[0].expectedUpdatedAt).toBe("2026-12-20T07:00:00.000Z");
  });
});

describe("D15/D16 Trip detail leg extras, save template & confirm check", () => {
  const trip = {
    id: "trip-1", tripNumber: "TR-1", tripTitle: "Umrah Group", status: "scheduled",
    scheduledDate: "2026-12-20", scheduledStartTime: "08:00",
    legs: [{
      id: "leg-1", legNo: 1, legCode: "TR-1-S1", origin: "Jeddah", destination: "Hilton Makkah",
      legDate: "2026-12-20", departureTime: "16:00", arrivalTime: "17:00", routeType: "arrival",
      status: "scheduled", paxPlanned: 60, assignments: [],
      luggage: "2 bags per pax", specialRequests: "Wheelchair access",
      stops: [{ name: "Meeqat", time: "16:15", address: "Meeqat Road", notes: "Ihram" }, { name: "Haram Gate", time: "17:30" }],
      pickupPoint: "Terminal 1 gate", pickupMapLink: "https://maps.example/pickup", flightTerminal: "T1",
      vehicleRequirements: [{ vehicleType: "Bus", count: 1 }, { vehicleType: "Hiace", count: 1 }],
    }],
  };

  it("renders full leg details, saves the trip as a template and shows confirm-check issues", async () => {
    const templatePosts: any[] = [];
    mockFetch.mockImplementation((url: any, init?: any) => {
      const u = String(url);
      if (u.includes("/trip-profitability/")) return reply({ success: false, data: null });
      if (u.includes("/trip-templates/from-trip/trip-1") && init?.method === "POST") {
        templatePosts.push(JSON.parse(String(init.body)));
        return reply({ success: true, data: { id: "tpl-1", name: "Group 1 Flow" } }, true, 201);
      }
      if (u.includes("/trip-planning/trips/trip-1/confirm-check")) {
        return reply({
          success: true,
          data: {
            ok: false,
            issues: [{ legCode: "TR-1-S2", field: "order", message: "Leg TR-1-S2 starts before leg TR-1-S1 ends" }],
          },
        });
      }
      return reply({ success: true, data: { trip, passengers: [] } });
    });

    render(<TripDetailPage />);
    expect(await screen.findByText(/1 Bus \+ 1 Hiace/)).toBeInTheDocument();
    expect(screen.getByText(/2 bags per pax/)).toBeInTheDocument();
    expect(screen.getByText(/Wheelchair access/)).toBeInTheDocument();
    expect(screen.getByText(/Terminal 1 gate/)).toBeInTheDocument();
    expect(screen.getByText("T1")).toBeInTheDocument();
    const mapLink = screen.getByRole("link", { name: "Open map" });
    expect(mapLink).toHaveAttribute("href", "https://maps.example/pickup");
    expect(screen.getByText(/Meeqat/)).toBeInTheDocument();
    expect(screen.getByText(/Haram Gate/)).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /Save as template/ }));
    fireEvent.change(screen.getByLabelText("Template name"), { target: { value: "Group 1 Flow" } });
    fireEvent.change(screen.getByLabelText("Description (optional)"), { target: { value: "5 leg flow" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(templatePosts).toHaveLength(1));
    expect(templatePosts[0]).toEqual({ name: "Group 1 Flow", description: "5 leg flow" });
    expect(await screen.findByText('Saved as template "Group 1 Flow".')).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /Check before confirming/ }));
    expect(await screen.findByText("Leg TR-1-S2 starts before leg TR-1-S1 ends")).toBeInTheDocument();
    expect(screen.getByText(/Fix these items before confirming/)).toBeInTheDocument();
  });
});

describe("D16 programme import duplicates warning", () => {
  it("shows duplicate rows with existing trip link and re-submits with allowDuplicates", async () => {
    const uploads: string[] = [];
    mockFetch.mockImplementation((url: any, init?: any) => {
      const u = String(url);
      if (u.includes("/trip-planning/import-programme") && init?.method === "POST") {
        uploads.push(u);
        if (u.includes("allowDuplicates=true")) {
          return reply({
            success: true,
            data: {
              success: true, totalRows: 1, validRows: 1, errors: [],
              created: [{ row: 2, tripNumber: "TR-2026-0001", tripId: "trip-new", title: "Umrah Group 1" }],
              createdCount: 1,
              createdTrips: [{ tripId: "trip-new", tripNumber: "TR-2026-0001", groupNo: "G-100" }],
              duplicates: [],
            },
          }, true, 201);
        }
        return reply({
          success: true,
          data: {
            success: true, totalRows: 1, validRows: 1, errors: [],
            created: [], createdCount: 0, createdTrips: [],
            duplicates: [{
              row: 2,
              reasons: ["Same group number (G-100)", "Same arrival flight SV123 on 2026-12-20"],
              existingTripId: "trip-old",
              existingTripNumber: "TR-2026-0007",
            }],
          },
        }, true, 201);
      }
      return reply({ success: true, data: [] });
    });

    const { container } = render(<TripImportPage />);
    const fileInput = container.querySelector('input[type="file"]') as HTMLInputElement;
    const file = new File(["dummy"], "programme.xlsx", { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" });
    fireEvent.change(fileInput, { target: { files: [file] } });

    const importBtn = await screen.findByRole("button", { name: /Import programme\.xlsx/ });
    fireEvent.click(importBtn);

    expect(await screen.findByText(/Possible duplicate programmes/)).toBeInTheDocument();
    const existingLink = screen.getByRole("link", { name: "TR-2026-0007" });
    expect(existingLink).toHaveAttribute("href", "/dashboard/trips/trip-old");
    expect(screen.getByText(/Same group number \(G-100\)/)).toBeInTheDocument();
    expect(uploads[0]).not.toContain("allowDuplicates=true");

    fireEvent.click(screen.getByRole("button", { name: /Import anyway/ }));
    await waitFor(() => expect(uploads.length).toBe(2));
    expect(uploads[1]).toContain("allowDuplicates=true");
    expect(await screen.findByText("TR-2026-0001")).toBeInTheDocument();
    const viewLink = screen.getAllByRole("link").find((l) => l.getAttribute("href") === "/dashboard/trips/trip-new");
    expect(viewLink).toBeTruthy();
  });
});

describe("D15 LegAssignModal mixed vehicle requirements", () => {
  function ok(data: unknown) {
    return Promise.resolve({ ok: true, status: 200, json: async () => ({ success: true, data }) });
  }

  it("labels slots by required vehicle type and suggests matching vehicles per slot", async () => {
    const leg = {
      id: "leg-1", tripId: "trip-1", legDate: "2027-01-15", departureTime: "10:00", arrivalTime: "12:00",
      routeType: "arrival", vehicleType: "Bus", requiredVehicleCount: 2,
      vehicleRequirements: [{ vehicleType: "Bus", count: 1 }, { vehicleType: "Hiace", count: 1 }],
      passengerCount: 60, origin: "Jeddah", destination: "Makkah", assignments: [],
    };
    mockFetch.mockImplementation((url: any) => {
      const u = String(url);
      if (u.includes("/operations/buses/availability")) {
        return ok([
          { id: "bus-hiace", plateNumber: "HIA-1", vehicleType: "Hiace", capacitySeated: 11, status: "available" },
          { id: "bus-bus", plateNumber: "BUS-1", vehicleType: "Bus", capacitySeated: 45, status: "available" },
        ]);
      }
      if (u.includes("/operations/drivers/availability")) {
        return ok({ drivers: [{ id: "d1", name: "Ahmed", availability: "available", licenseStatus: "valid", medicalStatus: "valid" }] });
      }
      if (u.includes("/operations/trips/suggest-vehicles")) {
        if (u.includes("vehicleType=Bus")) {
          return ok({ pax: 60, suggestedSet: [{ id: "bus-bus", plateNumber: "BUS-1", vehicleType: "Bus", seats: 45 }], suggestedVehicles: [] });
        }
        return ok({ pax: 60, suggestedSet: [{ id: "bus-hiace", plateNumber: "HIA-1", vehicleType: "Hiace", seats: 11 }], suggestedVehicles: [] });
      }
      return ok([]);
    });

    render(<LegAssignModal open onClose={() => {}} onAssigned={() => {}} leg={leg as any} />);
    expect(await screen.findByText("Slot 1 — Bus")).toBeInTheDocument();
    expect(screen.getByText("Slot 2 — Hiace")).toBeInTheDocument();

    await screen.findAllByRole("option", { name: /BUS-1/ });
    const selects = screen.getAllByRole("combobox") as HTMLSelectElement[];
    // Bus slot prioritises the Bus option first.
    expect(selects[0].options[1].textContent).toContain("BUS-1");

    fireEvent.click(screen.getByRole("button", { name: "Suggest vehicles" }));
    await waitFor(() => {
      expect(selects[0].value).toBe("bus-bus");
      expect(selects[2].value).toBe("bus-hiace");
    });
  });
});
