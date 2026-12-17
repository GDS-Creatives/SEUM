"use client";

import { useCallback, useEffect, useState } from "react";
import { CheckCircle2, Download, WifiOff } from "lucide-react";
import { useLanguage } from "@/lib/i18n";
import { isStandalone } from "@/lib/pwa";
import styles from "./DriverPwaStatus.module.css";

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: string }>;
}

/** Online/offline and install affordances for the driver schedule PWA. */
export default function DriverPwaStatus() {
  const { t } = useLanguage();
  const [online, setOnline] = useState(true);
  const [installEvent, setInstallEvent] = useState<BeforeInstallPromptEvent | null>(null);
  const [installed, setInstalled] = useState(false);
  const [offlineReady, setOfflineReady] = useState(false);

  useEffect(() => {
    setOnline(typeof navigator === "undefined" ? true : navigator.onLine !== false);
    setInstalled(isStandalone());
    const onOnline = () => setOnline(true);
    const onOffline = () => setOnline(false);
    const onPrompt = (event: Event) => {
      event.preventDefault();
      setInstallEvent(event as BeforeInstallPromptEvent);
    };
    const onInstalled = () => {
      setInstalled(true);
      setInstallEvent(null);
    };
    window.addEventListener("online", onOnline);
    window.addEventListener("offline", onOffline);
    window.addEventListener("beforeinstallprompt", onPrompt);
    window.addEventListener("appinstalled", onInstalled);
    if (typeof navigator !== "undefined" && "serviceWorker" in navigator) {
      navigator.serviceWorker.ready.then(() => setOfflineReady(true)).catch(() => {});
    }
    return () => {
      window.removeEventListener("online", onOnline);
      window.removeEventListener("offline", onOffline);
      window.removeEventListener("beforeinstallprompt", onPrompt);
      window.removeEventListener("appinstalled", onInstalled);
    };
  }, []);

  const install = useCallback(async () => {
    if (!installEvent) return;
    await installEvent.prompt();
    const choice = await installEvent.userChoice;
    if (choice.outcome === "accepted") setInstalled(true);
    setInstallEvent(null);
  }, [installEvent]);

  if (online && !offlineReady && (!installEvent || installed)) return null;

  return (
    <div className={styles.wrap}>
      {!online && (
        <span className={styles.offline} role="status">
          <WifiOff size={12} /> {t("drivers.schedule.pwaOffline")}
        </span>
      )}
      {online && offlineReady && (
        <span className={styles.ready}>
          <CheckCircle2 size={12} /> {t("drivers.schedule.pwaOfflineReady")}
        </span>
      )}
      {!installed && installEvent && (
        <button type="button" className={styles.installBtn} onClick={() => void install()}>
          <Download size={12} /> {t("drivers.schedule.pwaInstall")}
        </button>
      )}
    </div>
  );
}
