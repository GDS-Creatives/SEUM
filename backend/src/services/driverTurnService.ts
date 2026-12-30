import { v4 as uuid } from 'uuid';
import { query, queryOne } from '../db';
import { NotFoundError } from '../utils/errors';
import { intervalsOverlap } from '../utils/time';
import { getTripSettings } from './companySettingsService';

/**
 * D21: driver turn order.
 *
 * Free drivers are ordered by turn:
 *   1. drivers whose base city matches the pickup city first,
 *   2. then the longest since their last leg (never drove = first),
 *   3. then the fewest legs,
 *   4. then name.
 * Unavailable drivers (leave, expired licence/medical, already on an
 * overlapping leg) are appended after the free drivers.
 */

export interface TurnSkipPlanItem {
  driverId: string;
  reason: string | null;
}

interface TurnLegRow {
  id: string;
  trip_id: string;
  leg_code: string | null;
  leg_date: string | Date;
  departure_time: string | null;
  arrival_time: string | null;
  origin: string;
  destination: string;
  pickup_point?: string | null;
  pickup_at?: string | null;
  status?: string;
  trip_number?: string | null;
}

function normDate(value: any): string {
  if (!value) return '';
  if (value instanceof Date) return value.toISOString().slice(0, 10);
  return String(value).slice(0, 10);
}

function normTime(value: any): string | null {
  if (!value) return null;
  return String(value).slice(0, 5);
}

function cityMatches(baseCity: string, leg: { origin?: string | null; pickup_point?: string | null }): boolean {
  const base = String(baseCity || '').trim().toLowerCase();
  if (!base) return false;
  const places = [leg.origin, leg.pickup_point]
    .filter((p): p is string => typeof p === 'string' && p.trim().length > 0)
    .map((p) => p.trim().toLowerCase());
  for (const place of places) {
    if (place.includes(base) || base.includes(place)) return true;
    const baseToken = base.split(/[\s,/\-()]+/).filter(Boolean)[0] || '';
    const placeToken = place.split(/[\s,/\-()]+/).filter(Boolean)[0] || '';
    if (baseToken.length >= 3 && place.includes(baseToken)) return true;
    if (placeToken.length >= 3 && base.includes(placeToken)) return true;
  }
  return false;
}

function legAtFromRow(row: any): string | null {
  const raw = row?.leg_at ?? row?.legAt ?? null;
  if (raw) {
    const d = new Date(raw);
    if (!Number.isNaN(d.getTime())) return d.toISOString();
  }
  const date = normDate(row?.leg_date);
  if (!date) return null;
  const time = normTime(row?.departure_time) || '00:00';
  const d = new Date(`${date}T${time}:00`);
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
}

