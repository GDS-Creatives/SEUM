import { query, queryOne } from '../db';
import { ConflictError, NotFoundError, ValidationError } from '../utils/errors';
import { getTripSettings } from './companySettingsService';

/**
 * D13 — temporary holds on vehicles for a set time.
 *
 * A hold blocks vehicle capacity in every availability check (same overlap /
 * vehicle-type rules as assignments) until it is released, converted to a
 * booking on confirm, or expires. Expiry is capped by the tenant's
 * `holdMaxHours` setting and defaults to `holdDefaultMinutes`.
 */

export interface VehicleHoldLegInput {
  leg_label?: string | null;
  leg_date: string;
  departure_time?: string | null;
  arrival_time?: string | null;
  vehicle_type?: string | null;
  vehicle_count: number;
}

export interface CreateVehicleHoldsInput {
  booking_id?: string | null;
  minutes?: number;
  legs: VehicleHoldLegInput[];
}

interface VehicleHoldRow {
  id: string;
  tenant_id: string;
  booking_id: string | null;
  trip_id: string | null;
  leg_label: string | null;
  leg_date: string | Date;
  departure_time: string | null;
  arrival_time: string | null;
  vehicle_type: string | null;
  vehicle_count: number;
  bus_ids: string[] | null;
  expires_at: string | Date;
  status: string;
  created_by: string | null;
  created_at: string | Date;
  updated_at: string | Date;
}

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

function toIso(value: string | Date | null | undefined): string | null {
  if (!value) return null;
  if (value instanceof Date) return value.toISOString();
  return String(value);
}

function isoDay(value: string | Date | null | undefined): string | null {
  if (!value) return null;
  if (value instanceof Date) return value.toISOString().slice(0, 10);
  return String(value).slice(0, 10);
}

function shortTime(value: string | null | undefined): string | null {
  if (!value) return null;
  const match = String(value).trim().match(/^(\d{1,2}):(\d{2})/);
  if (!match) return null;
  return `${match[1].padStart(2, '0')}:${match[2]}`;
}

function dbTime(value: string | null | undefined): string | null {
  const short = shortTime(value);
  return short ? `${short}:00` : null;
}

function mapHold(row: VehicleHoldRow, nowMs: number = Date.now()) {
  const expiresAt = toIso(row.expires_at);
  const remainingSeconds = row.status === 'active' && expiresAt
    ? Math.max(0, Math.floor((new Date(expiresAt).getTime() - nowMs) / 1000))
    : 0;
  return {
    id: row.id,
    tenantId: row.tenant_id,
    bookingId: row.booking_id || null,
    tripId: row.trip_id || null,
    legLabel: row.leg_label || null,
    legDate: isoDay(row.leg_date),
    departureTime: shortTime(row.departure_time),
    arrivalTime: shortTime(row.arrival_time),
    vehicleType: row.vehicle_type || null,
    vehicleCount: Number(row.vehicle_count || 1),
    busIds: row.bus_ids || [],
    expiresAt,
    status: row.status,
    createdBy: row.created_by || null,
    createdAt: toIso(row.created_at),
    updatedAt: toIso(row.updated_at),
    remainingSeconds,
  };
}

/** Resolve the requested hold duration against the tenant's default and cap. */
export function resolveHoldMinutes(
  settings: { holdDefaultMinutes: number; holdMaxHours: number },
  minutes?: number | null,
): number {
  const defaultMinutes = Number(settings.holdDefaultMinutes) > 0 ? Number(settings.holdDefaultMinutes) : 120;
  const maxMinutes = Math.max(15, (Number(settings.holdMaxHours) > 0 ? Number(settings.holdMaxHours) : 24) * 60);
  const requested = minutes != null && Number(minutes) > 0 ? Number(minutes) : defaultMinutes;
  return Math.min(Math.max(15, Math.floor(requested)), maxMinutes);
}

export async function createHolds(
  tenantId: string,
  actorId: string | null,
  input: CreateVehicleHoldsInput,
) {
  if (!input || !Array.isArray(input.legs) || input.legs.length === 0) {
    throw new ValidationError([{ field: 'legs', message: 'At least one leg is required to hold vehicles' }]);
  }
  const settings = await getTripSettings(tenantId);

  if (input.booking_id) {
    const booking = await queryOne<{ id: string }>(
      'SELECT id FROM bookings WHERE id = $1 AND tenant_id = $2 AND deleted_at IS NULL',
      [input.booking_id, tenantId],
    );
    if (!booking) throw new NotFoundError('Booking not found');
  }

  const minutes = resolveHoldMinutes(settings, input.minutes);
  const now = Date.now();
  const expiresAt = new Date(now + minutes * 60000).toISOString();
  const created: VehicleHoldRow[] = [];

  for (const leg of input.legs) {
    const legDate = String(leg.leg_date || '').slice(0, 10);
    if (!DATE_RE.test(legDate)) {
      throw new ValidationError([{ field: 'legs', message: 'leg_date must be YYYY-MM-DD' }]);
    }
    const vehicleCount = Math.max(1, Math.min(100, Math.floor(Number(leg.vehicle_count) || 1)));
    const row = await queryOne<VehicleHoldRow>(
      `INSERT INTO vehicle_holds
         (tenant_id, booking_id, leg_label, leg_date, departure_time, arrival_time,
          vehicle_type, vehicle_count, expires_at, status, created_by)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,'active',$10)
       RETURNING *`,
      [
        tenantId,
        input.booking_id || null,
        leg.leg_label || null,
        legDate,
        dbTime(leg.departure_time),
        dbTime(leg.arrival_time),
        leg.vehicle_type || null,
        vehicleCount,
        expiresAt,
        actorId,
      ],
    );
    if (row) created.push(row);
  }

  return created.map((row) => mapHold(row, now));
}

