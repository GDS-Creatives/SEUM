import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import DriverPwaStatus from "@/components/DriverPwaStatus";

const { t } = vi.hoisted(() => ({ t: (key: string) => key }));

vi.mock("@/lib/i18n", () => ({
  useLanguage: () => ({
    lang: "en",
    dir: "ltr",
    t,
    setLang: () => {},
    toggleLang: () => {},
  }),
}));

function setOnLine(value: boolean) {
  Object.defineProperty(navigator, "onLine", { configurable: true, value });
}

function setServiceWorker(ready: Promise<unknown> | null) {
  if (!ready) {
    Reflect.deleteProperty(navigator, "serviceWorker");
    return;
  }
  Object.defineProperty(navigator, "serviceWorker", {
    configurable: true,
    value: { ready },
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  setOnLine(true);
  setServiceWorker(null);
});

describe("DriverPwaStatus", () => {
  it("shows an offline banner and recovers when the browser reconnects", async () => {
    setOnLine(false);
    setServiceWorker(Promise.resolve({}));
    render(<DriverPwaStatus />);

    expect(screen.getByText(t("drivers.schedule.pwaOffline"))).toBeTruthy();

    setOnLine(true);
    fireEvent(window, new Event("online"));
    await waitFor(() => expect(screen.getByText(t("drivers.schedule.pwaOfflineReady"))).toBeTruthy());
    expect(screen.queryByText(t("drivers.schedule.pwaOffline"))).toBeNull();
  });

  it("offers install when the browser fires beforeinstallprompt", async () => {
    const prompt = vi.fn(async () => {});
    const userChoice = Promise.resolve({ outcome: "accepted" });
    render(<DriverPwaStatus />);

    const event = new Event("beforeinstallprompt", { cancelable: true });
    Object.defineProperty(event, "prompt", { value: prompt });
    Object.defineProperty(event, "userChoice", { value: userChoice });
    fireEvent(window, event);

    const button = await screen.findByRole("button", { name: t("drivers.schedule.pwaInstall") });
    fireEvent.click(button);
    await waitFor(() => expect(prompt).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(screen.queryByRole("button", { name: t("drivers.schedule.pwaInstall") })).toBeNull());
  });

  it("renders nothing when online, install is unavailable and the worker is not ready", () => {
    const { container } = render(<DriverPwaStatus />);
    expect(container.firstChild).toBeNull();
  });
});
