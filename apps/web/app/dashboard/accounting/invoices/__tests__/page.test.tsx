import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import InvoicesPage from "@/app/dashboard/accounting/invoices/page";

vi.mock("next/navigation", () => ({
  useSearchParams: () => ({ get: () => null }),
}));

const mockFetch = vi.fn();
vi.stubGlobal("fetch", mockFetch);

const invoiceDetail = {
  id: "inv-1",
  invoiceNumber: "INV-2026-0020",
  customerName: "Demo Transport",
  invoiceDate: "2026-12-15",
  dueDate: "2026-12-29",
  status: "draft",
  priceIncludesVat: false,
  subtotal: 4600,
  taxAmount: 690,
  total: 5290,
  paidAmount: 0,
  lineItems: [],
};

function ok(data: any, meta?: any) {
  return { json: async () => ({ success: true, data, meta }) };
}
function fail(message: string) {
  return { json: async () => ({ success: false, error: { message } }) };
}

beforeEach(() => {
  mockFetch.mockReset();
  vi.stubGlobal("localStorage", {
    getItem: () => "token",
    setItem: () => {},
    removeItem: () => {},
  });
});

describe("invoice VAT basis actions (C4)", () => {
  it("offers the VAT basis on New Invoice and shows server errors", async () => {
    mockFetch.mockImplementation((url: any, init?: any) => {
      const href = String(url);
      if (href.includes("/settings/company")) return Promise.resolve(ok({ trip: { vatRate: 15, priceIncludesVat: false } }));
      if (href.endsWith("/accounts")) return Promise.resolve(ok({ tree: [] }));
      if (init?.method === "POST" && href.endsWith("/accounting/invoices")) return Promise.resolve(fail("vat_reason is required"));
      return Promise.resolve(ok([], { total: 0, page: 1, pageSize: 20 }));
    });

    const { container } = render(<InvoicesPage />);
    fireEvent.click(await screen.findByRole("button", { name: "New Invoice" }));
    expect(screen.getByText("Add VAT on top of unit prices")).toBeTruthy();
    // B24: company "Selling prices include VAT" is OFF, so VAT is added on top
    // and the "Add VAT on top of unit prices" option starts ticked.
    const vatCheckbox = screen.getByRole("checkbox") as HTMLInputElement;
    expect(vatCheckbox.checked).toBe(true);

    const customerInput = container.querySelector("form input") as HTMLInputElement;
    fireEvent.change(customerInput, { target: { value: "Demo Transport" } });
    fireEvent.change(screen.getByPlaceholderText("Service description"), { target: { value: "Trip transport" } });
    fireEvent.click(screen.getByRole("button", { name: "Create Invoice" }));

    expect(await screen.findByRole("alert")).toHaveTextContent("vat_reason is required");
    const createCall = mockFetch.mock.calls.find(([, init]: any[]) => init?.method === "POST");
    expect(JSON.parse(createCall![1].body).price_includes_vat).toBe(false);
  });

  it("leaves Add-VAT-on-top unticked and posts VAT-inclusive when the company setting includes VAT", async () => {
    mockFetch.mockImplementation((url: any, init?: any) => {
      const href = String(url);
      if (href.includes("/settings/company")) return Promise.resolve(ok({ trip: { vatRate: 15, priceIncludesVat: true } }));
      if (href.endsWith("/accounts")) return Promise.resolve(ok({ tree: [] }));
      if (init?.method === "POST" && href.endsWith("/accounting/invoices")) return Promise.resolve(ok({ id: "inv-new" }));
      return Promise.resolve(ok([], { total: 0, page: 1, pageSize: 20 }));
    });

    const { container } = render(<InvoicesPage />);
    // Wait for the mount-time fetches (invoices + company VAT) to settle so
    // openCreate captures the loaded company setting, not the default.
    await waitFor(() => expect(screen.queryByText(/Loading invoices/)).toBeNull());
    fireEvent.click(screen.getByRole("button", { name: "New Invoice" }));
    // B24: company prices already include VAT, so "Add VAT on top" is unticked.
    const vatCheckbox = screen.getByRole("checkbox") as HTMLInputElement;
    expect(vatCheckbox.checked).toBe(false);

    const customerInput = container.querySelector("form input") as HTMLInputElement;
    fireEvent.change(customerInput, { target: { value: "Demo Transport" } });
    fireEvent.change(screen.getByPlaceholderText("Service description"), { target: { value: "Trip transport" } });
    fireEvent.click(screen.getByRole("button", { name: "Create Invoice" }));

    await waitFor(() => {
      const createCall = mockFetch.mock.calls.find(([, init]: any[]) => init?.method === "POST");
      expect(createCall).toBeTruthy();
      expect(JSON.parse(createCall![1].body).price_includes_vat).toBe(true);
    });
  });

  it("shows a failed Switch VAT basis response instead of silently doing nothing", async () => {
    mockFetch.mockImplementation((url: any, init?: any) => {
      const href = String(url);
      if (href.includes("/settings/company")) return Promise.resolve(ok({ trip: { vatRate: 15, priceIncludesVat: false } }));
      if (init?.method === "PATCH") return Promise.resolve(fail("column vat_reason does not exist"));
      if (href.endsWith("/accounting/invoices/inv-1")) return Promise.resolve(ok(invoiceDetail));
      return Promise.resolve(ok([invoiceDetail], { total: 1, page: 1, pageSize: 20 }));
    });

    render(<InvoicesPage />);
    fireEvent.click(await screen.findByText("INV-2026-0020"));
    fireEvent.click(await screen.findByRole("button", { name: "Switch VAT basis" }));

    expect(await screen.findByRole("alert")).toHaveTextContent("column vat_reason does not exist");
  });
});
