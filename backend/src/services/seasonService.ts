import { query, queryOne } from '../db';
import { NotFoundError, ConflictError, ValidationError } from '../utils/errors';

interface SeasonRow {
  id: string;
  tenant_id: string;
  /** Legacy DTO column retained for compatibility with older tests/clients. */
  name?: string | null;
  name_en?: string | null;
  name_ar?: string | null;
  start_date: string;
  end_date: string;
  is_recurring?: boolean | null;
  hijri_start?: string | null;
  hijri_end?: string | null;
  priority?: number | null;
  is_active: boolean;
  created_at: string;
  updated_at: string;
}

export interface SeasonInput {
  /** Compatibility alias for nameEn. */
  name?: string;
  nameEn?: string;
  nameAr?: string;
  startDate?: string;
  endDate?: string;
  isRecurring?: boolean;
  hijriStart?: string | null;
  hijriEnd?: string | null;
  priority?: number;
  isActive?: boolean;
}

function mapSeason(row: SeasonRow) {
  const nameEn = row.name_en ?? row.name ?? '';
  const nameAr = row.name_ar ?? row.name ?? nameEn;
  return {
    id: row.id,
    tenantId: row.tenant_id,
    /** Backward-compatible display name used by the original UI/API. */
    name: row.name ?? nameEn,
    nameEn,
    nameAr,
    startDate: row.start_date,
    endDate: row.end_date,
    isRecurring: row.is_recurring ?? false,
    hijriStart: row.hijri_start ?? null,
    hijriEnd: row.hijri_end ?? null,
    priority: Number(row.priority ?? 0),
    isActive: row.is_active,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function requiredText(value: string | undefined, field: string): string {
  const text = value?.trim();
  if (!text) throw new ValidationError([{ field, message: `${field} is required` }]);
  return text;
}

function validateDates(startDate: string | undefined, endDate: string | undefined) {
  if (!startDate || !endDate) {
    throw new ValidationError([{ field: 'startDate', message: 'Start and end dates are required' }]);
  }
  if (endDate < startDate) {
    throw new ValidationError([{ field: 'endDate', message: 'End date must be on or after the start date' }]);
  }
}

export async function createSeason(tenantId: string, input: SeasonInput) {
  const nameEn = requiredText(input.nameEn ?? input.name, 'nameEn');
  const nameAr = requiredText(input.nameAr ?? input.name ?? nameEn, 'nameAr');
  const startDate = requiredText(input.startDate, 'startDate');
  const endDate = requiredText(input.endDate, 'endDate');
  validateDates(startDate, endDate);

  // The same seasonal name is allowed in different years/date ranges.
  const existing = await queryOne<{ id: string }>(
    `SELECT id FROM seasons
      WHERE tenant_id = $1 AND name_en = $2 AND start_date = $3 AND end_date = $4`,
    [tenantId, nameEn, startDate, endDate]
  );
  if (existing) throw new ConflictError(`Season "${nameEn}" already exists for these dates`);

  // Deployed schema (migrations/004): name_en/name_ar, not name/deleted_at.
  const row = await queryOne<SeasonRow>(
    `INSERT INTO seasons (
       tenant_id, name_en, name_ar, start_date, end_date,
       is_recurring, hijri_start, hijri_end, priority, is_active
     ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
     RETURNING *`,
    [
      tenantId,
      nameEn,
      nameAr,
      startDate,
      endDate,
      input.isRecurring ?? false,
      input.hijriStart ?? null,
      input.hijriEnd ?? null,
      input.priority ?? 0,
      input.isActive ?? true,
    ]
  );
  return mapSeason(row!);
}

/**
 * Season that covers a calendar date. Overlapping seasons resolve by priority
 * (highest first), then by the shortest range, then newest — one deterministic
 * answer for the rate-card lookup and the trip price preview (B6).
 */
export async function findSeasonForDate(tenantId: string, date: string) {
  if (!date) return null;
  const row = await queryOne<SeasonRow>(
    `SELECT * FROM seasons
      WHERE tenant_id = $1
        AND is_active = true
        AND start_date <= $2::date
        AND end_date >= $2::date
      ORDER BY priority DESC, (end_date - start_date) ASC, created_at DESC
      LIMIT 1`,
    [tenantId, date],
  );
  return row ? mapSeason(row) : null;
}

export async function listSeasons(tenantId: string, params: { isActive?: boolean; page: number; pageSize: number }) {  const conditions: string[] = ['tenant_id = $1'];
  const values: any[] = [tenantId];
  let idx = 2;

  if (params.isActive !== undefined) {
    conditions.push(`is_active = $${idx++}`);
    values.push(params.isActive);
  }

  const where = conditions.join(' AND ');
  const offset = (params.page - 1) * params.pageSize;

  const countResult = await queryOne<{ count: string }>(
    `SELECT COUNT(*) FROM seasons WHERE ${where}`, values
  );
  const total = parseInt(countResult?.count || '0', 10);

  const rows = await query<SeasonRow>(
    `SELECT * FROM seasons WHERE ${where}
     ORDER BY start_date ASC, priority DESC, created_at DESC
     LIMIT $${idx} OFFSET $${idx + 1}`,
    [...values, params.pageSize, offset]
  );

  return {
    data: rows.map(mapSeason),
    meta: { total, page: params.page, pageSize: params.pageSize },
  };
}

export async function getSeason(tenantId: string, seasonId: string) {
  const row = await queryOne<SeasonRow>(
    'SELECT * FROM seasons WHERE id = $1 AND tenant_id = $2',
    [seasonId, tenantId]
  );
  if (!row) throw new NotFoundError('Season not found');
  return mapSeason(row);
}

export async function updateSeason(tenantId: string, seasonId: string, input: SeasonInput) {
  const existing = await queryOne<SeasonRow>(
    'SELECT * FROM seasons WHERE id = $1 AND tenant_id = $2',
    [seasonId, tenantId]
  );
  if (!existing) throw new NotFoundError('Season not found');

  const nameEn = requiredText(input.nameEn ?? input.name ?? existing.name_en ?? existing.name ?? undefined, 'nameEn');
  const nameAr = requiredText(input.nameAr ?? existing.name_ar ?? existing.name ?? nameEn, 'nameAr');
  const startDate = input.startDate ?? existing.start_date;
  const endDate = input.endDate ?? existing.end_date;
  validateDates(startDate, endDate);

  if (nameEn !== existing.name_en || startDate !== existing.start_date || endDate !== existing.end_date) {
    const duplicate = await queryOne<{ id: string }>(
      `SELECT id FROM seasons
        WHERE tenant_id = $1 AND name_en = $2 AND start_date = $3 AND end_date = $4 AND id <> $5`,
      [tenantId, nameEn, startDate, endDate, seasonId]
    );
    if (duplicate) throw new ConflictError(`Season "${nameEn}" already exists for these dates`);
  }

  await query(
    `UPDATE seasons SET
       name_en = $1, name_ar = $2, start_date = $3, end_date = $4,
       is_recurring = $5, hijri_start = $6, hijri_end = $7,
       priority = $8, is_active = $9, updated_at = NOW()
     WHERE id = $10 AND tenant_id = $11`,
    [
      nameEn,
      nameAr,
      startDate,
      endDate,
      input.isRecurring ?? existing.is_recurring ?? false,
      input.hijriStart !== undefined ? input.hijriStart : existing.hijri_start ?? null,
      input.hijriEnd !== undefined ? input.hijriEnd : existing.hijri_end ?? null,
      input.priority ?? existing.priority ?? 0,
      input.isActive ?? existing.is_active,
      seasonId,
      tenantId,
    ]
  );

  return getSeason(tenantId, seasonId);
}

export async function deleteSeason(tenantId: string, seasonId: string) {
  const existing = await queryOne<{ id: string }>(
    'SELECT id FROM seasons WHERE id = $1 AND tenant_id = $2',
    [seasonId, tenantId]
  );
  if (!existing) throw new NotFoundError('Season not found');

  // Referencing rate cards use ON DELETE SET NULL in the deployed schema.
  await query('DELETE FROM seasons WHERE id = $1 AND tenant_id = $2', [seasonId, tenantId]);
  return { id: seasonId };
}