export async function getDriverTurnOrder(tenantId: string, legId: string) {
  const leg = await queryOne<TurnLegRow>(
    `SELECT tl.id, tl.trip_id, tl.leg_code, tl.leg_date, tl.departure_time, tl.arrival_time,
            tl.origin, tl.destination, tl.pickup_point, tl.pickup_at, tl.status,
            t.trip_number, t.closing_status AS trip_closing_status
       FROM trip_legs tl
       JOIN trips t ON t.id = tl.trip_id AND t.deleted_at IS NULL
      WHERE tl.id = $1 AND tl.tenant_id = $2`,
    [legId, tenantId],
  );
  if (!leg) throw new NotFoundError('Trip leg not found');
  const legDate = normDate(leg.leg_date);
  const departureTime = leg.departure_time;
  const arrivalTime = leg.arrival_time;

  const settings = await getTripSettings(tenantId);
  const policy: 'return_turn' | 'keep' =
    settings.cancelledLegTurnPolicy === 'keep' ? 'keep' : 'return_turn';
  const keepCancelled = policy === 'keep';

  const [drivers, leaves, legConflicts, tripConflicts, statRows] = await Promise.all([
    query<any>(
      `SELECT DISTINCT u.id, u.name, u.email, u.phone,
              d.id AS driver_id, d.license_expiry, d.medical_fitness_expiry,
              d.status AS driver_status, d.base_city
         FROM users u
         JOIN user_roles ur ON ur.user_id = u.id
         JOIN roles r ON r.id = ur.role_id
         LEFT JOIN drivers d ON d.user_id = u.id AND d.deleted_at IS NULL
        WHERE u.tenant_id = $1 AND u.is_active = true AND r.name = 'driver'
        ORDER BY u.name`,
      [tenantId],
    ),
    query<any>(
      `SELECT d.user_id, l.driver_id, l.leave_type, l.start_date, l.end_date
         FROM driver_leaves l
         JOIN drivers d ON d.id = l.driver_id
        WHERE l.tenant_id = $1 AND l.status = 'approved' AND l.deleted_at IS NULL
          AND l.start_date <= $2 AND l.end_date >= $2`,
      [tenantId, legDate],
    ),
    query<any>(
      `SELECT a.driver_id, a.second_driver_id, tl.id AS leg_id, tl.leg_code, tl.origin, tl.destination,
              tl.departure_time, tl.arrival_time, t.trip_number
         FROM trip_leg_assignments a
         JOIN trip_legs tl ON tl.id = a.trip_leg_id
         JOIN trips t ON t.id = tl.trip_id AND t.deleted_at IS NULL
        WHERE a.tenant_id = $1 AND tl.tenant_id = $1
          AND COALESCE(a.approval_status, 'approved') NOT IN ('rejected', 'withdrawn')
          AND tl.leg_date = $2 AND tl.status NOT IN ('completed', 'cancelled')
          AND tl.id <> $3
          AND (a.driver_id IS NOT NULL OR a.second_driver_id IS NOT NULL)`,
      [tenantId, legDate, legId],
    ),
    query<any>(
      `SELECT t.driver_id, t.id AS trip_id, t.trip_number, t.scheduled_start_time,
              t.scheduled_end_time, r.origin, r.destination
         FROM trips t
         LEFT JOIN routes r ON r.id = t.route_id
        WHERE t.tenant_id = $1 AND t.driver_id IS NOT NULL
          AND t.scheduled_date = $2 AND t.status NOT IN ('completed', 'cancelled')
          AND ($3::uuid IS NULL OR t.id <> (SELECT trip_id FROM trip_legs WHERE id = $3))`,
      [tenantId, legDate, legId],
    ),
    // Stats query is built from the leg id list only (no ids needed here:
    // compute per driver in JS from all rows for this tenant).
    query<any>(
      `SELECT x.user_id, x.leg_id, x.leg_at
         FROM (
           SELECT a.driver_id AS user_id, tl.id AS leg_id,
                  COALESCE(tl.started_at, tl.pickup_at,
                    (tl.leg_date + COALESCE(tl.departure_time, TIME '00:00'))::timestamptz) AS leg_at
             FROM trip_leg_assignments a
             JOIN trip_legs tl ON tl.id = a.trip_leg_id
            WHERE a.tenant_id = $1 AND tl.tenant_id = $1
              AND COALESCE(a.approval_status, 'approved') NOT IN ('rejected', 'withdrawn')
              AND tl.status <> 'cancelled'
              AND a.driver_id IS NOT NULL
           UNION ALL
           SELECT a.second_driver_id AS user_id, tl.id AS leg_id,
                  COALESCE(tl.started_at, tl.pickup_at,
                    (tl.leg_date + COALESCE(tl.departure_time, TIME '00:00'))::timestamptz) AS leg_at
             FROM trip_leg_assignments a
             JOIN trip_legs tl ON tl.id = a.trip_leg_id
            WHERE a.tenant_id = $1 AND tl.tenant_id = $1
              AND COALESCE(a.approval_status, 'approved') NOT IN ('rejected', 'withdrawn')
              AND tl.status <> 'cancelled'
              AND a.second_driver_id IS NOT NULL
           ${keepCancelled ? `UNION ALL
           SELECT h.driver_id AS user_id, tl.id AS leg_id,
                  COALESCE(tl.started_at, tl.pickup_at,
                    (tl.leg_date + COALESCE(tl.departure_time, TIME '00:00'))::timestamptz) AS leg_at
             FROM trip_leg_assignment_history h
             JOIN trip_legs tl ON tl.id = h.trip_leg_id
            WHERE h.tenant_id = $1 AND tl.tenant_id = $1
              AND h.action = 'cancelled' AND tl.status = 'cancelled'
              AND h.driver_id IS NOT NULL
           UNION ALL
           SELECT h.second_driver_id AS user_id, tl.id AS leg_id,
                  COALESCE(tl.started_at, tl.pickup_at,
                    (tl.leg_date + COALESCE(tl.departure_time, TIME '00:00'))::timestamptz) AS leg_at
             FROM trip_leg_assignment_history h
             JOIN trip_legs tl ON tl.id = h.trip_leg_id
            WHERE h.tenant_id = $1 AND tl.tenant_id = $1
              AND h.action = 'cancelled' AND tl.status = 'cancelled'
              AND h.second_driver_id IS NOT NULL` : ''}
         ) x`,
      [tenantId],
    ),
  ]);

  const statsByDriver = new Map<string, { legs: Map<string, number | null> }>();
  for (const row of statRows || []) {
    const uid = row?.user_id;
    if (!uid) continue;
    const entry = statsByDriver.get(uid) || { legs: new Map<string, number | null>() };
    const legKey = String(row.leg_id || '');
    const at = legAtFromRow(row);
    const atMs = at ? Date.parse(at) : NaN;
    const prev = entry.legs.get(legKey);
    const nextMs = Number.isFinite(atMs) ? atMs : (prev ?? null);
    entry.legs.set(legKey, prev !== undefined && prev !== null && nextMs !== null ? Math.max(prev, nextMs) : nextMs);
    statsByDriver.set(uid, entry);
  }

  const now = Date.now();
  const free: any[] = [];
  const unavailable: any[] = [];

  for (const d of drivers || []) {
    const userId = d.id as string;
    const driverId = d.driver_id ?? null;
    const baseCityRaw = typeof d.base_city === 'string' ? d.base_city.trim() : '';
    const baseCity = baseCityRaw || null;
    const inPickupCity = baseCityRaw ? cityMatches(baseCityRaw, leg) : false;
    const stat = statsByDriver.get(userId);
    let lastLegAt: string | null = null;
    let legsCount = 0;
    if (stat) {
      legsCount = Array.from(stat.legs.keys()).filter((k) => k.length > 0).length;
      let maxMs: number | null = null;
      for (const value of stat.legs.values()) {
        if (value !== null && (maxMs === null || value > maxMs)) maxMs = value;
      }
      lastLegAt = maxMs !== null ? new Date(maxMs).toISOString() : null;
    }
    const daysSinceLastLeg = lastLegAt === null
      ? null
      : Math.max(0, Math.floor((now - Date.parse(lastLegAt)) / 86400000));

    let unavailableReason: string | null = null;
    if (!driverId) {
      // Soft-deleted or missing driver profile: the LEFT JOIN above only sees
      // active (non-deleted) driver rows.
      unavailableReason = 'Driver profile is missing or deleted';
    } else if (d.driver_status && d.driver_status !== 'active') {
      unavailableReason = `Driver is not active (${d.driver_status})`;
    }
    // B36 consistency: expiry is judged against the leg date (not today) so
    // the turn order agrees with the dispatch board for the selected day.
    if (!unavailableReason) {
      const licence = d.license_expiry ? String(d.license_expiry).slice(0, 10) : null;
      if (licence && licence < legDate) unavailableReason = `Licence expired on ${licence}`;
    }
    if (!unavailableReason) {
      const medical = d.medical_fitness_expiry ? String(d.medical_fitness_expiry).slice(0, 10) : null;
      if (medical && medical < legDate) unavailableReason = `Medical fitness expired on ${medical}`;
    }
    if (!unavailableReason) {
      const leave = (leaves || []).find((l: any) => l.user_id === userId);
      if (leave) {
        unavailableReason = `On approved ${leave.leave_type} leave (${normDate(leave.start_date)} → ${normDate(leave.end_date)})`;
      }
    }
    if (!unavailableReason) {
      const conflict = (legConflicts || []).find((c: any) =>
        (c.driver_id === userId || c.second_driver_id === userId) &&
        intervalsOverlap(departureTime, arrivalTime, c.departure_time, c.arrival_time),
      );
      if (conflict) {
        unavailableReason =
          `Already assigned to ${conflict.trip_number || 'another trip'} ${conflict.leg_code || ''} ` +
          `(${conflict.origin || ''} → ${conflict.destination || ''})`.trim();
      }
    }
    if (!unavailableReason) {
      const tripConflict = (tripConflicts || []).find((c: any) =>
        c.driver_id === userId &&
        intervalsOverlap(departureTime, arrivalTime, c.scheduled_start_time, c.scheduled_end_time),
      );
      if (tripConflict) {
        unavailableReason =
          `Already assigned to ${tripConflict.trip_number || 'another trip'} ` +
          `(${tripConflict.origin || 'Trip'} → ${tripConflict.destination || ''})`.trim();
      }
    }

    const common = {
      driverId: userId,
      name: d.name || 'Driver',
      phone: d.phone ?? null,
      baseCity,
      inPickupCity,
      lastLegAt,
      daysSinceLastLeg,
      legsCount,
    };
    if (unavailableReason) {
      unavailable.push({
        ...common,
        available: false,
        turnPosition: null,
        reason: unavailableReason,
        unavailableReason,
      });
    } else {
      const locationText = inPickupCity && baseCity
        ? `Based in ${baseCity}`
        : 'Not based in pickup city';
      const historyText = lastLegAt === null
        ? 'never assigned (longest since last leg)'
        : `${daysSinceLastLeg} day${daysSinceLastLeg === 1 ? '' : 's'} since last leg`;
      free.push({
        ...common,
        available: true,
        turnPosition: null,
        reason: `${locationText} · ${historyText} · ${legsCount} leg${legsCount === 1 ? '' : 's'}`,
      });
    }
  }

  free.sort((a, b) => {
    if (a.inPickupCity !== b.inPickupCity) return a.inPickupCity ? -1 : 1;
    const aMs = a.lastLegAt ? Date.parse(a.lastLegAt) : null;
    const bMs = b.lastLegAt ? Date.parse(b.lastLegAt) : null;
    if (aMs !== bMs) {
      if (aMs === null) return -1;
      if (bMs === null) return 1;
      return aMs - bMs;
    }
    if (a.legsCount !== b.legsCount) return a.legsCount - b.legsCount;
    return String(a.name).localeCompare(String(b.name));
  });
  free.forEach((d, index) => { d.turnPosition = index + 1; });
  unavailable.sort((a, b) => String(a.name).localeCompare(String(b.name)));

  return {
    legId,
    legDate,
    origin: leg.origin,
    pickupCity: String(leg.pickup_point || leg.origin || '').trim() || null,
    policy,
    drivers: [...free, ...unavailable],
  };
}

