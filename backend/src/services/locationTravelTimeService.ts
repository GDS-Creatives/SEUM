import { v4 as uuid } from 'uuid';
import { query, queryOne } from '../db';
import { ConflictError, NotFoundError } from '../utils/errors';

interface TravelTimeInput {
  fromLocationId: string;
  toLocationId: string;
  minutes: number;
}

interface LocationRow {
  id: string;
  tenant_id: string | null;
  code: string | null;
  name_en: string;
  name_ar: string | null;
  city: string | null;
  type: string;
}

function mapRow(row: any) {
  return {
    id: row.id,
    tenantId: row.tenant_id,
    fromLocationId: row.from_location_id,
    toLocationId: row.to_location_id,
    minutes: Number(row.minutes),
    fromLocation: {
      id: row.from_location_id,
      code: row.from_code ?? null,
      name: row.from_name,
      city: row.from_city ?? null,
      type: row.from_type,
    },
    toLocation: {
      id: row.to_location_id,
      code: row.to_code ?? null,
      name: row.to_name,
      city: row.to_city ?? null,
      type: row.to_type,
    },
  };
}

function mapLocation(row: LocationRow) {
  return {
    id: row.id,
    tenantId: row.tenant_id,
    code: row.code,
    name: row.name_en,
    nameAr: row.name_ar,
    city: row.city,
    type: row.type,
  };
}

// `locations` has no soft-delete column; only is_active exists.
const SELECT_TRAVEL_TIME = `
  SELECT tt.id, tt.tenant_id, tt.from_location_id, tt.to_location_id, tt.minutes,
         fl.code AS from_code, fl.name_en AS from_name, fl.city AS from_city, fl.type AS from_type,
         tl.code AS to_code, tl.name_en AS to_name, tl.city AS to_city, tl.type AS to_type
    FROM location_travel_times tt
    JOIN locations fl ON fl.id = tt.from_location_id
    JOIN locations tl ON tl.id = tt.to_location_id
`;

/**
 * Locations are shared infrastructure: every tenant may reference the global
 * rows (tenant_id IS NULL) plus locations it created itself.
 */
async function assertLocationPair(tenantId: string, input: TravelTimeInput, excludeId?: string) {
  if (input.fromLocationId === input.toLocationId) {
    throw new ConflictError('Origin and destination locations must be different');
  }
  for (const locationId of [input.fromLocationId, input.toLocationId]) {
    const location = await queryOne(
      `SELECT id FROM locations
        WHERE id = $1 AND (tenant_id = $2 OR tenant_id IS NULL) AND is_active = true`,
      [locationId, tenantId]
    );
    if (!location) throw new NotFoundError(`Location ${locationId} not found or inactive`);
  }

  const duplicate = await queryOne(
    `SELECT id FROM location_travel_times
      WHERE tenant_id = $1 AND from_location_id = $2 AND to_location_id = $3
        AND ($4::uuid IS NULL OR id <> $4)
      LIMIT 1`,
    [tenantId, input.fromLocationId, input.toLocationId, excludeId || null]
  );
  if (duplicate) throw new ConflictError('Travel time already exists for this location pair');
}

export async function lookupTravelTime(tenantId: string, from: string, to: string) {
  const fromValue = from.trim();
  const toValue = to.trim();
  if (!fromValue || !toValue) return { from, to, minutes: null };

  const row = await queryOne<{ minutes: number }>(
    `SELECT tt.minutes
       FROM location_travel_times tt
       JOIN locations fl ON fl.id = tt.from_location_id AND fl.is_active = true
       JOIN locations tl ON tl.id = tt.to_location_id AND tl.is_active = true
      WHERE tt.tenant_id = $1
        AND (fl.code ILIKE $2 OR fl.city ILIKE $2 OR fl.name_en ILIKE $2)
        AND (tl.code ILIKE $3 OR tl.city ILIKE $3 OR tl.name_en ILIKE $3)
      ORDER BY tt.updated_at DESC
      LIMIT 1`,
    [tenantId, fromValue, toValue]
  );
  return { from, to, minutes: row ? Number(row.minutes) : null };
}

