/** Minutes since midnight for an HH:mm[:ss] time. */
export function timeToMinutes(value: string | null | undefined): number | null {
  if (!value) return null;
  const [h, m] = String(value).split(':').map((n) => parseInt(n, 10));
  if (!Number.isFinite(h)) return null;
  return h * 60 + (Number.isFinite(m) ? m : 0);
}

/** Start/end minutes, treating an end at or before the start as the next day. */
function interval(
  start: string | null | undefined,
  end: string | null | undefined
): { start: number | null; end: number | null } {
  const s = timeToMinutes(start);
  let e = timeToMinutes(end);
  if (s !== null && e !== null && e <= s) e += 24 * 60;
  return { start: s, end: e ?? (s !== null ? s + 120 : null) };
}

/**
 * Conservative overlap: a leg without a departure time blocks the whole day.
 * A leg without an end time is treated as 2 hours long.
 */
export function intervalsOverlap(
  aStart: string | null | undefined,
  aEnd: string | null | undefined,
  bStart: string | null | undefined,
  bEnd: string | null | undefined
): boolean {
  const a = interval(aStart, aEnd);
  const b = interval(bStart, bEnd);
  if (a.start === null || b.start === null) return true;
  const aEndM = a.end ?? a.start + 120;
  const bEndM = b.end ?? b.start + 120;
  return a.start < bEndM && b.start < aEndM;
}

function dayNumber(date: string | null | undefined): number | null {
  if (!date) return null;
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(date));
  if (!m) return null;
  const ms = Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  return Number.isFinite(ms) ? Math.floor(ms / 86_400_000) : null;
}

/**
 * Date-aware overlap for two scheduled legs. A leg without a departure time
 * blocks its whole day; a leg without an arrival time is treated as 2 hours
 * long, and an arrival at/before the departure rolls into the next day.
 */
export function scheduleIntervalsOverlap(
  aDate: string | null | undefined,
  aStart: string | null | undefined,
  aEnd: string | null | undefined,
  bDate: string | null | undefined,
  bStart: string | null | undefined,
  bEnd: string | null | undefined
): boolean {
  const range = (date: string | null | undefined, start: string | null | undefined, end: string | null | undefined) => {
    const day = dayNumber(date);
    if (day === null) return null;
    const s = timeToMinutes(start);
    if (s === null) return { start: day * 1440, end: (day + 1) * 1440 };
    let e = timeToMinutes(end);
    if (e === null) e = s + 120;
    else if (e <= s) e += 1440;
    return { start: day * 1440 + s, end: day * 1440 + e };
  };
  const a = range(aDate, aStart, aEnd);
  const b = range(bDate, bStart, bEnd);
  if (!a || !b) return false;
  return a.start < b.end && b.start < a.end;
}

/** True when an ISO timestamp falls outside the allowed start window. */
export function isBeforeWindow(
  pickupAt: string | Date | null | undefined,
  windowMinutes: number,
  now: number = Date.now()
): boolean {
  if (!pickupAt) return false;
  const pickup = pickupAt instanceof Date ? pickupAt : new Date(pickupAt);
  if (Number.isNaN(pickup.getTime())) return false;
  return now < pickup.getTime() - windowMinutes * 60_000;
}

/** Date/time shapes accepted for flight updates: date-only, or date + HH:mm[:ss[.sss]] with optional offset. */
export const FLIGHT_DATETIME_REGEX =
  /^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2})(?::(\d{2})(?:\.(\d{1,6}))?)?(Z|[+-]\d{2}:?\d{2})?)?$/;

/** Validate a flight date/time string including real calendar dates and clock bounds. */
export function isValidFlightDateTime(value: string | null | undefined): boolean {
  if (!value || typeof value !== 'string') return false;
  const m = value.trim().match(FLIGHT_DATETIME_REGEX);
  if (!m) return false;
  const [, y, mo, d, h = '0', mi = '0', s = '0', , tz] = m;
  const date = new Date(Date.UTC(Number(y), Number(mo) - 1, Number(d)));
  if (
    date.getUTCFullYear() !== Number(y) ||
    date.getUTCMonth() !== Number(mo) - 1 ||
    date.getUTCDate() !== Number(d)
  ) return false;
  if (Number(h) > 23 || Number(mi) > 59 || Number(s) > 59) return false;
  if (tz && tz !== 'Z') {
    const digits = tz.slice(1).replace(':', '');
    if (Number(digits.slice(0, 2)) > 14 || Number(digits.slice(2, 4)) > 59) return false;
  }
  return true;
}

const zoneFormatterCache = new Map<string, Intl.DateTimeFormat>();

