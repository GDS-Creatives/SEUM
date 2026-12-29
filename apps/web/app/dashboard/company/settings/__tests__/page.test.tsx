import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import CompanySettingsPage from "@/app/dashboard/company/settings/page";
import { dictionaries } from "@/lib/i18n";
import { assignmentChangesEn, assignmentChangesAr } from "@/lib/i18n/dict.assignmentChanges";

Object.assign(dictionaries.en, assignmentChangesEn);
Object.assign(dictionaries.ar, assignmentChangesAr);

const mocks = vi.hoisted(() => ({
  get: vi.fn(), post: vi.fn(), put: vi.fn(), patch: vi.fn(), delete: vi.fn(),
}));
vi.mock("@/services/api", () => ({
  api: { get: mocks.get, post: mocks.post, put: mocks.put, patch: mocks.patch, delete: mocks.delete },
}));

const settings = {
  exitBufferMin: { JED: 90, MED: 60, default: 60 },
  checkInMin: { international: 240, domestic: 120 },
  departureBufferMin: { international: 240, domestic: 120 },
  seatCapacity: { Bus: 45, Coaster: 22, Hiace: 13, Staria: 9, GMC: 7, Sedan: 4 },
  legStartWindowMin: 30,
  maxDrivingHoursPerDay: 10,
  minRestHours: 9,
  breakWarningHours: 4,
  drivingRestOverridePolicy: "block",
  licenseWarningDays: 30,
  unassignedAlertHours: 12,
  assignmentApprovalRequired: false,
  driverReceiptReminderHours: 12,
  driverReceiptEscalationHours: 4,
  vatRate: 15,
  priceIncludesVat: false,
  sellerLegalName: null,
  sellerVatNumber: null,
  sellerAddress: null,
  sellerLogoUrl: null,
  fatooraApiUrl: null,
  fatooraClientId: null,
  fatooraClientSecret: null,
  fatooraClientSecretSet: false,
  fatooraEnvironment: "sandbox",
  timezone: "Asia/Riyadh",
};

beforeEach(() => {
  vi.clearAllMocks();
  mocks.get.mockImplementation((url: string) => {
    if (url.startsWith("/settings/company")) return Promise.resolve({ trip: settings });
    return Promise.resolve([]);
  });
});

describe("CompanySettingsPage — B9 no duplicate buffer sections", () => {
  it("shows a single departure-buffer section and no separate check-in card", async () => {
    render(<CompanySettingsPage />);

    // Departure buffers is the section the leg generator actually reads.
    expect(await screen.findByText("Departure buffers")).toBeInTheDocument();
    expect(screen.getAllByText("Departure buffers")).toHaveLength(1);

    // The old duplicate "Airport check-in" card is gone.
    expect(screen.queryByText("Airport check-in")).not.toBeInTheDocument();
    expect(screen.queryByLabelText("International", { selector: "#checkin-international" })).toBeNull();

    // The two real inputs are still there.
    expect(document.querySelector("#departure-international")).not.toBeNull();
    expect(document.querySelector("#departure-domestic")).not.toBeNull();
  });

  it("shows seller and Fatoora details read-only (C1)", async () => {
    render(<CompanySettingsPage />);

    expect(await screen.findByLabelText("Legal name")).toBeDisabled();
    expect(screen.getByLabelText("VAT registration number")).toBeDisabled();
    expect(screen.getByLabelText("Address")).toBeDisabled();
    expect(screen.getByLabelText("Client ID")).toBeDisabled();
    expect(screen.getByLabelText("Environment")).toBeDisabled();
    expect(screen.getAllByText(/edited by SEUM Super Admin/).length).toBeGreaterThanOrEqual(2);
    expect((screen.getByLabelText("Client secret") as HTMLInputElement).value).toBe("Not set");
  });

  it("shows only whether the Fatoora secret is set, never the secret itself (B17)", async () => {
    mocks.get.mockImplementation((url: string) => {
      if (url.startsWith("/settings/company")) {
        return Promise.resolve({ trip: { ...settings, fatooraClientSecret: null, fatooraClientSecretSet: true } });
      }
      return Promise.resolve([]);
    });
    render(<CompanySettingsPage />);

    const secret = (await screen.findByLabelText("Client secret")) as HTMLInputElement;
    expect(secret.value).toBe("Set (hidden)");
    expect(secret).toBeDisabled();
  });

  it("saves the require-assignment-approval toggle and driver receipt hours (D17/D27)", async () => {
    mocks.put.mockResolvedValue({
      trip: { ...settings, assignmentApprovalRequired: true, driverReceiptReminderHours: 12, driverReceiptEscalationHours: 4 },
    });
    render(<CompanySettingsPage />);
    await screen.findByText("Departure buffers");

    const toggle = screen.getByLabelText(/Require assignment approval/) as HTMLInputElement;
    expect(toggle.checked).toBe(false);
    fireEvent.click(toggle);
    expect(toggle.checked).toBe(true);

    expect(document.querySelector("#driver-receipt-reminder-hours")).not.toBeNull();
    expect(document.querySelector("#driver-receipt-escalation-hours")).not.toBeNull();

    fireEvent.click(screen.getByRole("button", { name: /Save changes/ }));
    await waitFor(() => expect(mocks.put).toHaveBeenCalled());
    const [url, payload] = mocks.put.mock.calls[0];
    expect(url).toBe("/settings/company");
    expect(payload.trip.assignmentApprovalRequired).toBe(true);
    expect(payload.trip.driverReceiptReminderHours).toBe(12);
    expect(payload.trip.driverReceiptEscalationHours).toBe(4);
  });

  it("saves the two-driver allowance policy and cancelled-leg turn policy (D20/D21)", async () => {
    mocks.get.mockImplementation((url: string) => {
      if (url.startsWith("/settings/company")) {
        return Promise.resolve({ trip: { ...settings, dualDriverAllowancePolicy: "split", cancelledLegTurnPolicy: "return_turn" } });
      }
      return Promise.resolve([]);
    });
    render(<CompanySettingsPage />);
    await screen.findByText("Departure buffers");

    const allowance = screen.getByLabelText("Two-driver allowance policy") as HTMLSelectElement;
    const turn = screen.getByLabelText("Cancelled leg driver turn") as HTMLSelectElement;
    expect(allowance.value).toBe("split");
    expect(turn.value).toBe("return_turn");
    expect(Array.from(allowance.options).map((o) => o.textContent)).toEqual([
      "Split between both drivers", "Full allowance for both", "First driver only",
    ]);
    expect(Array.from(turn.options).map((o) => o.textContent)).toEqual([
      "Give the driver his turn back", "Keep the turn used",
    ]);

    fireEvent.change(allowance, { target: { value: "full_both" } });
    fireEvent.change(turn, { target: { value: "keep" } });

    mocks.put.mockResolvedValue({
      trip: { ...settings, dualDriverAllowancePolicy: "full_both", cancelledLegTurnPolicy: "keep" },
    });
    fireEvent.click(screen.getByRole("button", { name: /Save changes/ }));
    await waitFor(() => expect(mocks.put).toHaveBeenCalled());
    const [url, payload] = mocks.put.mock.calls[0];
    expect(url).toBe("/settings/company");
    expect(payload.trip.dualDriverAllowancePolicy).toBe("full_both");
    expect(payload.trip.cancelledLegTurnPolicy).toBe("keep");
  });
});
