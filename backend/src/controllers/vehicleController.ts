import { Request, Response, NextFunction } from 'express';
import bcrypt from 'bcrypt';
import { v4 as uuid } from 'uuid';
import { z } from 'zod';
import { query, queryOne } from '../db';
import { sendSuccess } from '../utils/response';
import {
  CodedError,
  ConflictError,
  NotFoundError,
  ValidationError,
} from '../utils/errors';
import { CAPABILITIES as CAP, VEHICLE } from '../auth/roles';
import { getTripSettings } from '../services/companySettingsService';

/**
 * D24 / D26 — vehicle passenger screen + GPS ingest without a separate tracker.
 *
 *  - A vehicle account (role `vehicle`) is tied to one bus through users.bus_id.
 *    GET /current auto-selects the bus's running leg, or the next leg once it is
 *    within one hour of its (Riyadh wall-clock) start. Otherwise welcome mode.
 *  - POST /position accepts points from the vehicle screen (bus from the account)
 *    and from a driver's phone (bus from the driver's running leg). Points with
 *    accuracy worse than 100 m are ignored.
 *  - GET /positions returns the latest position per bus with its age so the
 *    Live Trips map can show freshness and fall back to the schedule after 5 min.
 *
 * The passenger payload deliberately selects only passenger-safe fields: no
 * prices, no passenger/leader phone numbers, and no internal notes.
 */

const RUNNING_STATUSES = `'en_route','at_pickup','picked_up','delayed'`;

// Lazy require keeps the controller usable in tests/workers where realtime/socket
// is not initialised (same defensive pattern as gpsService).
// eslint-disable-next-line @typescript-eslint/no-explicit-any
declare const require: any;

function emitPositionSafely(tenantId: string, payload: Record<string, unknown>): void {
  try {
    const mod = require('../realtime/socket');
    const emit = mod?.emitToTenant ?? mod?.default?.emitToTenant;
    if (typeof emit === 'function') emit(tenantId, 'trip:position_updated', payload);
  } catch {
    // Realtime is optional — the point is stored for the polling maps.
  }
}
/** GPS points with an accuracy radius worse than this (metres) are rejected. */
export const MAX_POSITION_ACCURACY_METERS = 100;
/** A leg enters the vehicle screen this long before its scheduled start. */
export const NEXT_LEG_WINDOW_MS = 60 * 60 * 1000;

const createAccountSchema = z.object({
  busId: z.string().uuid('A valid bus id is required'),
  email: z.string().trim().email('Invalid email address'),
  password: z.string().min(8, 'Password must be at least 8 characters'),
  name: z.string().trim().min(1).max(200).optional(),
});

const positionSchema = z.object({
  latitude: z.number().min(-90, 'latitude must be between -90 and 90').max(90, 'latitude must be between -90 and 90'),
  longitude: z.number().min(-180, 'longitude must be between -180 and 180').max(180, 'longitude must be between -180 and 180'),
  accuracy: z.number().min(0).nullable().optional(),
  speedKmh: z.number().min(0).nullable().optional(),
  heading: z.number().min(0).max(360).nullable().optional(),
});

function toIso(value: unknown): string | null {
  if (value === null || value === undefined || value === '') return null;
  const d = value instanceof Date ? value : new Date(String(value));
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
}

function round1(value: unknown): number | null {
  if (value === null || value === undefined) return null;
  const n = Number(value);
  return Number.isFinite(n) ? Math.round(n * 10) / 10 : null;
}

// ─── Passenger-safe leg selection ───

const LEG_SELECT = `
  SELECT tl.id AS leg_id, tl.leg_code, tl.leg_no, tl.trip_id, tl.status,
         tl.origin, tl.destination, tl.leg_date, tl.departure_time, tl.arrival_time,
         tl.pickup_at, tl.landing_time, tl.started_at, tl.at_pickup_at, tl.picked_up_at,
         tl.flight_number, tl.flight_airline,
         t.trip_number, t.trip_title, t.group_no, t.group_leader, t.status AS trip_status,
         b.id AS bus_id, b.plate_number, b.make, b.model, b.vehicle_type,
         d1.name AS primary_driver_name,
         d2.name AS second_driver_name,
         COALESCE(tl.pickup_at, (tl.leg_date + tl.departure_time) AT TIME ZONE 'Asia/Riyadh') AS effective_start,
         (tl.leg_date + COALESCE(tl.arrival_time, tl.departure_time)) AT TIME ZONE 'Asia/Riyadh' AS scheduled_arrival
    FROM trip_legs tl
    JOIN trips t ON t.id = tl.trip_id AND t.deleted_at IS NULL
     AND t.status NOT IN ('cancelled', 'completed')
    JOIN trip_leg_assignments a ON a.trip_leg_id = tl.id AND a.tenant_id = tl.tenant_id
     AND a.bus_id = $2
     AND COALESCE(a.approval_status, 'approved') = 'approved'
    JOIN buses b ON b.id = a.bus_id AND b.tenant_id = tl.tenant_id
    LEFT JOIN users d1 ON d1.id = COALESCE(a.driver_id, b.default_driver_id)
    LEFT JOIN users d2 ON d2.id = COALESCE(a.second_driver_id, b.default_second_driver_id)
   WHERE tl.tenant_id = $1
     AND tl.status NOT IN ('completed', 'cancelled')
`;

