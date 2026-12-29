import { v4 as uuid } from 'uuid';
import { query, queryOne } from '../db';
import { config } from '../config';
import { NotFoundError } from '../utils/errors';
import { logger } from '../utils/logger';
import { createNotification } from './notificationService';
import { sendEmailDetailed, type EmailAttachment } from './emailService';
import {
  ensureProgrammeConfirmationDocument,
  ensureWorkOrderDocument,
  generateProgrammeConfirmationPdfFile,
  generateWorkOrderPdfFile,
  normalizeDocumentLanguage,
  type LegDocumentLanguage,
} from './legDocumentService';

/**
 * D23 — automatic leg messages + per-leg message log.
 *
 * Events: assignment_approved | time_changed | assignment_changed | leg_cancelled
 *
 * Flow for notifyLegEvent():
 *  1. Load the leg + trip (not deleted).
 *  2. Refresh the work order (required) and programme confirmation (best effort).
 *  3. Resolve recipients: active approved drivers (own + second + partner) and
 *     the agent (active portal users, else the agent customer email/phone).
 *  4. Insert one log row per (event_key, recipient) with ON CONFLICT DO NOTHING;
 *     a conflicting row means this event was already recorded/sent → skip.
 *  5. Deliver (in-app notification for users, email for user-less recipients
 *     with an email, otherwise record only) and mark the row sent/failed.
 *
 * The deterministic event key includes the current work order version and the
 * leg's updated_at marker, so repeating the call for the same change is a
 * no-op while a changed leg (new version) produces a new event key.
 */

export type LegEventType = 'assignment_approved' | 'time_changed' | 'assignment_changed' | 'leg_cancelled';

export const LEG_EVENT_TYPES: LegEventType[] = [
  'assignment_approved',
  'time_changed',
  'assignment_changed',
  'leg_cancelled',
];

export interface NotifyLegEventInput {
  legId: string;
  eventType: LegEventType;
  /** Override the derived deterministic key (optional). */
  eventKey?: string;
  actorId?: string | null;
  language?: LegDocumentLanguage;
}

export interface LegMessageRow {
  id: string;
  tripId: string | null;
  tripLegId: string | null;
  eventKey: string;
  eventType: string | null;
  recipientType: string;
  recipientKey: string;
  recipientName: string | null;
  channel: string;
  status: string;
  error: string | null;
  language: LegDocumentLanguage;
  documentVersion: number | null;
  payload: Record<string, unknown>;
  createdAt: unknown;
  /** 1 for the initial send; each resend attempt appended to payload.attempts adds one. */
  attempts: number;
}

export interface NotifyLegEventResult {
  eventKey: string | null;
  documents: {
    workOrderVersion: number | null;
    confirmationVersion: number | null;
  };
  sent: LegMessageRow[];
  skipped: number;
  failed: number;
}

interface MessageRecipient {
  recipientType: 'driver' | 'agent';
  recipientKey: string;
  recipientName: string;
  userId: string | null;
  email: string | null;
  phone: string | null;
}

type MessageChannel = 'in_app' | 'email' | 'log';

// ─── Helpers ───

function text(value: unknown): string | null {
  if (value === null || value === undefined) return null;
  const s = String(value).trim();
  return s.length > 0 ? s : null;
}

