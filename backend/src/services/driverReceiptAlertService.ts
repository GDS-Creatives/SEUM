import { query } from '../db';
import { logger } from '../utils/logger';
import { formatFlightDateTime } from '../utils/time';
import { listTenants } from './authService';
import { getTripSettings } from './companySettingsService';
import { createNotification } from './notificationService';

/**
 * D27 — driver leg receipt reminders and office escalation.
 *
 * Client rule: "A reminder to the driver, then an alert to the office, when a
 * leg is still not received at a set number of hours before pickup."
 *
 * Design decisions (mirror unassignedLegAlertService):
 * - `driverReceiptReminderHours = 0` disables driver reminders for the tenant;
 *   `driverReceiptEscalationHours = 0` disables office escalations.
 * - Only approved assignments on open legs where a driver has not confirmed
 *   receipt are considered: the primary driver (driver_received_at IS NULL) or
 *   the second driver (second_driver_received_at IS NULL). Each unreceived
 *   driver produces one candidate row. Overdue legs within the last 14 days
 *   are included so a missed tick still raises the alert, without flooding old
 *   history.
 * - Dedupe is per (leg, driver) for reminders and per (leg, recipient, driver)
 *   for escalations: skip when a notification of that type already exists
 *   since `trip_legs.updated_at`. A leg change clears both receipts (and bumps
 *   updated_at), so the next tick reminds again.
 * - Recipients of the escalation are active company_admin and
 *   operations_manager users of the tenant.
 */

export const DRIVER_RECEIPT_REMINDER_TYPE = 'leg_receipt_reminder';
export const DRIVER_RECEIPT_ESCALATION_TYPE = 'leg_receipt_escalation';
export const DRIVER_RECEIPT_RESOURCE = 'trip_leg';
export const RECEIPT_OVERDUE_LOOKBACK_DAYS = 14;

export interface DriverReceiptCandidateRow {
  assignment_id: string;
  driver_id: string;
  leg_id: string;
  leg_no: number | null;
  leg_code: string | null;
  trip_id: string;
  trip_number: string | null;
  origin: string | null;
  destination: string | null;
  leg_date: string | Date;
  departure_time: string | null;
  pickup_at: string | Date | null;
  leg_updated_at: string | Date | null;
  effective_pickup: string | Date | null;
  driver_name: string | null;
}

export interface ReceiptRecipient {
  id: string;
  name: string | null;
  email: string | null;
}

export interface DriverReceiptAlertResult {
  legsChecked: number;
  remindersSent: number;
  escalationsSent: number;
}

export interface DriverReceiptAlertJobResult extends DriverReceiptAlertResult {
  tenantsChecked: number;
}

export function receiptLegCode(row: Pick<DriverReceiptCandidateRow, 'leg_code' | 'trip_number' | 'leg_no' | 'leg_id'>): string {
  if (row.leg_code) return row.leg_code;
  if (row.trip_number && row.leg_no != null) return `${row.trip_number}-S${row.leg_no}`;
  return row.leg_id.slice(0, 8);
}

export function receiptDispatchLink(tripId: string, legId: string): string {
  return `/dashboard/trips/dispatch?tripId=${encodeURIComponent(tripId)}&legId=${encodeURIComponent(legId)}`;
}

function pickupLabel(row: DriverReceiptCandidateRow): string {
  const raw = row.effective_pickup ?? row.pickup_at;
  if (raw) {
    const formatted = formatFlightDateTime(raw, 'Asia/Riyadh');
    if (formatted.date && formatted.time) return `${formatted.date} ${formatted.time}`;
  }
  const date = row.leg_date instanceof Date
    ? row.leg_date.toISOString().slice(0, 10)
    : String(row.leg_date || '').slice(0, 10);
  const time = row.departure_time ? String(row.departure_time).slice(0, 5) : '';
  return time ? `${date} ${time}` : date;
}

