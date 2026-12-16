import { CITIES, mergeAutoLegs, normalizeSource, type TripLegDraft } from '@seum/shared';
import { getTripSettings } from './companySettingsService';
import { lookupTravelTime } from './locationTravelTimeService';
import { parseFlightDateTime } from '../utils/time';
import { logger } from '../utils/logger';

/**
 * D5 — server-side leg recalculation for flight/hotel changes.
 *
 * The web form has always regenerated legs locally, but any API client (or a
 * stale browser payload) could save a changed flight time without moving the
 * linked leg. The API now recomputes the same shared `computeLegs` output from
 * the saved flights + hotels and the tenant's configured buffers, and merges
 * it over the current legs so assignments, status and manual legs survive.
 */

/** A leg draft plus the row fields needed to keep manual legs intact on merge. */
export interface TripLegDraftWithId extends TripLegDraft {
  id?: string;
  arrivalTime?: string | null;
  overnightFlag?: boolean;
  notes?: string | null;
  status?: string | null;
  vehicleType?: string | null;
  requiredVehicleCount?: number | null;
  paxPlanned?: number | null;
  /** Computed pickup timestamp (UTC ISO) written back to trip_legs.pickup_at. */
  pickupAt?: string | null;
  /** Computed flight landing timestamp (UTC ISO) for arrival flight legs. */
  landingTime?: string | null;
}

