import { queryOne } from '../db';

const UPLOAD_SOURCES = [
  { table: 'expenses', column: 'receipt_url' },
  { table: 'fuel_logs', column: 'receipt_url' },
  { table: 'driver_documents', column: 'file_url' },
  { table: 'employee_documents', column: 'file_url' },
  { table: 'employee_contracts', column: 'file_url' },
  { table: 'bus_documents', column: 'file_url' },
  { table: 'drivers', column: 'photo_url' },
] as const;

/** Return the tenant that owns an uploaded file, or null when it is unknown. */
export async function getUploadTenantId(filename: string): Promise<string | null> {
  const url = `/uploads/${filename}`;
  for (const source of UPLOAD_SOURCES) {
    const row = await queryOne<{ tenant_id: string }>(
      `SELECT tenant_id FROM ${source.table} WHERE ${source.column} = $1 LIMIT 1`,
      [url]
    );
    if (row?.tenant_id) return row.tenant_id;
  }
  return null;
}

export function isSafeUploadFilename(filename: string): boolean {
  return /^[a-zA-Z0-9._-]+$/.test(filename)
    && !filename.includes('..')
    && filename === filename.replace(/^.*[\\/]/, '');
}
