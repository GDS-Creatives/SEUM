import { query } from '../db';
import { logger } from '../utils/logger';
import { listTenants } from './authService';
import { getTripSettings } from './companySettingsService';
import { createNotification } from './notificationService';

/**
 * Unassigned leg alert job (B31).
 *
 * Client rule: "Send the alert to the operations manager and the company admin
 * at the set number of hours before pickup, once per leg, with a link to the
 * leg."
 *
 * Design decisions:
 * - `unassignedAlertHours = 0` disables the job for that tenant (0 means off,
 *   not an alert window that ends at pickup time).
 * - A leg enters the alert window once its effective pickup time (pickup_at
 *   when present, otherwise leg_date + departure_time in Asia/Riyadh, matching
 *   pickupDate() in tripLegWorkflowService) is at or before now + hours.
 *   Already-overdue open legs are included down to OVERDUE_LOOKBACK_DAYS so
 *   the reported overdue unassigned legs still alert once, while ancient
 *   history is not flooded.
 * - "Once per leg" is enforced without a migration by excluding legs that
 *   already have a `leg_unassigned` notification row for resource `trip_leg`
 *   and that leg id.
 * - Recipients are active users in the tenant holding company_admin or
 *   operations_manager.
 */

export const UNASSIGNED_LEG_NOTIFICATION_TYPE = 'leg_unassigned';
export const UNASSIGNED_LEG_RESOURCE = 'trip_leg';

/**
 * How many days in the past an overdue unassigned leg still alerts. 14 days
 * keeps the reported TR-2026-0035 legs (20, 21 and 26 Dec) inside the window
 * even when the job first runs a few days after the re-test, without alerting
 * very old trips.
 */
export const OVERDUE_LOOKBACK_DAYS = 14;

export interface UnassignedLegRow {
  id: string;
  leg_no: number | null;
  leg_code: string | null;
  trip_id: string;
  trip_number: string | null;
  origin: string | null;
  destination: string | null;
  leg_date: string | Date;
  departure_time: string | null;
  pickup_at: string | Date | null;
  effective_pickup?: string | Date | null;
}

export interface UnassignedLegRecipient {
  id: string;
  email: string | null;
  name: string | null;
}

export interface UnassignedLegAlertResult {
  legsChecked: number;
  alertsSent: number;
}