function pickupIso(row: DriverReceiptCandidateRow): string | null {
  const raw = row.effective_pickup ?? row.pickup_at;
  if (!raw) return null;
  const date = raw instanceof Date ? raw : new Date(raw);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

export function buildReceiptReminder(row: DriverReceiptCandidateRow): {
  title: string;
  message: string;
  data: Record<string, unknown>;
} {
  const legCode = receiptLegCode(row);
  const when = pickupLabel(row);
  const legDate = row.leg_date instanceof Date
    ? row.leg_date.toISOString().slice(0, 10)
    : String(row.leg_date || '').slice(0, 10);
  return {
    title: `Confirm receipt of leg ${legCode}`,
    message: `Please confirm you received leg ${legCode} (${row.origin || ''} → ${row.destination || ''}) — pickup ${when}.`,
    data: {
      legId: row.leg_id,
      tripId: row.trip_id,
      legCode,
      tripNumber: row.trip_number || null,
      driverId: row.driver_id,
      legDate,
      pickupAt: pickupIso(row),
      pickupTime: when,
      link: '/dashboard/schedules',
    },
  };
}

export function buildReceiptEscalation(row: DriverReceiptCandidateRow): {
  title: string;
  message: string;
  data: Record<string, unknown>;
} {
  const legCode = receiptLegCode(row);
  const when = pickupLabel(row);
  const legDate = row.leg_date instanceof Date
    ? row.leg_date.toISOString().slice(0, 10)
    : String(row.leg_date || '').slice(0, 10);
  return {
    title: `Leg not received by driver: ${legCode}`,
    message: `Driver ${row.driver_name || '—'} has not confirmed receipt of leg ${legCode} (${row.origin || ''} → ${row.destination || ''}) — pickup ${when}.`,
    data: {
      legId: row.leg_id,
      tripId: row.trip_id,
      legCode,
      tripNumber: row.trip_number || null,
      driverId: row.driver_id,
      driverName: row.driver_name || null,
      legDate,
      pickupAt: pickupIso(row),
      pickupTime: when,
      link: receiptDispatchLink(row.trip_id, row.leg_id),
    },
  };
}

const CANDIDATE_ASSIGNMENTS_SQL = `
  SELECT * FROM (
    SELECT a.id AS assignment_id, a.driver_id AS driver_id, a.trip_leg_id AS leg_id,
           tl.leg_no, tl.leg_code, tl.trip_id,
           tl.origin, tl.destination, tl.leg_date, tl.departure_time, tl.pickup_at,
           tl.updated_at AS leg_updated_at,
           t.trip_number,
           u.name AS driver_name,
           COALESCE(
             tl.pickup_at,
             (tl.leg_date + COALESCE(tl.departure_time, TIME '00:00')) AT TIME ZONE 'Asia/Riyadh'
           ) AS effective_pickup
      FROM trip_leg_assignments a
      JOIN trip_legs tl ON tl.id = a.trip_leg_id AND tl.tenant_id = a.tenant_id
      JOIN trips t ON t.id = tl.trip_id AND t.tenant_id = tl.tenant_id
      LEFT JOIN users u ON u.id = a.driver_id
     WHERE a.tenant_id = $1
       AND COALESCE(a.approval_status, 'approved') = 'approved'
       AND a.driver_id IS NOT NULL
       AND a.driver_received_at IS NULL
       AND u.id IS NOT NULL
       AND tl.status NOT IN ('completed', 'cancelled')
       AND t.deleted_at IS NULL
       AND t.status NOT IN ('completed', 'cancelled')
       AND COALESCE(t.closing_status, 'open') NOT IN ('closed', 'locked')
       AND (tl.pickup_at IS NOT NULL OR tl.departure_time IS NOT NULL)
       AND COALESCE(
             tl.pickup_at,
             (tl.leg_date + COALESCE(tl.departure_time, TIME '00:00')) AT TIME ZONE 'Asia/Riyadh'
           ) <= NOW() + ($3::int * INTERVAL '1 hour')
       AND tl.leg_date >= ((NOW() AT TIME ZONE 'Asia/Riyadh')::date - $2::int)
    UNION ALL
    SELECT a.id AS assignment_id, a.second_driver_id AS driver_id, a.trip_leg_id AS leg_id,
           tl.leg_no, tl.leg_code, tl.trip_id,
           tl.origin, tl.destination, tl.leg_date, tl.departure_time, tl.pickup_at,
           tl.updated_at AS leg_updated_at,
           t.trip_number,
           u.name AS driver_name,
           COALESCE(
             tl.pickup_at,
             (tl.leg_date + COALESCE(tl.departure_time, TIME '00:00')) AT TIME ZONE 'Asia/Riyadh'
           ) AS effective_pickup
      FROM trip_leg_assignments a
      JOIN trip_legs tl ON tl.id = a.trip_leg_id AND tl.tenant_id = a.tenant_id
      JOIN trips t ON t.id = tl.trip_id AND t.tenant_id = tl.tenant_id
      LEFT JOIN users u ON u.id = a.second_driver_id
     WHERE a.tenant_id = $1
       AND COALESCE(a.approval_status, 'approved') = 'approved'
       AND a.second_driver_id IS NOT NULL
       AND a.second_driver_received_at IS NULL
       AND u.id IS NOT NULL
       AND tl.status NOT IN ('completed', 'cancelled')
       AND t.deleted_at IS NULL
       AND t.status NOT IN ('completed', 'cancelled')
       AND COALESCE(t.closing_status, 'open') NOT IN ('closed', 'locked')
       AND (tl.pickup_at IS NOT NULL OR tl.departure_time IS NOT NULL)
       AND COALESCE(
             tl.pickup_at,
             (tl.leg_date + COALESCE(tl.departure_time, TIME '00:00')) AT TIME ZONE 'Asia/Riyadh'
           ) <= NOW() + ($3::int * INTERVAL '1 hour')
       AND tl.leg_date >= ((NOW() AT TIME ZONE 'Asia/Riyadh')::date - $2::int)
  ) candidates
   ORDER BY effective_pickup ASC, leg_no ASC
`;

const ESCALATION_RECIPIENTS_SQL = `
  SELECT DISTINCT u.id, u.name, u.email
    FROM users u
    JOIN user_roles ur ON ur.user_id = u.id
    JOIN roles r ON r.id = ur.role_id
   WHERE u.tenant_id = $1
     AND u.is_active = true
     AND r.name IN ('company_admin', 'operations_manager')
   ORDER BY u.name
`;

const ALREADY_NOTIFIED_SQL = `
  SELECT 1
    FROM notifications n
   WHERE n.tenant_id = $1
     AND n.type = $2
     AND n.resource = $3
     AND n.resource_id = $4
     AND n.user_id = $5
     AND n.created_at >= $6::timestamptz
     AND ($7::text IS NULL OR n.data->>'driverId' = $7::text)
   LIMIT 1
`;

async function hasNotificationSince(
  tenantId: string,
  type: string,
  legId: string,
  userId: string,
  since: string | Date | null | undefined,
  driverId?: string | null,
): Promise<boolean> {
  const sinceValue = since ? new Date(since).toISOString() : '1970-01-01T00:00:00.000Z';
  const rows = await query<any>(ALREADY_NOTIFIED_SQL, [
    tenantId, type, DRIVER_RECEIPT_RESOURCE, legId, userId, sinceValue, driverId ?? null,
  ]);
  return Array.isArray(rows) && rows.length > 0;
}

function toTimestamp(value: string | Date | null | undefined): number {
  if (!value) return NaN;
  return value instanceof Date ? value.getTime() : new Date(value).getTime();
}

export async function runDriverReceiptAlertsForTenant(tenantId: string): Promise<DriverReceiptAlertResult> {
  const settings = await getTripSettings(tenantId);
  const reminderHours = Number(settings.driverReceiptReminderHours);
  const escalationHours = Number(settings.driverReceiptEscalationHours);
  const reminderEnabled = Number.isFinite(reminderHours) && reminderHours > 0;
  const escalationEnabled = Number.isFinite(escalationHours) && escalationHours > 0;
  if (!reminderEnabled && !escalationEnabled) {
    return { legsChecked: 0, remindersSent: 0, escalationsSent: 0 };
  }

  const windowHours = Math.ceil(Math.max(
    reminderEnabled ? reminderHours : 0,
    escalationEnabled ? escalationHours : 0,
  ));
  const candidates = await query<DriverReceiptCandidateRow>(CANDIDATE_ASSIGNMENTS_SQL, [
    tenantId,
    RECEIPT_OVERDUE_LOOKBACK_DAYS,
    windowHours,
  ]);
  if (!candidates || candidates.length === 0) {
    return { legsChecked: 0, remindersSent: 0, escalationsSent: 0 };
  }

  const now = Date.now();
  let remindersSent = 0;
  let escalationsSent = 0;
  let recipients: ReceiptRecipient[] | null = null;

  for (const row of candidates) {
    const pickupMs = toTimestamp(row.effective_pickup ?? row.pickup_at);
    if (!Number.isFinite(pickupMs)) continue;
    const hoursUntilPickup = (pickupMs - now) / 3_600_000;

    if (reminderEnabled && hoursUntilPickup <= reminderHours) {
      const already = await hasNotificationSince(
        tenantId, DRIVER_RECEIPT_REMINDER_TYPE, row.leg_id, row.driver_id, row.leg_updated_at,
        row.driver_id,
      );
      if (!already) {
        const payload = buildReceiptReminder(row);
        const created = await createNotification({
          tenantId,
          userId: row.driver_id,
          type: DRIVER_RECEIPT_REMINDER_TYPE,
          title: payload.title,
          message: payload.message,
          data: payload.data,
          resource: DRIVER_RECEIPT_RESOURCE,
          resourceId: row.leg_id,
        });
        if (created) remindersSent += 1;
      }
    }

    if (escalationEnabled && hoursUntilPickup <= escalationHours) {
      if (!recipients) {
        recipients = await query<ReceiptRecipient>(ESCALATION_RECIPIENTS_SQL, [tenantId]);
      }
      if (!recipients || recipients.length === 0) continue;
      const payload = buildReceiptEscalation(row);
      for (const recipient of recipients) {
        // Dedupe per (leg, office recipient, unreceived driver) so a leg with
        // two unreceived drivers escalates once for each driver.
        const already = await hasNotificationSince(
          tenantId, DRIVER_RECEIPT_ESCALATION_TYPE, row.leg_id, recipient.id, row.leg_updated_at,
          row.driver_id,
        );
        if (already) continue;
        const created = await createNotification({
          tenantId,
          userId: recipient.id,
          type: DRIVER_RECEIPT_ESCALATION_TYPE,
          title: payload.title,
          message: payload.message,
          data: payload.data,
          resource: DRIVER_RECEIPT_RESOURCE,
          resourceId: row.leg_id,
        });
        if (created) escalationsSent += 1;
      }
    }
  }

  return { legsChecked: candidates.length, remindersSent, escalationsSent };
}

let jobRunning = false;

/** Run the driver receipt reminder/escalation job for every active tenant. */
export async function runDriverReceiptAlertJob(): Promise<DriverReceiptAlertJobResult> {
  if (jobRunning) {
    logger.warn('Driver receipt alert job is already running; skipping this tick');
    return { tenantsChecked: 0, legsChecked: 0, remindersSent: 0, escalationsSent: 0 };
  }
  jobRunning = true;
  const totals: DriverReceiptAlertJobResult = {
    tenantsChecked: 0,
    legsChecked: 0,
    remindersSent: 0,
    escalationsSent: 0,
  };
  try {
    const tenants = await listTenants(true);
    for (const tenant of tenants) {
      totals.tenantsChecked += 1;
      try {
        const result = await runDriverReceiptAlertsForTenant(tenant.id);
        totals.legsChecked += result.legsChecked;
        totals.remindersSent += result.remindersSent;
        totals.escalationsSent += result.escalationsSent;
      } catch (err) {
        logger.error({ err, tenantId: tenant.id }, 'Driver receipt alert job failed for tenant');
      }
    }
    return totals;
  } finally {
    jobRunning = false;
  }
}
