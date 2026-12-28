import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import VehicleCheckPage from "@/app/dashboard/vehicle-check/page";

const mocks = vi.hoisted(() => ({
  get: vi.fn(),
  post: vi.fn(),
  put: vi.fn(),
  upload: vi.fn(),
}));

vi.mock("@/services/api", () => ({
  api: {
    get: mocks.get,
    post: mocks.post,
    put: mocks.put,
    upload: mocks.upload,
  },
  uploadUrl: (url?: string | null) => (url ? `http://api.test${url}` : ""),
}));

vi.mock("@/lib/i18n", async () => {
  const dict = await import("@/lib/i18n/dict.vehicleCheck");
  const t = (key: string) => dict.vehicleCheckEn[key] ?? key;
  return {
    useLanguage: () => ({ lang: "en" as const, dir: "ltr" as const, t }),
  };
});

const CHECKLIST = [
  { key: "tyres", label: "Tyres", labelAr: "الإطارات", critical: false },
  { key: "brakes", label: "Brakes", labelAr: "الفرامل", critical: true },
];

const BUS = { id: "bus-1", plateNumber: "ABC 123", vehicleType: "Bus" };
const LEG = {
  legId: "leg-1",
  legCode: "TR-1-L1",
  tripNumber: "TR-2026-0001",
  origin: "Jeddah",
  destination: "Makkah",
  departureTime: "10:00",
};

function checkFixture(over: Record<string, any> = {}) {
  return {
    id: "chk-1",
    busId: "bus-1",
    driverId: "driver-1",
    checkDate: "2026-12-29",
    odometerKm: 12000,
    items: [
      { ...CHECKLIST[0], ok: true, note: null, photoUrl: null },
      { ...CHECKLIST[1], ok: true, note: null, photoUrl: null },
    ],
    overallStatus: "passed",
    notes: null,
    maintenanceTaskId: null,
    clearedAt: null,
    clearedBy: null,
    clearNote: null,
    createdAt: "2026-12-29T06:00:00.000Z",
    ...over,
  };
}

function setUser(capabilities: string[]) {
  localStorage.setItem(
    "seum_user",
    JSON.stringify({ id: "u-1", name: "Test User", capabilities }),
  );
}

function mockApi(opts: { myBus?: any; recent?: any[] } = {}) {
  const myBus = opts.myBus ?? {
    date: "2026-12-29",
    bus: BUS,
    leg: LEG,
    checklist: CHECKLIST,
    check: null,
  };
  mocks.get.mockImplementation((url: string) => {
    if (url.startsWith("/vehicle-checks/my-bus")) return Promise.resolve(myBus);
    if (url === "/vehicle-checks") return Promise.resolve(opts.recent ?? []);
    return Promise.resolve([]);
  });
}

