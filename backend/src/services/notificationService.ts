import { v4 as uuid } from 'uuid';
import { query, queryOne } from '../db';
import { logger } from '../utils/logger';
import { config } from '../config';
import { sendEmailAsync } from './emailService';
import { emitToUser, REALTIME_EVENTS } from '../realtime/socket';
import { getTripSettings } from './companySettingsService';

function escapeHtml(value: string): string {
  return value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

interface CreateNotificationInput {
  tenantId: string;
  userId: string;
  type: string;
  title: string;
  message?: string;
  data?: Record<string, unknown>;
  resource?: string;
  resourceId?: string;
}

export const NOTIFICATION_EVENTS: { eventType: string; label: string; description: string; sendsEmail: boolean }[] = [
  { eventType: 'trip_assigned', label: 'Trip assignments', description: 'When a trip is assigned to you', sendsEmail: true },
  { eventType: 'trip_delayed', label: 'Trip delays', description: 'When a trip you are on is delayed', sendsEmail: true },
  { eventType: 'pax_variance', label: 'Pax variance', description: 'Actual passenger count differs from planned', sendsEmail: false },
  { eventType: 'document_expiring', label: 'Vehicle document expiry', description: 'Vehicle documents expiring within 30 days', sendsEmail: true },
  { eventType: 'waitlist_offer', label: 'Waitlist seat offers', description: 'When a waitlisted seat becomes available', sendsEmail: true },
  { eventType: 'booking_new', label: 'New bookings', description: 'When a new booking is created', sendsEmail: false },
  { eventType: 'booking_cancelled', label: 'Booking cancellations', description: 'When a booking is cancelled or refunded', sendsEmail: false },
  { eventType: 'maintenance_alert', label: 'Maintenance alerts', description: 'When a vehicle is flagged for maintenance', sendsEmail: false },
  { eventType: 'trip_confirmed', label: 'Trip confirmed', description: 'When a trip program is confirmed', sendsEmail: true },
  { eventType: 'invoice_overdue', label: 'Invoice overdue', description: 'When an invoice becomes overdue', sendsEmail: true },
  { eventType: 'leg_unassigned', label: 'Leg unassigned', description: 'When a leg is unassigned before pickup', sendsEmail: false },
];

export async function getNotificationPreferences(tenantId: string, userId: string) {
  const rows = await query<{ event_type: string; in_app: boolean; email: boolean }>(
    `SELECT event_type, in_app, email FROM notification_preferences
     WHERE tenant_id = $1 AND user_id = $2`,
    [tenantId, userId]
  );
  const stored = new Map(rows.map((r) => [r.event_type, r]));
  return NOTIFICATION_EVENTS.map((ev) => {
    const s = stored.get(ev.eventType);
    return {
      eventType: ev.eventType, label: ev.label, description: ev.description, sendsEmail: ev.sendsEmail,
      inApp: s ? s.in_app : true, email: s ? (ev.sendsEmail ? s.email : false) : ev.sendsEmail,
    };
  });
}

export async function updateNotificationPreferences(
  tenantId: string, userId: string,
  updates: { eventType: string; inApp: boolean; email: boolean }[]
) {
  for (const u of updates) {
    const cat = NOTIFICATION_EVENTS.find((e) => e.eventType === u.eventType);
    if (!cat) continue;
    await query(
      `INSERT INTO notification_preferences (tenant_id, user_id, event_type, in_app, email, updated_at)
       VALUES ($1, $2, $3, $4, $5, NOW())
       ON CONFLICT (tenant_id, user_id, event_type)
       DO UPDATE SET in_app = $4, email = $5, updated_at = NOW()`,
      [tenantId, userId, u.eventType, u.inApp, cat.sendsEmail ? u.email : true]
    );
  }
  return getNotificationPreferences(tenantId, userId);
}

async function prefEnabled(tenantId: string, userId: string, type: string, channel: 'in_app' | 'email') {
  const row = await queryOne<{ in_app: boolean; email: boolean }>(
    `SELECT in_app, email FROM notification_preferences WHERE tenant_id = $1 AND user_id = $2 AND event_type = $3`,
    [tenantId, userId, type]
  );
  if (!row) return true;
  return channel === 'in_app' ? row.in_app : row.email;
}

export async function emailChannelEnabled(tenantId: string, userId: string, type: string) {
  return prefEnabled(tenantId, userId, type, 'email');
}

export async function createNotification(input: CreateNotificationInput) {
  try {
    // B10/B16: check the in-app preference and insert in one statement. The
    // old code paid two sequential round-trips per driver notification.
    const inserted = await query<{ id: string }>(
      `INSERT INTO notifications (id, tenant_id, user_id, type, title, message, data, resource, resource_id)
       SELECT $1::uuid, $2::uuid, $3::uuid, $4::varchar, $5::varchar, $6::text, $7::jsonb, $8::varchar, $9::varchar
        WHERE NOT EXISTS (
          SELECT 1 FROM notification_preferences
           WHERE tenant_id = $2::uuid AND user_id = $3::uuid AND event_type = $4::varchar AND in_app = false
        )
       RETURNING id`,
      [
        uuid(), input.tenantId, input.userId, input.type,
        input.title, input.message || null,
        input.data ? JSON.stringify(input.data) : null,
        input.resource || null, input.resourceId || null,
      ]
    );
    if (!inserted || inserted.length === 0) return false;
    emitToUser(input.tenantId, input.userId, REALTIME_EVENTS.NOTIFICATION_NEW, {
      tenantId: input.tenantId, userId: input.userId, type: input.type,
      title: input.title, message: input.message || null,
      data: input.data || null, resource: input.resource || null,
      resourceId: input.resourceId || null,
    });
    return true;
  } catch (err) {
    logger.error({ err }, 'Failed to create notification');
    return false;
  }
}

/**
 * Create document expiry notifications for fleet managers.
 * Called periodically or on document creation/update.
 */
export async function createDocumentExpiryNotifications(tenantId: string) {
  const expiring = await query<any>(
    `SELECT d.*, b.plate_number, b.tenant_id
     FROM bus_documents d
     JOIN buses b ON b.id = d.bus_id
     WHERE d.tenant_id = $1 AND d.status = 'active'
       AND d.expiry_date IS NOT NULL
       AND d.expiry_date <= CURRENT_DATE + INTERVAL '30 days'
       AND d.expiry_date >= CURRENT_DATE
       AND NOT EXISTS (
         SELECT 1 FROM notifications n
         WHERE n.resource = 'bus_document'
           AND n.resource_id = d.id::text
           AND n.type = 'document_expiring'
       )`,
    [tenantId]
  );

  for (const doc of expiring) {
    const daysLeft = Math.ceil(
      (new Date(doc.expiry_date).getTime() - Date.now()) / 86400000
    );

    // Notify fleet managers
    const fleetManagers = await query<{ id: string; email: string; name: string }>(
      `SELECT u.id, u.email, u.name FROM users u
       JOIN user_roles ur ON ur.user_id = u.id
       JOIN roles r ON r.id = ur.role_id
       WHERE u.tenant_id = $1 AND r.name IN ('fleet_manager', 'company_admin', 'super_admin')`,
      [tenantId]
    );

    for (const user of fleetManagers) {
      await createNotification({
        tenantId,
        userId: user.id,
        type: 'document_expiring',
        title: `Document Expiring Soon`,
        message: `${doc.document_type} for ${doc.plate_number} expires in ${daysLeft} day(s)`,
        resource: 'bus_document',
        resourceId: doc.id,
      });
      if (user.email && (await emailChannelEnabled(tenantId, user.id, 'document_expiring'))) {
        sendEmailAsync({
          to: user.email,
          subject: `Document expiring: ${doc.document_type} — ${doc.plate_number}`,
          preheader: `${doc.document_type} for ${doc.plate_number} expires in ${daysLeft} day(s).`,
          heading: 'Vehicle document expiring soon',
          bodyHtml: `<p>Hi ${escapeHtml(user.name)},</p>
            <p>The following vehicle document is expiring in <strong>${daysLeft} day(s)</strong>:</p>
            <table role="presentation" cellpadding="0" cellspacing="0" style="width:100%;border-collapse:collapse;margin:4px 0 6px 0;">
              <tr><td style="padding:6px 0;font-size:12px;color:#64748b;width:140px;">Document type</td><td style="padding:6px 0;font-size:13px;color:#0f172a;">${escapeHtml(doc.document_type)}</td></tr>
              <tr><td style="padding:6px 0;font-size:12px;color:#64748b;width:140px;">Vehicle</td><td style="padding:6px 0;font-size:13px;color:#0f172a;">${escapeHtml(doc.plate_number)}</td></tr>
              <tr><td style="padding:6px 0;font-size:12px;color:#64748b;width:140px;">Expiry date</td><td style="padding:6px 0;font-size:13px;color:#0f172a;">${escapeHtml(doc.expiry_date ? new Date(doc.expiry_date + 'T00:00:00').toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' }) : '—')}</td></tr>
            </table>
            <p>Please renew this document before the expiry date to keep the vehicle compliant and on the road.</p>`,
          action: {
            label: 'Open fleet documents',
            url: `${config.appUrl}/dashboard/fleet`,
          },
          note: 'This is a courtesy reminder. Regular document checks are recommended for all active vehicles.',
        });
      }
    }
  }

  return expiring.length;
}

/**
 * Create driver document expiry notifications for HR and dispatch.
 * Scans all active drivers' documents (license, iqama, medical, etc.) and
 * creates notifications for documents that are already expired or expiring
 * within licenseWarningDays from tenant settings.
 * Called daily by the scheduled job.
 */
export async function createDriverDocumentExpiryNotifications(tenantId: string) {
  const settings = await getTripSettings(tenantId);
  const warningDays = settings.licenseWarningDays;

  const expiring = await query<any>(
    `SELECT d.*, u.name AS driver_name, u.email AS driver_email,
            dr.employee_code AS driver_employee_code
     FROM driver_documents d
     JOIN drivers dr ON dr.id = d.driver_id
     JOIN users u ON u.id = dr.user_id
     WHERE dr.tenant_id = $1 AND dr.deleted_at IS NULL AND dr.status = 'active'
       AND d.expiry_date IS NOT NULL
       AND d.expiry_date <= CURRENT_DATE + $2::integer
       AND NOT EXISTS (
         SELECT 1 FROM notifications n
         WHERE n.resource = 'driver_document'
           AND n.resource_id = d.id::text
           AND n.type = 'document_expiring'
           AND n.created_at > CURRENT_DATE - INTERVAL '7 days'
       )`,
    [tenantId, warningDays]
  );

  for (const doc of expiring) {
    const daysLeft = Math.ceil(
      (new Date(doc.expiry_date).getTime() - Date.now()) / 86400000
    );
    const isExpired = daysLeft < 0;

    // Notify HR, dispatch, and fleet managers
    const recipients = await query<{ id: string; email: string; name: string }>(
      `SELECT u.id, u.email, u.name FROM users u
       JOIN user_roles ur ON ur.user_id = u.id
       JOIN roles r ON r.id = ur.role_id
       WHERE u.tenant_id = $1 AND r.name IN ('hr_manager', 'company_admin', 'super_admin', 'operations_manager', 'fleet_manager')`,
      [tenantId]
    );

    for (const user of recipients) {
      await createNotification({
        tenantId,
        userId: user.id,
        type: 'document_expiring',
        title: isExpired
          ? `Driver Document Expired`
          : `Driver Document Expiring Soon`,
        message: `${escapeHtml(doc.document_type)} for ${escapeHtml(doc.driver_name)} (${doc.driver_employee_code || '—'}) expires${isExpired ? 'ed' : ` in ${daysLeft} day(s)`}`,
        resource: 'driver_document',
        resourceId: doc.id,
      });
      if (user.email && (await emailChannelEnabled(tenantId, user.id, 'document_expiring'))) {
        sendEmailAsync({
          to: user.email,
          subject: isExpired
            ? `Driver document expired: ${doc.document_type} — ${doc.driver_name}`
            : `Driver document expiring: ${doc.document_type} — ${doc.driver_name}`,
          preheader: `${doc.document_type} for ${doc.driver_name} expires${isExpired ? 'ed' : ` in ${daysLeft} day(s)`}.`,
          heading: isExpired ? 'Driver document expired' : 'Driver document expiring soon',
          bodyHtml: `<p>Hi ${escapeHtml(user.name)},</p>
            <p>The following driver document ${isExpired ? 'has expired' : `expires in <strong>${daysLeft} day(s)</strong>`}:</p>
            <table role="presentation" cellpadding="0" cellspacing="0" style="width:100%;border-collapse:collapse;margin:4px 0 6px 0;">
              <tr><td style="padding:6px 0;font-size:12px;color:#64748b;width:140px;">Document type</td><td style="padding:6px 0;font-size:13px;color:#0f172a;">${escapeHtml(doc.document_type)}</td></tr>
              <tr><td style="padding:6px 0;font-size:12px;color:#64748b;width:140px;">Driver</td><td style="padding:6px 0;font-size:13px;color:#0f172a;">${escapeHtml(doc.driver_name)}</td></tr>
              <tr><td style="padding:6px 0;font-size:12px;color:#64748b;width:140px;">Employee code</td><td style="padding:6px 0;font-size:13px;color:#0f172a;">${escapeHtml(doc.driver_employee_code || '—')}</td></tr>
              <tr><td style="padding:6px 0;font-size:12px;color:#64748b;width:140px;">Expiry date</td><td style="padding:6px 0;font-size:13px;color:#0f172a;">${escapeHtml(doc.expiry_date ? new Date(doc.expiry_date + 'T00:00:00').toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' }) : '—')}</td></tr>
            </table>
            <p>Please ${isExpired ? 'renew immediately' : 'renew before the expiry date'} to keep the driver compliant.</p>`,
          action: {
            label: 'Open driver documents',
            url: `${config.appUrl}/dashboard/drivers`,
          },
          note: 'This is a courtesy reminder. Regular document checks are recommended for all active drivers.',
        });
      }
    }
  }

  return expiring.length;
}
