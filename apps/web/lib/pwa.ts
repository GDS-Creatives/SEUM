/** Small browser helpers shared by the PWA registrar and driver UI. */
import { clearDriverOfflineData } from "./driverOffline";

export function isStandalone(): boolean {
  if (typeof window === "undefined") return false;
  return (
    window.matchMedia?.("(display-mode: standalone)").matches === true
    || (window.navigator as Navigator & { standalone?: boolean }).standalone === true
  );
}

export async function registerServiceWorker(): Promise<ServiceWorkerRegistration | null> {
  if (typeof window === "undefined" || !("serviceWorker" in navigator)) return null;
  try {
    return await navigator.serviceWorker.register("/sw.js", { scope: "/" });
  } catch {
    return null;
  }
}

/** Drop cached driver legs on logout so the next user never sees them. */
export function clearDriverLegsCache(): void {
  clearDriverOfflineData();
  if (typeof window === "undefined" || !("serviceWorker" in navigator)) return;
  const controller = navigator.serviceWorker.controller;
  if (controller) controller.postMessage({ type: "CLEAR_DRIVER_CACHE" });
}