/** Parse a JSONB array column that pg may return as text or already parsed. */
export function parseJsonArray(value: unknown): any[] {
  if (Array.isArray(value)) return value;
  if (typeof value === 'string' && value.trim()) {
    try {
      const parsed = JSON.parse(value);
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  }
  return [];
}

/** Map DB rows or API leg payloads into shared leg drafts. */
export function toLegDrafts(rows: any[]): TripLegDraftWithId[] {
  return (rows || []).map((row) => ({
    id: row.id ?? row.legId,
    origin: row.origin ?? '',
    destination: row.destination ?? '',
    legDate: row.legDate ?? row.leg_date ?? '',
    departureTime: row.departureTime ?? row.departure_time ?? '',
    overnight: row.overnight ?? row.overnightFlag ?? row.overnight_flag ?? false,
    routeType: row.routeType ?? row.route_type ?? undefined,
    source: normalizeSource(row.source),
    hotel: row.hotel ?? '',
    autoKey: row.autoKey ?? row.auto_key ?? undefined,
    srcId: row.srcId ?? row.src_id ?? undefined,
    autoSig: row.autoSig ?? row.auto_sig ?? undefined,
    arrivalTime: row.arrivalTime ?? row.arrival_time ?? null,
    overnightFlag: row.overnightFlag ?? row.overnight_flag ?? row.overnight ?? false,
    notes: row.notes ?? null,
    status: row.status ?? null,
    vehicleType: row.vehicleType ?? row.vehicle_type ?? null,
    requiredVehicleCount: row.requiredVehicleCount ?? row.required_vehicle_count ?? null,
    paxPlanned: row.paxPlanned ?? row.pax_planned ?? null,
    pickupAt: row.pickupAt ?? row.pickup_at ?? undefined,
    landingTime: row.landingTime ?? row.landing_time ?? undefined,
  }));
}

export interface AutoLegRecalcInput {
  vehicleType?: string | null;
  flights: unknown;
  hotels: unknown;
  /** Current legs — DB rows when recalculation happens on save, or incoming payload legs. */
  currentLegs: any[];
}

/**
 * Persist the same wall-clock pickup as an instant (`pickup_at`) on every leg
 * and keep `landing_time` on flight-derived arrival legs aligned with the
 * matching row in `trips.flights`. Wall-clock values are interpreted in the
 * tenant timezone (same rule the flight-time update endpoint uses).
 */
export function applyLegTimestamps(
  legs: TripLegDraftWithId[],
  flightsInput: unknown,
  timeZone: string = 'Asia/Riyadh'
): TripLegDraftWithId[] {
  const flights = parseJsonArray(flightsInput);
  const tz = timeZone || 'Asia/Riyadh';
  const norm = (value: unknown) => String(value ?? '').trim().toLowerCase();

  const flightForLeg = (leg: TripLegDraft) => {
    if (leg.srcId && leg.srcId.startsWith('flight:')) {
      const key = leg.srcId.slice('flight:'.length);
      const byKey = flights.find((f: any) => f && f._key === key);
      if (byKey) return byKey;
    }
    const parts = String(leg.autoKey || '').split('|');
    if (parts[0] === 'flight' && parts.length >= 6) {
      const [, type, flightNo, date, from, to] = parts;
      const exact = flights.find((f: any) =>
        f
        && norm(f.flightNo) === norm(flightNo)
        && norm(f.date) === norm(date)
        && norm(f.from) === norm(from)
        && norm(f.to) === norm(to)
        && (!type || !f.flightType || norm(f.flightType) === norm(type))
      );
      if (exact) return exact;
    }
    if (leg.srcId && leg.srcId.startsWith('flight:')) {
      const fallback = leg.srcId.slice('flight:'.length).split('|');
      if (fallback[0] === 'flight' && fallback.length >= 5) {
        const [, flightNo, date, from, to] = fallback;
        const match = flights.find((f: any) =>
          f
          && norm(f.flightNo) === norm(flightNo)
          && norm(f.date) === norm(date)
          && norm(f.from) === norm(from)
          && norm(f.to) === norm(to)
        );
        if (match) return match;
      }
    }
    return null;
  };

  return (legs || []).map((leg) => {
    const draft: TripLegDraftWithId = { ...leg };
    const wallClock = leg.legDate && leg.departureTime
      ? parseFlightDateTime(`${String(leg.legDate).slice(0, 10)}T${String(leg.departureTime).slice(0, 5)}`, tz)
      : null;
    if (wallClock) draft.pickupAt = wallClock.toISOString();

    const fromFlightRow = leg.source === 'auto'
      || (leg.srcId || '').startsWith('flight:')
      || String(leg.autoKey || '').startsWith('flight|');
    if (leg.routeType === 'arrival' && fromFlightRow) {
      const flight = flightForLeg(leg);
      const landing = flight?.date && flight?.time
        ? parseFlightDateTime(`${String(flight.date).slice(0, 10)}T${String(flight.time).slice(0, 5)}`, tz)
        : null;
      if (landing) draft.landingTime = landing.toISOString();
    }
    return draft;
  });
}

/**
 * Recompute legs from flights + hotels using the tenant's airport buffers and
 * configured/estimated hotel-to-airport drive time. Manual legs and edited
 * auto legs whose source is unchanged are preserved by `mergeAutoLegs`.
 */
export async function recalcTripAutoLegs(
  tenantId: string,
  input: AutoLegRecalcInput
): Promise<TripLegDraftWithId[]> {
  const flights = parseJsonArray(input.flights);
  const hotels = parseJsonArray(input.hotels);
  const settings = await getTripSettings(tenantId);

  // Same rule as the trip form: drive time only affects a departure flight and
  // is looked up from the last hotel to that flight's origin airport.
  let departureTravelMin: number | undefined;
  const departure = flights.find((f: any) => f?.flightType === 'departure' && (f.from || f.date || f.time));
  const lastHotel = hotels.filter((h: any) => h?.city || h?.hotel).slice(-1)[0];
  if (departure?.from && lastHotel?.city) {
    try {
      const lookup = await lookupTravelTime(tenantId, lastHotel.city, departure.from, input.vehicleType);
      if (lookup?.minutes != null) departureTravelMin = Number(lookup.minutes);
    } catch (err) {
      logger.warn({ err, tenantId }, 'Travel-time lookup failed during flight leg recalculation');
    }
  }

  const merged = mergeAutoLegs(toLegDrafts(input.currentLegs), flights, hotels, CITIES, {
    arrivalBufferMin: settings.exitBufferMin,
    departureBufferMin: settings.departureBufferMin,
    departureTravelMin,
  });

  return applyLegTimestamps(merged, flights, settings.timezone || 'Asia/Riyadh');
}
