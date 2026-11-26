import { describe, it, expect } from "vitest";
import { auditI18n, extractTranslationKeys } from "../keyAudit";

describe("i18n dictionary coverage", () => {
  it("every literal t() key exists in both the English and Arabic dictionaries", () => {
    const result = auditI18n(process.cwd());
    const missing = result.missing.map((m) => ({
      where: `${m.file}:${m.line}`,
      key: m.key,
      missingIn: [m.missingEn ? "EN" : null, m.missingAr ? "AR" : null].filter(Boolean),
    }));
    expect(missing).toEqual([]);
  });
});

describe("extractTranslationKeys", () => {
  it("reads double, single and template literal keys", () => {
    const source = [
      'const a = t("trips.title");',
      "const b = t('trips.new');",
      "const c = t(`common.save`);",
    ].join("\n");
    expect(extractTranslationKeys(source).map((x) => x.key)).toEqual([
      "trips.title",
      "trips.new",
      "common.save",
    ]);
    expect(extractTranslationKeys(source).map((x) => x.line)).toEqual([1, 2, 3]);
  });

  it("skips dynamic keys and unrelated identifiers", () => {
    const source = [
      "const dynamic = t(`trips.${status}.label`);",
      "const variable = t(key);",
      "const counter = count(t);",
    ].join("\n");
    expect(extractTranslationKeys(source)).toEqual([]);
  });
});
