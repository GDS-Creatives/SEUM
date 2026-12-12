import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import AllowanceRulesCard from "@/app/dashboard/company/settings/AllowanceRulesCard";

const mocks = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn(), patch: vi.fn(), delete: vi.fn() }));
vi.mock("@/services/api", () => ({ api: { get: mocks.get, post: mocks.post, patch: mocks.patch, delete: mocks.delete } }));

const rule = {
  id: "rule-1", legType: "intercity", fromCity: "Makkah", toCity: "Madinah",
  amount: 120, overnight: true, isActive: true,
};
let rows: (typeof rule)[] = [];

beforeEach(() => {
  vi.clearAllMocks();
  rows = [rule];
  mocks.get.mockImplementation((url: string) => {
    if (url.startsWith("/settings/allowance-rules")) return Promise.resolve(rows);
    if (url.startsWith("/settings/locations")) return Promise.resolve([]);
    return Promise.resolve([]);
  });
  mocks.post.mockResolvedValue(rule);
  mocks.patch.mockResolvedValue(rule);
  mocks.delete.mockResolvedValue({ id: "rule-1" });
  vi.stubGlobal("confirm", vi.fn(() => true));
});

describe("AllowanceRulesCard", () => {
  it("lists allowance rules with overnight scope", async () => {
    render(<AllowanceRulesCard />);
    expect(await screen.findByText("Makkah → Madinah")).toBeInTheDocument();
    expect(screen.getByRole("cell", { name: "Overnight only" })).toBeInTheDocument();
    expect(screen.getByText("120 SAR")).toBeInTheDocument();
  });

  it("adds a general allowance rule", async () => {
    render(<AllowanceRulesCard />);
    await screen.findByText("Makkah → Madinah");
    fireEvent.change(screen.getByLabelText("Amount (SAR)"), { target: { value: "50" } });
    fireEvent.click(screen.getByRole("button", { name: "Add allowance rule" }));

    await waitFor(() => expect(mocks.post).toHaveBeenCalledWith("/settings/allowance-rules", {
      legType: "arrival", fromCity: null, toCity: null, amount: 50, overnight: null, isActive: true,
    }));
    expect(await screen.findByText("Allowance rule saved.")).toBeInTheDocument();
  });

  it("blocks a negative amount before calling the API", async () => {
    render(<AllowanceRulesCard />);
    await screen.findByText("Makkah → Madinah");
    fireEvent.change(screen.getByLabelText("Amount (SAR)"), { target: { value: "-1" } });
    fireEvent.click(screen.getByRole("button", { name: "Add allowance rule" }));

    expect(await screen.findByRole("alert")).toHaveTextContent("Enter an amount of zero or more.");
    expect(mocks.post).not.toHaveBeenCalled();
  });

  it("edits an allowance rule", async () => {
    render(<AllowanceRulesCard />);
    fireEvent.click(await screen.findByRole("button", { name: "Edit allowance rule rule-1" }));
    fireEvent.change(screen.getByLabelText("Amount (SAR)"), { target: { value: "125" } });
    fireEvent.click(screen.getByRole("button", { name: "Save allowance rule" }));

    await waitFor(() => expect(mocks.patch).toHaveBeenCalledWith("/settings/allowance-rules/rule-1", expect.objectContaining({
      amount: 125, overnight: true, fromCity: "Makkah", toCity: "Madinah",
    })));
  });

  it("deletes an allowance rule after confirmation", async () => {
    render(<AllowanceRulesCard />);
    fireEvent.click(await screen.findByRole("button", { name: "Delete allowance rule rule-1" }));

    await waitFor(() => expect(mocks.delete).toHaveBeenCalledWith("/settings/allowance-rules/rule-1"));
    await waitFor(() => expect(screen.queryByText("Makkah → Madinah")).not.toBeInTheDocument());
  });
});
