import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import DailyDispatchPage from "@/app/dashboard/trips/dispatch/page";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn() }),
}));

vi.mock("@/components/LegAssignModal", () => ({ default: () => null }));
vi.mock("@/components/DriverCalendarView", () => ({ default: () => null }));

const mockFetch = vi.fn();
vi.stubGlobal("fetch", mockFetch);

const today = new Date().toISOString().slice(0, 10);
const twoDaysLater = new Date(Date.now() + 2 * 86400000).toISOString().slice(0, 10);

function dispatchParams(): URLSearchParams[] {
  return mockFetch.mock.calls
    .map(([url]) => new URL(String(url)))
    .filter((url) => url.pathname.endsWith("/operations/dispatch"))
    .map((url) => url.searchParams);
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubGlobal("localStorage", {
    getItem: () => "mock-token",
    setItem: () => {},
    removeItem: () => {},
  });
  mockFetch.mockResolvedValue({
    json: () => Promise.resolve({ success: true, data: [], meta: { total: 0, page: 1, pageSize: 50 } }),
  });
});

describe("DailyDispatchPage date filters", () => {
  it("requests all upcoming legs without adding an end date by default", async () => {
    render(<DailyDispatchPage />);

    await waitFor(() => expect(dispatchParams()).toHaveLength(1));
    const params = dispatchParams()[0];
    expect(params.get("startDate")).toBe(today);
    expect(params.has("endDate")).toBe(false);
  });

  it("preserves an explicitly entered date range", async () => {
    const { container } = render(<DailyDispatchPage />);
    await waitFor(() => expect(dispatchParams()).toHaveLength(1));

    const dateInputs = container.querySelectorAll<HTMLInputElement>('input[type="date"]');
    expect(dateInputs).toHaveLength(2);
    fireEvent.change(dateInputs[0], { target: { value: "2026-12-01" } });
    fireEvent.change(dateInputs[1], { target: { value: "2026-12-15" } });

    await waitFor(() => {
      expect(dispatchParams().some((params) =>
        params.get("startDate") === "2026-12-01" && params.get("endDate") === "2026-12-15"
      )).toBe(true);
    });
  });

  it("keeps the Today and Today +2 shortcuts as bounded filters", async () => {
    render(<DailyDispatchPage />);
    await waitFor(() => expect(dispatchParams()).toHaveLength(1));

    fireEvent.click(screen.getByRole("button", { name: "Today +2" }));
    await waitFor(() => {
      expect(dispatchParams().some((params) =>
        params.get("startDate") === today && params.get("endDate") === twoDaysLater
      )).toBe(true);
    });

    fireEvent.click(screen.getByRole("button", { name: /^Today$/ }));
    await waitFor(() => {
      expect(dispatchParams().some((params) =>
        params.get("startDate") === today && params.get("endDate") === today
      )).toBe(true);
    });
  });
});