async function chooseFailWithNoteAndPhoto(
  key: string,
  note: string,
  photoUrl: string,
  fileName = "photo.jpg",
) {
  const row = screen.getByTestId(`check-item-${key}`);
  fireEvent.click(within(row).getByRole("button", { name: "Fail" }));
  fireEvent.change(within(row).getByLabelText("Note (required)"), {
    target: { value: note },
  });
  mocks.upload.mockResolvedValueOnce({ url: photoUrl });
  const file = new File(["photo-bytes"], fileName, { type: "image/jpeg" });
  fireEvent.change(within(row).getByLabelText("Photo (required)"), {
    target: { files: [file] },
  });
  await waitFor(() => {
    expect(within(row).getByAltText("Photo preview")).toHaveAttribute(
      "src",
      `http://api.test${photoUrl}`,
    );
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  localStorage.clear();
  setUser([]);
  mocks.post.mockResolvedValue({});
  mocks.put.mockResolvedValue({ trip: { vehicleChecklist: [] } });
});

describe("D28 vehicle check page — driver", () => {
  it("renders the checklist for the driver's assigned bus and leg", async () => {
    mockApi();
    render(<VehicleCheckPage />);

    expect(await screen.findByText("ABC 123")).toBeInTheDocument();
    expect(screen.getByText(/Jeddah → Makkah/)).toBeInTheDocument();
    expect(screen.getByText(/TR-1-L1/)).toBeInTheDocument();
    expect(screen.getByTestId("check-item-tyres")).toBeInTheDocument();
    expect(screen.getByTestId("check-item-brakes")).toBeInTheDocument();
    expect(screen.getByText("Tyres")).toBeInTheDocument();
    expect(screen.getByText("Brakes")).toBeInTheDocument();
    expect(screen.getAllByText("Critical")).toHaveLength(1);
    expect(screen.getAllByRole("button", { name: "Pass" })).toHaveLength(2);
    expect(screen.getAllByRole("button", { name: "Fail" })).toHaveLength(2);
    expect(screen.getByRole("button", { name: "Submit check" })).toBeDisabled();

    expect(mocks.get).toHaveBeenCalledWith(
      expect.stringMatching(/^\/vehicle-checks\/my-bus\?date=\d{4}-\d{2}-\d{2}$/),
    );
  });

  it("shows an empty state when no bus is assigned", async () => {
    mockApi({
      myBus: { date: "2026-12-29", bus: null, leg: null, checklist: CHECKLIST, check: null },
    });
    render(<VehicleCheckPage />);

    expect(await screen.findByText("No bus assigned to you today")).toBeInTheDocument();
    expect(screen.queryByTestId("check-form")).toBeNull();
    expect(screen.queryByTestId("check-summary")).toBeNull();
  });

  it("reveals note and photo inputs on Fail and keeps submit disabled until both are provided", async () => {
    mockApi();
    render(<VehicleCheckPage />);
    await screen.findByText("ABC 123");

    const tyres = screen.getByTestId("check-item-tyres");
    const brakes = screen.getByTestId("check-item-brakes");
    expect(within(tyres).queryByLabelText("Note (required)")).toBeNull();

    fireEvent.click(within(tyres).getByRole("button", { name: "Fail" }));
    expect(within(tyres).getByLabelText("Note (required)")).toBeInTheDocument();
    expect(within(tyres).getByLabelText("Photo (required)")).toBeInTheDocument();

    fireEvent.click(within(brakes).getByRole("button", { name: "Pass" }));

    const submit = screen.getByRole("button", { name: "Submit check" });
    expect(submit).toBeDisabled();
    expect(
      within(tyres).getByText("A note is required for a failed item."),
    ).toBeInTheDocument();
    expect(
      within(tyres).getByText("A photo is required for a failed item."),
    ).toBeInTheDocument();

    fireEvent.change(within(tyres).getByLabelText("Note (required)"), {
      target: { value: "Front left worn" },
    });
    expect(submit).toBeDisabled();

    mocks.upload.mockResolvedValue({ url: "/uploads/tyre-1.jpg" });
    const file = new File(["photo-bytes"], "tyre.jpg", { type: "image/jpeg" });
    fireEvent.change(within(tyres).getByLabelText("Photo (required)"), {
      target: { files: [file] },
    });

    await waitFor(() =>
      expect(mocks.upload).toHaveBeenCalledWith("/vehicle-checks/photo", expect.any(FormData)),
    );
    const formData = mocks.upload.mock.calls[0][1] as FormData;
    expect((formData.get("photo") as File).name).toBe("tyre.jpg");

    await waitFor(() =>
      expect(within(tyres).getByAltText("Photo preview")).toHaveAttribute(
        "src",
        "http://api.test/uploads/tyre-1.jpg",
      ),
    );
    await waitFor(() => expect(submit).not.toBeDisabled());
  });

  it("submits the items with ok flags, note and photoUrl, then shows the result and summary", async () => {
    mockApi();
    const failedCheck = checkFixture({
      overallStatus: "failed",
      items: [
        { ...CHECKLIST[0], ok: false, note: "Front left worn", photoUrl: "/uploads/tyre-1.jpg" },
        { ...CHECKLIST[1], ok: true, note: null, photoUrl: null },
      ],
      maintenanceTaskId: "task-tyre-1",
    });
    mocks.post.mockResolvedValue({
      check: failedCheck,
      criticalFailure: false,
      busBlocked: false,
      maintenanceTasks: [
        {
          id: "task-tyre-1",
          taskType: "tire_replacement",
          priority: "high",
          description:
            "Daily vehicle check: Tyres — Front left worn (photo: /uploads/tyre-1.jpg, check: chk-1)",
          itemKey: "tyres",
        },
      ],
    });

    render(<VehicleCheckPage />);
    await screen.findByText("ABC 123");

    await chooseFailWithNoteAndPhoto("tyres", "Front left worn", "/uploads/tyre-1.jpg", "tyre.jpg");
    fireEvent.click(
      within(screen.getByTestId("check-item-brakes")).getByRole("button", { name: "Pass" }),
    );
    fireEvent.change(screen.getByLabelText("Odometer (km)"), { target: { value: "12345" } });
    fireEvent.change(screen.getByLabelText("General notes"), {
      target: { value: "Tyres worn" },
    });

    const submit = screen.getByRole("button", { name: "Submit check" });
    await waitFor(() => expect(submit).not.toBeDisabled());
    fireEvent.click(submit);

    await waitFor(() =>
      expect(mocks.post).toHaveBeenCalledWith("/vehicle-checks", {
        busId: "bus-1",
        checkDate: "2026-12-29",
        odometerKm: 12345,
        notes: "Tyres worn",
        items: [
          { key: "tyres", ok: false, note: "Front left worn", photoUrl: "/uploads/tyre-1.jpg" },
          { key: "brakes", ok: true },
        ],
      }),
    );

    expect(await screen.findByText("Check failed")).toBeInTheDocument();
    expect(screen.getByText("task-tyre-1")).toBeInTheDocument();
    expect(screen.queryByText(/out of service until the workshop clears it/i)).toBeNull();
    expect(screen.getByTestId("check-summary")).toBeInTheDocument();
    expect(screen.queryByTestId("check-form")).toBeNull();
    const photoLink = screen.getByRole("link", { name: /View photo/i });
    expect(photoLink).toHaveAttribute("href", "http://api.test/uploads/tyre-1.jpg");
  });

  it("shows the out-of-service banner and maintenance task ids for a critical failure", async () => {
    mockApi();
    const failedCheck = checkFixture({
      overallStatus: "failed",
      items: [
        { ...CHECKLIST[0], ok: true, note: null, photoUrl: null },
        { ...CHECKLIST[1], ok: false, note: "Brakes soft", photoUrl: "/uploads/brakes-1.jpg" },
      ],
      maintenanceTaskId: "task-brake-1",
    });
    mocks.post.mockResolvedValue({
      check: failedCheck,
      criticalFailure: true,
      busBlocked: true,
      maintenanceTasks: [
        {
          id: "task-brake-1",
          taskType: "brake_inspection",
          priority: "critical",
          description:
            "Daily vehicle check: Brakes — Brakes soft (photo: /uploads/brakes-1.jpg, check: chk-1)",
          itemKey: "brakes",
        },
      ],
    });

    render(<VehicleCheckPage />);
    await screen.findByText("ABC 123");

    fireEvent.click(
      within(screen.getByTestId("check-item-tyres")).getByRole("button", { name: "Pass" }),
    );
    await chooseFailWithNoteAndPhoto("brakes", "Brakes soft", "/uploads/brakes-1.jpg", "brakes.jpg");

    const submit = screen.getByRole("button", { name: "Submit check" });
    await waitFor(() => expect(submit).not.toBeDisabled());
    fireEvent.click(submit);

    await waitFor(() =>
      expect(mocks.post).toHaveBeenCalledWith("/vehicle-checks", {
        busId: "bus-1",
        checkDate: "2026-12-29",
        items: [
          { key: "tyres", ok: true },
          {
            key: "brakes",
            ok: false,
            note: "Brakes soft",
            photoUrl: "/uploads/brakes-1.jpg",
          },
        ],
      }),
    );

    expect(
      await screen.findByText(
        "A critical item failed — this bus is out of service until the workshop clears it.",
      ),
    ).toBeInTheDocument();
    expect(screen.getByText("task-brake-1")).toBeInTheDocument();
    expect(screen.getByText("Check failed")).toBeInTheDocument();
  });

  it("shows the summary of an existing check for today and can open a new check form", async () => {
    mockApi({
      myBus: {
        date: "2026-12-29",
        bus: BUS,
        leg: LEG,
        checklist: CHECKLIST,
        check: checkFixture(),
      },
    });

    render(<VehicleCheckPage />);
    expect(await screen.findByText("ABC 123")).toBeInTheDocument();

    expect(screen.getByTestId("check-summary")).toBeInTheDocument();
    expect(screen.getByText("Today's check")).toBeInTheDocument();
    expect(screen.getByText("Passed")).toBeInTheDocument();
    expect(screen.getAllByText("Pass")).toHaveLength(2);
    expect(screen.queryByTestId("check-form")).toBeNull();
    expect(mocks.post).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: "Submit another check" }));
    expect(screen.getByTestId("check-form")).toBeInTheDocument();
    expect(screen.queryByTestId("check-summary")).toBeNull();
    expect(screen.getByRole("button", { name: "Submit check" })).toBeDisabled();
  });

  it("shows a server error when the submit fails", async () => {
    mockApi();
    mocks.post.mockRejectedValue(new Error("Validation failed"));
    render(<VehicleCheckPage />);
    await screen.findByText("ABC 123");

    for (const key of ["tyres", "brakes"]) {
      fireEvent.click(
        within(screen.getByTestId(`check-item-${key}`)).getByRole("button", { name: "Pass" }),
      );
    }
    const submit = screen.getByRole("button", { name: "Submit check" });
    await waitFor(() => expect(submit).not.toBeDisabled());
    fireEvent.click(submit);

    expect(await screen.findByRole("alert")).toHaveTextContent("Validation failed");
    expect(screen.getByTestId("check-form")).toBeInTheDocument();
  });
});