const RUNNING_LEG_SQL = `${LEG_SELECT}
  AND tl.status IN (${RUNNING_STATUSES})
  ORDER BY COALESCE(tl.started_at, tl.at_pickup_at, tl.pickup_at) ASC NULLS LAST,
           tl.leg_date ASC, tl.leg_no ASC
  LIMIT 1`;

const NEXT_LEG_SQL = `${LEG_SELECT}
  AND COALESCE(tl.pickup_at, (tl.leg_date + tl.departure_time) AT TIME ZONE 'Asia/Riyadh')
      >= NOW() - INTERVAL '2 hours'
  ORDER BY effective_start ASC NULLS LAST, tl.leg_date ASC, tl.leg_no ASC
  LIMIT 1`;

const RUNNING_LEG_FOR_BUS_SQL = `
  SELECT tl.trip_id
    FROM trip_leg_assignments a
    JOIN trip_legs tl ON tl.id = a.trip_leg_id AND tl.tenant_id = a.tenant_id
    JOIN trips t ON t.id = tl.trip_id AND t.deleted_at IS NULL
     AND t.status NOT IN ('cancelled', 'completed')
   WHERE a.tenant_id = $1 AND a.bus_id = $2
     AND tl.status IN (${RUNNING_STATUSES})
     AND COALESCE(a.approval_status, 'approved') = 'approved'
   ORDER BY COALESCE(tl.started_at, tl.at_pickup_at, tl.pickup_at) DESC NULLS LAST,
            tl.leg_date DESC, tl.leg_no DESC
   LIMIT 1`;

const RUNNING_LEG_FOR_DRIVER_SQL = `
  SELECT a.bus_id, tl.trip_id
    FROM trip_leg_assignments a
    JOIN trip_legs tl ON tl.id = a.trip_leg_id AND tl.tenant_id = a.tenant_id
    JOIN trips t ON t.id = tl.trip_id AND t.deleted_at IS NULL
     AND t.status NOT IN ('cancelled', 'completed')
   WHERE a.tenant_id = $1
     AND (a.driver_id = $2 OR a.second_driver_id = $2)
     AND tl.status IN (${RUNNING_STATUSES})
     AND a.bus_id IS NOT NULL
     AND COALESCE(a.approval_status, 'approved') = 'approved'
   ORDER BY COALESCE(tl.started_at, tl.at_pickup_at, tl.pickup_at) DESC NULLS LAST,
            tl.leg_date DESC, tl.leg_no DESC
   LIMIT 1`;

function mapPositionForScreen(row: any, now: Date) {
  const recordedAt = toIso(row.recorded_at);
  const ageSeconds = recordedAt
    ? Math.max(0, Math.round((now.getTime() - new Date(recordedAt).getTime()) / 1000))
    : null;
  return {
    latitude: Number(row.latitude),
    longitude: Number(row.longitude),
    accuracy: row.accuracy != null ? Number(row.accuracy) : null,
    recordedAt,
    ageSeconds,
    source: row.source ?? null,
  };
}

