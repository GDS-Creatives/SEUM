import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import SeasonsCard from "@/app/dashboard/company/settings/SeasonsCard";

const mocks = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn(), patch: vi.fn(), delete: vi.fn() }));
vi.mock("@/services/api", () => ({ api: { get: mocks.get, post: mocks.post, patch: mocks.patch, delete: mocks.delete } }));

const season = {
  id: "s-1", name: "Normal", nameEn: "Normal", nameAr: "العادي",
  startDate: "2027-01-01", endDate: "2027-01-31", isRecurring: false,
  hijriStart: null, hijriEnd: null, priority: 0, isActive: true,
};
let rows: (typeof season)[] = [];

beforeEach(() => {
  vi.clearAllMocks();
  rows = [season];
  mocks.get.mockImplementation(() => Promise.resolve(rows));
  mocks.post.mockResolvedValue(season);
  mocks.patch.mockResolvedValue(season);
  mocks.delete.mockResolvedValue({ id: "s-1" });
  vi.stubGlobal("confirm", vi.fn(() => true));
});

describe("SeasonsCard", () => {
  it("lists configured bilingual seasons", async () => {
    render(<SeasonsCard />);
    expect(await screen.findByRole("cell", { name: "Normal" })).toBeInTheDocument();
    expect(screen.getByRole("cell", { name: "العادي" })).toBeInTheDocument();
    expect(screen.getByText("2027-01-01 → 2027-01-31")).toBeInTheDocument();
  });

  it("adds a yearly season", async () => {
    render(<SeasonsCard />);
    await screen.findByRole("cell", { name: "Normal" });
    fireEvent.change(screen.getByLabelText("Name (English)"), { target: { value: "Ramadan" } });
    fireEvent.change(screen.getByLabelText("Name (Arabic)"), { target: { value: "رمضان" } });
    fireEvent.change(screen.getByLabelText("Start date"), { target: { value: "2027-02-10" } });
    fireEvent.change(screen.getByLabelText("End date"), { target: { value: "2027-03-12" } });
    fireEvent.click(screen.getByRole("button", { name: "Add season" }));

    await waitFor(() => expect(mocks.post).toHaveBeenCalledWith("/operations/seasons", expect.objectContaining({
      nameEn: "Ramadan", nameAr: "رمضان", startDate: "2027-02-10", endDate: "2027-03-12", priority: 0, isActive: true,
    })));
    expect(await screen.findByText("Season saved.")).toBeInTheDocument();
  });

  it("blocks an invalid date range before calling the API", async () => {
    render(<SeasonsCard />);
    await screen.findByRole("cell", { name: "Normal" });
    fireEvent.change(screen.getByLabelText("Name (English)"), { target: { value: "Invalid" } });
    fireEvent.change(screen.getByLabelText("Start date"), { target: { value: "2027-03-01" } });
    fireEvent.change(screen.getByLabelText("End date"), { target: { value: "2027-02-01" } });
    fireEvent.click(screen.getByRole("button", { name: "Add season" }));

    expect(await screen.findByRole("alert")).toHaveTextContent("End date must be on or after the start date.");
    expect(mocks.post).not.toHaveBeenCalled();
  });

  it("edits an existing season", async () => {
    render(<SeasonsCard />);
    fireEvent.click(await screen.findByRole("button", { name: "Edit Normal" }));
    fireEvent.change(screen.getByLabelText("Name (English)"), { target: { value: "Normal 2027" } });
    fireEvent.click(screen.getByRole("button", { name: "Save season" }));

    await waitFor(() => expect(mocks.patch).toHaveBeenCalledWith("/operations/seasons/s-1", expect.objectContaining({
      nameEn: "Normal 2027", startDate: "2027-01-01", endDate: "2027-01-31",
    })));
  });

  it("deletes a season after confirmation", async () => {
    render(<SeasonsCard />);
    fireEvent.click(await screen.findByRole("button", { name: "Delete Normal" }));

    await waitFor(() => expect(mocks.delete).toHaveBeenCalledWith("/operations/seasons/s-1"));
    await waitFor(() => expect(screen.queryByRole("cell", { name: "Normal" })).not.toBeInTheDocument());
  });

  it("is view-only in Company Settings (C2)", async () => {
    render(<SeasonsCard readOnly />);
    expect(await screen.findByRole("cell", { name: "Normal" })).toBeInTheDocument();
    expect(screen.getByText(/managed by the SEUM Super Admin/i)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Add season" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Edit Normal" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Delete Normal" })).not.toBeInTheDocument();
  });

  it("manages a company's seasons from the Super Admin company screen (C2)", async () => {
    render(<SeasonsCard tenantId="company-42" />);
    await screen.findByRole("cell", { name: "Normal" });

    expect(mocks.get).toHaveBeenCalledWith("/tenants/company-42/seasons?pageSize=100");

    fireEvent.change(screen.getByLabelText("Name (English)"), { target: { value: "Ramadan" } });
    fireEvent.change(screen.getByLabelText("Start date"), { target: { value: "2027-02-10" } });
    fireEvent.change(screen.getByLabelText("End date"), { target: { value: "2027-03-12" } });
    fireEvent.click(screen.getByRole("button", { name: "Add season" }));

    await waitFor(() => expect(mocks.post).toHaveBeenCalledWith(
      "/tenants/company-42/seasons",
      expect.objectContaining({ nameEn: "Ramadan", startDate: "2027-02-10", endDate: "2027-03-12" }),
    ));
  });
});