describe("D28 vehicle check page — manager and admin", () => {
  it("shows recent checks for managers and clears a failed check with an optional note", async () => {
    setUser(["operationsRead"]);
    const failedRow = {
      ...checkFixture({
        id: "chk-9",
        checkDate: "2026-12-28",
        overallStatus: "failed",
        maintenanceTaskId: "task-brake-9",
        items: [
          { ...CHECKLIST[0], ok: true, note: null, photoUrl: null },
          { ...CHECKLIST[1], ok: false, note: "Brakes soft", photoUrl: "/uploads/brakes-9.jpg" },
        ],
      }),
      plateNumber: "XYZ 999",
      vehicleType: "Bus",
      driverName: "Ali Hassan",
    };
    mockApi({
      myBus: { date: "2026-12-29", bus: null, leg: null, checklist: CHECKLIST, check: null },
      recent: [failedRow],
    });
    mocks.post.mockResolvedValue({
      ...failedRow,
      clearedAt: "2026-12-29T08:00:00.000Z",
      clearedBy: "mgr-1",
      clearNote: "Brake pads replaced",
    });

    render(<VehicleCheckPage />);

    expect(await screen.findByText("No bus assigned to you today")).toBeInTheDocument();
    expect(await screen.findByText("XYZ 999")).toBeInTheDocument();
    expect(mocks.get).toHaveBeenCalledWith("/vehicle-checks");
    expect(screen.getByText(/Ali Hassan/)).toBeInTheDocument();
    expect(screen.getByText("Failed")).toBeInTheDocument();
    expect(screen.getByText("Not cleared")).toBeInTheDocument();

    const row = screen.getByTestId("recent-check-chk-9");
    expect(within(row).getByText(/task-brake-9/)).toBeInTheDocument();

    fireEvent.change(within(row).getByLabelText("Clearance note (optional)"), {
      target: { value: "Brake pads replaced" },
    });
    const clearBtn = within(row).getByRole("button", { name: "Clear" });
    fireEvent.click(clearBtn);

    await waitFor(() =>
      expect(mocks.post).toHaveBeenCalledWith("/vehicle-checks/chk-9/clear", {
        note: "Brake pads replaced",
      }),
    );
    await waitFor(() =>
      expect(within(row).queryByRole("button", { name: "Clear" })).toBeNull(),
    );
    expect(within(row).getByText("Cleared")).toBeInTheDocument();
    expect(within(row).queryByText("Not cleared")).toBeNull();
    expect(screen.queryByTestId("checklist-settings")).toBeNull();
  });

  it("lets a company admin edit the checklist and saves it through company settings", async () => {
    setUser(["userAdmin"]);
    mockApi();
    render(<VehicleCheckPage />);
    await screen.findByText("ABC 123");

    expect(screen.getByTestId("checklist-settings")).toBeInTheDocument();
    const tyresRow = screen.getByTestId("settings-row-0");
    fireEvent.change(within(tyresRow).getByLabelText("Label (English)"), {
      target: { value: "Tyre condition" },
    });

    fireEvent.click(screen.getByRole("button", { name: "Add item" }));
    const newRow = screen.getByTestId("settings-row-2");
    fireEvent.change(within(newRow).getByLabelText("Label (English)"), {
      target: { value: "Seat belts" },
    });
    fireEvent.change(within(newRow).getByLabelText("Label (Arabic)"), {
      target: { value: "أحزمة الأمان" },
    });
    fireEvent.click(within(newRow).getByRole("checkbox"));

    fireEvent.click(screen.getByRole("button", { name: "Save checklist" }));

    await waitFor(() =>
      expect(mocks.put).toHaveBeenCalledWith("/settings/company", {
        trip: {
          vehicleChecklist: [
            { key: "tyres", label: "Tyre condition", labelAr: "الإطارات", critical: false },
            { key: "brakes", label: "Brakes", labelAr: "الفرامل", critical: true },
            { key: "seat_belts", label: "Seat belts", labelAr: "أحزمة الأمان", critical: true },
          ],
        },
      }),
    );
    expect(await screen.findByText("Checklist saved.")).toBeInTheDocument();
  });
});