function mapTrip(row: any, ctx: { now: Date; bus: any; company: any; position: any }) {
  const nowMs = ctx.now.getTime();
  const effectiveStart = toIso(row.effective_start) ?? toIso(row.pickup_at);
  const startedAt = toIso(row.started_at) ?? toIso(row.at_pickup_at);
  const arrivalAt = toIso(row.scheduled_arrival) ?? toIso(row.landing_time);
  const arrivalMs = arrivalAt ? new Date(arrivalAt).getTime() : null;
  const timeLeftSeconds =
    arrivalMs != null ? Math.max(0, Math.round((arrivalMs - nowMs) / 1000)) : null;

  const startMs = startedAt
    ? new Date(startedAt).getTime()
    : effectiveStart
      ? new Date(effectiveStart).getTime()
      : null;
  let progressPercent = 0;
  if (startMs != null && arrivalMs != null && arrivalMs > startMs) {
    const pct = ((nowMs - startMs) / (arrivalMs - startMs)) * 100;
    progressPercent = Math.max(0, Math.min(100, Math.round(pct)));
  }

  const drivers = [row.primary_driver_name, row.second_driver_name].filter(
    (name: unknown): name is string => typeof name === 'string' && name.trim().length > 0,
  );

  return {
    legId: row.leg_id,
    legCode: row.leg_code ?? null,
    legNo: row.leg_no ?? null,
    legDate: row.leg_date ?? null,
    tripId: row.trip_id,
    tripNumber: row.trip_number ?? null,
    tripTitle: row.trip_title ?? null,
    status: row.status,
    groupNo: row.group_no ?? null,
    // Leader name only — the phone number is never selected or returned.
    groupLeader: row.group_leader ?? null,
    flightNumber: row.flight_number ?? null,
    flightAirline: row.flight_airline ?? null,
    origin: row.origin,
    destination: row.destination,
    departureTime: row.departure_time ?? null,
    arrivalTime: row.arrival_time ?? null,
    pickupAt: toIso(row.pickup_at) ?? effectiveStart,
    arrivalAt,
    startedAt,
    timeLeftSeconds,
    progressPercent,
    drivers,
    bus: ctx.bus,
    company: ctx.company,
    position: ctx.position,
  };
}

function mapSavedPosition(row: any) {
  return {
    id: row.id,
    busId: row.bus_id,
    tripId: row.trip_id ?? null,
    deviceId: row.device_id,
    latitude: Number(row.latitude),
    longitude: Number(row.longitude),
    accuracy: row.accuracy != null ? Number(row.accuracy) : null,
    speedKmh: row.speed_kmh != null ? Number(row.speed_kmh) : null,
    heading: row.heading != null ? Number(row.heading) : null,
    recordedAt: toIso(row.recorded_at),
    source: row.source ?? null,
  };
}

// ─── POST /api/v1/vehicle/accounts ───

export async function createAccount(req: Request, res: Response, next: NextFunction) {
  try {
    const data = createAccountSchema.parse(req.body);
    const tenantId = req.user!.tenantId;
    const isSuperAdmin = (req.user!.roles ?? []).includes('super_admin');

    // A company admin may only use a bus of their own tenant; a super admin
    // (who sees every tenant's buses in Fleet → Vehicles) may use any active bus.
    const bus = isSuperAdmin
      ? await queryOne<{ id: string; tenant_id: string; plate_number: string }>(
          `SELECT id, tenant_id, plate_number FROM buses
            WHERE id = $1 AND is_active = true`,
          [data.busId],
        )
      : await queryOne<{ id: string; tenant_id: string; plate_number: string }>(
          `SELECT id, tenant_id, plate_number FROM buses
            WHERE id = $1 AND tenant_id = $2 AND is_active = true`,
          [data.busId, tenantId],
        );
    if (!bus) {
      throw new ValidationError([{ field: 'busId', message: 'Bus not found or inactive' }]);
    }
    const effectiveTenantId = isSuperAdmin ? bus.tenant_id || tenantId : tenantId;

    const existing = await queryOne<{ id: string }>(
      `SELECT id FROM users WHERE lower(email) = lower($1) LIMIT 1`,
      [data.email],
    );
    if (existing) {
      throw new ConflictError('A user with this email already exists');
    }

    const name = data.name || `Vehicle ${bus.plate_number}`;
    const passwordHash = await bcrypt.hash(data.password, 12);
    const userId = uuid();

    await query(
      `INSERT INTO users (id, tenant_id, email, name, password_hash, is_active, bus_id)
       VALUES ($1, $2, $3, $4, $5, true, $6)`,
      [userId, effectiveTenantId, data.email, name, passwordHash, bus.id],
    );

    // Ensure the vehicle role exists (idempotent) and assign it.
    await query(
      `INSERT INTO roles (id, name, description)
       SELECT $1, $2, $3
        WHERE NOT EXISTS (SELECT 1 FROM roles WHERE name = $2)`,
      [uuid(), VEHICLE, 'Vehicle screen account tied to one bus'],
    );
    await query(
      `INSERT INTO user_roles (user_id, role_id)
       SELECT $1, r.id FROM roles r WHERE r.name = $2
       ON CONFLICT DO NOTHING`,
      [userId, VEHICLE],
    );

    return sendSuccess(
      res,
      {
        id: userId,
        email: data.email,
        name,
        busId: bus.id,
        busPlate: bus.plate_number,
      },
      'Vehicle account created',
      undefined,
      201,
    );
  } catch (err) {
    next(err);
  }
}