/**
 * D21: for a set of primary drivers chosen for a leg, work out which free
 * drivers ranked above them were skipped. Only a chosen driver who is himself
 * free with turnPosition > 1 causes the drivers above him to be skipped.
 */
export async function planTurnSkips(
  tenantId: string,
  legId: string,
  chosenDriverIds: string[],
  reason?: string | null,
): Promise<TurnSkipPlanItem[]> {
  const order = await getDriverTurnOrder(tenantId, legId);
  const free = (order.drivers || []).filter((d: any) => d.available && d.turnPosition !== null);
  const chosenSet = new Set((chosenDriverIds || []).filter(Boolean));
  const skip = new Map<string, string | null>();
  const trimmedReason = reason && String(reason).trim() ? String(reason).trim() : null;
  for (const driverId of chosenSet) {
    const chosen = free.find((d: any) => d.driverId === driverId);
    if (!chosen || chosen.turnPosition === null || chosen.turnPosition <= 1) continue;
    for (const other of free) {
      if (other.turnPosition !== null && other.turnPosition < chosen.turnPosition && !chosenSet.has(other.driverId)) {
        if (!skip.has(other.driverId)) skip.set(other.driverId, trimmedReason);
      }
    }
  }
  return Array.from(skip.entries()).map(([driverId, skipReason]) => ({
    driverId,
    reason: skipReason,
  }));
}

