import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const read = (relative: string) => readFileSync(resolve(process.cwd(), relative), "utf8");

describe("driver PWA assets", () => {
  it("declares an installable manifest pointing at the driver schedule", () => {
    const manifest = JSON.parse(read("public/manifest.webmanifest"));
    expect(manifest.start_url).toBe("/dashboard/schedules");
    expect(manifest.display).toBe("standalone");
    expect(manifest.scope).toBe("/");
    expect(manifest.icons.map((icon: any) => icon.sizes)).toEqual(["192x192", "512x512"]);
    for (const icon of manifest.icons) {
      expect(icon.type).toBe("image/png");
      expect(read(`public${icon.src}`).length).toBeGreaterThan(0);
    }
  });

  it("caches the app shell and driver legs for offline use", () => {
    const sw = read("public/sw.js");
    expect(sw).toContain("/operations/drivers/me/legs");
    expect(sw).toContain("'/dashboard/schedules'");
    expect(sw).toContain("'/offline.html'");
    expect(sw).toContain("networkFirstDriverLegs");
    expect(sw).toContain("CLEAR_DRIVER_CACHE");
  });

  it("provides an offline fallback page", () => {
    expect(read("public/offline.html")).toContain("You are offline");
  });
});
