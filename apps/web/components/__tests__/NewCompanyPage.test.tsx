import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, waitFor, fireEvent } from "@testing-library/react";
import NewCompanyPage from "@/app/dashboard/companies/new/page";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), back: vi.fn(), forward: vi.fn(), refresh: vi.fn(), replace: vi.fn(), prefetch: vi.fn() }),
  useParams: () => ({}),
  useSearchParams: () => new URLSearchParams(),
  usePathname: () => "/dashboard/companies/new",
}));

vi.mock("next/link", () => ({ default: ({ children, href, ...props }: any) => <a href={href} {...props}>{children}</a> }));

const mockApiPost = vi.fn();
vi.mock("@/services/api", () => ({
  api: {
    get: vi.fn(),
    post: (...args: any[]) => mockApiPost(...args),
    patch: vi.fn(),
    delete: vi.fn(),
  },
}));

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubGlobal("localStorage", {
    getItem: () => "mock-token", setItem: () => {}, removeItem: () => {},
  });
  mockApiPost.mockResolvedValue({ id: "new-tenant", name: "New Co", contactEmail: "a@b.com", isActive: true });
});

describe("NewCompanyPage — seller details", () => {
  it("renders seller details section with all fields", () => {
    render(<NewCompanyPage />);
    expect(screen.getByText("Seller / invoice details")).toBeDefined();
    expect(screen.getByText("Legal name")).toBeDefined();
    expect(screen.getByText("VAT number")).toBeDefined();
    expect(screen.getByText("Registered address")).toBeDefined();
    expect(screen.getByText("Invoice logo URL")).toBeDefined();
    expect(screen.getByText("Fatoora / ZATCA integration")).toBeDefined();
    expect(screen.getByText("Fatoora API URL")).toBeDefined();
    expect(screen.getByText("Client ID")).toBeDefined();
    expect(screen.getByText("Client secret")).toBeDefined();
    expect(screen.getByText("Environment")).toBeDefined();
  });

  it("includes seller fields in POST request on create", async () => {
    render(<NewCompanyPage />);
    fireEvent.change(screen.getByPlaceholderText("Company name"), { target: { value: "New Co" } });
    fireEvent.change(screen.getByPlaceholderText("admin@example.com"), { target: { value: "a@b.com" } });
    fireEvent.change(document.querySelector('input[name="sellerLegalName"]')!, { target: { value: "New Co Ltd" } });
    fireEvent.change(document.querySelector('input[name="sellerVatNumber"]')!, { target: { value: "300111111100003" } });
    fireEvent.change(document.querySelector('textarea[name="sellerAddress"]')!, { target: { value: "Riyadh" } });
    fireEvent.change(document.querySelector('input[name="fatooraApiUrl"]')!, { target: { value: "https://fatoora.example/api" } });
    fireEvent.change(document.querySelector('input[name="fatooraClientId"]')!, { target: { value: "client-1" } });
    fireEvent.change(document.querySelector('input[name="fatooraClientSecret"]')!, { target: { value: "new-secret" } });
    fireEvent.change(document.querySelector('select[name="fatooraEnvironment"]')!, { target: { value: "production" } });

    fireEvent.click(screen.getByRole("button", { name: "Create Company" }));
    await waitFor(() => {
      expect(mockApiPost).toHaveBeenCalledWith(
        "/tenants",
        expect.objectContaining({
          name: "New Co",
          contactEmail: "a@b.com",
          sellerLegalName: "New Co Ltd",
          sellerVatNumber: "300111111100003",
          sellerAddress: "Riyadh",
          fatooraApiUrl: "https://fatoora.example/api",
          fatooraClientId: "client-1",
          fatooraClientSecret: "new-secret",
          fatooraEnvironment: "production",
        }),
      );
    });
  });

  it("sends empty seller fields as empty strings", async () => {
    render(<NewCompanyPage />);
    fireEvent.change(screen.getByPlaceholderText("Company name"), { target: { value: "New Co" } });
    fireEvent.change(screen.getByPlaceholderText("admin@example.com"), { target: { value: "a@b.com" } });

    fireEvent.click(screen.getByRole("button", { name: "Create Company" }));
    await waitFor(() => {
      expect(mockApiPost).toHaveBeenCalledWith(
        "/tenants",
        expect.objectContaining({
          sellerLegalName: "",
          sellerVatNumber: "",
          sellerAddress: "",
          sellerLogoUrl: "",
          fatooraApiUrl: "",
          fatooraClientId: "",
          fatooraEnvironment: "sandbox",
        }),
      );
      expect(mockApiPost.mock.calls[0][1]).not.toHaveProperty("fatooraClientSecret");
    });
  });

  it("requires name and contact email before submitting", async () => {
    render(<NewCompanyPage />);
    fireEvent.click(screen.getByRole("button", { name: "Create Company" }));
    await waitFor(() => {
      expect(screen.getByText("Name is required")).toBeDefined();
      expect(screen.getByText("Email is required")).toBeDefined();
    });
    expect(mockApiPost).not.toHaveBeenCalled();
  });
});
