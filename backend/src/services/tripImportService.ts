// eslint-disable-next-line @typescript-eslint/no-var-requires
const XLSX = require('xlsx');
import { v4 as uuid } from 'uuid';
import { queryOne, pool } from '../db';
import { ValidationError } from '../utils/errors';
import { checkDuplicateTrip } from './tripSaveCheckService';
import { normalizeStops, normalizeVehicleRequirements, recalcTripAutoLegs } from './tripAutoLegService';

// ------------------------------------------------------------
// Template definition — mirrors bookingImportService pattern
// ------------------------------------------------------------
export const TRIP_TEMPLATE_HEADERS = [
  'trip_title',
  'trip_date',
  'start_time',
  'end_time',
  'origin',
  'destination',
  'vehicle_type',
  'vehicle_count',
  'group_no',
  'pax',
  'nationality',
  'agent',
] as const;

export type TripTemplateField = typeof TRIP_TEMPLATE_HEADERS[number];

/** D16: extra headers accepted for one-row programme imports (flights + hotels). */
export type TripImportField =
  | TripTemplateField
  | 'group_name'
  | 'nusuk_group_no'
  | 'supervisor_name'
  | 'supervisor_phone'
  | 'flights'
  | 'hotels'
  | 'notes'
  | 'scheduled_date'
  | 'agent_email';

// Human-readable header row for the Excel file (normalized on import anyway)
const DISPLAY_HEADERS = [
  'Trip Title',
  'Date (YYYY-MM-DD) *',
  'Start Time (HH:MM) *',
  'End Time (HH:MM)',
  'Origin *',
  'Destination *',
  'Vehicle Type',
  'Vehicle Count',
  'Group No',
  'Pax',
  'Nationality',
  'Agent',
];

export const EXAMPLE_ROW = [
  'Hajj Group 12 - Makkah Package',
  '2026-09-15',
  '08:30',
  '12:30',
  'Jeddah — Airport',
  'Makkah — Al Haram',
  'Bus',
  '2',
  'G-12',
  '45',
  'Indonesian',
  'Al-Noor Travels',
];

export const TRIP_VEHICLE_TYPES = ['Bus', 'Coaster', 'Hiace', 'Staria', 'GMC', 'Sedan'] as const;

// Column mapping: normalized header -> canonical field
const HEADER_ALIASES: Record<string, TripImportField> = {
  // trip_title / group name (programme imports)
  'trip_title': 'trip_title',
  'title': 'trip_title',
  'trip_name': 'trip_title',
  'tripname': 'trip_title',
  'group_name': 'group_name',
  'groupname': 'group_name',
  'group': 'group_name',
  'group_title': 'group_name',
  // trip_date / scheduled date (programme imports)
  'scheduled_date': 'scheduled_date',
  'start_date': 'scheduled_date',
  'scheduleddate': 'scheduled_date',
  'programme_date': 'scheduled_date',
  'program_date': 'scheduled_date',
  // trip_date (required)
  'trip_date': 'trip_date',
  'date': 'trip_date',
  'travel_date': 'trip_date',
  'departure_date': 'trip_date',
  'requested_date': 'trip_date',
  'date_yyyy_mm_dd': 'trip_date',
  'tripdate': 'trip_date',
  // start_time (required)
  'start_time': 'start_time',
  'start': 'start_time',
  'departure_time': 'start_time',
  'time': 'start_time',
  'from_time': 'start_time',
  'starttime': 'start_time',
  // end_time (optional)
  'end_time': 'end_time',
  'end': 'end_time',
  'arrival_time': 'end_time',
  'to_time': 'end_time',
  'endtime': 'end_time',
  // origin (required)
  'origin': 'origin',
  'from': 'origin',
  'pickup': 'origin',
  'pickup_location': 'origin',
  'departure': 'origin',
  'start_location': 'origin',
  // destination (required)
  'destination': 'destination',
  'to': 'destination',
  'dropoff': 'destination',
  'destination_location': 'destination',
  'arrival': 'destination',
  'end_location': 'destination',
  'dest': 'destination',
  // vehicle_type (optional)
  'vehicle_type': 'vehicle_type',
  'vehicle': 'vehicle_type',
  'bus_type': 'vehicle_type',
  'transport_type': 'vehicle_type',
  'vehicletype': 'vehicle_type',
  // vehicle_count (optional)
  'vehicle_count': 'vehicle_count',
  'count': 'vehicle_count',
  'no_of_vehicles': 'vehicle_count',
  'number_of_vehicles': 'vehicle_count',
  'buses': 'vehicle_count',
  'vehiclecount': 'vehicle_count',
  // group_no (optional)
  'group_no': 'group_no',
  'group_number': 'group_no',
  'groupno': 'group_no',
  'group_code': 'group_no',
  // D16 programme columns
  'nusuk': 'nusuk_group_no',
  'nusuk_no': 'nusuk_group_no',
  'nusuk_number': 'nusuk_group_no',
  'nusuk_group': 'nusuk_group_no',
  'nusuk_group_no': 'nusuk_group_no',
  'nusukgroupno': 'nusuk_group_no',
  'supervisor': 'supervisor_name',
  'supervisor_name': 'supervisor_name',
  'leader_name': 'supervisor_name',
  'group_leader': 'supervisor_name',
  'supervisor_phone': 'supervisor_phone',
  'leader_phone': 'supervisor_phone',
  'supervisor_mobile': 'supervisor_phone',
  'flights': 'flights',
  'flight': 'flights',
  'flight_details': 'flights',
  'hotels': 'hotels',
  'hotel': 'hotels',
  'hotel_details': 'hotels',
  'notes': 'notes',
  'note': 'notes',
  'remarks': 'notes',
  'agent_email': 'agent_email',
  'agentemail': 'agent_email',
  // pax (optional)
  'pax': 'pax',
  'passengers': 'pax',
  'number_of_passengers': 'pax',
  'no_of_pax': 'pax',
  'passenger_count': 'pax',
  // nationality (optional)
  'nationality': 'nationality',
  'nation': 'nationality',
  // agent (optional free text, matched to company customer when possible)
  'agent': 'agent',
  'agent_name': 'agent',
  'company': 'agent',
  'customer': 'agent',
  'customer_name': 'agent',
};

function normalizeHeader(raw: string): string {
  return String(raw || '')
    .trim()
    .toLowerCase()
    .replace(/[*]/g, '')
    .trim()
    .replace(/\s+/g, '_')
    .replace(/__+/g, '_');
}

function resolveHeader(raw: string): TripImportField | null {
  const norm = normalizeHeader(raw);
  if ((HEADER_ALIASES as any)[norm]) return (HEADER_ALIASES as any)[norm];
  // Display headers carry format hints in parentheses, e.g. "Date (YYYY-MM-DD) *".
  // Strip the parenthesized suffix so the shipped template resolves to its fields.
  const noParen = norm.replace(/\(.*?\)/g, '').replace(/_+/g, '_').replace(/^_|_$/g, '');
  if (noParen !== norm && (HEADER_ALIASES as any)[noParen]) return (HEADER_ALIASES as any)[noParen];
  const stripped = norm.replace(/_/g, '');
  for (const [key, val] of Object.entries(HEADER_ALIASES)) {
    if (key.replace(/_/g, '') === stripped) return val as any;
  }
  const strippedNoParen = noParen.replace(/_/g, '');
  for (const [key, val] of Object.entries(HEADER_ALIASES)) {
    if (key.replace(/_/g, '') === strippedNoParen) return val as any;
  }
  return null;
}

