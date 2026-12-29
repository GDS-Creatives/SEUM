import fs from 'fs';
import path from 'path';

/**
 * Shared PDF fonts for the SEUM documents.
 *
 * Amiri (SIL Open Font License, bundled in backend/assets/fonts) covers both
 * Latin and Arabic script, so mixed English/Arabic names (hotels, drivers,
 * routes) print readably instead of falling back to Helvetica/WinAnsi.
 *
 * PDFKit still has no glyph for some symbols (e.g. "→"), so pdfSafe() rewrites
 * those to ASCII equivalents before they are drawn.
 */
export const PDF_BODY_FONT = 'SeumBody';
export const PDF_BOLD_FONT = 'SeumBold';

const FONT_DIR = path.resolve(__dirname, '../../assets/fonts');
const REGULAR_PATH = path.join(FONT_DIR, 'Amiri-Regular.ttf');
const BOLD_PATH = path.join(FONT_DIR, 'Amiri-Bold.ttf');

/** Register the bundled fonts on a PDFDocument. Returns false when missing (tests/CI fall back to Helvetica). */
export function registerSeumPdfFonts(doc: PDFKit.PDFDocument): boolean {
  try {
    if (!fs.existsSync(REGULAR_PATH) || !fs.existsSync(BOLD_PATH)) return false;
    doc.registerFont(PDF_BODY_FONT, REGULAR_PATH);
    doc.registerFont(PDF_BOLD_FONT, BOLD_PATH);
    (doc as any).__seumFontsRegistered = true;
    return true;
  } catch {
    return false;
  }
}

/** Font name to use for body/bold text on this document. */
export function seumFont(doc: PDFKit.PDFDocument, bold = false): string {
  if ((doc as any).__seumFontsRegistered) return bold ? PDF_BOLD_FONT : PDF_BODY_FONT;
  return bold ? 'Helvetica-Bold' : 'Helvetica';
}

/** Characters missing from the bundled font → readable ASCII. */
export function pdfSafe(value: unknown): string {
  if (value === null || value === undefined) return '';
  return String(value)
    .replace(/→/g, '->')
    .replace(/←/g, '<-')
    .replace(/[✓✔]/g, '')
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201C\u201D]/g, '"')
    .replace(/\u00a0/g, ' ');
}