function toNum(value: unknown): number | null {
  if (value === null || value === undefined || value === '') return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

function isoMarker(value: unknown): string {
  if (value === null || value === undefined || value === '') return '';
  return value instanceof Date ? value.toISOString() : String(value);
}

function trimClock(value: unknown): string | null {
  if (value === null || value === undefined || value === '') return null;
  const s = String(value);
  const part = s.includes('T') ? s.split('T')[1] || '' : s;
  const m = part.match(/^(\d{1,2}):(\d{2})/);
  return m ? `${m[1].padStart(2, '0')}:${m[2]}` : s;
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function parsePayload(value: unknown): Record<string, unknown> {
  if (value && typeof value === 'object' && !Array.isArray(value)) {
    return value as Record<string, unknown>;
  }
  if (typeof value === 'string') {
    try {
      const parsed = JSON.parse(value);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        return parsed as Record<string, unknown>;
      }
    } catch {
      // ignore malformed payload
    }
  }
  return {};
}

function driverWorkOrderPdfUrl(legId: string): string {
  return `/api/v1/leg-documents/driver/legs/${legId}/work-order/pdf`;
}

function agentProgrammePdfUrl(tripId: string): string {
  return `/api/v1/leg-documents/agent/trips/${tripId}/programme-confirmation/pdf`;
}

/**
 * D23: PDF links must be reachable with the recipient's role (drivers and
 * agents cannot call the office-only document endpoints). Stored payload URLs
 * are reused on resend; legacy/foreign URLs are upgraded to the role URL.
 */
function recipientPdfUrls(args: {
  recipientType: string;
  legId: string;
  tripId: string;
  storedPdfUrl?: unknown;
  storedConfirmationPdfUrl?: unknown;
}): { pdfUrl?: string; confirmationPdfUrl?: string } {
  if (args.recipientType === 'driver') {
    const stored = text(args.storedPdfUrl);
    if (stored && stored.startsWith('/api/v1/leg-documents/driver/')) return { pdfUrl: stored };
    if (args.legId) return { pdfUrl: driverWorkOrderPdfUrl(args.legId) };
    return stored ? { pdfUrl: stored } : {};
  }
  const stored = text(args.storedConfirmationPdfUrl);
  if (stored && stored.startsWith('/api/v1/leg-documents/agent/')) {
    return { confirmationPdfUrl: stored };
  }
  if (args.tripId) return { confirmationPdfUrl: agentProgrammePdfUrl(args.tripId) };
  return stored ? { confirmationPdfUrl: stored } : {};
}

function notificationTypeFor(eventType: string): string {
  return `leg_${eventType}`.slice(0, 50);
}

function channelFor(recipient: MessageRecipient): MessageChannel {
  if (recipient.userId) return 'in_app';
  if (recipient.email) return 'email';
  return 'log';
}

// ─── Message templates (EN + AR) ───

export interface LegMessageContentInput {
  eventType: LegEventType;
  language: LegDocumentLanguage;
  legCode: string;
  tripNumber?: string | null;
  origin?: string | null;
  destination?: string | null;
  legDate?: string | null;
  departureTime?: string | null;
  workOrderVersion?: number | null;
}

export function buildLegMessageContent(input: LegMessageContentInput): { title: string; message: string } {
  const { eventType, language, legCode } = input;
  const titles: Record<LegEventType, Record<LegDocumentLanguage, string>> = {
    assignment_approved: {
      en: `Your leg ${legCode} is confirmed`,
      ar: `تم تأكيد رحلتك ${legCode}`,
    },
    time_changed: {
      en: `Time changed for leg ${legCode}`,
      ar: `تم تغيير وقت الرحلة ${legCode}`,
    },
    assignment_changed: {
      en: `Vehicle or driver changed for leg ${legCode}`,
      ar: `تم تغيير المركبة أو السائق للرحلة ${legCode}`,
    },
    leg_cancelled: {
      en: `Leg ${legCode} was cancelled`,
      ar: `تم إلغاء الرحلة ${legCode}`,
    },
  };
  const title = (titles[eventType] || titles.assignment_changed)[language];

  const route = [text(input.origin), text(input.destination)].filter(Boolean).join(' → ');
  const when = [text(input.legDate), trimClock(input.departureTime)].filter(Boolean).join(' ');
  const version = input.workOrderVersion != null ? Number(input.workOrderVersion) : null;

  const lines: string[] = [];
  if (language === 'ar') {
    const first = [input.tripNumber ? `الرحلة ${input.tripNumber}` : null, route || null, when || null]
      .filter(Boolean)
      .join(' · ');
    if (first) lines.push(first);
    if (eventType === 'leg_cancelled') lines.push('تم إلغاء هذه الرحلة.');
    lines.push(
      version != null
        ? `مرفق أمر العمل الإصدار ${version} (يمكن تنزيله من التطبيق).`
        : 'أمر العمل المحدّث متاح في التطبيق.',
    );
  } else {
    const first = [input.tripNumber ? `Trip ${input.tripNumber}` : null, route || null, when || null]
      .filter(Boolean)
      .join(' · ');
    if (first) lines.push(first);
    if (eventType === 'leg_cancelled') lines.push('This leg has been cancelled.');
    lines.push(
      version != null
        ? `Work order v${version} attached (download in the app).`
        : 'The updated work order is available in the app.',
    );
  }

  return { title, message: lines.join('\n') };
}

// ─── Recipient resolution ───

const LEG_EVENT_SQL = `
  SELECT tl.id, tl.leg_code, tl.leg_no, tl.trip_id, tl.leg_date, tl.departure_time, tl.arrival_time,
         tl.origin, tl.destination, tl.status, tl.updated_at,
         t.trip_number, t.trip_title, t.agent_id, t.agent, t.booking_id,
         c.name AS agent_customer_name, c.company_name AS agent_company_name,
         c.email AS agent_email, c.phone AS agent_phone,
         b.language AS booking_language
    FROM trip_legs tl
    JOIN trips t ON t.id = tl.trip_id AND t.tenant_id = tl.tenant_id AND t.deleted_at IS NULL
    LEFT JOIN customers c ON c.id = t.agent_id AND c.tenant_id = t.tenant_id AND c.deleted_at IS NULL
    LEFT JOIN bookings b ON b.id = t.booking_id AND b.tenant_id = t.tenant_id
   WHERE tl.id = $1 AND tl.tenant_id = $2
`;

const DRIVER_RECIPIENTS_SQL = `
  SELECT a.id AS assignment_id, a.driver_id, a.second_driver_id, a.partner_driver_id,
         du.id AS driver_user_id, du.name AS driver_name, du.email AS driver_email, du.phone AS driver_phone,
         su.id AS second_driver_user_id, su.name AS second_driver_name, su.email AS second_driver_email,
         su.phone AS second_driver_phone,
         pd.id AS partner_driver_row_id, pd.name AS partner_driver_name, pd.phone AS partner_driver_phone
    FROM trip_leg_assignments a
    LEFT JOIN users du ON du.id = a.driver_id AND du.tenant_id = a.tenant_id
    LEFT JOIN users su ON su.id = a.second_driver_id AND su.tenant_id = a.tenant_id
    LEFT JOIN partner_drivers pd ON pd.id = a.partner_driver_id AND pd.tenant_id = a.tenant_id
   WHERE a.trip_leg_id = $1 AND a.tenant_id = $2
     AND COALESCE(a.approval_status, 'approved') = 'approved'
   ORDER BY a.id
`;

async function loadDriverRecipients(tenantId: string, legId: string): Promise<MessageRecipient[]> {
  const rows =
    (await query<any>(DRIVER_RECIPIENTS_SQL, [legId, tenantId])) || [];
  const recipients: MessageRecipient[] = [];
  const seen = new Set<string>();
  const add = (recipient: MessageRecipient) => {
    const key = `${recipient.recipientType}:${recipient.recipientKey}`;
    if (seen.has(key)) return;
    seen.add(key);
    recipients.push(recipient);
  };

  for (const row of rows) {
    if (row.driver_id) {
      const userId = row.driver_user_id || row.driver_id;
      const userExists = Boolean(
        row.driver_user_id != null || row.driver_name != null || row.driver_email != null,
      );
      if (userExists) {
        add({
          recipientType: 'driver',
          recipientKey: `user:${userId}`,
          recipientName: text(row.driver_name) || 'Driver',
          userId,
          email: text(row.driver_email),
          phone: text(row.driver_phone),
        });
      }
    }
    if (row.second_driver_id) {
      const userId = row.second_driver_user_id || row.second_driver_id;
      const userExists = Boolean(
        row.second_driver_user_id != null ||
          row.second_driver_name != null ||
          row.second_driver_email != null,
      );
      if (userExists) {
        add({
          recipientType: 'driver',
          recipientKey: `user:${userId}`,
          recipientName: text(row.second_driver_name) || 'Driver',
          userId,
          email: text(row.second_driver_email),
          phone: text(row.second_driver_phone),
        });
      }
    }
    if (row.partner_driver_id) {
      add({
        recipientType: 'driver',
        recipientKey: `partner_driver:${row.partner_driver_id}`,
        recipientName: text(row.partner_driver_name) || 'Partner driver',
        userId: null,
        email: null,
        phone: text(row.partner_driver_phone),
      });
    }
  }
  return recipients;
}

async function loadAgentRecipients(tenantId: string, leg: any): Promise<MessageRecipient[]> {
  const agentId = text(leg.agent_id);
  if (!agentId) return [];
  const agentDisplay =
    text(leg.agent_company_name) || text(leg.agent_customer_name) || text(leg.agent) || 'Agent';

  // `users` has is_active (no deleted_at filter — keep parity with agent lookups).
  const users =
    (await query<any>(
      `SELECT id, name, email, phone
         FROM users
        WHERE tenant_id = $1 AND agent_id = $2 AND is_active = true
        ORDER BY name NULLS LAST, id`,
      [tenantId, agentId],
    )) || [];

  if (users.length > 0) {
    return users.map((u: any) => ({
      recipientType: 'agent' as const,
      recipientKey: `user:${u.id}`,
      recipientName: text(u.name) || agentDisplay,
      userId: u.id,
      email: text(u.email),
      phone: text(u.phone),
    }));
  }

  const email = text(leg.agent_email);
  const phone = text(leg.agent_phone);
  if (!email && !phone) return [];
  return [
    {
      recipientType: 'agent',
      recipientKey: `customer:${agentId}`,
      recipientName: agentDisplay,
      userId: null,
      email,
      phone,
    },
  ];
}

// ─── Delivery ───

interface DeliverInput {
  tenantId: string;
  legId: string;
  tripId: string;
  legCode: string;
  tripNumber?: string | null;
  eventType: LegEventType;
  eventKey: string;
  title: string;
  message: string;
  language: LegDocumentLanguage;
  workOrderVersion: number | null;
  confirmationVersion: number | null;
  recipient: MessageRecipient;
  /** Stored payload URLs (used on resend); falls back to role URLs. */
  pdfUrl?: string | null;
  confirmationPdfUrl?: string | null;
}

function buildDeliveryData(args: {
  legId: string;
  tripId: string;
  legCode: string;
  eventKey: string;
  eventType: LegEventType;
  workOrderVersion: number | null;
  confirmationVersion: number | null;
  recipientType: string;
  pdfUrls: { pdfUrl?: string; confirmationPdfUrl?: string };
}): Record<string, unknown> {
  return {
    legId: args.legId,
    legCode: args.legCode,
    tripId: args.tripId,
    eventKey: args.eventKey,
    documentVersion: args.workOrderVersion,
    workOrderVersion: args.workOrderVersion,
    confirmationVersion: args.confirmationVersion,
    ...args.pdfUrls,
    // Drivers get the schedule page; agents get the agent portal.
    link: args.recipientType === 'driver' ? '/dashboard/schedules' : '/dashboard/agent',
    eventType: args.eventType,
  };
}

/**
 * Deliver one message to one recipient:
 *  - user account    → in-app notification (channel 'in_app')
 *  - no user + email → branded email with PDF links (channel 'email')
 *  - no user + phone → recorded only in the log (channel 'log')
 * Throws on delivery failure so the caller can record status = 'failed'.
 */
async function deliverMessage(input: DeliverInput): Promise<MessageChannel> {
  const { recipient } = input;
  const pdfUrls = recipientPdfUrls({
    recipientType: recipient.recipientType,
    legId: input.legId,
    tripId: input.tripId,
    storedPdfUrl: input.pdfUrl,
    storedConfirmationPdfUrl: input.confirmationPdfUrl,
  });
  const data = buildDeliveryData({
    legId: input.legId,
    tripId: input.tripId,
    legCode: input.legCode,
    eventKey: input.eventKey,
    eventType: input.eventType,
    workOrderVersion: input.workOrderVersion,
    confirmationVersion: input.confirmationVersion,
    recipientType: recipient.recipientType,
    pdfUrls,
  });

  if (recipient.userId) {
    const ok = await createNotification({
      tenantId: input.tenantId,
      userId: recipient.userId,
      type: notificationTypeFor(input.eventType),
      title: input.title,
      message: input.message,
      data,
      resource: 'trip_leg',
      resourceId: input.legId || undefined,
    });
    if (ok === false) throw new Error('In-app notification was not delivered');
    return 'in_app';
  }

  if (recipient.email) {
    const isArabic = input.language === 'ar';
    const isDriver = recipient.recipientType === 'driver';
    const actionLabel = isDriver
      ? isArabic
        ? 'فتح الجدول'
        : 'Open schedule'
      : isArabic
        ? 'فتح بوابة الوكيل'
        : 'Open agent portal';
    const actionUrl = `${String(config.appUrl || '').replace(/\/+$/, '')}${String(data.link)}`;
    const paragraphs = input.message.split('\n').map((line) => escapeHtml(line));
    const links: string[] = [];
    if (isDriver && typeof data.pdfUrl === 'string') {
      links.push(`Work order PDF: ${data.pdfUrl}`);
    }
    if (!isDriver && typeof data.confirmationPdfUrl === 'string') {
      links.push(`Programme confirmation PDF: ${data.confirmationPdfUrl}`);
    }
    const linksHtml =
      links.length > 0
        ? `<p style="font-size:12px;color:#475569;">${links.map(escapeHtml).join('<br>')}</p>`
        : '';
    const attachments: EmailAttachment[] = [];
    try {
      if (isDriver) {
        const { buffer, document } = await generateWorkOrderPdfFile(input.tenantId, input.legId);
        attachments.push({
          filename: `work-order-${input.legCode}-v${document.version}.pdf`,
          content: buffer,
          contentType: 'application/pdf',
        });
      } else {
        const { buffer, document } = await generateProgrammeConfirmationPdfFile(
          input.tenantId,
          input.tripId,
        );
        attachments.push({
          filename: `programme-confirmation-${input.tripNumber || 'trip'}-v${document.version}.pdf`,
          content: buffer,
          contentType: 'application/pdf',
        });
      }
    } catch (err) {
      logger.warn(
        { err, tenantId: input.tenantId, legId: input.legId, tripId: input.tripId },
        'Failed to generate PDF attachment for leg message; sending email without attachment',
      );
    }
    const result = await sendEmailDetailed({
      to: recipient.email,
      subject: input.title,
      preheader: input.message.split('\n')[0] || input.title,
      heading: input.title,
      bodyHtml: `<p>${paragraphs.join('</p><p>')}</p>${linksHtml}`,
      action: { label: actionLabel, url: actionUrl },
      note: isArabic ? 'رسالة تلقائية من نظام SEUM.' : 'Automated message from SEUM.',
      attachments: attachments.length > 0 ? attachments : undefined,
    });
    if (!result.ok) throw new Error(result.error || 'Email delivery failed');
    return 'email';
  }

  // No user account and no email on file: the log row is the delivery record.
  return 'log';
}

function mapLogRow(r: any): LegMessageRow {
  const payload = parsePayload(r.payload);
  const eventType =
    typeof payload.eventType === 'string' && payload.eventType
      ? payload.eventType
      : String(r.event_key || '').split(':')[0] || null;
  const attemptHistory = Array.isArray(payload.attempts) ? payload.attempts : [];
  return {
    id: r.id,
    tripId: r.trip_id ?? null,
    tripLegId: r.trip_leg_id ?? null,
    eventKey: r.event_key,
    eventType,
    recipientType: r.recipient_type,
    recipientKey: r.recipient_key,
    recipientName: r.recipient_name ?? null,
    channel: r.channel,
    status: r.status,
    error: r.error ?? null,
    language: normalizeDocumentLanguage(r.language),
    documentVersion: r.document_version != null ? Number(r.document_version) : null,
    payload,
    createdAt: r.created_at ?? null,
    attempts: attemptHistory.length > 0 ? attemptHistory.length + 1 : 1,
  };
}

async function updateLogRow(
  tenantId: string,
  logId: string,
  status: 'sent' | 'failed',
  error: string | null,
  payload: Record<string, unknown>,
): Promise<LegMessageRow | null> {
  const row = await queryOne<any>(
    `UPDATE leg_message_log
        SET status = $3, error = $4, payload = $5::jsonb
      WHERE id = $1 AND tenant_id = $2
      RETURNING *`,
    [logId, tenantId, status, error, JSON.stringify(payload)],
  );
  return row ? mapLogRow(row) : null;
}

// ─── Public API ───

/**
 * Notify the agent and the leg's drivers about a leg event. Idempotent per
 * (event, leg state): re-running for the same change skips every recipient.
 */
export async function notifyLegEvent(
  tenantId: string,
  input: NotifyLegEventInput,
): Promise<NotifyLegEventResult> {
  const leg = await queryOne<any>(LEG_EVENT_SQL, [input.legId, tenantId]);
  if (!leg) {
    return {
      eventKey: null,
      documents: { workOrderVersion: null, confirmationVersion: null },
      sent: [],
      skipped: 1,
      failed: 0,
    };
  }

  const legId = String(leg.id);
  const tripId = String(leg.trip_id);
  const language = normalizeDocumentLanguage(input.language ?? leg.booking_language ?? 'en');
  const actorId = input.actorId ?? null;

  // Work order is required for a stable versioned event key.
  const workOrder = await ensureWorkOrderDocument(tenantId, legId, { language, actorId });
  const workOrderVersion = Number(workOrder.version);
  let confirmationVersion: number | null = null;
  try {
    const confirmation = await ensureProgrammeConfirmationDocument(tenantId, tripId, { language, actorId });
    confirmationVersion = Number(confirmation.version);
  } catch (err) {
    logger.warn({ err, tenantId, tripId }, 'Failed to refresh programme confirmation before leg message');
  }

  const legUpdatedAt = isoMarker(leg.updated_at);
  const derivedKey = `${input.eventType}:leg:${legId}:wo${workOrderVersion}:${legUpdatedAt}`;
  const eventKey = String(input.eventKey || derivedKey).slice(0, 120);

  const legCode =
    text(leg.leg_code) ||
    (leg.trip_number && leg.leg_no != null ? `${leg.trip_number}-S${leg.leg_no}` : null) ||
    'Leg';
  const tripNumber = text(leg.trip_number);
  const content = buildLegMessageContent({
    eventType: input.eventType,
    language,
    legCode,
    tripNumber,
    origin: text(leg.origin),
    destination: text(leg.destination),
    legDate: leg.leg_date ? String(leg.leg_date).slice(0, 10) : null,
    departureTime: leg.departure_time ?? null,
    workOrderVersion,
  });

  const driverRecipients = await loadDriverRecipients(tenantId, legId);
  const agentRecipients = await loadAgentRecipients(tenantId, leg);
  const recipients = [...driverRecipients, ...agentRecipients];

  const sent: LegMessageRow[] = [];
  let skipped = 0;
  let failed = 0;

  for (const recipient of recipients) {
    const channel = channelFor(recipient);
    const pdfUrls = recipientPdfUrls({ recipientType: recipient.recipientType, legId, tripId });
    const payload: Record<string, unknown> = {
      title: content.title,
      message: content.message,
      documentVersion: workOrderVersion,
      workOrderVersion,
      confirmationVersion,
      eventType: input.eventType,
      legCode,
      tripNumber,
      ...pdfUrls,
    };

    const inserted = await queryOne<any>(
      `INSERT INTO leg_message_log
         (id, tenant_id, trip_id, trip_leg_id, event_key, recipient_type, recipient_key, recipient_name,
          channel, status, language, document_version, payload)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, 'pending', $10, $11, $12::jsonb)
       ON CONFLICT (tenant_id, event_key, recipient_type, recipient_key) DO NOTHING
       RETURNING *`,
      [
        uuid(),
        tenantId,
        tripId,
        legId,
        eventKey,
        recipient.recipientType,
        recipient.recipientKey,
        recipient.recipientName,
        channel,
        language,
        workOrderVersion,
        JSON.stringify(payload),
      ],
    );

    // Already recorded/sent for this event + recipient → never send twice.
    if (!inserted) {
      skipped += 1;
      continue;
    }

    try {
      await deliverMessage({
        tenantId,
        legId,
        tripId,
        legCode,
        tripNumber,
        eventType: input.eventType,
        eventKey,
        title: content.title,
        message: content.message,
        language,
        workOrderVersion,
        confirmationVersion,
        recipient,
        pdfUrl: pdfUrls.pdfUrl ?? null,
        confirmationPdfUrl: pdfUrls.confirmationPdfUrl ?? null,
      });
      const updated = await updateLogRow(tenantId, inserted.id, 'sent', null, payload);
      sent.push(updated || mapLogRow({ ...inserted, status: 'sent', error: null, payload }));
    } catch (err) {
      failed += 1;
      const errorMessage = err instanceof Error ? err.message : String(err);
      await updateLogRow(tenantId, inserted.id, 'failed', errorMessage, payload);
      logger.warn(
        { err, tenantId, legId, eventKey, recipientKey: recipient.recipientKey },
        'Leg message delivery failed',
      );
    }
  }

  return {
    eventKey,
    documents: { workOrderVersion, confirmationVersion },
    sent,
    skipped,
    failed,
  };
}

/** Message log for a leg, newest first. */
export async function listLegMessages(tenantId: string, legId: string): Promise<LegMessageRow[]> {
  const rows = await query<any>(
    `SELECT * FROM leg_message_log
      WHERE tenant_id = $1 AND trip_leg_id = $2
      ORDER BY created_at DESC, id DESC`,
    [tenantId, legId],
  );
  return (rows || []).map(mapLogRow);
}

/**
 * Send a logged message again to the same recipient, recording every attempt
 * in payload.attempts. User recipients are re-checked for existence + active
 * status. Returns the updated log row (404 when the log does not exist).
 */
export async function resendLegMessage(
  tenantId: string,
  logId: string,
  actorId: string | null,
): Promise<LegMessageRow> {
  const row = await queryOne<any>(
    `SELECT * FROM leg_message_log WHERE id = $1 AND tenant_id = $2`,
    [logId, tenantId],
  );
  if (!row) throw new NotFoundError('Message log not found');

  const payload = parsePayload(row.payload);
  const eventType = (typeof payload.eventType === 'string' && payload.eventType
    ? payload.eventType
    : String(row.event_key || '').split(':')[0] || 'assignment_approved') as LegEventType;
  const language = normalizeDocumentLanguage(row.language);
  const legId = row.trip_leg_id ? String(row.trip_leg_id) : '';
  const tripId = row.trip_id ? String(row.trip_id) : '';
  const legCode = text(payload.legCode) || legId || 'Leg';
  const tripNumber = text(payload.tripNumber);
  const workOrderVersion = toNum(payload.workOrderVersion ?? payload.documentVersion ?? row.document_version);
  const confirmationVersion = toNum(payload.confirmationVersion);

  let title = text(payload.title);
  let message = text(payload.message);
  if (!title || !message) {
    const fallback = buildLegMessageContent({
      eventType,
      language,
      legCode,
      tripNumber,
      workOrderVersion,
    });
    title = title || fallback.title;
    message = message || fallback.message;
  }

  const recipientType = String(row.recipient_type);
  const recipientKey = String(row.recipient_key);
  const recipientName = text(row.recipient_name) || 'Recipient';
  const eventKey = String(row.event_key);
  const roleRecipientType = recipientType === 'agent' ? 'agent' : 'driver';
  // Resends reuse the role-appropriate URLs stored in the payload (legacy
  // office-only URLs are upgraded to the recipient-scoped endpoints).
  const storedPdfUrl = text(payload.pdfUrl);
  const storedConfirmationPdfUrl = text(payload.confirmationPdfUrl);

  let status: 'sent' | 'failed' = 'sent';
  let error: string | null = null;

  try {
    if (recipientKey.startsWith('user:')) {
      const userId = recipientKey.slice('user:'.length);
      const user = await queryOne<any>(
        `SELECT id, name, email, phone, is_active FROM users WHERE id = $1 AND tenant_id = $2`,
        [userId, tenantId],
      );
      if (!user || user.is_active === false) {
        throw new Error('Recipient user not found or inactive');
      }
      const recipient: MessageRecipient = {
        recipientType: roleRecipientType,
        recipientKey,
        recipientName: text(user.name) || recipientName,
        userId,
        email: text(user.email),
        phone: text(user.phone),
      };
      await deliverMessage({
        tenantId,
        legId,
        tripId,
        legCode,
        tripNumber,
        eventType,
        eventKey,
        title,
        message,
        language,
        workOrderVersion,
        confirmationVersion,
        recipient,
        pdfUrl: storedPdfUrl,
        confirmationPdfUrl: storedConfirmationPdfUrl,
      });
    } else if (recipientKey.startsWith('customer:')) {
      const agentId = recipientKey.slice('customer:'.length);
      const customer = await queryOne<any>(
        `SELECT id, name, company_name, email, phone
           FROM customers
          WHERE id = $1 AND tenant_id = $2 AND deleted_at IS NULL`,
        [agentId, tenantId],
      );
      const email = text(customer?.email);
      if (email) {
        await deliverMessage({
          tenantId,
          legId,
          tripId,
          legCode,
          tripNumber,
          eventType,
          eventKey,
          title,
          message,
          language,
          workOrderVersion,
          confirmationVersion,
          recipient: {
            recipientType: 'agent',
            recipientKey,
            recipientName: text(customer?.company_name) || text(customer?.name) || recipientName,
            userId: null,
            email,
            phone: text(customer?.phone),
          },
          pdfUrl: storedPdfUrl,
          confirmationPdfUrl: storedConfirmationPdfUrl,
        });
      }
      // No email on file → recorded as a successful log-only attempt.
    }
    // partner_driver:<id> (and any other user-less key) has no email channel:
    // the new attempt is recorded in the log only.
  } catch (err) {
    status = 'failed';
    error = err instanceof Error ? err.message : String(err);
  }

  const attempts = Array.isArray(payload.attempts) ? payload.attempts.slice() : [];
  const attempt: Record<string, unknown> = {
    at: new Date().toISOString(),
    by: actorId ?? null,
    status,
  };
  if (error) attempt.error = error;
  attempts.push(attempt);

  const resolvedUrls = recipientPdfUrls({
    recipientType: roleRecipientType,
    legId,
    tripId,
    storedPdfUrl,
    storedConfirmationPdfUrl,
  });
  const {
    pdfUrl: _legacyPdfUrl,
    confirmationPdfUrl: _legacyConfirmationPdfUrl,
    ...payloadRest
  } = payload;
  const nextPayload: Record<string, unknown> = {
    ...payloadRest,
    ...resolvedUrls,
    title,
    message,
    eventType,
    documentVersion: workOrderVersion,
    workOrderVersion,
    confirmationVersion,
    legCode,
    tripNumber,
    attempts,
  };

  const updated = await queryOne<any>(
    `UPDATE leg_message_log
        SET status = $3, error = $4, payload = $5::jsonb
      WHERE id = $1 AND tenant_id = $2
      RETURNING *`,
    [logId, tenantId, status, error, JSON.stringify(nextPayload)],
  );
  if (!updated) throw new NotFoundError('Message log not found');
  return mapLogRow(updated);
}
