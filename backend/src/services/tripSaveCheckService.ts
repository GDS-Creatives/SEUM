import { query, queryOne } from '../db';
import { AppError, NotFoundError } from '../utils/errors';
import { parseFlightDateTime } from '../utils/time';
import { normalizeVehicleRequirements, parseJsonArray } from './tripAutoLegService';

/**
 * D16 — save checks (27 Dec 2026 report).
 *
 *  - duplicate detection: same agent + same group no / Nusuk no / arrival flight
 *  - confirm validation: per-leg missing details + wrong ordering / flight timing
 *  - optimistic concurrency lives in tripService.updateTrip (expectedUpdatedAt)
 */

const RIYADH_TZ = 'Asia/Riyadh';

function dateOnly(value: unknown): string {
  if (!value) return '';
  if (value instanceof Date) return value.toISOString().slice(0, 10);
  return String(value).slice(0, 10);
}

function clockOnly(value: unknown): string {
  if (!value) return '';
  if (value instanceof Date) return value.toISOString().slice(11, 16);
  const raw = String(value).trim();
  if (raw.includes('T')) return raw.split('T')[1].slice(0, 5);
  return raw.slice(0, 5);
}

function parseJsonObject(value: unknown): any {
  if (!value) return {};
  if (typeof value === 'string') {
    try { return JSON.parse(value) || {}; } catch { return {}; }
  }
  return typeof value === 'object' ? value : {};
}

function riyadhInstant(date: string, time: string): Date | null {
  if (!date) return null;
  const dt = parseFlightDateTime(`${date}T${time || '00:00'}`, RIYADH_TZ);
  return dt || null;
}

// ─── D16: duplicate trip check ───

export interface DuplicateTripMatch {
  tripId: string;
  tripNumber: string | null;
  tripTitle: string | null;
  groupNo: string | null;
  scheduledDate: string | null;
  agentName: string | null;
  reasons: string[];
}

export interface DuplicateCheckInput {
  agentId?: string | null;
  groupNo?: string | null;
  nusukGroupNo?: string | null;
  arrivalFlight?: string | null;
  arrivalDate?: string | null;
  excludeTripId?: string | null;
}

export async function checkDuplicateTrip(
  tenantId: string,
  input: DuplicateCheckInput,
): Promise<{ duplicates: DuplicateTripMatch[] }> {
  const agentId = input.agentId ? String(input.agentId).trim() : '';
  const anyAgent = !agentId;
  const groupNo = String(input.groupNo || '').trim();
  const nusukGroupNo = String(input.nusukGroupNo || '').trim();
  const arrivalFlight = String(input.arrivalFlight || '').trim();
  const arrivalDate = dateOnly(input.arrivalDate);
  if (!groupNo && !nusukGroupNo && !(arrivalFlight && arrivalDate)) {
    return { duplicates: [] };
  }

  const excludeTripId = input.excludeTripId || null;
  const rows = await query<any>(
    `SELECT t.id, t.trip_number, t.trip_title, t.group_no, t.scheduled_date, t.agent,
            COALESCE(c.company_name, c.name) AS agent_name,
            t.nusuk_info, t.flights,
            COALESCE((
              SELECT json_agg(json_build_object(
                'flight_number', tl.flight_number,
                'leg_date', tl.leg_date,
                'route_type', tl.route_type,
                'leg_type', tl.leg_type
              ))
                FROM trip_legs tl
               WHERE tl.trip_id = t.id AND tl.tenant_id = t.tenant_id
            ), '[]'::json) AS legs
       FROM trips t
       LEFT JOIN customers c ON c.id = t.agent_id AND c.deleted_at IS NULL
      WHERE t.tenant_id = $1
        AND t.deleted_at IS NULL
        AND t.status NOT IN ('cancelled', 'completed')
        ${agentId ? 'AND t.agent_id = $2' : ''}
        AND ($${agentId ? 3 : 2}::uuid IS NULL OR t.id <> $${agentId ? 3 : 2}::uuid)
      ORDER BY t.scheduled_date DESC
      LIMIT 100`,
    agentId ? [tenantId, agentId, excludeTripId] : [tenantId, excludeTripId],
  );

  const duplicates: DuplicateTripMatch[] = [];
  for (const row of rows || []) {
    const reasons: string[] = [];
    const agentTag = anyAgent ? ', any agent' : '';

    if (groupNo && row.group_no && String(row.group_no).trim().toLowerCase() === groupNo.toLowerCase()) {
      reasons.push(`Same group number (${String(row.group_no).trim()}${agentTag})`);
    }

    if (nusukGroupNo) {
      const nusuk = parseJsonObject(row.nusuk_info);
      const candidate = nusuk.groupNo ?? nusuk.nusukGroupNo ?? nusuk.group_no ?? nusuk.nusuk_group_no ?? null;
      if (candidate != null && String(candidate).trim().toLowerCase() === nusukGroupNo.toLowerCase()) {
        reasons.push(`Same Nusuk number (${nusukGroupNo}${agentTag})`);
      }
    }

    if (arrivalFlight && arrivalDate) {
      const wantedFlight = arrivalFlight.toLowerCase();
      const legs = parseJsonArray(row.legs);
      const legMatch = legs.some((leg: any) => {
        const fn = String(leg?.flight_number ?? '').trim().toLowerCase();
        if (!fn || fn !== wantedFlight) return false;
        if (dateOnly(leg?.leg_date) !== arrivalDate) return false;
        const rt = String(leg?.route_type ?? leg?.leg_type ?? '').toLowerCase();
        // Arrival legs, or any flight leg carrying the matched flight number.
        return !rt || rt === 'arrival' || Boolean(leg?.flight_number);
      });
      const flights = parseJsonArray(row.flights);
      const flightMatch = flights.some((f: any) => {
        if (!f || typeof f !== 'object') return false;
        const type = String(f.flightType ?? f.flight_type ?? '').toLowerCase();
        if (type !== 'arrival') return false;
        const no = String(f.flightNo ?? f.flight_number ?? f.flightNumber ?? f.number ?? '').trim().toLowerCase();
        if (!no || no !== wantedFlight) return false;
        return dateOnly(f.date ?? f.departureDate ?? f.departure_date) === arrivalDate;
      });
      if (legMatch || flightMatch) {
        reasons.push(`Same arrival flight ${arrivalFlight} on ${arrivalDate}${anyAgent ? ' (any agent)' : ''}`);
      }
    }

    if (reasons.length > 0) {
      duplicates.push({
        tripId: row.id,
        tripNumber: row.trip_number || null,
        tripTitle: row.trip_title || null,
        groupNo: row.group_no || null,
        scheduledDate: dateOnly(row.scheduled_date) || null,
        agentName: row.agent_name || row.agent || null,
        reasons,
      });
    }
  }

  return { duplicates };
}