// ─── GET /api/v1/vehicle/current ───

export async function getCurrent(req: Request, res: Response, next: NextFunction) {
  try {
    const tenantId = req.user!.tenantId;
    const userId = req.user!.userId;
    const now = new Date();

    // Read the bus link from the database so moving the account to another bus
    // takes effect on the very next poll (no need to wait for a new JWT).
    const userBus = await queryOne<any>(
      `SELECT u.bus_id, b.plate_number, b.make, b.model, b.vehicle_type, tn.name AS tenant_name
         FROM users u
         LEFT JOIN buses b ON b.id = u.bus_id AND b.tenant_id = u.tenant_id
         LEFT JOIN tenants tn ON tn.id = u.tenant_id
        WHERE u.id = $1 AND u.tenant_id = $2 AND u.is_active = true`,
      [userId, tenantId],
    );
    if (!userBus || !userBus.bus_id || !userBus.plate_number) {
      throw new NotFoundError('No bus is assigned to this vehicle account');
    }

    const busId = userBus.bus_id as string;
    const bus = {
      id: busId,
      plateNumber: userBus.plate_number,
      make: userBus.make ?? null,
      model: userBus.model ?? null,
      vehicleType: userBus.vehicle_type ?? null,
    };

    const settings = await getTripSettings(tenantId).catch(() => null);
    const company = {
      name: userBus.tenant_name ?? '',
      logoUrl: settings?.sellerLogoUrl ?? null,
    };

    const base = { now: now.toISOString(), bus, company };

    // 1) A running leg always wins (earliest started if several).
    let leg = await queryOne<any>(RUNNING_LEG_SQL, [tenantId, busId]);
    let isNextUpcoming = false;

    // 2) Otherwise the next open leg — shown from one hour before its start.
    if (!leg) {
      const candidate = await queryOne<any>(NEXT_LEG_SQL, [tenantId, busId]);
      if (candidate) {
        const effectiveStart = toIso(candidate.effective_start) ?? toIso(candidate.pickup_at);
        const startMs = effectiveStart ? new Date(effectiveStart).getTime() : NaN;
        if (Number.isFinite(startMs) && startMs <= now.getTime() + NEXT_LEG_WINDOW_MS) {
          leg = candidate;
          isNextUpcoming = true;
        }
      }
    }

    if (!leg) {
      return sendSuccess(res, { mode: 'welcome', ...base, trip: null }, 'No current trip');
    }

    const posRow = await queryOne<any>(
      `SELECT latitude, longitude, accuracy, recorded_at, source
         FROM gps_positions
        WHERE tenant_id = $1 AND bus_id = $2
        ORDER BY recorded_at DESC
        LIMIT 1`,
      [tenantId, busId],
    );
    const position = posRow ? mapPositionForScreen(posRow, now) : null;

    const trip = {
      ...mapTrip(leg, { now, bus, company, position }),
      // True while the leg is only being shown because it starts within 1 hour.
      upcoming: isNextUpcoming,
    };

    return sendSuccess(res, { mode: 'trip', ...base, trip }, 'Current trip retrieved');
  } catch (err) {
    next(err);
  }
}

// ─── POST /api/v1/vehicle/position ───

