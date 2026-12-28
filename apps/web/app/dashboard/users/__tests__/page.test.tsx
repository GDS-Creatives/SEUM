import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import UsersPage from "@/app/dashboard/users/page";

const mocks = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn(), patch: vi.fn(), delete: vi.fn() }));
vi.mock("@/services/api", () => ({
  api: { get: mocks.get, post: mocks.post, patch: mocks.patch, delete: mocks.delete },
}));

const baseUsers = [
  {
    id: "u-1",
    tenant_id: "t-1",
    email: "admin@demo.com",
    name: "Admin User",
    roles: ["company_admin"],
    agent_id: null,
    is_active: true,
    created_at: "2026-12-01T10:00:00Z",
    tenant_name: "Demo Transport",
  },
];

const agentUser = {
  id: "u-2",
  tenant_id: "t-1",
  email: "agent@alnoor.com",
  name: "Al Noor Login",
  roles: ["agent"],
  agent_id: "agent-1",
  is_active: true,
  created_at: "2026-12-02T10:00:00Z",
  tenant_name: "Demo Transport",
};

const agents = [
  { id: "agent-1", name: "Al Noor Travel", companyName: "Al Noor Travel Co", displayName: "Al Noor Travel Co" },
  { id: "agent-2", name: "Gulf Tours", companyName: "Gulf Tours", displayName: "Gulf Tours" },
];

beforeEach(() => {
  vi.clearAllMocks();
  mocks.get.mockImplementation((url: string) => {
    if (url.startsWith("/users")) return Promise.resolve([...baseUsers, agentUser]);
    if (url.startsWith("/agents")) return Promise.resolve(agents);
    if (url.startsWith("/tenants")) return Promise.resolve([{ id: "t-1", name: "Demo Transport" }]);
    return Promise.resolve([]);
  });
  mocks.post.mockResolvedValue({ id: "u-3" });
  mocks.patch.mockResolvedValue({ id: "u-2" });
  vi.stubGlobal("localStorage", {
    getItem: () => null,
    setItem: () => {},
    removeItem: () => {},
  });
});

describe("UsersPage agent accounts (D9)", () => {
  it("offers the Agent role and requires an agent company before creating the login", async () => {
    const { container } = render(<UsersPage />);
    await waitFor(() => expect(screen.getByText("Admin User")).toBeInTheDocument());

    fireEvent.click(screen.getByRole("button", { name: /Add New User/ }));
    const agentCheckbox = screen.getByRole("checkbox", { name: "Agent" });
    fireEvent.click(agentCheckbox);
    expect(screen.getByText("Agent company *")).toBeInTheDocument();

    fireEvent.change(screen.getByPlaceholderText("e.g. John Doe"), { target: { value: "Agent Login" } });
    fireEvent.change(screen.getByPlaceholderText("user@example.com"), { target: { value: "agent2@example.com" } });
    fireEvent.change(screen.getByPlaceholderText("Min 8 characters"), { target: { value: "Secret123!" } });

    fireEvent.click(screen.getByRole("button", { name: "Create User" }));
    await waitFor(() =>
      expect(screen.getByText("Choose the agent company this login belongs to.")).toBeInTheDocument(),
    );
    expect(mocks.post).not.toHaveBeenCalled();

    const selects = screen.getAllByRole("combobox");
    const agentSelect = selects[selects.length - 1] as HTMLSelectElement;
    fireEvent.change(agentSelect, { target: { value: "agent-2" } });
    fireEvent.click(screen.getByRole("button", { name: "Create User" }));

    await waitFor(() => expect(mocks.post).toHaveBeenCalled());
    expect(mocks.post).toHaveBeenCalledWith(
      "/auth/register",
      expect.objectContaining({ roles: ["agent"], agentId: "agent-2", email: "agent2@example.com" }),
    );
    expect(container).toBeTruthy();
  });

  it("keeps the linked agent company when editing an agent login", async () => {
    render(<UsersPage />);
    await waitFor(() => expect(screen.getByText("Al Noor Login")).toBeInTheDocument());
    expect(screen.getAllByText("Agent").length).toBeGreaterThanOrEqual(1);

    const row = screen.getByText("Al Noor Login").closest("tr") as HTMLElement;
    fireEvent.click(within(row).getByTitle("Edit user"));
    expect(screen.getByText("Agent company *")).toBeInTheDocument();
    const selects = screen.getAllByRole("combobox");
    const agentSelect = selects[selects.length - 1] as HTMLSelectElement;
    expect(agentSelect.value).toBe("agent-1");

    fireEvent.click(screen.getByRole("button", { name: "Save Changes" }));

    await waitFor(() => expect(mocks.patch).toHaveBeenCalled());
    expect(mocks.patch).toHaveBeenCalledWith(
      "/users/u-2",
      expect.objectContaining({ agentId: "agent-1" }),
    );
  });
});