/** D21: record skip rows for the given drivers, once per leg+driver. */
export async function recordTurnSkips(
  tenantId: string,
  legId: string,
  skips: TurnSkipPlanItem[],
  skippedBy?: string | null,
): Promise<void> {
  for (const skip of skips || []) {
    await query(
      `INSERT INTO driver_turn_skips (id, tenant_id, trip_leg_id, driver_id, skipped_by, reason)
       SELECT $1, $2, $3, $4, $5, $6
        WHERE NOT EXISTS (
          SELECT 1 FROM driver_turn_skips
           WHERE tenant_id = $2 AND trip_leg_id = $3 AND driver_id = $4
        )`,
      [uuid(), tenantId, legId, skip.driverId, skippedBy || null, skip.reason ?? null],
    );
  }
}

function mapSkipRow(r: any) {
  return {
    id: r.id,
    legId: r.trip_leg_id ?? r.legId ?? null,
    driverId: r.driver_id ?? r.driverId ?? null,
    driverName: r.driver_name ?? r.driverName ?? null,
    skippedBy: r.skipped_by ?? r.skippedBy ?? null,
    skippedByName: r.skipped_by_name ?? r.skippedByName ?? null,
    reason: r.reason ?? null,
    createdAt: r.created_at ?? r.createdAt ?? null,
  };
}

