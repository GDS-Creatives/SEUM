import { queryOne } from '../db';

interface UploadSource {
  table: string;
  column: string;
  /** Tenant column expression; some child tables only reach the tenant via a parent row. */
  tenantColumn: string;
  /** Optional join needed to resolve the owning tenant. */
  join?: string;
  /** Optional WHERE expression for jsonb-array references (e.g. vehicle check photos). */
  match?: string;
}

const UPLOAD_SOURCES: readonly UploadSource[] = [
  // D28: photos are registered at upload time, before any check row exists.
  { table: 'upload_uploads', column: 'url', tenantColumn: 'tenant_id' },
  { table: 'expenses', column: 'receipt_url', tenantColumn: 'tenant_id' },
  { table: 'fuel_logs', column: 'receipt_url', tenantColumn: 'tenant_id' },
  // driver_documents has no tenant_id column: ownership comes from the driver.
  {
    table: 'driver_documents',
    column: 'file_url',
    tenantColumn: 'd.tenant_id',
    join: 'JOIN drivers d ON d.id = driver_documents.driver_id',
  },
  { table: 'employee_documents', column: 'file_url', tenantColumn: 'tenant_id' },
  { table: 'employee_contracts', column: 'file_url', tenantColumn: 'tenant_id' },
  { table: 'bus_documents', column: 'file_url', tenantColumn: 'tenant_id' },
  { table: 'drivers', column: 'photo_url', tenantColumn: 'tenant_id' },
  // D28: photos attached to failed items of a driver's daily vehicle check.
  {
    table: 'vehicle_checks',
    column: 'items',
    tenantColumn: 'tenant_id',
    match: `EXISTS (SELECT 1 FROM jsonb_array_elements(vehicle_checks.items) it WHERE it->>'photoUrl' = $1)`,
  },
];

/** Return the tenant that owns an uploaded file, or null when it is unknown. */
export async function getUploadTenantId(filename: string): Promise<string | null> {
  const url = `/uploads/${filename}`;
  for (const source of UPLOAD_SOURCES) {
    const from = source.join ? `${source.table} ${source.join}` : source.table;
    const predicate = source.match || `${source.table}.${source.column} = $1`;
    const sql = `SELECT ${source.tenantColumn} AS tenant_id FROM ${from} WHERE ${predicate} LIMIT 1`;
    try {
      const row = await queryOne<{ tenant_id: string }>(sql, [url]);
      if (row?.tenant_id) return row.tenant_id;
    } catch (err: any) {
      // A missing column/table in one optional source must not turn an unknown
      // filename into a 500; real connection errors still surface.
      if (err?.code !== '42703' && err?.code !== '42P01') throw err;
    }
  }
  return null;
}

export function isSafeUploadFilename(filename: string): boolean {
  return /^[a-zA-Z0-9._-]+$/.test(filename)
    && !filename.includes('..')
    && filename === filename.replace(/^.*[\\/]/, '');
}
