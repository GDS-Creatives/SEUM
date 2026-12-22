import { v4 as uuid } from 'uuid';
import { query, queryOne } from '../db';
import { ConflictError, NotFoundError } from '../utils/errors';

interface TravelTimeInput {
  fromLocationId: string;
  toLocationId: string;
  minutes: number;
  /** C3: null/undefined = generic drive time for every vehicle type. */
  vehicleType?: string | null;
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
    vehicleType: row.vehicle_type ?? null,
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
         tt.vehicle_type,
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
        AND COALESCE(vehicle_type, '') = COALESCE($4, '')
        AND ($5::uuid IS NULL OR id <> $5)
      LIMIT 1`,
    [tenantId, input.fromLocationId, input.toLocationId, input.vehicleType || null, excludeId || null]
  );
  if (duplicate) throw new ConflictError('Travel time already exists for this location pair and vehicle type');
}

/**
 * C3 (13 Dec report): when a company has not entered a drive time yet, estimate
 * one from the city-to-city distance so departure pickups still include drive
 * time. Coordinates come from the location rows (airports carry them), then
 * from another location in the same city, then from the built-in city table.
 */
const CITY_COORDS: Record<string, [number, number]> = {
  jeddah: [21.4858, 39.1925],
  makkah: [21.3891, 39.8579],
  mecca: [21.3891, 39.8579],
  madinah: [24.5247, 39.5692],
  medinah: [24.5247, 39.5692],
  medina: [24.5247, 39.5692],
  riyadh: [24.7136, 46.6753],
  dammam: [26.4207, 50.0888],
  khobar: [26.2794, 50.2083],
  dhahran: [26.2361, 50.0393],
  jubail: [27.0046, 49.6460],
  taif: [21.2854, 40.4183],
  abha: [18.2164, 42.5053],
  tabuk: [28.3835, 36.5662],
  yanbu: [24.0895, 38.0618],
  hail: [27.5114, 41.7208],
  alula: [26.6085, 37.9236],
  "al ula": [26.6085, 37.9236],
  "al-ula": [26.6085, 37.9236],
  ahsa: [25.3833, 49.5872],
  "al ahsa": [25.3833, 49.5872],
  "al-ahsa": [25.3833, 49.5872],
  umluj: [25.0508, 37.2651],
};

/** Average road speed by vehicle type; a bus is slower than a GMC/sedan. */
const VEHICLE_SPEED_KMH: Record<string, number> = {
  bus: 80,
  coach: 80,
  minibus: 85,
  coaster: 85,
  van: 90,
  gmc: 95,
  suv: 95,
  sedan: 100,
  car: 100,
};
const DEFAULT_SPEED_KMH = 90;
/** Straight-line → road distance factor (Saudi intercity roads). */
const ROAD_FACTOR = 1.25;

interface Coords { lat: number; lng: number }

function haversineKm(a: Coords, b: Coords): number {
  const R = 6371;
  const rad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = rad(b.lat - a.lat);
  const dLng = rad(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
}

function coordsOf(location: { lat?: number | string | null; lng?: number | string | null; city?: string | null }): Coords | null {
  if (location.lat !== null && location.lat !== undefined && location.lng !== null && location.lng !== undefined) {
    const lat = Number(location.lat);
    const lng = Number(location.lng);
    if (Number.isFinite(lat) && Number.isFinite(lng)) return { lat, lng };
  }
  const key = (location.city || '').trim().toLowerCase();
  const city = CITY_COORDS[key];
  return city ? { lat: city[0], lng: city[1] } : null;
}

/** Minutes rounded to 5, never below 10. Null when either end is unknown. */
export function estimateDriveMinutes(
  from: { lat?: number | string | null; lng?: number | string | null; city?: string | null },
  to: { lat?: number | string | null; lng?: number | string | null; city?: string | null },
  vehicleType?: string | null,
): number | null {
  const a = coordsOf(from);
  const b = coordsOf(to);
  if (!a || !b) return null;
  const roadKm = haversineKm(a, b) * ROAD_FACTOR;
  const speed = VEHICLE_SPEED_KMH[(vehicleType || '').trim().toLowerCase()] ?? DEFAULT_SPEED_KMH;
  const minutes = (roadKm / speed) * 60;
  return Math.max(10, Math.round(minutes / 5) * 5);
}

/**
 * Estimate the drive minutes between two saved locations, filling coordinates
 * from another location in the same city when the row itself has none.
 */
export async function estimateTravelMinutes(
  tenantId: string,
  fromLocationId: string,
  toLocationId: string,
  vehicleType?: string | null,
): Promise<number | null> {
  const rows = await query<{ id: string; city: string | null; lat: string | null; lng: string | null }>(
    `SELECT id, city, lat, lng FROM locations
      WHERE id = ANY($1::uuid[]) AND is_active = true AND (tenant_id = $2 OR tenant_id IS NULL)`,
    [[fromLocationId, toLocationId], tenantId]
  );
  const byId = new Map((rows || []).map((row) => [row.id, row]));
  const resolve = async (id: string) => {
    const row = byId.get(id);
    if (!row) return null;
    if (row.lat !== null && row.lng !== null) return coordsOf(row);
    if (!row.city) return coordsOf(row);
    const cityRow = await queryOne<{ lat: string | null; lng: string | null }>(
      `SELECT lat, lng FROM locations
        WHERE tenant_id IS NULL AND LOWER(city) = LOWER($1)
          AND lat IS NOT NULL AND lng IS NOT NULL
        LIMIT 1`,
      [row.city]
    );
    return coordsOf({ ...row, lat: cityRow?.lat ?? row.lat, lng: cityRow?.lng ?? row.lng });
  };

  const [from, to] = await Promise.all([resolve(fromLocationId), resolve(toLocationId)]);
  if (!from || !to) return null;
  return estimateDriveMinutes(from, to, vehicleType);
}

export interface TravelTimeRequest {
  fromLocationId: string | null;
  toLocationId: string | null;
  vehicleType?: string | null;
}

/**
 * B10: batch variant of getTravelTime for assignment checks. One query fetches
 * every configured row for the requested location pairs; pairs without a
 * configured row fall back to the distance estimate in parallel. Returns the
 * minutes aligned with the input requests (null when unknown/unconfigured).
 */
export async function getTravelTimesBatch(
  tenantId: string,
  requests: TravelTimeRequest[],
): Promise<Array<number | null>> {
  const results: Array<number | null> = requests.map(() => null);
  const valid = requests
    .map((r, i) => ({
      i,
      from: r.fromLocationId,
      to: r.toLocationId,
      vt: r.vehicleType ?? null,
    }))
    .filter((r): r is { i: number; from: string; to: string; vt: string | null } => !!r.from && !!r.to);
  if (valid.length === 0) return results;

  const fromIds = Array.from(new Set(valid.map((r) => r.from)));
  const toIds = Array.from(new Set(valid.map((r) => r.to)));
  const rows = await query<any>(
    `SELECT from_location_id, to_location_id, vehicle_type, minutes, updated_at
       FROM location_travel_times
      WHERE tenant_id = $1
        AND from_location_id = ANY($2::uuid[])
        AND to_location_id = ANY($3::uuid[])`,
    [tenantId, fromIds, toIds],
  );
  const byPair = new Map<string, any[]>();
  for (const row of rows || []) {
    const key = `${row.from_location_id}|${row.to_location_id}`;
    const list = byPair.get(key) || [];
    list.push(row);
    byPair.set(key, list);
  }

  const missing: Array<{ i: number; from: string; to: string; vt: string | null }> = [];
  for (const req of valid) {
    // C3: a vehicle-type row wins over the generic (NULL) row; latest updated_at
    // wins within the same tier. Without a vehicle type only generic rows apply.
    const candidates = (byPair.get(`${req.from}|${req.to}`) || []).filter((row) =>
      req.vt ? row.vehicle_type === req.vt || row.vehicle_type === null : row.vehicle_type === null,
    );
    candidates.sort((a, b) => {
      const aGeneric = a.vehicle_type === null ? 1 : 0;
      const bGeneric = b.vehicle_type === null ? 1 : 0;
      if (aGeneric !== bGeneric) return aGeneric - bGeneric;
      return new Date(b.updated_at || 0).getTime() - new Date(a.updated_at || 0).getTime();
    });
    if (candidates.length > 0) {
      results[req.i] = Number(candidates[0].minutes);
    } else {
      missing.push(req);
    }
  }

  if (missing.length > 0) {
    const estimates = await Promise.all(
      missing.map((req) => estimateTravelMinutes(tenantId, req.from, req.to, req.vt)),
    );
    missing.forEach((req, idx) => {
      results[req.i] = estimates[idx];
    });
  }
  return results;
}

/**
 * Resolves a travel time from free-text place names (used by the trip form).
 * When no configured row exists, returns an estimated value marked
 * `estimated: true`, or null when the places cannot be located.
 */
async function lookupLocationsByText(tenantId: string, fromValue: string, toValue: string) {
  const find = (value: string) => queryOne<{ id: string; city: string | null; lat: string | null; lng: string | null }>(
    `SELECT id, city, lat, lng FROM locations
      WHERE is_active = true AND (tenant_id = $1 OR tenant_id IS NULL)
        AND (code ILIKE $2 OR city ILIKE $2 OR name_en ILIKE $2)
      ORDER BY (code ILIKE $2) DESC, (tenant_id = $1) DESC
      LIMIT 1`,
    [tenantId, value]
  );
  const [from, to] = await Promise.all([find(fromValue), find(toValue)]);
  return { from, to };
}

export async function lookupTravelTime(
  tenantId: string,
  from: string,
  to: string,
  vehicleType?: string | null,
) {
  const fromValue = from.trim();
  const toValue = to.trim();
  if (!fromValue || !toValue) return { from, to, minutes: null, vehicleType: vehicleType ?? null, estimated: false };

  // C3: an exact vehicle-type row wins; otherwise the generic row (NULL) is
  // the fallback. Without a vehicle type only the generic row applies, which
  // keeps every historical row behaving exactly as before.
  const vehicleCondition = vehicleType
    ? `AND (tt.vehicle_type = $4 OR tt.vehicle_type IS NULL)`
    : `AND tt.vehicle_type IS NULL`;
  const params: any[] = [tenantId, fromValue, toValue];
  if (vehicleType) params.push(vehicleType);

  const row = await queryOne<{ minutes: number }>(
    `SELECT tt.minutes
       FROM location_travel_times tt
       JOIN locations fl ON fl.id = tt.from_location_id AND fl.is_active = true
       JOIN locations tl ON tl.id = tt.to_location_id AND tl.is_active = true
      WHERE tt.tenant_id = $1
        AND (fl.code ILIKE $2 OR fl.city ILIKE $2 OR fl.name_en ILIKE $2)
        AND (tl.code ILIKE $3 OR tl.city ILIKE $3 OR tl.name_en ILIKE $3)
        ${vehicleCondition}
      ORDER BY (tt.vehicle_type IS NULL) ASC, tt.updated_at DESC
      LIMIT 1`,
    params
  );
  if (row) {
    return { from, to, minutes: Number(row.minutes), vehicleType: vehicleType ?? null, estimated: false };
  }

  // C3: no configured row — estimate from the city distance instead of leaving
  // the pickup without drive time.
  const { from: fromLoc, to: toLoc } = await lookupLocationsByText(tenantId, fromValue, toValue);
  const estimated = fromLoc && toLoc
    ? estimateDriveMinutes(fromLoc, toLoc, vehicleType)
    : null;
  return { from, to, minutes: estimated, vehicleType: vehicleType ?? null, estimated: estimated !== null };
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
  params: { fromLocationId?: string; toLocationId?: string; vehicleType?: string; page: number; pageSize: number }
) {
  const conditions = ['tt.tenant_id = $1'];
  const values: any[] = [tenantId];
  let idx = 2;
  if (params.fromLocationId) { conditions.push(`tt.from_location_id = $${idx++}`); values.push(params.fromLocationId); }
  if (params.toLocationId) { conditions.push(`tt.to_location_id = $${idx++}`); values.push(params.toLocationId); }
  if (params.vehicleType) { conditions.push(`tt.vehicle_type = $${idx++}`); values.push(params.vehicleType); }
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
  const vehicleType = input.vehicleType?.trim() || null;
  if (vehicleType) {
    await query(
      `INSERT INTO location_travel_times (id, tenant_id, from_location_id, to_location_id, minutes, vehicle_type)
       VALUES ($1, $2, $3, $4, $5, $6)`,
      [id, tenantId, input.fromLocationId, input.toLocationId, input.minutes, vehicleType]
    );
  } else {
    await query(
      `INSERT INTO location_travel_times (id, tenant_id, from_location_id, to_location_id, minutes)
       VALUES ($1, $2, $3, $4, $5)`,
      [id, tenantId, input.fromLocationId, input.toLocationId, input.minutes]
    );
  }
  return getTravelTimeById(tenantId, id);
}

export async function updateTravelTime(tenantId: string, id: string, input: Partial<TravelTimeInput>) {
  await getTravelTimeById(tenantId, id);
  if (input.fromLocationId || input.toLocationId || input.vehicleType !== undefined) {
    const current = await queryOne<any>(
      'SELECT from_location_id, to_location_id, minutes, vehicle_type FROM location_travel_times WHERE id = $1 AND tenant_id = $2',
      [id, tenantId]
    );
    await assertLocationPair(tenantId, {
      fromLocationId: input.fromLocationId || current.from_location_id,
      toLocationId: input.toLocationId || current.to_location_id,
      minutes: input.minutes ?? current.minutes,
      vehicleType: input.vehicleType !== undefined ? input.vehicleType : current.vehicle_type,
    }, id);
  }

  const fields: string[] = [];
  const values: any[] = [];
  let idx = 1;
  const map: Record<string, string> = {
    fromLocationId: 'from_location_id',
    toLocationId: 'to_location_id',
    minutes: 'minutes',
    vehicleType: 'vehicle_type',
  };
  for (const [key, column] of Object.entries(map)) {
    if ((input as any)[key] !== undefined) {
      fields.push(`${column} = $${idx++}`);
      const value = (input as any)[key];
      values.push(key === 'vehicleType' ? (typeof value === 'string' && value.trim() ? value.trim() : null) : value);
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
