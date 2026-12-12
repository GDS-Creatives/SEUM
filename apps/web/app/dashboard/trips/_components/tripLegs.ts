import { CITIES } from "@/lib/cities";
import {
  computeLegs as computeLegsShared,
  mergeAutoLegs as mergeAutoLegsShared,
  type TripLegDraft as SharedTripLegDraft,
} from "@seum/shared";

// The generator lives in @seum/shared so the API (create/edit/recurring/import)
// and the web form always produce identical legs.
export {
  emptyLeg,
  newRowKey,
  normalizeSource,
  shiftDateTime,
  sortLegs,
  legCode,
  routeTypeForLeg,
  legStatusForTrip,
  departureBufferMinutes,
} from "@seum/shared";

export type { LegSource, TripLegDraft } from "@seum/shared";

export function computeLegs(
  flights: any[],
  hotels: any[],
  arrivalBufferMin?: Record<string, number>,
  options?: { departureTravelMin?: number; departureBufferMin?: { international?: number; domestic?: number } }
): SharedTripLegDraft[] {
  return computeLegsShared(flights || [], hotels || [], CITIES, { arrivalBufferMin, ...options });
}

export function mergeAutoLegs(
  currentLegs: SharedTripLegDraft[],
  flights: any[],
  hotels: any[],
  arrivalBufferMin?: Record<string, number>,
  options?: { departureTravelMin?: number; departureBufferMin?: { international?: number; domestic?: number } }
): SharedTripLegDraft[] {
  return mergeAutoLegsShared(currentLegs || [], flights || [], hotels || [], CITIES, { arrivalBufferMin, ...options });
}
