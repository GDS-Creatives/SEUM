import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, waitFor, fireEvent } from "@testing-library/react";
import BookingImportPage from "../../app/dashboard/bookings/import/page";

const mockFetch = vi.fn();
global.fetch = mockFetch as any;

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

async function chooseFileAndImport() {
  render(<BookingImportPage />);
  const input = document.querySelector('input[type="file"]') as HTMLInputElement;
  const file = new File(["dummy"], "bookings.xlsx", {
    type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  });
  fireEvent.change(input, { target: { files: [file] } });
  fireEvent.click(screen.getByRole("button", { name: /^Import/ }));
}

describe("BookingImportPage duplicates warning (B35)", () => {
  it("renders skipped duplicate rows with row number, linked booking reference and reasons", async () => {
    mockFetch.mockResolvedValueOnce(jsonRes({
      success: true,
      data: {
        success: true,
        totalRows: 3,
        validRows: 3,
        errors: [],
        created: [{ bookingReference: "BK-2026-0006", row: 3, customerName: "Ahmed" }],
        createdCount: 1,
        duplicates: [
          {
            row: 2,
            bookingId: "bk-5",
            bookingReference: "BK-2026-0005",
            reasons: ["Same group number", "Same arrival flight on same date"],
          },
          {
            row: 4,
            bookingId: "bk-7",
            bookingReference: "BK-2026-0007",
            reasons: ["Same Nusuk group number"],
          },
        ],
      },
    }, 201));

    await chooseFileAndImport();

    expect(await screen.findByText("Duplicate Rows Skipped")).toBeTruthy();
    expect(screen.getByTestId("import-duplicates")).toBeTruthy();
    expect(screen.getByText(/These rows matched an existing booking/)).toBeTruthy();

    // Skipped rows are clearly flagged while the created-count summary stays visible.
    expect(screen.getByText(/2 duplicate row\(s\) were skipped and not imported\./)).toBeTruthy();
    expect(screen.getByText(/Successfully imported/).textContent).toContain("1");

    // Row numbers and translated reasons.
    expect(screen.getByText("#2")).toBeTruthy();
    expect(screen.getByText("#4")).toBeTruthy();
    expect(screen.getByText(/Same group number; Same arrival flight on same date/)).toBeTruthy();
    expect(screen.getByText(/Same Nusuk group number/)).toBeTruthy();

    // Each duplicate links to the existing booking with an "Open existing" action.
    const link2 = screen.getByRole("link", { name: /BK-2026-0005.*Open existing/ });
    expect(link2).toHaveAttribute("href", "/dashboard/bookings/bk-5");
    const link4 = screen.getByRole("link", { name: /BK-2026-0007.*Open existing/ });
    expect(link4).toHaveAttribute("href", "/dashboard/bookings/bk-7");

    // Created booking summary still links to the pending-approval queue.
    expect(screen.getByText("BK-2026-0006")).toBeTruthy();

    const postCall = mockFetch.mock.calls.find((c: any[]) => String(c[0]).endsWith("/bookings/import"));
    expect(postCall).toBeTruthy();
    expect(postCall![1]?.method).toBe("POST");
  });

  it("hides the duplicates section when the import has no duplicate rows", async () => {
    mockFetch.mockResolvedValueOnce(jsonRes({
      success: true,
      data: {
        success: true,
        totalRows: 1,
        validRows: 1,
        errors: [],
        created: [{ bookingReference: "BK-2026-0008", row: 2, customerName: "Ahmed" }],
        createdCount: 1,
        duplicates: [],
      },
    }, 201));

    await chooseFileAndImport();

    await waitFor(() => expect(screen.getByText(/Successfully imported/)).toBeTruthy());
    expect(screen.queryByText("Duplicate Rows Skipped")).toBeNull();
    expect(screen.queryByTestId("import-duplicates")).toBeNull();
    expect(screen.queryByText(/duplicate row\(s\) were skipped/)).toBeNull();
  });
});