export async function listLocations(tenantId: string, params: { search?: string; type?: string }) {
  const conditions = ['is_active = true', '(tenant_id = $1 OR tenant_id IS NULL)'];
  const values: any[] = [tenantId];
  let idx = 2;
  if (params.type) {
    conditions.push(`type = $${idx++}`);
    values.push(params.type);
  }
  if (params.search) {
    conditions.push(`(code ILIKE $${idx} OR name_en ILIKE $${idx} OR name_ar ILIKE $${idx} OR city ILIKE $${idx})`);
    values.push(`%${params.search}%`);
    idx += 1;
  }
  const rows = await query<LocationRow>(
    `SELECT id, tenant_id, code, name_en, name_ar, city, type
       FROM locations
      WHERE ${conditions.join(' AND ')}
      ORDER BY (tenant_id IS NULL), type, name_en
      LIMIT 500`,
    values
  );
  return rows.map(mapLocation);
}

export async function getTravelTimeById(tenantId: string, id: string) {
  const row = await queryOne(`${SELECT_TRAVEL_TIME} WHERE tt.id = $1 AND tt.tenant_id = $2`, [id, tenantId]);
  if (!row) throw new NotFoundError('Travel time not found');
  return mapRow(row);
}

export async function listTravelTimes(
  tenantId: string,
  params: { fromLocationId?: string; toLocationId?: string; page: number; pageSize: number }
) {
  const conditions = ['tt.tenant_id = $1'];
  const values: any[] = [tenantId];
  let idx = 2;
  if (params.fromLocationId) { conditions.push(`tt.from_location_id = $${idx++}`); values.push(params.fromLocationId); }
  if (params.toLocationId) { conditions.push(`tt.to_location_id = $${idx++}`); values.push(params.toLocationId); }
  const where = conditions.join(' AND ');

  const count = await queryOne<{ count: number }>(
    `SELECT COUNT(*)::int AS count
       FROM location_travel_times tt
       JOIN locations fl ON fl.id = tt.from_location_id
       JOIN locations tl ON tl.id = tt.to_location_id
      WHERE ${where}`,
    values
  );
  const offset = (params.page - 1) * params.pageSize;
  const rows = await query<any>(
    `${SELECT_TRAVEL_TIME} WHERE ${where}
      ORDER BY fl.name_en, tl.name_en
      LIMIT $${idx} OFFSET $${idx + 1}`,
    [...values, params.pageSize, offset]
  );
  return {
    data: rows.map(mapRow),
    meta: { total: count?.count || 0, page: params.page, pageSize: params.pageSize },
  };
}

export async function createTravelTime(tenantId: string, input: TravelTimeInput) {
  await assertLocationPair(tenantId, input);
  const id = uuid();
  await query(
    `INSERT INTO location_travel_times (id, tenant_id, from_location_id, to_location_id, minutes)
     VALUES ($1, $2, $3, $4, $5)`,
    [id, tenantId, input.fromLocationId, input.toLocationId, input.minutes]
  );
  return getTravelTimeById(tenantId, id);
}

export async function updateTravelTime(tenantId: string, id: string, input: Partial<TravelTimeInput>) {
  await getTravelTimeById(tenantId, id);
  if (input.fromLocationId || input.toLocationId) {
    const current = await queryOne<any>(
      'SELECT from_location_id, to_location_id, minutes FROM location_travel_times WHERE id = $1 AND tenant_id = $2',
      [id, tenantId]
    );
    await assertLocationPair(tenantId, {
      fromLocationId: input.fromLocationId || current.from_location_id,
      toLocationId: input.toLocationId || current.to_location_id,
      minutes: input.minutes ?? current.minutes,
    }, id);
  }

  const fields: string[] = [];
  const values: any[] = [];
  let idx = 1;
  const map: Record<string, string> = {
    fromLocationId: 'from_location_id',
    toLocationId: 'to_location_id',
    minutes: 'minutes',
  };
  for (const [key, column] of Object.entries(map)) {
    if ((input as any)[key] !== undefined) {
      fields.push(`${column} = $${idx++}`);
      values.push((input as any)[key]);
    }
  }
  if (fields.length === 0) return getTravelTimeById(tenantId, id);

  fields.push('updated_at = NOW()');
  values.push(id, tenantId);
  await query(`UPDATE location_travel_times SET ${fields.join(', ')} WHERE id = $${idx} AND tenant_id = $${idx + 1}`, values);
  return getTravelTimeById(tenantId, id);
}

export async function deleteTravelTime(tenantId: string, id: string) {
  await getTravelTimeById(tenantId, id);
  await query('DELETE FROM location_travel_times WHERE id = $1 AND tenant_id = $2', [id, tenantId]);
  return { id, deleted: true };
}
