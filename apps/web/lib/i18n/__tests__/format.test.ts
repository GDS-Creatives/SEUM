import { describe, expect, it } from "vitest";
import { formatCurrency, formatDate, formatDateTime, formatNumber, localeOf } from "../format";

// Arabic-Indic digits (٠١٢٣٤٥٦٧٨٩) must never appear in either interface:
// Saudi business screens use Western digits even with Arabic labels.
const ARABIC_INDIC = /[\u0660-\u0669\u06F0-\u06F9]/;

describe("locale-aware number formatting", () => {
  it("uses Western digits for Arabic and English", () => {
    expect(localeOf("ar")).toBe("ar-SA-u-nu-latn");
    expect(localeOf("en")).toBe("en-US");
  });

  it("formats dates without Arabic-Indic digits", () => {
    expect(formatDate("2026-12-11", "en")).toContain("2026");
    expect(formatDate("2026-12-11", "ar")).not.toMatch(ARABIC_INDIC);
    expect(formatDateTime("2026-12-11T14:37:00Z", "ar")).not.toMatch(ARABIC_INDIC);
  });

  it("formats numbers and money without Arabic-Indic digits", () => {
    expect(formatNumber(1234.5, "en", 1)).toBe("1,234.5");
    expect(formatNumber(1234.5, "ar", 1)).not.toMatch(ARABIC_INDIC);
    expect(formatCurrency(4600, "ar")).not.toMatch(ARABIC_INDIC);
    expect(formatCurrency(4600, "en")).toContain("SAR");
  });

  it("drops trailing zeros when no decimals are requested (B9)", () => {
    expect(formatNumber(500, "en")).toBe("500");
    expect(formatNumber(1234.5, "en")).toBe("1,234.5");
    expect(formatNumber(500, "ar")).not.toMatch(ARABIC_INDIC);
  });
});