function parseHeaderIndexes(headerRow: any[]): Map<string, number> {
  const map = new Map<string, number>();
  for (let i = 0; i < headerRow.length; i++) {
    const cell = headerRow[i];
    if (cell == null || String(cell).trim() === '') continue;
    const resolved = resolveHeader(String(cell));
    if (resolved && !map.has(resolved)) {
      map.set(resolved, i);
    }
  }
  return map;
}

// Helpers to parse Excel dates/times (same as bookingImportService)
function parseExcelDateValue(value: any): string | null {
  if (value == null || String(value).trim() === '') return null;
  const raw = String(value).trim();
  if (/^\d+(\.\d+)?$/.test(raw) && Number(raw) > 30000 && Number(raw) < 60000) {
    const serial = Number(raw);
    const utcDays = Math.floor(serial - 25569);
    const utcValue = utcDays * 86400 * 1000;
    const d = new Date(utcValue);
    if (!isNaN(d.getTime())) return d.toISOString().slice(0, 10);
  }
  if (/^\d{4}-\d{2}-\d{2}/.test(raw)) return raw.slice(0, 10);
  if (/^\d{1,2}[\/-]\d{1,2}[\/-]\d{2,4}$/.test(raw)) {
    const parts = raw.split(/[\/-]/);
    let y: number, m: number, d: number;
    if (parts[2].length === 4) {
      const a = Number(parts[0]), b = Number(parts[1]);
      if (a > 12) { d = a; m = b; } else if (b > 12) { d = b; m = a; } else {
        d = a; m = b;
      }
      y = Number(parts[2]);
    } else {
      return null;
    }
    return `${String(y).padStart(4, '0')}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
  }
  return raw;
}

function isValidDateISO(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  // Append 'Z' so midnight is parsed as UTC — TZ-independent (bookings version
  // omits it and rejects valid dates on non-UTC hosts).
  const d = new Date(value + 'T00:00:00Z');
  if (isNaN(d.getTime())) return false;
  const [y, m, day] = value.split('-').map(Number);
  return d.getUTCFullYear() === y && d.getUTCMonth() + 1 === m && d.getUTCDate() === day;
}

function isValidTime(value: string): boolean {
  const trimmed = String(value).trim();
  if (/^([01]\d|2[0-3]):[0-5]\d(:[0-5]\d)?$/.test(trimmed)) return true;
  if (/^\d{1,2}:[0-5]\d(:[0-5]\d)?$/.test(trimmed)) {
    const [h] = trimmed.split(':').map(Number);
    return h >= 0 && h <= 23;
  }
  if (/^0?\.\d+$/.test(trimmed)) {
    const frac = Number(trimmed);
    return frac >= 0 && frac < 1;
  }
  return false;
}

function normalizeTime(value: any): string | null {
  if (value == null || String(value).trim() === '') return null;
  const raw = String(value).trim();
  if (/^0?\.\d+$/.test(raw)) {
    const frac = Number(raw);
    const totalMinutes = Math.round(frac * 24 * 60);
    const h = Math.floor(totalMinutes / 60);
    const m = totalMinutes % 60;
    return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
  }
  const match = raw.match(/^(\d{1,2}):(\d{2})(?::\d{2})?$/);
  if (match) {
    return `${String(Number(match[1])).padStart(2, '0')}:${match[2]}`;
  }
  return raw;
}

function normalizeVehicleType(value: string): string | null {
  const t = String(value || '').trim().toLowerCase();
  for (const vt of TRIP_VEHICLE_TYPES) {
    if (vt.toLowerCase() === t) return vt;
  }
  return null;
}

export interface ImportTripRowError {
  row: number; // 1-indexed Excel row number
  column: string; // canonical field name
  field: string;
  message: string;
  value: any;
}

export interface ImportTripDuplicate {
  row: number;
  reasons: string[];
  existingTripId: string | null;
  existingTripNumber: string | null;
}

export interface ImportTripsResult {
  success: boolean;
  totalRows: number;
  validRows: number;
  errors: ImportTripRowError[];
  created?: { row: number; tripNumber: string; tripId: string; title: string }[];
  createdCount?: number;
  /** D16: draft programme trips created (each row = one programme). */
  createdTrips?: { tripId: string; tripNumber: string; groupNo: string | null }[];
  /** D16: programme rows skipped because an existing trip looked like a duplicate. */
  duplicates?: ImportTripDuplicate[];
}

export interface ImportTripsOptions {
  allowDuplicates?: boolean;
}

// ─── D16: programme cell parsers ───
//
// Flights cell formats (multiple entries separated by newline, ";" or ","):
//   JSON:  [{"flightNo":"SV123","date":"2026-12-20","time":"14:30","from":"Jeddah","to":"Makkah","flightType":"arrival","terminal":"T1","pax":30}]
//   Pipe:  SV123|2026-12-20|14:30|Jeddah|Makkah|arrival|T1|30
//   Space: SV123 2026-12-20 14:30 Jeddah Makkah arrival T1 pax:30
//
// Hotels cell formats (multiple entries separated by newline, ";" or ","):
//   JSON:  [{"city":"Makkah","hotel":"Hilton","from":"2026-12-20","to":"2026-12-22"}]
//   Pipe:  Makkah|Hilton|2026-12-20|2026-12-22
//   Space: Makkah Hilton 2026-12-20..2026-12-22

function splitCellItems(raw: string): string[] {
  const trimmed = String(raw ?? '').trim();
  if (!trimmed) return [];
  const chunks = trimmed.split(/[\n;]+/).map((c) => c.trim()).filter(Boolean);
  const items: string[] = [];
  for (const chunk of chunks) {
    if (chunk.includes('|')) {
      // Pipe format: commas separate multiple flights/hotels, not fields.
      for (const part of chunk.split(',')) {
        const p = part.trim();
        if (p) items.push(p);
      }
    } else {
      for (const part of chunk.split(',')) {
        const p = part.trim();
        if (p) items.push(p);
      }
    }
  }
  return items;
}

function isArrivalDepartureToken(token: string): boolean {
  const t = String(token || '').trim().toLowerCase();
  return ['arrival', 'arrive', 'arr', 'departure', 'depart', 'dep'].includes(t);
}

function normalizeFlightType(token: string): string | undefined {
  const t = String(token || '').trim().toLowerCase();
  if (['arrival', 'arrive', 'arr'].includes(t)) return 'arrival';
  if (['departure', 'depart', 'dep'].includes(t)) return 'departure';
  return undefined;
}

function looksLikeTimeToken(token: string): boolean {
  return /^([01]?\d|2[0-3]):[0-5]\d(:[0-5]\d)?$/.test(String(token || '').trim());
}

function looksLikeDateToken(token: string): boolean {
  const t = String(token || '').trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(t)) return true;
  if (/^\d{1,2}[\/-]\d{1,2}[\/-]\d{2,4}$/.test(t)) return true;
  if (/^\d{5}(\.\d+)?$/.test(t) && Number(t) > 30000 && Number(t) < 60000) return true;
  return false;
}

function looksTerminalToken(token: string): boolean {
  return /^(t\d+|terminal\b.*)$/i.test(String(token || '').trim());
}

function parsePaxToken(token: string): number | undefined {
  const t = String(token || '').trim();
  const m = t.match(/^(?:pax|passengers?)[:=]?(\d+)$/i) || t.match(/^(\d+)(?:pax|passengers?)$/i) || t.match(/^(\d+)$/);
  if (!m) return undefined;
  const n = Number(m[1]);
  return Number.isFinite(n) && n >= 0 ? n : undefined;
}

function parsePaxValue(raw: any): number | undefined {
  if (raw === undefined || raw === null || raw === '') return undefined;
  const m = String(raw).match(/(\d+)/);
  if (!m) return undefined;
  const n = Number(m[1]);
  return Number.isFinite(n) && n >= 0 ? n : undefined;
}

function parseFlightObject(obj: any): { flight?: any; error?: string } {
  if (!obj || typeof obj !== 'object') return { error: 'Flight entry must be an object' };
  const flightNo = String(obj.flightNo ?? obj.flight_no ?? obj.flight_number ?? obj.number ?? '').trim();
  const dateRaw = String(obj.date ?? obj.flightDate ?? obj.flight_date ?? '').trim();
  const date = dateRaw ? parseExcelDateValue(dateRaw) : null;
  const timeRaw = String(obj.time ?? obj.departureTime ?? obj.departure_time ?? '').trim();
  const time = timeRaw ? normalizeTime(timeRaw) : '00:00';
  const typeRaw = String(obj.flightType ?? obj.flight_type ?? obj.type ?? '').trim();
  const flightType = typeRaw ? normalizeFlightType(typeRaw) : undefined;
  if (!flightNo) return { error: 'Flight number is missing' };
  if (!date || !isValidDateISO(date)) return { error: `Flight ${flightNo}: date must be YYYY-MM-DD` };
  if (time && !isValidTime(time)) return { error: `Flight ${flightNo}: time must be HH:MM` };
  const paxRaw = obj.pax ?? obj.paxCount ?? obj.pax_count ?? obj.passengers;
  return {
    flight: {
      flightNo,
      airline: String(obj.airline ?? '').trim(),
      from: String(obj.from ?? obj.origin ?? '').trim(),
      to: String(obj.to ?? obj.destination ?? '').trim(),
      date,
      time: time || '00:00',
      ...(flightType ? { flightType } : {}),
      ...(obj.terminal != null && String(obj.terminal).trim() ? { terminal: String(obj.terminal).trim() } : {}),
      ...(parsePaxValue(paxRaw) !== undefined ? { pax: parsePaxValue(paxRaw) } : {}),
    },
  };
}

function parseFlightCell(raw: any): { flights: any[]; errors: string[] } {
  const text = String(raw ?? '').trim();
  if (!text) return { flights: [], errors: [] };
  if (text.startsWith('[') || text.startsWith('{')) {
    try {
      const parsed = JSON.parse(text);
      const list = Array.isArray(parsed) ? parsed : [parsed];
      const flights: any[] = [];
      const errors: string[] = [];
      for (const item of list) {
        const res = parseFlightObject(item);
        if (res.error) errors.push(res.error);
        else if (res.flight) flights.push(res.flight);
      }
      return { flights, errors };
    } catch {
      return { flights: [], errors: ['Flights JSON is invalid'] };
    }
  }

  const flights: any[] = [];
  const errors: string[] = [];
  for (const item of splitCellItems(text)) {
    if (item.includes('|')) {
      const parts = item.split('|').map((p) => p.trim());
      let idx = 0;
      const flightNo = parts[idx++] || '';
      let airline = '';
      if (parts[idx] && !looksLikeDateToken(parts[idx]) && parts[idx + 1] && looksLikeDateToken(parts[idx + 1])) {
        airline = parts[idx++];
      }
      const dateRaw = parts[idx++] || '';
      let time = '00:00';
      if (parts[idx] && looksLikeTimeToken(parts[idx])) time = normalizeTime(parts[idx++]) || '00:00';
      const from = parts[idx++] || '';
      const to = parts[idx++] || '';
      let flightType: string | undefined;
      if (parts[idx] && isArrivalDepartureToken(parts[idx])) flightType = normalizeFlightType(parts[idx++]);
      let terminal: string | undefined;
      let pax: number | undefined;
      while (idx < parts.length) {
        const token = parts[idx++];
        if (!token) continue;
        const maybePax = parsePaxToken(token);
        if (maybePax !== undefined && pax === undefined) { pax = maybePax; continue; }
        if (terminal === undefined) { terminal = token; continue; }
      }
      const res = parseFlightObject({ flightNo, airline, from, to, date: dateRaw, time, flightType, terminal, pax });
      if (res.error) errors.push(res.error);
      else if (res.flight) flights.push(res.flight);
    } else {
      const tokens = item.split(/\s+/).map((t) => t.trim()).filter(Boolean);
      if (tokens.length === 0) continue;
      let flightNo = '';
      let dateRaw = '';
      let time = '';
      let flightType: string | undefined;
      let terminal: string | undefined;
      let pax: number | undefined;
      const rest: string[] = [];
      for (const token of tokens) {
        if (!flightNo && !looksLikeDateToken(token) && !looksLikeTimeToken(token) && !isArrivalDepartureToken(token) && !looksTerminalToken(token) && parsePaxToken(token) === undefined) {
          flightNo = token;
          continue;
        }
        if (!dateRaw && looksLikeDateToken(token)) { dateRaw = token; continue; }
        if (!time && looksLikeTimeToken(token)) { time = token; continue; }
        if (!flightType && isArrivalDepartureToken(token)) { flightType = normalizeFlightType(token); continue; }
        if (!terminal && looksTerminalToken(token)) { terminal = token; continue; }
        const maybePax = parsePaxToken(token);
        if (pax === undefined && maybePax !== undefined) { pax = maybePax; continue; }
        rest.push(token);
      }
      let airline = '';
      let from = '';
      let to = '';
      if (rest.length >= 3) {
        airline = rest[0];
        from = rest[1];
        to = rest[2];
      } else if (rest.length === 2) {
        from = rest[0];
        to = rest[1];
      } else if (rest.length === 1) {
        from = rest[0];
      }
      const res = parseFlightObject({ flightNo, airline, from, to, date: dateRaw, time: time || '00:00', flightType, terminal, pax });
      if (res.error) errors.push(res.error);
      else if (res.flight) flights.push(res.flight);
    }
  }
  return { flights, errors };
}

function parseHotelObject(obj: any): { hotel?: any; error?: string } {
  if (!obj || typeof obj !== 'object') return { error: 'Hotel entry must be an object' };
  const city = String(obj.city ?? obj.cityName ?? obj.city_name ?? '').trim();
  const hotel = String(obj.hotel ?? obj.hotelName ?? obj.hotel_name ?? obj.name ?? '').trim();
  const fromRaw = String(obj.from ?? obj.checkIn ?? obj.check_in ?? obj.startDate ?? obj.start_date ?? '').trim();
  const toRaw = String(obj.to ?? obj.checkOut ?? obj.check_out ?? obj.endDate ?? obj.end_date ?? '').trim();
  const from = fromRaw ? parseExcelDateValue(fromRaw) : null;
  const to = toRaw ? parseExcelDateValue(toRaw) : null;
  if (!hotel && !city) return { error: 'Hotel name/city is missing' };
  if (!from || !isValidDateISO(from)) return { error: `Hotel ${hotel || city}: check-in must be YYYY-MM-DD` };
  if (!to || !isValidDateISO(to)) return { error: `Hotel ${hotel || city}: check-out must be YYYY-MM-DD` };
  return { hotel: { city, hotel, from, to } };
}

function parseHotelCell(raw: any): { hotels: any[]; errors: string[] } {
  const text = String(raw ?? '').trim();
  if (!text) return { hotels: [], errors: [] };
  if (text.startsWith('[') || text.startsWith('{')) {
    try {
      const parsed = JSON.parse(text);
      const list = Array.isArray(parsed) ? parsed : [parsed];
      const hotels: any[] = [];
      const errors: string[] = [];
      for (const item of list) {
        const res = parseHotelObject(item);
        if (res.error) errors.push(res.error);
        else if (res.hotel) hotels.push(res.hotel);
      }
      return { hotels, errors };
    } catch {
      return { hotels: [], errors: ['Hotels JSON is invalid'] };
    }
  }

  const hotels: any[] = [];
  const errors: string[] = [];
  for (const item of splitCellItems(text)) {
    if (item.includes('|')) {
      const parts = item.split('|').map((p) => p.trim());
      const [city = '', hotel = '', fromRaw = '', toRaw = ''] = parts;
      const res = parseHotelObject({ city, hotel, from: fromRaw, to: toRaw });
      if (res.error) errors.push(res.error);
      else if (res.hotel) hotels.push(res.hotel);
      continue;
    }
    // Space format: "Makkah Hilton 2026-12-20..2026-12-22"
    const rangeMatch = item.match(/(\d{4}-\d{2}-\d{2})\s*(?:\.\.|to|→|-{2,})\s*(\d{4}-\d{2}-\d{2})/i);
    let fromRaw = '';
    let toRaw = '';
    let namePart = item;
    if (rangeMatch) {
      fromRaw = rangeMatch[1];
      toRaw = rangeMatch[2];
      namePart = item.slice(0, rangeMatch.index).trim();
    } else {
      const dateMatches = item.match(/\d{4}-\d{2}-\d{2}/g) || [];
      if (dateMatches.length >= 2) {
        fromRaw = dateMatches[0] || '';
        toRaw = dateMatches[1] || '';
        namePart = item.replace(/\d{4}-\d{2}-\d{2}/g, '').trim();
      }
    }
    const words = namePart.split(/\s+/).filter(Boolean);
    const city = words[0] || '';
    const hotel = words.slice(1).join(' ') || words[0] || '';
    const res = parseHotelObject({ city, hotel, from: fromRaw, to: toRaw });
    if (res.error) errors.push(res.error);
    else if (res.hotel) hotels.push(res.hotel);
  }
  return { hotels, errors };
}

// Generate template buffer
export function generateTemplateBuffer(): Buffer {
  const wb = XLSX.utils.book_new();
  const ws = XLSX.utils.aoa_to_sheet([DISPLAY_HEADERS, EXAMPLE_ROW]);
  (ws as any)['!cols'] = [
    { wch: 30 }, // trip title
    { wch: 20 }, // date
    { wch: 18 }, // start time
    { wch: 16 }, // end time
    { wch: 20 }, // origin
    { wch: 20 }, // destination
    { wch: 14 }, // vehicle type
    { wch: 14 }, // vehicle count
    { wch: 12 }, // group no
    { wch: 10 }, // pax
    { wch: 16 }, // nationality
    { wch: 20 }, // agent
  ];
  (ws as any)['!freeze'] = { xSplit: 0, ySplit: 1 };
  (ws as any)['!autofilter'] = { ref: XLSX.utils.encode_range({ s: { r: 0, c: 0 }, e: { r: 0, c: DISPLAY_HEADERS.length - 1 } }) };

  XLSX.utils.book_append_sheet(wb, ws, 'Trips');

  const instr = [
    ['SEUM — Trip Import Template'],
    [''],
    ['Instructions'],
    ['1. Do not rename the column headers in row 1.'],
    ['2. Required columns are marked with * — they must not be empty.'],
    ['3. Date format: YYYY-MM-DD (e.g., 2026-09-15). Start/End time format: HH:MM 24-hour (e.g., 08:30).'],
    ['4. Vehicle Type (optional): one of Bus, Coaster, Hiace, Staria, GMC, Sedan.'],
    ['5. Vehicle Count (optional): integer 1–100. Pax (optional): integer ≥ 0.'],
    ['6. Agent (optional): matched to an existing company customer by name or phone when possible, otherwise kept as free text.'],
    ['7. If there are errors, no trips will be created — fix the highlighted rows and re-upload.'],
    ['8. On success, each row is created as a single trip with one leg (Origin → Destination).'],
    [''],
    ['Columns'],
    ['Trip Title', 'Optional — e.g., Hajj Group 12 - Makkah Package'],
    ['Date (YYYY-MM-DD) *', 'Trip date'],
    ['Start Time (HH:MM) *', 'Departure time, 24-hour'],
    ['End Time (HH:MM)', 'Optional arrival time, 24-hour'],
    ['Origin *', 'Pickup / departure place'],
    ['Destination *', 'Arrival place'],
    ['Vehicle Type', 'Bus | Coaster | Hiace | Staria | GMC | Sedan'],
    ['Vehicle Count', 'Number of vehicles 1–100'],
    ['Group No', 'Optional group reference'],
    ['Pax', 'Number of passengers ≥ 0'],
    ['Nationality', 'Optional passenger nationality'],
    ['Agent', 'Optional — company customer match or free text'],
  ];
  const ws2 = XLSX.utils.aoa_to_sheet(instr);
  (ws2 as any)['!cols'] = [{ wch: 22 }, { wch: 80 }];
  XLSX.utils.book_append_sheet(wb, ws2, 'Instructions');

  const buf = XLSX.write(wb, { type: 'buffer', bookType: 'xlsx', compression: true });
  return buf as Buffer;
}

// Validate and import
export async function importTrips(
  tenantId: string,
  buffer: Buffer,
  userId: string | null,
  options: ImportTripsOptions = {},
): Promise<ImportTripsResult> {
  if (!buffer || buffer.length === 0) {
    throw new ValidationError([{ field: 'file', message: 'Empty file uploaded' }]);
  }

  let workbook: any;
  try {
    workbook = XLSX.read(buffer, { type: 'buffer', cellDates: false, raw: false } as any);
  } catch (e) {
    throw new ValidationError([{ field: 'file', message: 'Invalid Excel file — must be .xlsx' }]);
  }

  const sheetName = workbook.SheetNames[0];
  if (!sheetName) throw new ValidationError([{ field: 'file', message: 'Excel file contains no sheets' }]);
  const sheet = workbook.Sheets[sheetName];
  if (!sheet) throw new ValidationError([{ field: 'file', message: 'Excel sheet not found' }]);

  const rows: any[][] = XLSX.utils.sheet_to_json(sheet, { header: 1, defval: '', raw: false, blankrows: false }) as any[][];

  if (!rows || rows.length === 0) {
    return { success: false, totalRows: 0, validRows: 0, errors: [{ row: 1, column: 'file', field: 'file', message: 'File is empty', value: '' }] };
  }

  const headerRow = rows[0] as any[];
  const headerMap = parseHeaderIndexes(headerRow);

  const requiredHeaders: TripTemplateField[] = ['trip_date', 'start_time', 'origin', 'destination'];

  // D16: a workbook with Flights/Hotels (or programme-only columns) is imported
  // one row = one draft programme trip with all its legs.
  const legacyComplete = requiredHeaders.every((h) => headerMap.has(h));
  const programmeHeaders = ['group_name', 'nusuk_group_no', 'supervisor_name', 'supervisor_phone', 'scheduled_date'];
  const isProgrammeWorkbook = headerMap.has('flights')
    || headerMap.has('hotels')
    || (!legacyComplete && programmeHeaders.some((h) => headerMap.has(h)));
  if (isProgrammeWorkbook) {
    return importProgrammeWorkbook(tenantId, rows, headerMap, userId, options);
  }

  const headerErrors: ImportTripRowError[] = [];
  for (const req of requiredHeaders) {
    if (!headerMap.has(req)) {
      headerErrors.push({
        row: 1,
        column: req,
        field: req,
        message: `Missing required column: ${req} (header row 1)`,
        value: headerRow.join(' | '),
      });
    }
  }
  if (headerErrors.length > 0) {
    return { success: false, totalRows: 0, validRows: 0, errors: headerErrors };
  }

  const seenKeys = new Map<string, number>();
  const errors: ImportTripRowError[] = [];
  const validParsed: {
    rowNumber: number;
    tripTitle: string;
    tripDate: string;
    startTime: string;
    endTime: string | null;
    origin: string;
    destination: string;
    vehicleType: string | null;
    vehicleCount: number | null;
    groupNo: string;
    pax: number | null;
    nationality: string;
    agent: string;
    agentId: string | null;
  }[] = [];

  for (let i = 1; i < rows.length; i++) {
    const excelRow = i + 1;
    const raw = rows[i] as any[];
    if (!raw || raw.length === 0) continue;
    const allEmpty = raw.every((v: any) => String(v ?? '').trim() === '');
    if (allEmpty) continue;
    // Skip the shipped example row untouched (users often upload the template as-is)
    const isExample = EXAMPLE_ROW.every((v: any, c: number) => String(raw[c] ?? '').trim() === String(v).trim());
    if (isExample) continue;

    const get = (field: TripImportField): string => {
      const idx = headerMap.get(field);
      if (idx == null || idx >= raw.length) return '';
      const v = raw[idx];
      return String(v ?? '').trim();
    };

    const tripTitle = get('trip_title').slice(0, 255);
    const tripDateRaw = get('trip_date');
    const startTimeRaw = get('start_time');
    const endTimeRaw = get('end_time');
    const origin = get('origin');
    const destination = get('destination');
    const vehicleTypeRaw = get('vehicle_type');
    const vehicleCountRaw = get('vehicle_count');
    const groupNo = get('group_no').slice(0, 50);
    const paxRaw = get('pax');
    const nationality = get('nationality').slice(0, 100);
    const agentRaw = get('agent').slice(0, 255);

    const rowErrors: ImportTripRowError[] = [];
    const push = (field: string, column: string, msg: string, val: any) => {
      rowErrors.push({ row: excelRow, column, field, message: msg, value: val });
    };

    if (!tripDateRaw) push('trip_date', 'trip_date', 'Date is required (YYYY-MM-DD)', tripDateRaw);
    if (!startTimeRaw) push('start_time', 'start_time', 'Start time is required (HH:MM)', startTimeRaw);
    if (!origin) push('origin', 'origin', 'Origin is required', origin);
    if (!destination) push('destination', 'destination', 'Destination is required', destination);

    let tripDate: string | null = null;
    if (tripDateRaw) {
      const parsed = parseExcelDateValue(tripDateRaw);
      if (!parsed || !isValidDateISO(parsed)) {
        push('trip_date', 'trip_date', 'Date must be YYYY-MM-DD (e.g., 2026-09-15)', tripDateRaw);
      } else {
        tripDate = parsed;
      }
    }

    let startTime: string | null = null;
    if (startTimeRaw) {
      const normalized = normalizeTime(startTimeRaw);
      if (!normalized || !isValidTime(normalized)) {
        push('start_time', 'start_time', 'Start time must be HH:MM 24-hour (e.g., 08:30)', startTimeRaw);
      } else {
        startTime = normalized;
      }
    }

    let endTime: string | null = null;
    if (endTimeRaw) {
      const normalized = normalizeTime(endTimeRaw);
      if (!normalized || !isValidTime(normalized)) {
        push('end_time', 'end_time', 'End time must be HH:MM 24-hour (e.g., 12:30)', endTimeRaw);
      } else {
        endTime = normalized;
      }
    }

    let vehicleType: string | null = null;
    if (vehicleTypeRaw) {
      const normalized = normalizeVehicleType(vehicleTypeRaw);
      if (!normalized) {
        push('vehicle_type', 'vehicle_type', `Vehicle type must be one of: ${TRIP_VEHICLE_TYPES.join(', ')}`, vehicleTypeRaw);
      } else {
        vehicleType = normalized;
      }
    }

    let vehicleCount: number | null = null;
    if (vehicleCountRaw) {
      const num = Number(vehicleCountRaw);
      if (!Number.isFinite(num) || !Number.isInteger(num) || num < 1 || num > 100) {
        push('vehicle_count', 'vehicle_count', 'Vehicle count must be an integer between 1 and 100', vehicleCountRaw);
      } else {
        vehicleCount = num;
      }
    }

    let pax: number | null = null;
    if (paxRaw) {
      const num = Number(paxRaw);
      if (!Number.isFinite(num) || !Number.isInteger(num) || num < 0) {
        push('pax', 'pax', 'Pax must be an integer ≥ 0', paxRaw);
      } else {
        pax = num;
      }
    }

    // Agent: match company customer by name/phone, otherwise keep as free text
    let agentId: string | null = null;
    let agent = agentRaw;
    if (agentRaw) {
      try {
        const found = await queryOne<{ id: string; name: string; company_name: string | null }>(
          `SELECT id, name, company_name FROM customers
           WHERE tenant_id = $1 AND deleted_at IS NULL
           AND (
             lower(name) = lower($2)
             OR (company_name IS NOT NULL AND lower(company_name) = lower($2))
             OR phone = $2
           )
           LIMIT 1`,
          [tenantId, agentRaw]
        );
        if (found) {
          agentId = found.id;
          agent = found.company_name || found.name;
        }
      } catch (e) {
        // DB lookup failure must not fail validation — keep free text
      }
    }

    // Duplicate within file (title+date+time+origin+destination)
    if (tripDate && startTime && origin && destination) {
      const dupKey = `${tripTitle.toLowerCase().trim()}|${tripDate}|${startTime}|${origin.toLowerCase().trim()}|${destination.toLowerCase().trim()}`;
      if (seenKeys.has(dupKey)) {
        const firstRow = seenKeys.get(dupKey)!;
        push('trip_title', 'trip_title', `Duplicate record — same title/date/time/origin/destination as row ${firstRow}`, `${tripTitle || '(no title)'} / ${tripDate} ${startTime}`);
      } else {
        seenKeys.set(dupKey, excelRow);
      }
    }

    if (rowErrors.length > 0) {
      errors.push(...rowErrors);
    } else {
      validParsed.push({
        rowNumber: excelRow,
        tripTitle,
        tripDate: tripDate!,
        startTime: startTime!,
        endTime,
        origin,
        destination,
        vehicleType,
        vehicleCount,
        groupNo,
        pax,
        nationality,
        agent,
        agentId,
      });
    }
  }

  const isExampleRow = (r: any[]) => EXAMPLE_ROW.every((v: any, c: number) => String(r[c] ?? '').trim() === String(v).trim());
  const dataRowCount = rows.slice(1).filter((r) => !(r.every((v: any) => String(v ?? '').trim() === '')) && !isExampleRow(r)).length;

  if (errors.length > 0) {
    return {
      success: false,
      totalRows: dataRowCount,
      validRows: validParsed.length,
      errors,
    };
  }

  if (validParsed.length === 0) {
    return {
      success: false,
      totalRows: dataRowCount,
      validRows: 0,
      errors: [{ row: 1, column: 'file', field: 'file', message: 'No valid data rows found', value: '' }],
    };
  }

  // Fail-safe passed: create each as a single trip (1 leg) inside one transaction.
  // Direct inserts (no readiness/invoice side effects — createTrip would spam invoices).
  const created: { row: number; tripNumber: string; tripId: string; title: string }[] = [];

  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    // FIX 15: serialize trip number allocation per tenant/year across
    // concurrent imports so two imports cannot mint the same trip_number.
    const lockYear = new Date().getFullYear();
    await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`trip-number:${tenantId}:${lockYear}`]);
    for (const rec of validParsed) {
      const year = lockYear;
      const lastRes = await client.query(
        `SELECT trip_number FROM trips WHERE tenant_id = $1 AND trip_number LIKE $2 ORDER BY trip_number DESC LIMIT 1`,
        [tenantId, `TR-${year}-%`]
      );
      let seq = 1;
      if (lastRes.rows[0]?.trip_number) {
        const parts = String(lastRes.rows[0].trip_number).split('-');
        const n = parseInt(parts[parts.length - 1], 10);
        if (Number.isFinite(n)) seq = n + 1;
      }
      const tripNumber = `TR-${year}-${String(seq).padStart(4, '0')}`;
      const tripId = uuid();

      await client.query(
        `INSERT INTO trips (id, tenant_id, trip_type, trip_number, scheduled_date,
          scheduled_start_time, scheduled_end_time, created_by,
          trip_title, vehicle_type, vehicle_count, nationality, agent, agent_id, group_no, no_of_pax)
         VALUES ($1, $2, 'single', $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15)`,
        [
          tripId,
          tenantId,
          tripNumber,
          rec.tripDate,
          rec.startTime,
          rec.endTime,
          userId,
          rec.tripTitle || null,
          rec.vehicleType,
          rec.vehicleCount,
          rec.nationality || null,
          rec.agent || null,
          rec.agentId,
          rec.groupNo || null,
          rec.pax,
        ]
      );

      await client.query(
        `INSERT INTO trip_legs (id, tenant_id, trip_id, leg_no, leg_code, origin, destination,
          leg_date, departure_time, arrival_time)
         VALUES ($1, $2, $3, 1, $4, $5, $6, $7, $8, $9)`,
        [uuid(), tenantId, tripId, `${tripNumber}-S1`, rec.origin, rec.destination, rec.tripDate, rec.startTime, rec.endTime]
      );

      created.push({ row: rec.rowNumber, tripNumber, tripId, title: rec.tripTitle });
    }
    await client.query('COMMIT');
  } catch (err: any) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }

  return {
    success: true,
    totalRows: dataRowCount,
    validRows: validParsed.length,
    errors: [],
    created,
    createdCount: created.length,
    duplicates: [],
  };
}

// ─── D16: programme import (one row = one draft trip with all legs) ───

async function importProgrammeWorkbook(
  tenantId: string,
  rows: any[][],
  headerMap: Map<string, number>,
  userId: string | null,
  options: ImportTripsOptions,
): Promise<ImportTripsResult> {
  const errors: ImportTripRowError[] = [];
  const seenKeys = new Map<string, number>();

  interface ProgrammeRecord {
    rowNumber: number;
    groupName: string;
    groupNo: string;
    nusukGroupNo: string;
    supervisorName: string;
    supervisorPhone: string;
    agent: string;
    agentId: string | null;
    flights: any[];
    hotels: any[];
    pax: number | null;
    vehicleType: string | null;
    vehicleCount: number | null;
    scheduledDate: string;
    startTime: string;
    endTime: string;
    origin: string;
    destination: string;
    notes: string;
  }

  const validParsed: ProgrammeRecord[] = [];
  const isExampleRow = (raw: any[]) =>
    raw.length >= EXAMPLE_ROW.length
    && EXAMPLE_ROW.every((v: any, c: number) => String(raw[c] ?? '').trim() === String(v).trim());

  for (let i = 1; i < rows.length; i++) {
    const excelRow = i + 1;
    const raw = rows[i] as any[];
    if (!raw || raw.length === 0) continue;
    if (raw.every((v: any) => String(v ?? '').trim() === '')) continue;
    if (isExampleRow(raw)) continue;

    const get = (field: TripImportField): string => {
      const idx = headerMap.get(field);
      if (idx == null || idx >= raw.length) return '';
      return String(raw[idx] ?? '').trim();
    };
    const rowErrors: ImportTripRowError[] = [];
    const push = (field: string, column: string, msg: string, val: any) => {
      rowErrors.push({ row: excelRow, column, field, message: msg, value: val });
    };

    const groupName = (get('group_name') || get('trip_title')).slice(0, 255);
    const groupNo = get('group_no').slice(0, 50);
    const nusukGroupNo = get('nusuk_group_no').slice(0, 80);
    const supervisorName = get('supervisor_name').slice(0, 255);
    const supervisorPhone = get('supervisor_phone').slice(0, 50);
    const notes = get('notes').slice(0, 1000);
    const agentRaw = (get('agent') || get('agent_email')).slice(0, 255);
    const agentEmail = get('agent_email').slice(0, 255);
    const origin = get('origin').slice(0, 255);
    const destination = get('destination').slice(0, 255);

    let scheduledDateRaw = get('scheduled_date') || get('trip_date');
    const startTimeRaw = get('start_time');
    const endTimeRaw = get('end_time');

    // Flights cell
    const flightsRaw = get('flights');
    const flightParsed = parseFlightCell(flightsRaw);
    for (const msg of flightParsed.errors) push('flights', 'flights', msg, flightsRaw);
    const flights = flightParsed.flights;

    // Hotels cell
    const hotelsRaw = get('hotels');
    const hotelParsed = parseHotelCell(hotelsRaw);
    for (const msg of hotelParsed.errors) push('hotels', 'hotels', msg, hotelsRaw);
    const hotels = hotelParsed.hotels;

    // Date: fall back to the earliest flight / hotel date when the cell is blank.
    if (!scheduledDateRaw) {
      const dates = [
        ...flights.map((f: any) => f.date),
        ...hotels.map((h: any) => h.from),
      ].filter((d: any) => d && isValidDateISO(String(d)));
      if (dates.length > 0) scheduledDateRaw = String([...dates].sort()[0]);
    }
    let scheduledDate: string | null = null;
    if (!scheduledDateRaw) {
      push('scheduled_date', 'scheduled_date', 'Date is required (YYYY-MM-DD)', scheduledDateRaw);
    } else {
      const parsed = parseExcelDateValue(scheduledDateRaw);
      if (!parsed || !isValidDateISO(parsed)) {
        push('scheduled_date', 'scheduled_date', 'Date must be YYYY-MM-DD (e.g., 2026-12-20)', scheduledDateRaw);
      } else {
        scheduledDate = parsed;
      }
    }

    let startTime = '';
    if (startTimeRaw) {
      const normalized = normalizeTime(startTimeRaw);
      if (!normalized || !isValidTime(normalized)) push('start_time', 'start_time', 'Start time must be HH:MM 24-hour (e.g., 08:30)', startTimeRaw);
      else startTime = normalized;
    }
    let endTime = '';
    if (endTimeRaw) {
      const normalized = normalizeTime(endTimeRaw);
      if (!normalized || !isValidTime(normalized)) push('end_time', 'end_time', 'End time must be HH:MM 24-hour (e.g., 12:30)', endTimeRaw);
      else endTime = normalized;
    }

    let vehicleType: string | null = null;
    const vehicleTypeRaw = get('vehicle_type');
    if (vehicleTypeRaw) {
      const normalized = normalizeVehicleType(vehicleTypeRaw);
      if (!normalized) push('vehicle_type', 'vehicle_type', `Vehicle type must be one of: ${TRIP_VEHICLE_TYPES.join(', ')}`, vehicleTypeRaw);
      else vehicleType = normalized;
    }
    let vehicleCount: number | null = null;
    const vehicleCountRaw = get('vehicle_count');
    if (vehicleCountRaw) {
      const num = Number(vehicleCountRaw);
      if (!Number.isFinite(num) || !Number.isInteger(num) || num < 1 || num > 100) {
        push('vehicle_count', 'vehicle_count', 'Vehicle count must be an integer between 1 and 100', vehicleCountRaw);
      } else {
        vehicleCount = num;
      }
    }
    let pax: number | null = null;
    const paxRaw = get('pax');
    if (paxRaw) {
      const num = Number(paxRaw);
      if (!Number.isFinite(num) || !Number.isInteger(num) || num < 0) push('pax', 'pax', 'Pax must be an integer ≥ 0', paxRaw);
      else pax = num;
    }

    if (flights.length === 0 && hotels.length === 0 && !(origin && destination)) {
      push('flights', 'flights', 'Provide flights, hotels or a route (origin/destination)', flightsRaw);
    }

    // Resolve agent (company customer) by name / email / phone.
    let agentId: string | null = null;
    let agent = agentRaw;
    const lookupAgent = agentRaw || agentEmail;
    if (lookupAgent) {
      try {
        const found = await queryOne<{ id: string; name: string; company_name: string | null }>(
          `SELECT id, name, company_name FROM customers
           WHERE tenant_id = $1 AND deleted_at IS NULL
           AND (
             lower(name) = lower($2)
             OR (company_name IS NOT NULL AND lower(company_name) = lower($2))
             OR phone = $2
             OR (email IS NOT NULL AND lower(email) = lower($2))
           )
           LIMIT 1`,
          [tenantId, lookupAgent],
        );
        if (found) {
          agentId = found.id;
          agent = found.company_name || found.name;
        }
      } catch {
        // Keep free text on lookup failure.
      }
    }

    // Duplicate row within the file.
    const dupKey = [groupNo, nusukGroupNo, groupName, scheduledDate || '', flightsRaw, hotelsRaw]
      .map((v) => String(v || '').toLowerCase().trim())
      .join('|');
    if (dupKey.replace(/\|/g, '').length > 0) {
      if (seenKeys.has(dupKey)) {
        push('group_no', 'group_no', `Duplicate record — same group/flights/hotels as row ${seenKeys.get(dupKey)}`, groupNo || groupName);
      } else {
        seenKeys.set(dupKey, excelRow);
      }
    }

    if (rowErrors.length > 0) {
      errors.push(...rowErrors);
    } else {
      validParsed.push({
        rowNumber: excelRow,
        groupName,
        groupNo,
        nusukGroupNo,
        supervisorName,
        supervisorPhone,
        agent,
        agentId,
        flights,
        hotels,
        pax,
        vehicleType,
        vehicleCount,
        scheduledDate: scheduledDate!,
        startTime,
        endTime,
        origin,
        destination,
        notes,
      });
    }
  }

  const dataRowCount = rows.slice(1).filter((r) => !(r.every((v: any) => String(v ?? '').trim() === '')) && !isExampleRow(r)).length;

  if (errors.length > 0) {
    return { success: false, totalRows: dataRowCount, validRows: validParsed.length, errors };
  }
  if (validParsed.length === 0) {
    return {
      success: false,
      totalRows: dataRowCount,
      validRows: 0,
      errors: [{ row: 1, column: 'file', field: 'file', message: 'No valid data rows found', value: '' }],
    };
  }

  // Resolve derived legs + duplicates before writing anything.
  const duplicates: ImportTripDuplicate[] = [];
  const toCreate: Array<{ rec: ProgrammeRecord; legs: any[] }> = [];

  for (const rec of validParsed) {
    let legs: any[] = [];
    if (rec.flights.length > 0 || rec.hotels.length > 0) {
      try {
        legs = await recalcTripAutoLegs(tenantId, {
          vehicleType: rec.vehicleType,
          flights: rec.flights,
          hotels: rec.hotels,
          currentLegs: [],
        });
      } catch {
        legs = [];
      }
      // Fallback: if flights/hotels produced no flyable leg, keep a single route leg.
      if (legs.length === 0 && rec.origin && rec.destination) {
        legs = [{
          origin: rec.origin,
          destination: rec.destination,
          legDate: rec.scheduledDate,
          departureTime: rec.startTime || '08:00',
          arrivalTime: rec.endTime || null,
          source: 'manual',
        }];
      }
      if (legs.length === 0) {
        errors.push({
          row: rec.rowNumber,
          column: 'flights',
          field: 'flights',
          message: 'Could not build programme legs from flights/hotels',
          value: '',
        });
        continue;
      }
    } else {
      legs = [{
        origin: rec.origin,
        destination: rec.destination,
        legDate: rec.scheduledDate,
        departureTime: rec.startTime || '08:00',
        arrivalTime: rec.endTime || null,
        source: 'manual',
      }];
    }

    const arrivalFlight = rec.flights.find((f: any) => f.flightType === 'arrival' && f.flightNo && f.date)
      || rec.flights.find((f: any) => f.flightNo && f.date);
    // FIX 15: duplicate check also runs when the agent cell didn't resolve to
    // a customer (matches open trips across all agents). Errors propagate so a
    // broken duplicate check never silently allows duplicates.
    const check = await checkDuplicateTrip(tenantId, {
      agentId: rec.agentId,
      groupNo: rec.groupNo || undefined,
      nusukGroupNo: rec.nusukGroupNo || undefined,
      arrivalFlight: arrivalFlight?.flightNo,
      arrivalDate: arrivalFlight?.date,
    });
    if (check.duplicates.length > 0 && !options.allowDuplicates) {
      duplicates.push({
        row: rec.rowNumber,
        reasons: check.duplicates[0].reasons,
        existingTripId: check.duplicates[0].tripId,
        existingTripNumber: check.duplicates[0].tripNumber,
      });
      continue;
    }

    toCreate.push({ rec, legs });
  }

  if (errors.length > 0) {
    return { success: false, totalRows: dataRowCount, validRows: validParsed.length, errors };
  }

  const created: { row: number; tripNumber: string; tripId: string; title: string }[] = [];
  const createdTrips: { tripId: string; tripNumber: string; groupNo: string | null }[] = [];

  if (toCreate.length > 0) {
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      // FIX 15: serialize trip number allocation per tenant/year across
      // concurrent imports so two imports cannot mint the same trip_number.
      const lockYear = new Date().getFullYear();
      await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`trip-number:${tenantId}:${lockYear}`]);
      for (const { rec, legs } of toCreate) {
        const year = lockYear;
        const lastRes = await client.query(
          `SELECT trip_number FROM trips WHERE tenant_id = $1 AND trip_number LIKE $2 ORDER BY trip_number DESC LIMIT 1`,
          [tenantId, `TR-${year}-%`],
        );
        let seq = 1;
        if (lastRes.rows[0]?.trip_number) {
          const parts = String(lastRes.rows[0].trip_number).split('-');
          const n = parseInt(parts[parts.length - 1], 10);
          if (Number.isFinite(n)) seq = n + 1;
        }
        const tripNumber = `TR-${year}-${String(seq).padStart(4, '0')}`;
        const tripId = uuid();
        const sortedLegs = [...legs].sort((a: any, b: any) =>
          `${a.legDate} ${a.departureTime || ''}`.localeCompare(`${b.legDate} ${b.departureTime || ''}`),
        );
        const firstLeg = sortedLegs[0];
        const lastLeg = sortedLegs[sortedLegs.length - 1];
        const nusukInfo = rec.nusukGroupNo ? JSON.stringify({ groupNo: rec.nusukGroupNo }) : null;

        await client.query(
          `INSERT INTO trips (id, tenant_id, trip_type, trip_number, scheduled_date, scheduled_start_time,
            scheduled_end_time, created_by, trip_title, vehicle_type, vehicle_count, agent, agent_id,
            group_no, group_leader, group_leader_no, no_of_pax, nusuk_info, flights, hotels, notes, program_status)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19, $20, $21, 'draft')`,
          [
            tripId,
            tenantId,
            sortedLegs.length > 1 ? 'round' : 'single',
            tripNumber,
            rec.scheduledDate,
            rec.startTime || firstLeg?.departureTime || '08:00',
            rec.endTime || lastLeg?.arrivalTime || null,
            userId,
            rec.groupName || rec.groupNo || null,
            rec.vehicleType,
            rec.vehicleCount,
            rec.agent || null,
            rec.agentId,
            rec.groupNo || null,
            rec.supervisorName || null,
            rec.supervisorPhone || null,
            rec.pax,
            nusukInfo,
            JSON.stringify(rec.flights),
            JSON.stringify(rec.hotels),
            rec.notes || null,
          ],
        );

        for (let i = 0; i < sortedLegs.length; i++) {
          const leg: any = sortedLegs[i];
          const reqs = normalizeVehicleRequirements(leg.vehicleRequirements);
          await client.query(
            `INSERT INTO trip_legs (id, tenant_id, trip_id, leg_no, leg_code, origin, destination,
              leg_date, departure_time, arrival_time, overnight_flag, route_type, notes,
              status, required_vehicle_count, vehicle_type, source, src_id, auto_key, auto_sig, pax_planned,
              pickup_at, landing_time, luggage, special_requests, stops, pickup_point, pickup_map_link,
              flight_terminal, vehicle_requirements, edited_manually)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13,
                     $14, $15, $16, $17, $18, $19, $20, $21, $22, $23, $24, $25, $26, $27, $28, $29, $30, $31)`,
            [
              uuid(), tenantId, tripId, i + 1, `${tripNumber}-S${i + 1}`, leg.origin, leg.destination,
              leg.legDate, leg.departureTime || null, leg.arrivalTime || null,
              Boolean(leg.overnightFlag ?? leg.overnight), leg.routeType || null, leg.notes || null,
              'scheduled',
              reqs.length > 0 ? reqs.reduce((s, r) => s + r.count, 0) : (leg.requiredVehicleCount ?? rec.vehicleCount ?? null),
              reqs.length > 0 ? reqs[0].vehicleType : (leg.vehicleType ?? rec.vehicleType ?? null),
              leg.source || 'auto', leg.srcId || null, leg.autoKey || null, leg.autoSig || null,
              leg.paxPlanned ?? rec.pax ?? null,
              leg.pickupAt || null, leg.landingTime || null,
              leg.luggage ?? null, leg.specialRequests ?? null,
              JSON.stringify(normalizeStops(leg.stops)),
              leg.pickupPoint ?? null, leg.pickupMapLink ?? null, leg.flightTerminal ?? null,
              reqs.length > 0 ? JSON.stringify(reqs) : null,
              Boolean(leg.editedManually),
            ],
          );
        }

        created.push({
          row: rec.rowNumber,
          tripNumber,
          tripId,
          title: rec.groupName || rec.groupNo || '',
        });
        createdTrips.push({ tripId, tripNumber, groupNo: rec.groupNo || null });
      }
      await client.query('COMMIT');
    } catch (err: any) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }
  }

  return {
    success: true,
    totalRows: dataRowCount,
    validRows: validParsed.length,
    errors: [],
    created,
    createdCount: created.length,
    createdTrips,
    duplicates,
  };
}
