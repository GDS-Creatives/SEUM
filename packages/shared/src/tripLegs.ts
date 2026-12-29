/**
 * Shared trip-leg generation.
 *
 * This is the single implementation used by the web form (flights + hotels →
 * legs), the API (create/edit/recurring/import) and any future client. Keep it
 * dependency-free so both the browser and the Node backend can import it.
 */

/** One leg-type vocabulary shared by trips, rate cards, allowances and the web UI. */
export const LEG_TYPES = ["arrival", "departure", "intercity", "intracity", "transfer", "ziyarah"] as const;
export type LegType = (typeof LEG_TYPES)[number];

/** Leg source values accepted by the API. Legacy drafts may still carry "flight"/"hotel". */
export type LegSource = "auto" | "manual";

export function normalizeSource(value: unknown): LegSource {
  return value === "auto" || value === "flight" || value === "hotel" ? "auto" : "manual";
}

export interface LegStopDraft {
  name: string;
  address?: string;
  notes?: string;
  time?: string;
}

export interface VehicleRequirementDraft {
  vehicleType: string;
  count: number;
}

export interface TripLegDraft {
  origin: string;
  destination: string;
  legDate: string;
  departureTime: string;
  arrivalTime?: string | null;
  overnight?: boolean;
  routeType?: string;
  source?: LegSource;
  hotel?: string;
  autoKey?: string;
  /** Stable identity of the flight/hotel row that produced this leg. */
  srcId?: string;
  /** Core generated content (origin|destination|date) when the leg was last generated. */
  autoSig?: string;
  // D15: full per-leg details
  paxPlanned?: number | null;
  luggage?: string | null;
  specialRequests?: string | null;
  stops?: LegStopDraft[] | null;
  pickupPoint?: string | null;
  pickupMapLink?: string | null;
  flightTerminal?: string | null;
  vehicleRequirements?: VehicleRequirementDraft[] | null;
  editedManually?: boolean;
  notes?: string | null;
  vehicleType?: string | null;
  requiredVehicleCount?: number | null;
  id?: string;
}

export interface LegCity {
  en: string;
  iata?: string;
}

export interface FlightRow {
  _key?: string;
  flightNo?: string;
  airline?: string;
  from?: string;
  to?: string;
  date?: string;
  time?: string;
  flightType?: string;
  terminal?: string;
  pax?: number;
}

export interface HotelRow {
  _key?: string;
  city?: string;
  hotel?: string;
  from?: string;
  to?: string;
}

