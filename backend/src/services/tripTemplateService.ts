import { v4 as uuid } from 'uuid';
import { query, queryOne } from '../db';
import { ConflictError, NotFoundError } from '../utils/errors';
import {
  normalizeStops,
  normalizeVehicleRequirements,
  parseJsonArray,
  recalcTripAutoLegs,
} from './tripAutoLegService';
import type {
  BuildTripTemplateInput,
  CreateTripTemplateInput,
  SaveTripAsTemplateInput,
} from '../validators/operations';

/**
 * D14 — programme templates (27 Dec 2026 report).
 *
 * Built-in presets (full programme, arrival only, departure only) are returned
 * without DB rows; tenants can also save any trip as a custom template. Building
 * legs from a template is a pure draft operation (no trip is written) that
 * merges generated legs with hand-edited / manual legs the user already has.
 */

export interface TripTemplateDto {
  id: string;
  code: string | null;
  name: string;
  nameAr?: string;
  description: string | null;
  tripType: string | null;
  payload: Record<string, any>;
  isBuiltIn: boolean;
  createdAt?: string;
}

export const BUILTIN_TEMPLATES: TripTemplateDto[] = [
  {
    id: 'full_programme',
    code: 'full_programme',
    name: 'Full Programme',
    nameAr: 'البرنامج الكامل',
    description: 'Arrival, Makkah ziyarah, intercity transfer, Madinah ziyarah and departure.',
    tripType: 'round',
    isBuiltIn: true,
    payload: {
      blueprint: ['arrival', 'makkah_ziyarah', 'intercity', 'madinah_ziyarah', 'departure'],
    },
  },
  {
    id: 'arrival_only',
    code: 'arrival_only',
    name: 'Arrival Only',
    nameAr: 'الوصول فقط',
    description: 'Airport arrival pickup to the first hotel.',
    tripType: 'single',
    isBuiltIn: true,
    payload: { blueprint: ['arrival'] },
  },
  {
    id: 'departure_only',
    code: 'departure_only',
    name: 'Departure Only',
    nameAr: 'المغادرة فقط',
    description: 'Hotel pickup to the departure airport.',
    tripType: 'single',
    isBuiltIn: true,
    payload: { blueprint: ['departure'] },
  },
];

function mapTemplateRow(row: any): TripTemplateDto {
  let payload: Record<string, any> = {};
  if (row.payload && typeof row.payload === 'object') payload = row.payload;
  else if (typeof row.payload === 'string') {
    try { payload = JSON.parse(row.payload) || {}; } catch { payload = {}; }
  }
  return {
    id: row.id,
    code: null,
    name: row.name,
    description: row.description ?? null,
    tripType: row.trip_type ?? null,
    payload,
    isBuiltIn: false,
    createdAt: row.created_at,
  };
}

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

function isIsoDate(value: string): boolean {
  return /^\d{4}-\d{2}-\d{2}$/.test(value);
}

function addDays(date: string, days: number): string {
  if (!isIsoDate(date)) return date;
  const [y, m, d] = date.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  dt.setUTCDate(dt.getUTCDate() + days);
  return `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, '0')}-${String(dt.getUTCDate()).padStart(2, '0')}`;
}

function diffDays(from: string, to: string): number {
  if (!isIsoDate(from) || !isIsoDate(to)) return 0;
  const [fy, fm, fd] = from.split('-').map(Number);
  const [ty, tm, td] = to.split('-').map(Number);
  const a = Date.UTC(fy, fm - 1, fd);
  const b = Date.UTC(ty, tm - 1, td);
  return Math.round((b - a) / 86_400_000);
}

function sortDrafts<T extends { legDate?: string; departureTime?: string }>(legs: T[]): T[] {
  return [...legs].sort((a, b) => {
    const da = String(a.legDate || '').localeCompare(String(b.legDate || ''));
    if (da !== 0) return da;
    return String(a.departureTime || '').localeCompare(String(b.departureTime || ''));
  });
}

