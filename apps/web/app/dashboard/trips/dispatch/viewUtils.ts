export type DispatchViewMode = "day" | "week" | "month";

export interface DispatchViewLeg {
  id: string;
  tripId: string;
  tripNumber?: string | null;
  legNo?: number | null;
  legCode?: string | null;
  origin: string;
  destination: string;
  legDate: string;
  departureTime?: string | null;
  arrivalTime?: string | null;
  status: string;
  assignments?: any[];
}

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

function parseIsoDate(value: string): Date | null {
  if (!value || !ISO_DATE.test(value)) return null;
  const [year, month, day] = value.split("-").map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));
  // Reject rollover dates such as 2026-02-31.
  if (
    Number.isNaN(date.getTime()) ||
    date.getUTCFullYear() !== year ||
    date.getUTCMonth() !== month - 1 ||
    date.getUTCDate() !== day
  ) {
    return null;
  }
  return date;
}

function parseDate(value: string): Date {
  // Clearing the date input (or a partial date) must never reach toISOString()
  // with an invalid Date: fall back to today instead of crashing the page.
  return parseIsoDate(value) || parseIsoDate(new Date().toISOString().slice(0, 10)) || new Date(0);
}

function isoDate(date: Date): string {
  return date.toISOString().slice(0, 10);
}

export function startOfWeek(value: string): string {
  const date = parseDate(value);
  const weekday = date.getUTCDay() || 7;
  date.setUTCDate(date.getUTCDate() - weekday + 1);
  return isoDate(date);
}

export function endOfWeek(value: string): string {
  const date = parseDate(startOfWeek(value));
  date.setUTCDate(date.getUTCDate() + 6);
  return isoDate(date);
}

export function startOfMonth(value: string): string {
  const date = parseDate(value);
  date.setUTCDate(1);
  return isoDate(date);
}

export function endOfMonth(value: string): string {
  const date = parseDate(value);
  date.setUTCMonth(date.getUTCMonth() + 1, 0);
  return isoDate(date);
}

export function rangeForView(mode: DispatchViewMode, selectedDate: string): { startDate: string; endDate: string } {
  const date = isoDate(parseDate(selectedDate));
  if (mode === "day") return { startDate: date, endDate: date };
  if (mode === "week") return { startDate: startOfWeek(date), endDate: endOfWeek(date) };
  return { startDate: startOfMonth(date), endDate: endOfMonth(date) };
}

export function groupLegsByBus<T extends DispatchViewLeg>(legs: T[]): Map<string, T[]> {
  const groups = new Map<string, T[]>();
  for (const leg of legs) {
    const assignments = leg.assignments?.length ? leg.assignments : [{ busId: "unassigned", plateNumber: null }];
    for (const assignment of assignments) {
      const key = assignment.busId || "unassigned";
      const list = groups.get(key) || [];
      if (!list.some((item) => item.id === leg.id)) list.push(leg);
      groups.set(key, list);
    }
  }
  for (const list of groups.values()) {
    list.sort((a, b) => (a.departureTime || "99:99").localeCompare(b.departureTime || "99:99"));
  }
  return groups;
}

export function groupLegsByDay<T extends DispatchViewLeg>(legs: T[]): Map<string, T[]> {
  const groups = new Map<string, T[]>();
  for (const leg of legs) {
    const key = leg.legDate;
    const list = groups.get(key) || [];
    list.push(leg);
    groups.set(key, list);
  }
  return groups;
}

export function timelinePosition(leg: DispatchViewLeg, startHour = 5, endHour = 23): { column: number; span: number } {
  const columns = endHour - startHour + 1;
  const start = Number((leg.departureTime || "00:00").split(":")[0]) || 0;
  const end = Number((leg.arrivalTime || leg.departureTime || "00:00").split(":")[0]) || start;
  const first = Math.max(startHour, Math.min(endHour, start));
  const last = Math.max(first, Math.min(endHour, Math.max(start, end)));
  const column = Math.max(1, Math.min(columns, first - startHour + 1));
  const lastColumn = Math.max(column, Math.min(columns, last - startHour + 1));
  return { column, span: Math.max(1, lastColumn - column + 1) };
}