// ─── D16: confirm validation ───

export interface TripConfirmIssue {
  legId?: string;
  legCode?: string;
  legNo?: number;
  field: string;
  message: string;
}

export interface TripConfirmResult {
  ok: boolean;
  issues: TripConfirmIssue[];
}

function legCodeOf(tripNumber: string | null, leg: any, idx: number): string {
  if (leg.leg_code) return String(leg.leg_code);
  const base = (tripNumber || '').trim() || 'TRIP';
  return `${base}-S${leg.leg_no ?? idx + 1}`;
}

function clockOfFlight(value: unknown): string {
  return clockOnly(value);
}

function flightDate(f: any): string {
  return dateOnly(f?.date ?? f?.departureDate ?? f?.departure_date ?? f?.flightDate ?? f?.flight_date);
}

function flightClock(f: any): string {
  return clockOfFlight(f?.time ?? f?.departureTime ?? f?.departure_time ?? f?.flightTime ?? f?.flight_time);
}

function findFlightForLeg(leg: any, flights: any[], type: 'arrival' | 'departure'): any | null {
  const legFlightNo = String(leg.flight_number ?? '').trim().toLowerCase();
  const typed = flights.filter((f: any) => {
    if (!f || typeof f !== 'object') return false;
    const t = String(f.flightType ?? f.flight_type ?? '').toLowerCase();
    return !t || t === type;
  });
  if (legFlightNo) {
    const byNo = typed.find((f: any) => {
      const no = String(f.flightNo ?? f.flight_number ?? f.flightNumber ?? f.number ?? '').trim().toLowerCase();
      return no && no === legFlightNo;
    });
    if (byNo) return byNo;
  }
  // Fall back to the only flight of that type when the leg has no number yet.
  if (!legFlightNo && typed.length === 1) return typed[0];
  return null;
}

/**
 * Validate a trip before moving its programme status to "confirmed".
 * Checks required detail on every open leg, chronological ordering, and
 * arrival-pickup / departure-flight timing.
 */