export async function listTurnSkips(tenantId: string, legId: string) {
  const rows = await query<any>(
    `SELECT s.*, du.name AS driver_name, su.name AS skipped_by_name
       FROM driver_turn_skips s
       LEFT JOIN users du ON du.id = s.driver_id
       LEFT JOIN users su ON su.id = s.skipped_by
      WHERE s.tenant_id = $1 AND s.trip_leg_id = $2
      ORDER BY s.created_at DESC`,
    [tenantId, legId],
  );
  return (rows || []).map(mapSkipRow);
}

export async function recordTurnSkip(
  tenantId: string,
  input: { tripLegId: string; driverId: string; reason?: string | null },
  actor?: { userId: string; roles?: string[] },
) {
  const leg = await queryOne<{ id: string }>(
    `SELECT id FROM trip_legs WHERE id = $1 AND tenant_id = $2`,
    [input.tripLegId, tenantId],
  );
  if (!leg) throw new NotFoundError('Trip leg not found');
  const driver = await queryOne<{ id: string; name: string }>(
    `SELECT id, name FROM users WHERE id = $1 AND tenant_id = $2`,
    [input.driverId, tenantId],
  );
  if (!driver) throw new NotFoundError('Driver not found');

  const id = uuid();
  const reason = input.reason && String(input.reason).trim() ? String(input.reason).trim() : null;
  const row = await queryOne<any>(
    `INSERT INTO driver_turn_skips (id, tenant_id, trip_leg_id, driver_id, skipped_by, reason)
     VALUES ($1, $2, $3, $4, $5, $6)
     RETURNING *`,
    [id, tenantId, input.tripLegId, input.driverId, actor?.userId ?? null, reason],
  );
  let skippedByName: string | null = null;
  if (actor?.userId) {
    const actorRow = await queryOne<{ name: string }>(
      `SELECT name FROM users WHERE id = $1 AND tenant_id = $2`,
      [actor.userId, tenantId],
    );
    skippedByName = actorRow?.name ?? null;
  }
  return {
    id: row?.id ?? id,
    legId: row?.trip_leg_id ?? input.tripLegId,
    driverId: row?.driver_id ?? input.driverId,
    driverName: driver.name ?? null,
    skippedBy: row?.skipped_by ?? actor?.userId ?? null,
    skippedByName,
    reason: row?.reason ?? reason,
    createdAt: row?.created_at ?? new Date().toISOString(),
  };
}

/**
 * Helper used by assignment paths: compute the skip plan for the chosen
 * primary drivers and record it after the assignment is written. Any failure
 * here must never block a valid assignment.
 */
export async function autoRecordTurnSkips(
  tenantId: string,
  legId: string,
  chosenDriverIds: string[],
  actorId: string | null | undefined,
  reason?: string | null,
): Promise<void> {
  try {
    const skips = await planTurnSkips(tenantId, legId, chosenDriverIds, reason);
    if (skips.length > 0) {
      await recordTurnSkips(tenantId, legId, skips, actorId ?? null);
    }
  } catch {
    // Turn-order tracking is advisory; never fail an assignment because of it.
  }
}
