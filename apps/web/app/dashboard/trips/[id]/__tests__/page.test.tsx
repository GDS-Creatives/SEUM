import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import TripDetailPage from "@/app/dashboard/trips/[id]/page";
import { translate } from "@/lib/i18n";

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