export async function validateTripForConfirm(tenantId: string, tripId: string): Promise<TripConfirmResult> {
  const trip = await queryOne<any>(
    `SELECT id, trip_number, trip_title, no_of_pax, vehicle_count, vehicle_type,
            flights, hotels, scheduled_date, status
       FROM trips WHERE id = $1 AND tenant_id = $2 AND deleted_at IS NULL`,
    [tripId, tenantId],
  );
  if (!trip) throw new NotFoundError('Trip not found');

  const allLegs = await query<any>(
    `SELECT * FROM trip_legs WHERE trip_id = $1 AND tenant_id = $2 ORDER BY leg_no`,
    [tripId, tenantId],
  );
  const legs = (allLegs || []).filter((leg: any) => leg.status !== 'cancelled');
  const issues: TripConfirmIssue[] = [];

  if (legs.length === 0) {
    issues.push({ field: 'legs', message: 'Trip has no legs' });
    return { ok: false, issues };
  }

  const tripPax = Number(trip.no_of_pax ?? 0);
  const tripVehicleCount = Number(trip.vehicle_count ?? 0);
  const flights = parseJsonArray(trip.flights);
  const tripNumber = trip.trip_number || null;

  const timed: Array<{
    leg: any;
    legNo: number;
    code: string;
    start: number;
    end: number;
  }> = [];

  legs.forEach((leg: any, idx: number) => {
    const legNo = Number(leg.leg_no ?? idx + 1);
    const code = legCodeOf(tripNumber, leg, idx);
    const base = { legId: leg.id, legCode: code, legNo };
    const push = (field: string, message: string) => issues.push({ ...base, field, message });

    if (!String(leg.origin ?? '').trim()) push('origin', `Leg ${code} origin is missing`);
    if (!String(leg.destination ?? '').trim()) push('destination', `Leg ${code} destination is missing`);
    const legDate = dateOnly(leg.leg_date);
    const depTime = clockOnly(leg.departure_time);
    const arrTime = clockOnly(leg.arrival_time);
    if (!legDate) push('legDate', `Leg ${code} date is missing`);
    if (!depTime) push('departureTime', `Leg ${code} departure time is missing`);

    const legPax = Number(leg.pax_planned ?? 0);
    if (!(legPax > 0 || tripPax > 0)) {
      push('paxPlanned', `Leg ${code} passenger count is missing`);
    }

    const reqs = normalizeVehicleRequirements(leg.vehicle_requirements);
    const requiredCount = Number(leg.required_vehicle_count ?? 0);
    if (!(requiredCount >= 1 || tripVehicleCount >= 1 || reqs.length > 0)) {
      push('vehicleRequirements', `Leg ${code} vehicle requirement is missing`);
    }

    const routeType = String(leg.route_type ?? leg.leg_type ?? '').toLowerCase();
    const isFlightLeg = Boolean(leg.flight_number) || routeType === 'arrival' || routeType === 'departure';
    if (isFlightLeg && !String(leg.flight_terminal ?? '').trim()) {
      push('flightTerminal', 'Flight terminal is missing');
    }

    if (legDate && depTime) {
      const startInstant = riyadhInstant(legDate, depTime);
      if (startInstant) {
        const startMs = startInstant.getTime();
        const endTime = arrTime || depTime;
        const overnight = Boolean(leg.overnight_flag) || (arrTime && arrTime < depTime);
        const endInstant = riyadhInstant(overnight ? addDays(legDate, 1) : legDate, endTime);
        const endMs = endInstant ? endInstant.getTime() : startMs;
        timed.push({ leg, legNo, code, start: startMs, end: Math.max(endMs, startMs) });

        // Arrival pickup must not be before the flight lands.
        if (routeType === 'arrival') {
          let landing: Date | null = null;
          if (leg.landing_time) {
            const raw = leg.landing_time instanceof Date ? leg.landing_time : new Date(leg.landing_time);
            if (!Number.isNaN(raw.getTime())) landing = raw;
          }
          if (!landing) {
            const flight = findFlightForLeg(leg, flights, 'arrival');
            const fDate = flightDate(flight);
            const fTime = flightClock(flight);
            if (fDate && fTime) landing = riyadhInstant(fDate, fTime);
          }
          if (landing && startMs < landing.getTime()) {
            push('departureTime', 'Arrival pickup is before flight landing');
          }
        }

        // Departure pickup must not be after the flight takes off.
        if (routeType === 'departure') {
          const flight = findFlightForLeg(leg, flights, 'departure');
          const fDate = flightDate(flight);
          const fTime = flightClock(flight);
          if (fDate && fTime) {
            const dep = riyadhInstant(fDate, fTime);
            if (dep && startMs > dep.getTime()) {
              push('departureTime', 'Leg departs after the flight takes off');
            }
          }
        }
      }
    }
  });

  // Chronological ordering: a leg must not start before the previous one ends.
  const ordered = [...timed].sort((a, b) => a.start - b.start || a.legNo - b.legNo);
  for (let i = 1; i < ordered.length; i++) {
    const prev = ordered[i - 1];
    const cur = ordered[i];
    if (cur.start < prev.end) {
      issues.push({
        legId: cur.leg.id,
        legCode: cur.code,
        legNo: cur.legNo,
        field: 'order',
        message: `Leg ${cur.code} starts before leg ${prev.code} ends`,
      });
    }
  }

  return { ok: issues.length === 0, issues };
}

function addDays(date: string, days: number): string {
  const [y, m, d] = date.split('-').map(Number);
  if (!y || !m || !d) return date;
  const dt = new Date(Date.UTC(y, m - 1, d));
  dt.setUTCDate(dt.getUTCDate() + days);
  return `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, '0')}-${String(dt.getUTCDate()).padStart(2, '0')}`;
}

export async function assertTripCanBeConfirmed(tenantId: string, tripId: string): Promise<void> {
  const result = await validateTripForConfirm(tenantId, tripId);
  if (!result.ok) {
    throw new AppError(
      422,
      'Trip has missing or conflicting leg details',
      result.issues.map((issue) => ({ field: issue.field, message: issue.message })),
    );
  }
}
