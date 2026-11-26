/** Shared leg/trip status presentation so every screen uses the same colour and translation key. */

export const STATUS_COLORS: Record<string, string> = {
  scheduled: "#3b82f6",
  assigned: "#6366f1",
  en_route: "#10b981",
  completed: "#6b7280",
  cancelled: "#ef4444",
  delayed: "#f59e0b",
};

/** Explicit map — never build i18n keys from raw status strings (en_route ≠ En_route). */
export const STATUS_I18N: Record<string, string> = {
  scheduled: "trips.dispatch.statusScheduled",
  assigned: "trips.dispatch.statusAssigned",
  en_route: "trips.dispatch.statusEnRoute",
  completed: "trips.dispatch.statusCompleted",
  cancelled: "trips.dispatch.statusCancelled",
  delayed: "trips.dispatch.statusDelayed",
};

export function statusKey(status: string): string {
  return STATUS_I18N[status] || "";
}

export function statusColor(status: string): string {
  return STATUS_COLORS[status] || "#6b7280";
}

/** Human fallback when a status has no translation (e.g. legacy values). */
export function statusFallback(status: string): string {
  return (status || "").replace(/_/g, " ");
}
