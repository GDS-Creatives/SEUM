/**
 * i18n key audit.
 *
 * Scans every literal `t("...")` call in the web app and checks that the key
 * exists in BOTH the English and Arabic dictionaries. Dynamic keys
 * (`t(someVar)` or template strings with `${...}`) cannot be checked and are
 * skipped; add deliberate exceptions to I18N_IGNORE.
 */
import fs from "fs";
import path from "path";
import { dictionaries } from "./dictionaries";

/** Literal keys that are intentionally absent. Keep this list empty by default. */
export const I18N_IGNORE: string[] = [];

export interface MissingKey {
  file: string;
  line: number;
  key: string;
  missingEn: boolean;
  missingAr: boolean;
}

export interface AuditResult {
  files: number;
  calls: number;
  missing: MissingKey[];
}

const SKIP_DIRS = new Set(["node_modules", ".next", ".git", "dist", "build", "coverage"]);
const SOURCE_EXTENSIONS = new Set([".ts", ".tsx"]);

/** Files/directories that only define dictionaries or the audit itself. */
function isDictionaryFile(relativePath: string): boolean {
  const normalized = relativePath.replace(/\\/g, "/");
  return (
    normalized.startsWith("lib/i18n/") ||
    normalized.startsWith("scripts/") ||
    normalized.includes("/__tests__/") ||
    normalized.includes(".test.")
  );
}

function walk(dir: string, root: string, out: string[]): void {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name.startsWith(".") && entry.name !== ".") continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (SKIP_DIRS.has(entry.name)) continue;
      walk(full, root, out);
      continue;
    }
    if (!SOURCE_EXTENSIONS.has(path.extname(entry.name))) continue;
    const relative = path.relative(root, full);
    if (isDictionaryFile(relative)) continue;
    out.push(full);
  }
}

/** Every literal t() call in a source file, with its 1-based line number. */
export function extractTranslationKeys(source: string): Array<{ key: string; line: number }> {
  const results: Array<{ key: string; line: number }> = [];
  const call = /\bt\(\s*(["'`])([^"'`]+)\1\s*[),]/g;
  let match: RegExpExecArray | null;

  while ((match = call.exec(source)) !== null) {
    const key = match[2];
    // Template strings with interpolation are dynamic and cannot be audited.
    if (key.includes("${")) continue;
    const line = source.slice(0, match.index).split("\n").length;
    results.push({ key, line });
  }

  return results;
}

export function auditI18n(root: string, options: { ignore?: string[] } = {}): AuditResult {
  const ignore = new Set([...I18N_IGNORE, ...(options.ignore ?? [])]);
  const files: string[] = [];
  walk(root, root, files);

  const missing: MissingKey[] = [];
  const seen = new Set<string>();
  let calls = 0;

  for (const file of files) {
    const source = fs.readFileSync(file, "utf8");
    for (const { key, line } of extractTranslationKeys(source)) {
      calls += 1;
      if (ignore.has(key)) continue;

      const missingEn = !Object.prototype.hasOwnProperty.call(dictionaries.en, key);
      const missingAr = !Object.prototype.hasOwnProperty.call(dictionaries.ar, key);
      if (!missingEn && !missingAr) continue;

      const relative = path.relative(root, file).replace(/\\/g, "/");
      const signature = `${relative}:${line}:${key}`;
      if (seen.has(signature)) continue;
      seen.add(signature);
      missing.push({ file: relative, line, key, missingEn, missingAr });
    }
  }

  return { files: files.length, calls, missing };
}
