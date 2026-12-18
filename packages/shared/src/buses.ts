/**
 * Canonical `buses.status` values shared by the API validators and the web
 * screens. Dispatch availability is derived separately (`available`, `busy`,
 * `in_maintenance`, ...), so screens must never POST those display values back
 * as a bus status (B18).
 */
export const BUS_STATUSES = ["active", "maintenance", "retired", "sold"] as const;
export type BusStatus = (typeof BUS_STATUSES)[number];

/** Status a breakdown workflow writes to remove a bus from dispatch. */
export const BUS_OUT_OF_DISPATCH_STATUS: BusStatus = "maintenance";