export interface UnassignedLegAlertJobResult extends UnassignedLegAlertResult {
  tenantsChecked: number;
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

function formatLegDate(legDate: string | Date): string {
  const raw = legDate instanceof Date ? legDate.toISOString().slice(0, 10) : String(legDate || '').slice(0, 10);
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(raw);
  if (!match) return raw;
  const month = MONTHS[Number(match[2]) - 1];
  return month ? `${Number(match[3])} ${month}` : raw;
}

function toIsoString(value: string | Date | null | undefined): string | null {
  if (!value) return null;
  const date = value instanceof Date ? value : new Date(value);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

function formatRiyadhClock(iso: string): string | null {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return null;
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Riyadh',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).formatToParts(date);
  const hour = parts.find((p) => p.type === 'hour')?.value;
  const minute = parts.find((p) => p.type === 'minute')?.value;
  if (!hour || !minute) return null;
  return `${hour === '24' ? '00' : hour}:${minute}`;
}

export function legAlertLink(tripId: string, legId: string): string {
  return `/dashboard/trips/dispatch?tripId=${encodeURIComponent(tripId)}&legId=${encodeURIComponent(legId)}`;
}

export function resolveLegCode(leg: Pick<UnassignedLegRow, 'leg_code' | 'trip_number' | 'leg_no' | 'id'>): string {
  if (leg.leg_code) return leg.leg_code;
  if (leg.trip_number && leg.leg_no != null) return `${leg.trip_number}-S${leg.leg_no}`;
  return leg.id.slice(0, 8);
}

export function buildUnassignedLegNotification(leg: UnassignedLegRow): {
  title: string;
  message: string;
  data: Record<string, unknown>;
} {
  const legCode = resolveLegCode(leg);
  const legDate = leg.leg_date instanceof Date
    ? leg.leg_date.toISOString().slice(0, 10)
    : String(leg.leg_date).slice(0, 10);
  const departureTime = leg.departure_time ? String(leg.departure_time).slice(0, 5) : null;
  const pickupAt = toIsoString(leg.effective_pickup ?? leg.pickup_at);
  // The alert window is driven by the effective pickup time (pickup_at when
  // present, else leg_date + departure_time), so show that same clock here.
  const pickupTime = (pickupAt ? formatRiyadhClock(pickupAt) : null) || departureTime;
  const when = pickupTime ? `${formatLegDate(leg.leg_date)} ${pickupTime}` : formatLegDate(leg.leg_date);
  return {
    title: `Unassigned leg: ${legCode}`,
    message: `Leg ${legCode} on ${when} still has no driver`,
    data: {
      legId: leg.id,
      legCode,
      tripId: leg.trip_id,
      tripNumber: leg.trip_number || null,
      legDate,
      departureTime,
      pickupTime,
      pickupAt,
      origin: leg.origin || null,
      destination: leg.destination || null,
      link: legAlertLink(leg.trip_id, leg.id),
    },
  };
}

const UNASSIGNED_LEGS_SQL = `
  SELECT tl.id, tl.leg_no, tl.leg_code, tl.trip_id,
         tl.origin, tl.destination, tl.leg_date, tl.departure_time, tl.pickup_at,
         t.trip_number,
         COALESCE(
           tl.pickup_at,
           (tl.leg_date + COALESCE(tl.departure_time, TIME '00:00')) AT TIME ZONE 'Asia/Riyadh'
         ) AS effective_pickup
    FROM trip_legs tl
    JOIN trips t ON t.id = tl.trip_id AND t.tenant_id = tl.tenant_id
   WHERE tl.tenant_id = $1
     AND tl.status NOT IN ('completed', 'cancelled')
     AND t.deleted_at IS NULL
     AND t.status NOT IN ('completed', 'cancelled')
     AND COALESCE(t.closing_status, 'open') NOT IN ('closed', 'locked')
     AND COALESCE(t.program_status, 'draft') NOT IN ('cancelled', 'closed', 'completed')
     AND (tl.pickup_at IS NOT NULL OR tl.departure_time IS NOT NULL)
     AND COALESCE(
           tl.pickup_at,
           (tl.leg_date + COALESCE(tl.departure_time, TIME '00:00')) AT TIME ZONE 'Asia/Riyadh'
         ) <= NOW() + ($2::int * INTERVAL '1 hour')
     AND tl.leg_date >= ((NOW() AT TIME ZONE 'Asia/Riyadh')::date - $3::int)
     AND NOT EXISTS (
           SELECT 1 FROM trip_leg_assignments a
            WHERE a.trip_leg_id = tl.id
              AND a.tenant_id = tl.tenant_id
              AND (a.driver_id IS NOT NULL OR a.partner_driver_id IS NOT NULL)
         )
   ORDER BY effective_pickup ASC, tl.leg_no ASC
`;

const ALERT_RECIPIENTS_SQL = `
  SELECT DISTINCT u.id, u.email, u.name
    FROM users u
    JOIN user_roles ur ON ur.user_id = u.id
    JOIN roles r ON r.id = ur.role_id
   WHERE u.tenant_id = $1
     AND u.is_active = true
     AND r.name IN ('company_admin', 'operations_manager')
   ORDER BY u.name
`;

// Per-recipient dedupe: a leg alerts each recipient once. Checking per user
// (instead of excluding the whole leg on any notification row) means a partial
// failure — one recipient inserted, another failed — is retried next run.
const NOTIFIED_USERS_SQL = `
  SELECT DISTINCT n.user_id
    FROM notifications n
   WHERE n.tenant_id = $1
     AND n.resource_id = $2
     AND n.type = $3
     AND n.resource = $4
`;

export async function runUnassignedLegAlertsForTenant(tenantId: string): Promise<UnassignedLegAlertResult> {
  const settings = await getTripSettings(tenantId);
  const hours = Number(settings.unassignedAlertHours);
  // 0 (or any non-positive value) disables alerts for this tenant.
  if (!Number.isFinite(hours) || hours <= 0) {
    return { legsChecked: 0, alertsSent: 0 };
  }

  const legs = await query<UnassignedLegRow>(UNASSIGNED_LEGS_SQL, [
    tenantId,
    Math.floor(hours),
    OVERDUE_LOOKBACK_DAYS,
  ]);
  if (legs.length === 0) return { legsChecked: 0, alertsSent: 0 };

  const recipients = await query<UnassignedLegRecipient>(ALERT_RECIPIENTS_SQL, [tenantId]);
  if (recipients.length === 0) {
    logger.warn({ tenantId, legs: legs.length }, 'Unassigned leg alerts skipped: no active recipients');
    return { legsChecked: legs.length, alertsSent: 0 };
  }

  let alertsSent = 0;
  for (const leg of legs) {
    const notifiedRows = await query<{ user_id: string }>(NOTIFIED_USERS_SQL, [
      tenantId,
      leg.id,
      UNASSIGNED_LEG_NOTIFICATION_TYPE,
      UNASSIGNED_LEG_RESOURCE,
    ]);
    const notifiedIds = new Set((notifiedRows || []).map((r: any) => r.user_id));
    const pending = recipients.filter((recipient) => !notifiedIds.has(recipient.id));
    if (pending.length === 0) continue;

    const payload = buildUnassignedLegNotification(leg);
    for (const recipient of pending) {
      const created = await createNotification({
        tenantId,
        userId: recipient.id,
        type: UNASSIGNED_LEG_NOTIFICATION_TYPE,
        title: payload.title,
        message: payload.message,
        data: payload.data,
        resource: UNASSIGNED_LEG_RESOURCE,
        resourceId: leg.id,
      });
      if (created) alertsSent += 1;
    }
  }

  return { legsChecked: legs.length, alertsSent };
}

let jobRunning = false;

/** Run the unassigned leg alert job for every active tenant. */
export async function runUnassignedLegAlertJob(): Promise<UnassignedLegAlertJobResult> {
  if (jobRunning) {
    logger.warn('Unassigned leg alert job is already running; skipping this tick');
    return { tenantsChecked: 0, legsChecked: 0, alertsSent: 0 };
  }
  jobRunning = true;
  const totals: UnassignedLegAlertJobResult = { tenantsChecked: 0, legsChecked: 0, alertsSent: 0 };
  try {
    const tenants = await listTenants(true);
    for (const tenant of tenants) {
      totals.tenantsChecked += 1;
      try {
        const result = await runUnassignedLegAlertsForTenant(tenant.id);
        totals.legsChecked += result.legsChecked;
        totals.alertsSent += result.alertsSent;
      } catch (err) {
        logger.error({ err, tenantId: tenant.id }, 'Unassigned leg alert job failed for tenant');
      }
    }
    return totals;
  } finally {
    jobRunning = false;
  }
}