function zoneFormatter(timeZone: string): Intl.DateTimeFormat {
  let formatter = zoneFormatterCache.get(timeZone);
  if (!formatter) {
    formatter = new Intl.DateTimeFormat('en-US', {
      timeZone,
      hourCycle: 'h23',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    });
    zoneFormatterCache.set(timeZone, formatter);
  }
  return formatter;
}

function safeTimeZone(timeZone: string | null | undefined): string {
  const tz = (timeZone || '').trim() || 'Asia/Riyadh';
  try {
    zoneFormatter(tz);
    return tz;
  } catch {
    return 'Asia/Riyadh';
  }
}

interface WallClockParts {
  year: number; month: number; day: number; hour: number; minute: number; second: number; ms: number;
}

function zonedParts(instant: Date, timeZone: string) {
  const values: Record<string, number> = {};
  for (const part of zoneFormatter(timeZone).formatToParts(instant)) {
    if (part.type !== 'literal') values[part.type] = Number(part.value);
  }
  return values;
}

/** Offset of a timezone's wall clock from UTC at a given instant (Riyadh = +180 min). */
function zoneOffsetMs(instantMs: number, timeZone: string): number {
  const wholeSecond = Math.floor(instantMs / 1000) * 1000;
  const p = zonedParts(new Date(wholeSecond), timeZone);
  const asUtc = Date.UTC(p.year, p.month - 1, p.day, p.hour === 24 ? 0 : p.hour, p.minute, p.second);
  return asUtc - wholeSecond;
}

/**
 * Convert a wall-clock date/time in `timeZone` to its UTC instant. Handles DST
 * boundaries by re-evaluating the offset once; milliseconds are kept separately
 * so sub-second values round-trip exactly.
 */
function wallClockToInstant(parts: WallClockParts, timeZone: string): Date {
  const tz = safeTimeZone(timeZone);
  const wallSeconds = Date.UTC(parts.year, parts.month - 1, parts.day, parts.hour, parts.minute, parts.second);
  const firstOffset = zoneOffsetMs(wallSeconds, tz);
  let instantSeconds = wallSeconds - firstOffset;
  const secondOffset = zoneOffsetMs(instantSeconds, tz);
  if (secondOffset !== firstOffset) instantSeconds = wallSeconds - secondOffset;
  return new Date(instantSeconds + (parts.ms || 0));
}

/**
 * Parse a flight date/time. Values with an explicit offset/`Z` are absolute;
 * local wall-clock values are interpreted in the tenant timezone (Asia/Riyadh
 * by default), matching how leg dates and pickup times are stored.
 */
export function parseFlightDateTime(value: string, timeZone?: string | null): Date | null {
  if (!isValidFlightDateTime(value)) return null;
  const tz = safeTimeZone(timeZone);
  const trimmed = value.trim();
  const m = trimmed.match(FLIGHT_DATETIME_REGEX)!;
  const [, y, mo, d, h = '00', mi = '00', s = '00', fraction = '', tzPart] = m;
  const ms = fraction ? Number(fraction.padEnd(3, '0').slice(0, 3)) : 0;
  if (tzPart) {
    const normalizedZone = tzPart === 'Z'
      ? 'Z'
      : `${tzPart.slice(0, 3)}:${tzPart.slice(tzPart.includes(':') ? 4 : 3)}`;
    const iso = `${y}-${mo}-${d}T${h}:${mi}:${s}.${String(ms).padStart(3, '0')}${normalizedZone}`;
    const parsed = new Date(iso);
    return Number.isNaN(parsed.getTime()) ? null : parsed;
  }
  return wallClockToInstant(
    { year: Number(y), month: Number(mo), day: Number(d), hour: Number(h), minute: Number(mi), second: Number(s), ms },
    tz,
  );
}

/** Format an instant as local date/time in the tenant timezone. */
export function formatFlightDateTime(value: Date | string, timeZone?: string | null): { date: string; time: string; dateTime: string } {
  const tz = safeTimeZone(timeZone);
  const instant = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(instant.getTime())) return { date: '', time: '', dateTime: '' };
  const p = zonedParts(instant, tz);
  const hour = p.hour === 24 ? 0 : p.hour;
  const pad = (n: number) => String(n).padStart(2, '0');
  const date = `${p.year}-${pad(p.month)}-${pad(p.day)}`;
  const time = `${pad(hour)}:${pad(p.minute)}`;
  return { date, time, dateTime: `${date}T${time}:${pad(p.second)}` };
}

/** Add minutes to an instant (DST-safe because it adds elapsed milliseconds). */
export function addMinutes(instant: Date, minutes: number): Date {
  return new Date(instant.getTime() + minutes * 60_000);
}