export async function listTripTemplates(tenantId: string): Promise<TripTemplateDto[]> {
  const rows = await query<any>(
    `SELECT * FROM trip_templates WHERE tenant_id = $1 AND is_active = true ORDER BY created_at DESC`,
    [tenantId],
  );
  return [...BUILTIN_TEMPLATES, ...(rows || []).map(mapTemplateRow)];
}

export async function getTripTemplate(tenantId: string, idOrCode: string): Promise<TripTemplateDto> {
  const key = String(idOrCode || '').trim();
  const builtIn = BUILTIN_TEMPLATES.find((tpl) => tpl.code === key || tpl.id === key);
  if (builtIn) return builtIn;

  let row: any = null;
  try {
    row = await queryOne<any>(
      `SELECT * FROM trip_templates WHERE id = $1 AND tenant_id = $2 AND is_active = true`,
      [key, tenantId],
    );
  } catch (err: any) {
    if (err?.code === '22P02') throw new NotFoundError('Template not found');
    throw err;
  }
  if (!row) throw new NotFoundError('Template not found');
  return mapTemplateRow(row);
}

export async function createTripTemplate(
  tenantId: string,
  userId: string | null,
  input: CreateTripTemplateInput,
): Promise<TripTemplateDto> {
  const id = uuid();
  const row = await queryOne<any>(
    `INSERT INTO trip_templates (id, tenant_id, name, description, trip_type, payload, created_by)
     VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7)
     RETURNING *`,
    [
      id,
      tenantId,
      input.name.trim().slice(0, 200),
      input.description ? input.description.slice(0, 1000) : null,
      input.tripType ? input.tripType.slice(0, 50) : null,
      JSON.stringify(input.payload || {}),
      userId,
    ],
  );
  return mapTemplateRow(row || { id, name: input.name, description: input.description, trip_type: input.tripType, payload: input.payload });
}

export async function deleteTripTemplate(tenantId: string, id: string): Promise<{ id: string; deleted: boolean }> {
  if (BUILTIN_TEMPLATES.some((tpl) => tpl.id === id || tpl.code === id)) {
    throw new ConflictError('Built-in templates cannot be deleted');
  }
  let row: { id: string } | null = null;
  try {
    row = await queryOne<{ id: string }>(
      `UPDATE trip_templates SET is_active = false, updated_at = NOW()
        WHERE id = $1 AND tenant_id = $2 AND is_active = true RETURNING id`,
      [id, tenantId],
    );
  } catch (err: any) {
    if (err?.code === '22P02') throw new NotFoundError('Template not found');
    throw err;
  }
  if (!row) throw new NotFoundError('Template not found');
  return { id: row.id, deleted: true };
}

export async function saveTripAsTemplate(
  tenantId: string,
  userId: string | null,
  tripId: string,
  input: SaveTripAsTemplateInput,
): Promise<TripTemplateDto> {
  const trip = await queryOne<any>(
    `SELECT id, scheduled_date, vehicle_type, vehicle_count FROM trips
      WHERE id = $1 AND tenant_id = $2 AND deleted_at IS NULL`,
    [tripId, tenantId],
  );
  if (!trip) throw new NotFoundError('Trip not found');

  const legRows = await query<any>(
    `SELECT * FROM trip_legs WHERE trip_id = $1 AND tenant_id = $2 ORDER BY leg_no`,
    [tripId, tenantId],
  );
  const anchor = dateOnly(trip.scheduled_date);
  const legs = (legRows || [])
    .filter((leg: any) => leg.status !== 'cancelled')
    .map((leg: any) => {
      const legDate = dateOnly(leg.leg_date);
      let dayOffset = anchor && legDate ? diffDays(anchor, legDate) : 0;
      if (!Number.isFinite(dayOffset) || dayOffset < 0) dayOffset = 0;
      const reqs = normalizeVehicleRequirements(leg.vehicle_requirements);
      return {
        origin: leg.origin || '',
        destination: leg.destination || '',
        dayOffset,
        departureTime: clockOnly(leg.departure_time) || null,
        arrivalTime: clockOnly(leg.arrival_time) || null,
        routeType: leg.route_type || leg.leg_type || null,
        legType: leg.leg_type || null,
        luggage: leg.luggage ?? null,
        specialRequests: leg.special_requests ?? null,
        stops: normalizeStops(leg.stops),
        pickupPoint: leg.pickup_point ?? null,
        pickupMapLink: leg.pickup_map_link ?? null,
        flightTerminal: leg.flight_terminal ?? null,
        vehicleRequirements: reqs.length > 0 ? reqs : null,
        notes: leg.notes ?? null,
      };
    });

  const payload = {
    vehicleType: trip.vehicle_type || null,
    vehicleCount: trip.vehicle_count ?? null,
    legs,
  };
  return createTripTemplate(tenantId, userId, {
    name: input.name,
    description: input.description,
    tripType: legs.length > 1 ? 'round' : 'single',
    payload,
  });
}