export async function savePosition(req: Request, res: Response, next: NextFunction) {
  try {
    const data = positionSchema.parse(req.body);
    const tenantId = req.user!.tenantId;
    const userId = req.user!.userId;
    const roles = req.user!.roles ?? [];
    const isVehicle = roles.includes(VEHICLE);

    // D26: ignore inaccurate points outright (nothing is written).
    if (data.accuracy != null && data.accuracy > MAX_POSITION_ACCURACY_METERS) {
      return sendSuccess(
        res,
        { ignored: true, reason: 'inaccurate', accuracy: data.accuracy },
        'Position ignored',
      );
    }

    let busId: string | null = null;
    let tripId: string | null = null;
    let source: 'vehicle_screen' | 'driver_phone';

    if (isVehicle) {
      source = 'vehicle_screen';
      const account = await queryOne<{ bus_id: string | null }>(
        `SELECT bus_id FROM users WHERE id = $1 AND tenant_id = $2 AND is_active = true`,
        [userId, tenantId],
      );
      busId = account?.bus_id || null;
      if (!busId) {
        throw new NotFoundError('No bus is assigned to this vehicle account');
      }
      const running = await queryOne<{ trip_id: string | null }>(
        RUNNING_LEG_FOR_BUS_SQL,
        [tenantId, busId],
      );
      tripId = running?.trip_id || null;
    } else {
      source = 'driver_phone';
      const running = await queryOne<{ bus_id: string | null; trip_id: string | null }>(
        RUNNING_LEG_FOR_DRIVER_SQL,
        [tenantId, userId],
      );
      if (!running || !running.bus_id) {
        throw new CodedError('NO_RUNNING_LEG', 422, 'No running leg assigned');
      }
      busId = running.bus_id;
      tripId = running.trip_id || null;
    }

    const deviceId = isVehicle ? `vehicle:${busId}` : `driver:${userId}`;
    const rows = await query<any>(
      `INSERT INTO gps_positions
         (id, tenant_id, bus_id, trip_id, device_id, latitude, longitude,
          speed_kmh, heading, accuracy, recorded_at, source)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, NOW(), $11)
       RETURNING *`,
      [
        uuid(),
        tenantId,
        busId,
        tripId,
        deviceId,
        data.latitude,
        data.longitude,
        round1(data.speedKmh),
        round1(data.heading),
        round1(data.accuracy),
        source,
      ],
    );

    const savedPosition = mapSavedPosition(rows[0]);
    emitPositionSafely(tenantId, { ...savedPosition, busId, tripId, tenantId });

    return sendSuccess(
      res,
      { saved: true, position: savedPosition },
      'Position saved',
      undefined,
      201,
    );
  } catch (err) {
    next(err);
  }
}

// ─── GET /api/v1/vehicle/positions ───

export async function listPositions(req: Request, res: Response, next: NextFunction) {
  try {
    const tenantId = req.user!.tenantId;
    const userId = req.user!.userId;
    const roles = req.user!.roles ?? [];
    const trackingRoles = CAP.trackingRead as readonly string[];
    const canSeeAll = roles.some((role) => trackingRoles.includes(role));

    let busFilter: string | null = null;
    if (!canSeeAll) {
      // Vehicle accounts only ever see their own bus.
      const account = await queryOne<{ bus_id: string | null }>(
        `SELECT bus_id FROM users WHERE id = $1 AND tenant_id = $2`,
        [userId, tenantId],
      );
      if (!account?.bus_id) {
        throw new NotFoundError('No bus is assigned to this vehicle account');
      }
      busFilter = account.bus_id;
    } else if (typeof req.query?.busId === 'string' && req.query.busId.trim()) {
      busFilter = req.query.busId.trim();
    }

    const params: any[] = [tenantId];
    let where = `p.tenant_id = $1`;
    if (busFilter) {
      params.push(busFilter);
      where += ` AND p.bus_id = $2`;
    }

    const rows = await query<any>(
      `SELECT DISTINCT ON (p.bus_id) p.*, b.plate_number
         FROM gps_positions p
         JOIN buses b ON b.id = p.bus_id
        WHERE ${where}
        ORDER BY p.bus_id, p.recorded_at DESC`,
      params,
    );

    const nowMs = Date.now();
    const data = rows.map((row: any) => {
      const recordedAt = toIso(row.recorded_at);
      const ageSeconds = recordedAt
        ? Math.max(0, Math.round((nowMs - new Date(recordedAt).getTime()) / 1000))
        : null;
      return {
        busId: row.bus_id,
        plateNumber: row.plate_number ?? null,
        tripId: row.trip_id ?? null,
        deviceId: row.device_id,
        latitude: Number(row.latitude),
        longitude: Number(row.longitude),
        accuracy: row.accuracy != null ? Number(row.accuracy) : null,
        speedKmh: row.speed_kmh != null ? Number(row.speed_kmh) : null,
        heading: row.heading != null ? Number(row.heading) : null,
        altitude: row.altitude != null ? Number(row.altitude) : null,
        recordedAt,
        ageSeconds,
        source: row.source ?? null,
      };
    });

    return sendSuccess(res, data, 'Latest positions retrieved');
  } catch (err) {
    next(err);
  }
}
