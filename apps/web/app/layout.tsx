import type { Metadata } from "next";
import "@/styles/globals.css";
import "@/styles/rtl.css";
import "leaflet/dist/leaflet.css";
// Patch global fetch for cookie-based auth (must run before any page fetch)
import "@/services/api";
import { ThemeProvider } from "@/components/ThemeProvider";
import { LanguageProvider } from "@/lib/i18n";
import { ToastProvider } from "@/components/Toast";
import PwaRegistrar from "@/components/PwaRegistrar";

export const metadata: Metadata = {
  title: "SEUM — Smart ERP for Umrah & Mobility",
  description: "Enterprise transportation operating system",
  applicationName: "SEUM Driver",
  manifest: "/manifest.webmanifest",
  appleWebApp: { capable: true, title: "SEUM Driver", statusBarStyle: "black-translucent" },
  icons: { icon: "/icons/icon-192.png", apple: "/icons/icon-192.png" },
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" suppressHydrationWarning>
      <body>
        <PwaRegistrar />
        <ThemeProvider>
          <LanguageProvider>
            <ToastProvider>{children}</ToastProvider>
          </LanguageProvider>
        </ThemeProvider>
      </body>
    </html>
  );
}