interface GeneratedLeg {
  origin: string;
  destination: string;
  legDate: string;
  departureTime?: string;
  arrivalTime?: string;
  overnightFlag?: boolean;
  routeType?: string;
  flightTerminal?: string | null;
  luggage?: string | null;
  specialRequests?: string | null;
  stops?: Array<{ name: string; address?: string; notes?: string; time?: string }>;
  pickupPoint?: string | null;
  pickupMapLink?: string | null;
  paxPlanned?: number | null;
  vehicleType?: string | null;
  requiredVehicleCount?: number;
  vehicleRequirements?: Array<{ vehicleType: string; count: number }>;
  notes?: string | null;
  source: 'auto';
  autoKey: string;
  srcId?: string;
  autoSig?: string;
  hotel?: string;
  [key: string]: any;
}

export async function buildLegsFromTemplate(
  tenantId: string,
  template: TripTemplateDto,
  input: BuildTripTemplateInput,
): Promise<{ template: { id: string; name: string }; legs: any[]; keptManualCount: number }> {
  const templateKey = template.code || template.id;
  const startDate = input.startDate;
  const flights = parseJsonArray(input.flights);
  const hotels = parseJsonArray(input.hotels);
  const sortedHotels = [...hotels]
    .filter((h: any) => h && (h.city || h.hotel))
    .sort((a: any, b: any) => String(a.from || '').localeCompare(String(b.from || '')));
  const firstHotel = sortedHotels[0] || null;
  const lastHotel = sortedHotels[sortedHotels.length - 1] || null;
  const firstHotelName = firstHotel?.hotel || firstHotel?.city || '';
  const lastHotelName = lastHotel?.hotel || lastHotel?.city || '';
  const makkahCity = firstHotel?.city || (flights.find((f: any) => f?.flightType === 'arrival' && f?.to)?.to) || 'Makkah';
  const madinahCity = lastHotel?.city || 'Madinah';
  const defaultVehicleType = input.vehicleType || 'Bus';
  const defaultVehicleCount = input.vehicleCount && input.vehicleCount > 0 ? input.vehicleCount : 1;
  const defaultReqs = [{ vehicleType: defaultVehicleType, count: defaultVehicleCount }];

  const autoDrafts = flights.length > 0 || hotels.length > 0
    ? await recalcTripAutoLegs(tenantId, {
        vehicleType: input.vehicleType || null,
        flights,
        hotels,
        currentLegs: [],
      })
    : [];

  const generated: GeneratedLeg[] = [];
  const pushLeg = (
    raw: Partial<GeneratedLeg> & { origin: string; destination: string; legDate: string },
    index: number,
  ) => {
    const reqsInput = normalizeVehicleRequirements(raw.vehicleRequirements);
    const reqs = reqsInput.length > 0 ? reqsInput : defaultReqs;
    const leg: GeneratedLeg = {
      origin: raw.origin,
      destination: raw.destination,
      legDate: raw.legDate,
      departureTime: raw.departureTime ? clockOnly(raw.departureTime) : undefined,
      arrivalTime: raw.arrivalTime ? clockOnly(raw.arrivalTime) : undefined,
      overnightFlag: raw.overnightFlag ?? false,
      routeType: raw.routeType,
      flightTerminal: raw.flightTerminal ?? null,
      luggage: raw.luggage ?? null,
      specialRequests: raw.specialRequests ?? null,
      stops: normalizeStops(raw.stops),
      pickupPoint: raw.pickupPoint ?? null,
      pickupMapLink: raw.pickupMapLink ?? null,
      paxPlanned: raw.paxPlanned ?? input.noOfPax ?? null,
      vehicleType: reqs[0].vehicleType,
      requiredVehicleCount: reqs.reduce((sum, r) => sum + r.count, 0),
      vehicleRequirements: reqs,
      notes: raw.notes ?? null,
      source: 'auto',
      autoKey: `template|${templateKey}|${index}|${raw.legDate}`,
    };
    if (raw.srcId) leg.srcId = raw.srcId;
    if (raw.autoSig) leg.autoSig = raw.autoSig;
    if (raw.hotel) leg.hotel = raw.hotel;
    generated.push(leg);
  };

  const mapAuto = (leg: any, index: number) => {
    const routeType = leg.routeType || undefined;
    let origin = leg.origin || '';
    let destination = leg.destination || '';
    if (routeType === 'arrival') {
      if (!origin) origin = 'Jeddah Airport';
      if (!destination) destination = firstHotelName || makkahCity;
    }
    if (routeType === 'departure') {
      if (!origin) origin = lastHotelName || madinahCity;
      if (!destination) destination = 'Jeddah Airport';
    }
    return {
      origin,
      destination,
      legDate: dateOnly(leg.legDate),
      departureTime: leg.departureTime,
      arrivalTime: (leg as any).arrivalTime || undefined,
      overnightFlag: !!(leg as any).overnightFlag,
      routeType,
      flightTerminal: (leg as any).flightTerminal ?? null,
      paxPlanned: (leg as any).paxPlanned ?? null,
      notes: (leg as any).notes ?? null,
      srcId: leg.srcId,
      autoSig: leg.autoSig,
      hotel: leg.hotel,
      index,
    };
  };

  if (template.isBuiltIn && template.code === 'arrival_only') {
    const arrivals = autoDrafts.filter((l: any) => l.routeType === 'arrival');
    if (arrivals.length > 0) {
      arrivals.forEach((leg: any, i: number) => {
        const m = mapAuto(leg, generated.length + i);
        pushLeg(m, generated.length + i);
      });
    } else {
      pushLeg({
        origin: 'Jeddah Airport',
        destination: firstHotelName || makkahCity,
        legDate: startDate,
        departureTime: '09:00',
        arrivalTime: '12:00',
        routeType: 'arrival',
        hotel: firstHotel?.hotel,
      }, generated.length);
    }
  } else if (template.isBuiltIn && template.code === 'departure_only') {
    const departures = autoDrafts.filter((l: any) => l.routeType === 'departure');
    if (departures.length > 0) {
      departures.forEach((leg: any, i: number) => {
        const m = mapAuto(leg, generated.length + i);
        pushLeg(m, generated.length + i);
      });
    } else {
      pushLeg({
        origin: lastHotelName || madinahCity,
        destination: 'Jeddah Airport',
        legDate: startDate,
        departureTime: '09:00',
        arrivalTime: '12:00',
        routeType: 'departure',
        hotel: lastHotel?.hotel,
      }, generated.length);
    }
  } else if (template.isBuiltIn && template.code === 'full_programme') {
    const arrivalLegs = autoDrafts.filter((l: any) => l.routeType === 'arrival');
    const departureLegs = autoDrafts.filter((l: any) => l.routeType === 'departure');
    const ziyarahLegs = autoDrafts.filter((l: any) => l.routeType === 'ziyarah');
    const transferLegs = autoDrafts.filter((l: any) => l.routeType === 'transfer' || l.routeType === 'intercity');
    const middleAuto = autoDrafts.filter((l: any) => l.routeType !== 'arrival' && l.routeType !== 'departure');

    // Flight-derived arrival/departure legs (multiple arrivals/departures kept).
    arrivalLegs.forEach((leg: any) => pushLeg(mapAuto(leg, generated.length), generated.length));
    middleAuto.forEach((leg: any) => pushLeg(mapAuto(leg, generated.length), generated.length));

    const arrivalDate = arrivalLegs.length > 0
      ? (arrivalLegs.map((l: any) => dateOnly(l.legDate)).sort()[0] || startDate)
      : startDate;
    const lastHotelTo = lastHotel?.to ? dateOnly(lastHotel.to) : '';
    const derivedDepartureDate = departureLegs.length > 0
      ? (departureLegs.map((l: any) => dateOnly(l.legDate)).sort().slice(-1)[0] || '')
      : '';
    const departureDate = derivedDepartureDate
      || (lastHotelTo && lastHotelTo > arrivalDate ? lastHotelTo : addDays(arrivalDate, 4));

    // Missing pieces of the 5-leg blueprint.
    const hasMakkahZiyarah = ziyarahLegs.length >= 1;
    const hasMadinahZiyarah = ziyarahLegs.length >= 2
      || ziyarahLegs.some((l: any) => `${l.origin} ${l.destination}`.toLowerCase().includes(madinahCity.toLowerCase()));
    const hasIntercity = transferLegs.length >= 1 || middleAuto.some((l: any) => l.routeType === 'intercity' || l.routeType === 'transfer');

    if (!arrivalLegs.length) {
      pushLeg({
        origin: 'Jeddah Airport',
        destination: firstHotelName || makkahCity,
        legDate: startDate,
        departureTime: '09:00',
        arrivalTime: '12:00',
        routeType: 'arrival',
      }, generated.length);
    }

    // Middle legs placed between arrival and departure (or startDate +1/+2/+3).
    let d1: string;
    let d2: string;
    let d3: string;
    const windowDays = diffDays(arrivalDate, departureDate);
    if (arrivalLegs.length > 0 && departureLegs.length > 0 && windowDays >= 2) {
      d1 = addDays(arrivalDate, 1);
      d3 = addDays(departureDate, -1);
      if (d3 <= d1) d3 = addDays(d1, 1);
      const span = diffDays(d1, d3);
      d2 = span >= 2 ? addDays(d1, Math.ceil(span / 2)) : addDays(d1, 1);
      if (d2 >= d3) d3 = addDays(d2, 1);
    } else if (arrivalLegs.length > 0 && windowDays >= 4) {
      d1 = addDays(arrivalDate, 1);
      d3 = addDays(departureDate, -1);
      d2 = addDays(arrivalDate, Math.max(2, Math.floor(windowDays / 2)));
      if (d2 >= d3) d2 = addDays(d1, 1);
      if (d3 <= d2) d3 = addDays(d2, 1);
    } else {
      d1 = addDays(arrivalDate, 1);
      d2 = addDays(arrivalDate, 2);
      d3 = addDays(arrivalDate, 3);
    }
    if (firstHotel?.from) {
      const c = addDays(dateOnly(firstHotel.from), 1);
      if (c > arrivalDate && c < departureDate) d1 = c;
    }
    if (firstHotel?.to) {
      const c = dateOnly(firstHotel.to);
      if (c >= d1 && c <= departureDate) d2 = c;
    }
    if (lastHotel?.from) {
      const c = addDays(dateOnly(lastHotel.from), 1);
      if (c > d2) d3 = c;
      else if (c > d2 && c < departureDate) d3 = c;
    }
    if (d2 <= d1) d2 = addDays(d1, 1);
    if (d3 <= d2) d3 = addDays(d2, 1);

    const makkahLabel = firstHotelName || makkahCity;
    const madinahLabel = lastHotelName || madinahCity;
    if (!hasMakkahZiyarah) {
      pushLeg({
        origin: makkahCity,
        destination: `${makkahCity} ZIYARAH`,
        legDate: d1,
        departureTime: '08:00',
        arrivalTime: '13:00',
        routeType: 'ziyarah',
        hotel: firstHotel?.hotel || '',
      }, generated.length);
    }
    if (!hasIntercity) {
      pushLeg({
        origin: firstHotel?.hotel || makkahLabel,
        destination: lastHotel?.hotel || madinahLabel,
        legDate: d2,
        departureTime: '09:00',
        arrivalTime: '14:00',
        routeType: 'intercity',
        hotel: firstHotel?.hotel || '',
      }, generated.length);
    }
    if (!hasMadinahZiyarah) {
      pushLeg({
        origin: madinahCity,
        destination: `${madinahCity} ZIYARAH`,
        legDate: d3,
        departureTime: '08:00',
        arrivalTime: '13:00',
        routeType: 'ziyarah',
        hotel: lastHotel?.hotel || '',
      }, generated.length);
    }

    departureLegs.forEach((leg: any) => pushLeg(mapAuto(leg, generated.length), generated.length));
    if (!departureLegs.length) {
      const fallbackDepartureDate = departureDate <= d3 ? addDays(d3, 1) : departureDate;
      pushLeg({
        origin: lastHotelName || madinahCity,
        destination: 'Jeddah Airport',
        legDate: fallbackDepartureDate,
        departureTime: '09:00',
        arrivalTime: '12:00',
        routeType: 'departure',
      }, generated.length);
    }
  } else {
    // Custom template: repeat payload.legs with dates relative to startDate.
    const templateLegs = parseJsonArray(template.payload?.legs);
    const defaults = {
      vehicleType: input.vehicleType || 'Bus',
      vehicleCount: input.vehicleCount && input.vehicleCount > 0 ? input.vehicleCount : 1,
    };
    templateLegs.forEach((leg: any, index: number) => {
      const dayOffset = Math.max(0, Math.floor(Number(leg?.dayOffset ?? 0)) || 0);
      const legDate = addDays(startDate, dayOffset);
      const reqsInput = normalizeVehicleRequirements(leg?.vehicleRequirements);
      const reqs = reqsInput.length > 0
        ? reqsInput
        : [{ vehicleType: defaults.vehicleType, count: defaults.vehicleCount }];
      pushLeg({
        origin: String(leg?.origin ?? '').trim(),
        destination: String(leg?.destination ?? '').trim(),
        legDate,
        departureTime: leg?.departureTime ? clockOnly(leg.departureTime) : undefined,
        arrivalTime: leg?.arrivalTime ? clockOnly(leg.arrivalTime) : undefined,
        routeType: leg?.routeType || undefined,
        flightTerminal: leg?.flightTerminal ?? null,
        luggage: leg?.luggage ?? null,
        specialRequests: leg?.specialRequests ?? null,
        stops: leg?.stops,
        pickupPoint: leg?.pickupPoint ?? null,
        pickupMapLink: leg?.pickupMapLink ?? null,
        vehicleRequirements: reqs,
        notes: leg?.notes ?? null,
      }, index);
    });
  }

  const sortedGenerated = sortDrafts(generated);
  // Re-key generated legs deterministically after sorting.
  sortedGenerated.forEach((leg, index) => {
    leg.autoKey = `template|${templateKey}|${index}|${leg.legDate}`;
  });

  const currentLegs = Array.isArray(input.currentLegs) ? input.currentLegs : [];
  const keptManual = currentLegs.filter((leg: any) => leg && (leg.source === 'manual' || leg.editedManually === true || leg.edited_manually === true));
  const legs = sortDrafts([...keptManual, ...sortedGenerated]);

  return {
    template: { id: template.id, name: template.name },
    legs,
    keptManualCount: keptManual.length,
  };
}
