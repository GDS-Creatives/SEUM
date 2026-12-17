import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, waitFor } from "@testing-library/react";
import PwaRegistrar from "@/components/PwaRegistrar";
import { registerServiceWorker } from "@/lib/pwa";

vi.mock("@/lib/pwa", () => ({
  registerServiceWorker: vi.fn(async () => ({})),
}));

const mockRegister = vi.mocked(registerServiceWorker);

beforeEach(() => {
  vi.clearAllMocks();
});

describe("PwaRegistrar", () => {
  it("registers the service worker on mount", async () => {
    render(<PwaRegistrar />);
    await waitFor(() => expect(mockRegister).toHaveBeenCalledTimes(1));
  });
});