/** Stable key for a flight/hotel row, so legs can follow the row even after its fields change. */
export function newRowKey() {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") return crypto.randomUUID();
  return `k-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

export function emptyLeg(): TripLegDraft {
  return { origin: "", destination: "", legDate: "", departureTime: "", overnight: false, routeType: "", source: "manual" };
}

function shiftDate(d: string, days: number) {
  if (!d) return "";
  const [y, mo, da] = d.split("-").map(Number);
  if (!y || !mo || !da) return d;
  const x = new Date(Date.UTC(y, mo - 1, da));
  x.setUTCDate(x.getUTCDate() + days);
  return `${x.getUTCFullYear()}-${String(x.getUTCMonth() + 1).padStart(2, "0")}-${String(x.getUTCDate()).padStart(2, "0")}`;
}

/** Shift a date + HH:mm by N minutes, rolling the date when it crosses midnight. */
export function shiftDateTime(date: string, time: string, minutes: number) {
  if (!time) return { date, time: "" };
  const [h, m] = time.split(":").map(Number);
  if (Number.isNaN(h) || Number.isNaN(m)) return { date, time };
  let total = h * 60 + m + minutes;
  let dayShift = 0;
  while (total < 0) { total += 1440; dayShift -= 1; }
  while (total >= 1440) { total -= 1440; dayShift += 1; }
  return {
    date: dayShift ? shiftDate(date, dayShift) : date,
    time: `${String(Math.floor(total / 60)).padStart(2, "0")}:${String(total % 60).padStart(2, "0")}`,
  };
}

function add1day(d: string) {
  return shiftDate(d, 1);
}

function iataOf(city: string, cities: LegCity[]) {
  if (!city) return "";
  const c = cities.find((x) => x.en === city);
  return c?.iata || city;
}

/** Exit buffer (minutes) before a departure flight: 240 international / 120 domestic.
 *  Domestic means both airports are in Saudi Arabia. An international destination
 *  makes the flight international even when it departs from JED/MED. A company
 *  can override either value through `departureBufferMin`. */
const SAUDI_AIRPORTS = new Set(['JED','MED','MAK','RUH','DMM','TIF','AHB','TUU','ELQ','HAS','GIZ','EAM']);
export function departureBufferMinutes(
  fromIata: string | null | undefined,
  toIata?: string | null,
  options: Pick<LegGenerationOptions, 'departureBufferMin'> = {}
): number {
  const from = String(fromIata || "").toUpperCase();
  const to = String(toIata || "").toUpperCase();
  const international = to
    ? !(SAUDI_AIRPORTS.has(from) && SAUDI_AIRPORTS.has(to))
    : !SAUDI_AIRPORTS.has(from);
  const configured = international
    ? options.departureBufferMin?.international
    : options.departureBufferMin?.domestic;
  if (typeof configured === "number" && Number.isFinite(configured) && configured >= 0) {
    return configured;
  }
  return international ? 240 : 120;
}

export interface LegGenerationOptions {
  /** Airport exit buffer after landing, keyed by airport code, plus "default". */
  arrivalBufferMin?: Record<string, number>;
  /** Fallback when the airport code is not in the map. */
  defaultArrivalBufferMin?: number;
  /** Optional hotel-to-airport drive time, subtracted with the departure buffer. */
  departureTravelMin?: number;
  /** Company override for the pre-departure buffer. */
  departureBufferMin?: { international?: number; domestic?: number };
}

/** Arrival buffer: tenant settings when provided, otherwise JED 90 / other 60. */
export function arrivalBufferMinutes(
  iata: string | null | undefined,
  options: LegGenerationOptions = {}
): number {
  const code = String(iata || "").toUpperCase();
  const map = options.arrivalBufferMin;
  if (map && typeof map[code] === "number") return map[code];
  if (map && typeof map.default === "number") return map.default;
  if (typeof options.defaultArrivalBufferMin === "number") return options.defaultArrivalBufferMin;
  return code === "JED" ? 90 : 60;
}

function legKey(prefix: string, ...parts: any[]) {
  return `${prefix}|${parts.map((p) => String(p ?? "")).join("|")}`;
}

export function sortLegs(legs: TripLegDraft[]) {
  return [...legs].sort((a: any, b: any) => {
    const da = (a.legDate || "").localeCompare(b.legDate || "");
    if (da !== 0) return da;
    return (a.departureTime || "").localeCompare(b.departureTime || "");
  });
}

/** Auto-populate trip legs from flights + hotels (client rule):
 *  - arrival flight : arrival city → first hotel city, at flight time
 *  - departure flight: last hotel city → departure airport, 3 hrs before flight
 *  - hotel          : city → "CITY ZIYARAH" next morning 07:00, then checkout transfer to next hotel city
 * Every auto leg carries a stable srcId (its source flight/hotel row) plus autoSig (the
 * generated core content), so edits can be tracked and replaced when the source changes.
 */
export function computeLegs(
  flights: any[],
  hotels: any[],
  cities: LegCity[] = [],
  options: LegGenerationOptions = {}
): TripLegDraft[] {
  const legs: TripLegDraft[] = [];
  const stamp = (leg: TripLegDraft, srcId: string): TripLegDraft => ({
    ...leg, srcId, autoSig: legKey("leg", leg.origin, leg.destination, leg.legDate),
  });
  const fl = (flights || []).filter((x: any) => x.flightNo || x.airline || x.from || x.to).sort((a: any, b: any) => (a.date || "").localeCompare(b.date || ""));
  const ho = (hotels || []).filter((x: any) => x.city || x.hotel).sort((a: any, b: any) => (a.from || "").localeCompare(b.from || ""));
  const hotelName = (h: any) => (h ? (h.hotel || h.city || "") : "");
  const firstHotel = ho[0];
  const lastHotel = ho[ho.length - 1];
  const firstCity = firstHotel?.city || "";
  const lastCity = lastHotel?.city || "";
  const firstHotelName = hotelName(firstHotel);
  const lastHotelName = hotelName(lastHotel);
  for (const f of fl) {
    const srcId = `flight:${f._key || legKey("flight", f.flightNo, f.date, f.from, f.to)}`;
    const autoKey = legKey("flight", f.flightType, f.flightNo, f.date, f.from, f.to);
    const flightExtras: Partial<TripLegDraft> = {
      flightTerminal: f.terminal ? String(f.terminal).trim() || null : null,
      paxPlanned: f.pax != null && `${f.pax}` !== "" && !Number.isNaN(Number(f.pax)) ? Number(f.pax) : undefined,
    };
    if (f.flightType === "arrival") {
      // Arrival: arrival airport → first hotel (buffer after landing from settings)
      const buffer = arrivalBufferMinutes(iataOf(f.to, cities), options);
      const arrived = shiftDateTime(f.date, f.time, buffer);
      legs.push(stamp({ origin: f.to, destination: firstHotelName || firstCity, legDate: arrived.date, departureTime: arrived.time, routeType: "arrival", source: "auto", hotel: firstHotel?.hotel || "", autoKey, ...flightExtras }, srcId));
    } else if (f.flightType === "departure") {
      // Departure: last hotel → departure airport (4 h international / 2 h domestic, plus drive time when configured)
      const fromIata = iataOf(f.from, cities);
      const toIata = iataOf(f.to, cities);
      const buffer = departureBufferMinutes(fromIata, toIata, options) + Math.max(0, options.departureTravelMin || 0);
      const departure = shiftDateTime(f.date, f.time, -buffer);
      legs.push(stamp({ origin: lastHotelName || lastCity, destination: iataOf(f.from, cities), legDate: departure.date, departureTime: departure.time, routeType: "departure", source: "auto", hotel: lastHotel?.hotel || "", autoKey, ...flightExtras }, srcId));
    } else {
      legs.push(stamp({ origin: f.from, destination: f.to, legDate: f.date, departureTime: f.time, routeType: f.from === f.to ? "intracity" : "intercity", source: "auto", hotel: "", autoKey, ...flightExtras }, srcId));
    }
  }
  for (let i = 0; i < ho.length; i++) {
    const h = ho[i]; const nxt = ho[i + 1];
    const baseId = `hotel:${h._key || legKey("hotel", h.city, h.hotel, h.from, h.to)}`;
    const hname = hotelName(h);
    // Ziyarah: hotel → ziyarah sites → same hotel (display actual hotel name)
    legs.push(stamp({ origin: hname, destination: `${hname} ZIYARAH`, legDate: add1day(h.from), departureTime: "07:00", routeType: "ziyarah", source: "auto", hotel: h.hotel || "", autoKey: legKey("hotel", h.city, h.hotel, h.from, "ziyarah") }, `${baseId}:ziyarah`));
    // Transfer: current hotel → next hotel (display actual hotel names)
    if (nxt) legs.push(stamp({ origin: hname, destination: hotelName(nxt), legDate: h.to, departureTime: "10:00", routeType: "transfer", source: "auto", hotel: h.hotel || "", autoKey: legKey("hotel", h.city, h.hotel, h.to, nxt.city) }, `${baseId}:checkout`));
  }
  return sortLegs(legs);
}

/** Recompute auto legs on flight/hotel changes while keeping manual legs.
 *  - Manual rows the user added (no srcId) always stay.
 *  - An edited auto leg keeps its srcId/autoSig. If its source is unchanged it wins over
 *    the regenerated copy; if the source changed materially (route/date) the fresh leg
 *    replaces it; if the source row was deleted, the derived leg goes with it.
 */
export function mergeAutoLegs(
  currentLegs: TripLegDraft[],
  flights: any[],
  hotels: any[],
  cities: LegCity[] = [],
  options: LegGenerationOptions = {}
): TripLegDraft[] {
  const auto = computeLegs(flights || [], hotels || [], cities, options);
  const manual = (currentLegs || []).filter((l) => l.source === "manual" && (l.origin || l.destination || l.legDate));

  const autoBySrc = new Map<string, TripLegDraft>();
  for (const leg of auto) if (leg.srcId) autoBySrc.set(leg.srcId, leg);

  const kept: TripLegDraft[] = [];
  const suppressedSrc = new Set<string>();
  const suppressedKeys = new Set<string>();

  for (const leg of manual) {
    if (!leg.srcId) {
      // Manually added row, or a draft from before source tracking: always keep.
      kept.push(leg);
      if (leg.autoKey) suppressedKeys.add(leg.autoKey);
      continue;
    }
    const fresh = autoBySrc.get(leg.srcId);
    if (!fresh) continue; // source row deleted → drop the derived leg
    if (fresh.autoSig === leg.autoSig) {
      // Source unchanged → keep the user's edits (refresh label-only fields).
      kept.push({ ...leg, hotel: fresh.hotel || leg.hotel });
      suppressedSrc.add(leg.srcId);
    }
    // Source changed → the fresh auto leg replaces the stale edited one.
  }

  const filteredAuto = auto.filter((l) => {
    if (l.srcId && suppressedSrc.has(l.srcId)) return false;
    if (l.autoKey && suppressedKeys.has(l.autoKey)) return false;
    return true;
  });

  return sortLegs([...filteredAuto, ...kept]);
}

/** Canonical leg code. Falls back to the trip id when a trip has no number yet. */
export function legCode(tripNumber: string | null | undefined, tripId: string | null | undefined, legNo: number): string {
  const base = (tripNumber || '').trim() || (tripId ? `TRIP-${String(tripId).slice(0, 8)}` : 'TRIP');
  return `${base}-S${legNo}`;
}

/** Leg type used when matching a rate card / pricing rule.
 *  Hotel-to-hotel checkout legs are stored as "transfer" but priced as intercity. */
export function pricingLegType(routeType: string | null | undefined): string {
  const value = String(routeType || "").trim().toLowerCase();
  if (!value) return "intercity";
  if (value === "transfer") return "intercity";
  return value;
}

const AIRPORT_HINT = /airport|terminal|^[A-Z]{3}$/i;

/** Best-effort route type for a leg that was not generated from a flight/hotel row. */
export function routeTypeForLeg(origin: string, destination: string): string {
  const o = String(origin || '').trim();
  const d = String(destination || '').trim();
  if (/ziyarah/i.test(d)) return 'ziyarah';
  if (o && d && o.toLowerCase() === d.toLowerCase()) return 'intracity';
  if (AIRPORT_HINT.test(o)) return 'arrival';
  if (AIRPORT_HINT.test(d)) return 'departure';
  return 'intercity';
}

/** Leg status that mirrors a trip status when a leg is synthesised from trip data. */
export function legStatusForTrip(status: string | null | undefined): 'scheduled' | 'en_route' | 'completed' | 'cancelled' {
  if (status === 'completed') return 'completed';
  if (status === 'cancelled') return 'cancelled';
  if (status === 'en_route' || status === 'in_progress') return 'en_route';
  return 'scheduled';
}
