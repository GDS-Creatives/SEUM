/**
 * Fails when a literal `t("...")` key is missing from the English or Arabic
 * dictionary. Run from the repo root:
 *
 *   npx tsx apps/web/scripts/check-i18n.ts apps/web
 */
import path from "path";
import { auditI18n } from "../lib/i18n/keyAudit";

const root = path.resolve(process.cwd(), process.argv[2] ?? ".");
const result = auditI18n(root);

console.log(`[i18n] Scanned ${result.files} file(s), ${result.calls} literal t() call(s).`);

if (result.missing.length === 0) {
  console.log("[i18n] All keys exist in EN and AR.");
  process.exit(0);
}

for (const entry of result.missing) {
  const missingIn = [entry.missingEn ? "EN" : null, entry.missingAr ? "AR" : null].filter(Boolean).join("+");
  console.error(`MISSING ${missingIn}  ${entry.file}:${entry.line}  ${entry.key}`);
}

console.error(`\n[i18n] ${result.missing.length} missing key occurrence(s).`);
process.exit(1);
