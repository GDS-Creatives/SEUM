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
