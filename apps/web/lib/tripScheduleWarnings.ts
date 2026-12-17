/**
 * Hands schedule-clash warnings from the trip edit form (TripForm) to the trip
 * detail page across the client-side navigation that follows a successful save.
 */
export const tripScheduleWarningsKey = (tripId: string) => `seum_trip_schedule_warnings_${tripId}`;

export function storeTripScheduleWarnings(tripId: string, warnings: unknown) {
  if (!tripId || !Array.isArray(warnings) || warnings.length === 0) return;
  try {
    sessionStorage.setItem(tripScheduleWarningsKey(tripId), JSON.stringify(warnings));
  } catch {
    // Storage may be unavailable (private mode); the save itself already succeeded.
  }
}

export function takeTripScheduleWarnings(tripId: string): any[] {
  if (!tripId) return [];
  try {
    const key = tripScheduleWarningsKey(tripId);
    const raw = sessionStorage.getItem(key);
    if (!raw) return [];
    sessionStorage.removeItem(key);
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}
