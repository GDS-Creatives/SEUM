import { query, queryOne } from '../db';
import { NotFoundError, ConflictError } from '../utils/errors';

interface SeasonRow {
  id: string;
  tenant_id: string;
  name: string;
  start_date: string;
  end_date: string;
  is_active: boolean;
  created_at: string;
  updated_at: string;
}

function mapSeason(row: SeasonRow) {
  return {
    id: row.id,
    tenantId: row.tenant_id,
    name: row.name,
    startDate: row.start_date,
    endDate: row.end_date,
    isActive: row.is_active,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export async function createSeason(
  tenantId: string,
  input: { name: string; startDate: string; endDate: string; isActive?: boolean }
) {
  const existing = await queryOne<{ id: string }>(
    `SELECT id FROM seasons WHERE tenant_id = $1 AND name = $2 AND deleted_at IS NULL`,
    [tenantId, input.name]
  );
  if (existing) throw new ConflictError(`Season "${input.name}" already exists`);

  const row = await queryOne<SeasonRow>(
    `INSERT INTO seasons (tenant_id, name, start_date, end_date, is_active)
     VALUES ($1, $2, $3, $4, $5) RETURNING *`,
    [tenantId, input.name, input.startDate, input.endDate, input.isActive ?? true]
  );
  return mapSeason(row!);
}

export async function listSeasons(tenantId: string, params: { isActive?: boolean; page: number; pageSize: number }) {
  const conditions: string[] = ['tenant_id = $1'];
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
     ORDER BY created_at DESC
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

export async function updateSeason(
  tenantId: string,
  seasonId: string,
  input: { name?: string; startDate?: string; endDate?: string; isActive?: boolean }
) {
  const existing = await queryOne<SeasonRow>(
    'SELECT id FROM seasons WHERE id = $1 AND tenant_id = $2',
    [seasonId, tenantId]
  );
  if (!existing) throw new NotFoundError('Season not found');

  const fields: string[] = [];
  const values: any[] = [];
  let idx = 1;

  if (input.name !== undefined) { fields.push(`name = $${idx++}`); values.push(input.name); }
  if (input.startDate !== undefined) { fields.push(`start_date = $${idx++}`); values.push(input.startDate); }
  if (input.endDate !== undefined) { fields.push(`end_date = $${idx++}`); values.push(input.endDate); }
  if (input.isActive !== undefined) { fields.push(`is_active = $${idx++}`); values.push(input.isActive); }

  if (fields.length > 0) {
    fields.push('updated_at = NOW()');
    values.push(seasonId, tenantId);
    await query(
      `UPDATE seasons SET ${fields.join(', ')} WHERE id = $${idx} AND tenant_id = $${idx + 1}`,
      values
    );
  }

  return getSeason(tenantId, seasonId);
}

export async function deleteSeason(tenantId: string, seasonId: string) {
  const existing = await queryOne<{ id: string }>(
    'SELECT id FROM seasons WHERE id = $1 AND tenant_id = $2',
    [seasonId, tenantId]
  );
  if (!existing) throw new NotFoundError('Season not found');

  await query('DELETE FROM seasons WHERE id = $1 AND tenant_id = $2', [seasonId, tenantId]);
  return { id: seasonId };
}
