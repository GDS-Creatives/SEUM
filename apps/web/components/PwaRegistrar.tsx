"use client";

import { useEffect } from "react";
import { registerServiceWorker } from "@/lib/pwa";

/** Registers the driver PWA service worker for the whole web app. */
export default function PwaRegistrar() {
  useEffect(() => {
    const register = () => { void registerServiceWorker(); };
    if (document.readyState === "complete") register();
    else window.addEventListener("load", register, { once: true });
    return () => window.removeEventListener("load", register);
  }, []);
  return null;
}
