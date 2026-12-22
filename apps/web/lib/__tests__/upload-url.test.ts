import { describe, expect, it } from "vitest";
import { API_URL, uploadUrl } from "@/services/api";

describe("uploadUrl", () => {
  it("resolves stored /uploads paths against the API origin", () => {
    const origin = API_URL.replace(/\/api\/v1\/?$/, "");
    expect(uploadUrl("/uploads/receipt.jpg")).toBe(`${origin}/uploads/receipt.jpg`);
  });

  it("keeps absolute and external URLs unchanged", () => {
    expect(uploadUrl("https://example.com/receipt.jpg")).toBe("https://example.com/receipt.jpg");
    expect(uploadUrl("blob:abc")).toBe("blob:abc");
  });

  it("returns an empty string for missing values", () => {
    expect(uploadUrl(null)).toBe("");
    expect(uploadUrl(undefined)).toBe("");
  });
});
