import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, waitFor, fireEvent } from "@testing-library/react";
import EditCompanyPage from "@/app/dashboard/companies/[id]/edit/page";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), back: vi.fn(), forward: vi.fn(), refresh: vi.fn(), replace: vi.fn(), prefetch: vi.fn() }),
  useParams: () => ({ id: "tenant-1" }),
  useSearchParams: () => new URLSearchParams(),
  usePathname: () => "/dashboard/companies/tenant-1/edit",
}));

vi.mock("next/link", () => ({ default: ({ children, href, ...props }: any) => <a href={href} {...props}>{children}</a> }));

const mockApiGet = vi.fn();
const mockApiPatch = vi.fn();
vi.mock("@/services/api", () => ({
  api: {
    get: (...args: any[]) => mockApiGet(...args),
    patch: (...args: any[]) => mockApiPatch(...args),
    post: vi.fn(),
    delete: vi.fn(),
  },
}));

const MOCK_TENANT = {
  id: "tenant-1",
  name: "Demo Transport Co",
  domain: "demo.seum.com",
  contactEmail: "admin@demo.sa",
  contactPhone: "+966 50 000 0000",
  subscriptionTier: "professional",
  isActive: true,
  seller: {
    legalName: "Demo Transport Co Ltd",
    vatNumber: "300123456700003",
    address: "Riyadh, Saudi Arabia",
    logoUrl: "https://cdn.example.com/logo.png",
  },
};

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubGlobal("localStorage", {
    getItem: () => "mock-token", setItem: () => {}, removeItem: () => {},
  });
  mockApiGet.mockResolvedValue(MOCK_TENANT);
  mockApiPatch.mockResolvedValue({ success: true });
});

describe("EditCompanyPage — seller details", () => {
  it("renders seller details section with all fields", async () => {
    render(<EditCompanyPage />);
    await waitFor(() => {
      expect(screen.getByText("Seller / invoice details")).toBeDefined();
      expect(screen.getByText("Legal name")).toBeDefined();
      expect(screen.getByText("VAT number")).toBeDefined();
      expect(screen.getByText("Registered address")).toBeDefined();
      expect(screen.getByText("Invoice logo URL")).toBeDefined();
    });
  });

  it("populates seller fields from tenant API response", async () => {
    render(<EditCompanyPage />);
    await waitFor(() => {
      const legalNameInput = document.querySelector('input[name="sellerLegalName"]') as HTMLInputElement;
      const vatInput = document.querySelector('input[name="sellerVatNumber"]') as HTMLInputElement;
      const addressInput = document.querySelector('textarea[name="sellerAddress"]') as HTMLTextAreaElement;
      const logoInput = document.querySelector('input[name="sellerLogoUrl"]') as HTMLInputElement;

      expect(legalNameInput?.value).toBe("Demo Transport Co Ltd");
      expect(vatInput?.value).toBe("300123456700003");
      expect(addressInput?.value).toBe("Riyadh, Saudi Arabia");
      expect(logoInput?.value).toBe("https://cdn.example.com/logo.png");
    });
  });

  it("includes seller fields in PATCH request on save", async () => {
    render(<EditCompanyPage />);
    await waitFor(() => {
      expect(document.querySelector('input[name="sellerLegalName"]')).toBeDefined();
    });
    const saveButton = screen.getByText("Save Changes");
    fireEvent.click(saveButton);
    await waitFor(() => {
      expect(mockApiPatch).toHaveBeenCalledWith(
        "/tenants/tenant-1",
        expect.objectContaining({
          sellerLegalName: "Demo Transport Co Ltd",
          sellerVatNumber: "300123456700003",
          sellerAddress: "Riyadh, Saudi Arabia",
          sellerLogoUrl: "https://cdn.example.com/logo.png",
        }),
      );
    });
  });

  it("handles missing seller data gracefully", async () => {
    mockApiGet.mockResolvedValue({ ...MOCK_TENANT, seller: undefined });
    render(<EditCompanyPage />);
    await waitFor(() => {
      const legalNameInput = document.querySelector('input[name="sellerLegalName"]') as HTMLInputElement;
      expect(legalNameInput?.value).toBe("");
    });
  });

  it("allows editing seller legal name", async () => {
    render(<EditCompanyPage />);
    await waitFor(() => {
      expect(document.querySelector('input[name="sellerLegalName"]')).toBeDefined();
    });
    const legalNameInput = document.querySelector('input[name="sellerLegalName"]') as HTMLInputElement;
    fireEvent.change(legalNameInput, { target: { value: "Updated Legal Name" } });
    expect(legalNameInput.value).toBe("Updated Legal Name");
  });
});
