import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import TravelTimesCard from "@/app/dashboard/company/settings/TravelTimesCard";

const mocks = vi.hoisted(() => ({
  get: vi.fn(),
  post: vi.fn(),
  delete: vi.fn(),
}));

vi.mock("@/services/api", () => ({
  api: {
    get: mocks.get,
    post: mocks.post,
    delete: mocks.delete,
  },
}));

const locations = [
  { id: "loc-jed", code: "JED", name: "King Abdulaziz International Airport", city: "Jeddah", type: "airport" },
  { id: "loc-makkah", code: null, name: "Makkah", city: "Makkah", type: "other" },
];

const travelRow = {
  id: "tt-1",
  minutes: 90,
  vehicleType: "Bus",
  fromLocation: { id: "loc-jed", code: "JED", name: "King Abdulaziz International Airport", city: "Jeddah" },
  toLocation: { id: "loc-makkah", code: null, name: "Makkah", city: "Makkah" },
};

let travelRows: typeof travelRow[] = [];

beforeEach(() => {
  vi.clearAllMocks();
  travelRows = [];
  mocks.get.mockImplementation((url: string) => {
    if (url.startsWith("/settings/locations")) return Promise.resolve(locations);
    if (url.startsWith("/settings/travel-times")) return Promise.resolve(travelRows);
    return Promise.resolve([]);
  });
});

describe("TravelTimesCard", () => {
  it("lists configured drive times", async () => {
    travelRows = [travelRow];
    render(<TravelTimesCard />);

    expect(
      await screen.findByRole("cell", { name: "[JED] King Abdulaziz International Airport — Jeddah" })
    ).toBeInTheDocument();
    expect(screen.getAllByText("Makkah").length).toBeGreaterThan(0);
    expect(screen.getByText("90")).toBeInTheDocument();
  });

  it("adds a tenant drive time and refreshes the list", async () => {
    mocks.post.mockImplementation(() => {
      travelRows = [travelRow];
      return Promise.resolve({ id: "tt-1" });
    });
    render(<TravelTimesCard />);

    await screen.findByLabelText("From");
    fireEvent.change(screen.getByLabelText("From"), { target: { value: "loc-jed" } });
    fireEvent.change(screen.getByLabelText("To"), { target: { value: "loc-makkah" } });
    fireEvent.change(screen.getByLabelText("Minutes"), { target: { value: "90" } });
    fireEvent.click(screen.getByRole("button", { name: /Add drive time/i }));

    await waitFor(() =>
      expect(mocks.post).toHaveBeenCalledWith("/settings/travel-times", {
        fromLocationId: "loc-jed",
        toLocationId: "loc-makkah",
        minutes: 90,
      })
    );
    expect(await screen.findByText("90")).toBeInTheDocument();
  });

  it("adds a vehicle-specific drive time (C3)", async () => {
    mocks.post.mockImplementation(() => {
      travelRows = [travelRow];
      return Promise.resolve({ id: "tt-1" });
    });
    render(<TravelTimesCard />);

    await screen.findByLabelText("From");
    fireEvent.change(screen.getByLabelText("From"), { target: { value: "loc-jed" } });
    fireEvent.change(screen.getByLabelText("To"), { target: { value: "loc-makkah" } });
    fireEvent.change(screen.getByLabelText("Vehicle type"), { target: { value: "Bus" } });
    fireEvent.change(screen.getByLabelText("Minutes"), { target: { value: "90" } });
    fireEvent.click(screen.getByRole("button", { name: /Add drive time/i }));

    await waitFor(() =>
      expect(mocks.post).toHaveBeenCalledWith("/settings/travel-times", {
        fromLocationId: "loc-jed",
        toLocationId: "loc-makkah",
        minutes: 90,
        vehicleType: "Bus",
      })
    );
    // The table shows which vehicle type the row applies to.
    expect(await screen.findByRole("cell", { name: "Bus" })).toBeInTheDocument();
  });

  it("blocks a same-origin drive time before calling the API", async () => {
    render(<TravelTimesCard />);

    await screen.findByLabelText("From");
    fireEvent.change(screen.getByLabelText("From"), { target: { value: "loc-jed" } });
    fireEvent.change(screen.getByLabelText("To"), { target: { value: "loc-jed" } });
    fireEvent.change(screen.getByLabelText("Minutes"), { target: { value: "45" } });
    fireEvent.click(screen.getByRole("button", { name: /Add drive time/i }));

    expect(await screen.findByRole("alert")).toHaveTextContent("Origin and destination must be different.");
    expect(mocks.post).not.toHaveBeenCalled();
  });

  it("deletes a drive time", async () => {
    travelRows = [travelRow];
    mocks.delete.mockResolvedValue({ id: "tt-1", deleted: true });
    render(<TravelTimesCard />);

    await screen.findByText("90");
    fireEvent.click(screen.getByRole("button", { name: "Delete drive time" }));

    await waitFor(() =>
      expect(mocks.delete).toHaveBeenCalledWith("/settings/travel-times/tt-1")
    );
    await waitFor(() => expect(screen.queryByText("90")).not.toBeInTheDocument());
  });
});