export async function extendHold(tenantId: string, holdId: string, minutes?: number | null) {
  const hold = await queryOne<VehicleHoldRow>(
    'SELECT * FROM vehicle_holds WHERE id = $1 AND tenant_id = $2',
    [holdId, tenantId],
  );
  if (!hold) throw new NotFoundError('Hold not found');
  if (hold.status !== 'active') {
    throw new ConflictError(`Only active holds can be extended (current: ${hold.status})`);
  }
  const now = Date.now();
  const currentExpiryMs = new Date(toIso(hold.expires_at) as string).getTime();
  const existing = mapHold(hold, now);
  if (Number.isFinite(currentExpiryMs) && currentExpiryMs <= now) {
    await query(
      `UPDATE vehicle_holds SET status = 'expired', updated_at = NOW()
        WHERE id = $1 AND tenant_id = $2 AND status = 'active'`,
      [holdId, tenantId],
    );
    throw new ConflictError('Hold has expired');
  }

  const settings = await getTripSettings(tenantId);
  const defaultMinutes = Number(settings.holdDefaultMinutes) > 0 ? Number(settings.holdDefaultMinutes) : 120;
  const addMinutes = Math.max(1, Math.floor(minutes != null && Number(minutes) > 0 ? Number(minutes) : defaultMinutes));
  const maxHours = Number(settings.holdMaxHours) > 0 ? Number(settings.holdMaxHours) : 24;
  const createdAtMs = new Date(toIso(hold.created_at) as string).getTime();
  const capMs = (Number.isFinite(createdAtMs) ? createdAtMs : now) + maxHours * 60 * 60000;
  const baseMs = Math.max(now, Number.isFinite(currentExpiryMs) ? currentExpiryMs : now);
  const newExpiryMs = Math.min(baseMs + addMinutes * 60000, capMs);
  if (Number.isFinite(currentExpiryMs) && newExpiryMs <= currentExpiryMs) {
    return existing;
  }

  const updated = await queryOne<VehicleHoldRow>(
    `UPDATE vehicle_holds SET expires_at = $1, updated_at = NOW()
      WHERE id = $2 AND tenant_id = $3 AND status = 'active'
      RETURNING *`,
    [new Date(newExpiryMs).toISOString(), holdId, tenantId],
  );
  if (!updated) throw new NotFoundError('Hold not found');
  return mapHold(updated, now);
}

export async function releaseHold(tenantId: string, holdId: string) {
  const hold = await queryOne<VehicleHoldRow>(
    'SELECT * FROM vehicle_holds WHERE id = $1 AND tenant_id = $2',
    [holdId, tenantId],
  );
  if (!hold) throw new NotFoundError('Hold not found');
  if (hold.status !== 'active') return mapHold(hold);

  const updated = await queryOne<VehicleHoldRow>(
    `UPDATE vehicle_holds SET status = 'released', updated_at = NOW()
      WHERE id = $1 AND tenant_id = $2 AND status = 'active'
      RETURNING *`,
    [holdId, tenantId],
  );
  return mapHold(updated || { ...hold, status: 'released' });
}

export async function listHolds(tenantId: string, bookingId?: string | null) {
  // Lazy expiry: any active hold past its expiry becomes 'expired' immediately.
  if (bookingId) {
    await query(
      `UPDATE vehicle_holds SET status = 'expired', updated_at = NOW()
        WHERE tenant_id = $1 AND booking_id = $2 AND status = 'active' AND expires_at <= NOW()`,
      [tenantId, bookingId],
    );
  } else {
    await query(
      `UPDATE vehicle_holds SET status = 'expired', updated_at = NOW()
        WHERE tenant_id = $1 AND status = 'active' AND expires_at <= NOW()`,
      [tenantId],
    );
  }

  const params: any[] = [tenantId];
  let bookingFilter = '';
  if (bookingId) {
    params.push(bookingId);
    bookingFilter = ' AND booking_id = $2';
  }
  const rows = await query<VehicleHoldRow>(
    `SELECT * FROM vehicle_holds
      WHERE tenant_id = $1${bookingFilter}
      ORDER BY created_at DESC, leg_date ASC`,
    params,
  );
  const now = Date.now();
  return (rows || []).map((row) => mapHold(row, now));
}

export async function convertHoldsForBooking(tenantId: string, bookingId: string, tripId?: string | null) {
  const rows = await query<VehicleHoldRow>(
    `UPDATE vehicle_holds
        SET status = 'confirmed',
            trip_id = COALESCE($3::uuid, trip_id),
            updated_at = NOW()
      WHERE tenant_id = $1 AND booking_id = $2 AND status = 'active'
      RETURNING *`,
    [tenantId, bookingId, tripId || null],
  );
  const now = Date.now();
  return (rows || []).map((row) => mapHold(row, now));
}
