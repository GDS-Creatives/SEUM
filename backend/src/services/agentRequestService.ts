import { query, queryOne } from '../db';
import { createAuditLog } from '../middleware/audit';
import { ConflictError, NotFoundError, ValidationError } from '../utils/errors';
import * as bookingService from './bookingService';
import { createNotification } from './notificationService';
import type { AgentRequestDecisionInput, AgentRequestListQuery } from '../validators/agentPortal';

/**
 * D9 — office side of the agent portal requests: agents submit new booking or
 * change requests; the office lists them and approves/rejects with a note.
 * Approving a `new_booking` request creates a draft (programme) booking owned
 * by the agent, ready to be reviewed and confirmed in the normal flow.
 */

function parseObject(value: any): Record<string, any> {
  if (!value) return {};
  if (typeof value === 'object') return value;
  if (typeof value === 'string') {
    try {
      const parsed = JSON.parse(value);
      return parsed && typeof parsed === 'object' ? parsed : {};
    } catch {
      return {};
    }
  }
  return {};
}

function mapOfficeRequest(r: any) {
  return {
    id: r.id,
    requestType: r.request_type,
    status: r.status,
    agentId: r.agent_id,
    agentName: r.agent_name || null,
    bookingId: r.booking_id || null,
    tripId: r.trip_id || null,
    bookingReference: r.booking_reference || null,
    tripNumber: r.trip_number || null,
    requestedBy: r.requested_by || null,
    requestedByName: r.requested_by_name || null,
    payload: parseObject(r.payload),
    reason: r.reason || null,
    decisionNote: r.decision_note || null,
    decidedBy: r.decided_by || null,
    decidedAt: r.decided_at || null,
    createdAt: r.created_at,
    updatedAt: r.updated_at || r.created_at || null,
  };
}

const OFFICE_SELECT = `
  SELECT ar.*, COALESCE(c.company_name, c.name) AS agent_name,
         b.booking_reference, t.trip_number, u.name AS requested_by_name
    FROM agent_requests ar
    LEFT JOIN customers c ON c.id = ar.agent_id AND c.tenant_id = ar.tenant_id
    LEFT JOIN bookings b ON b.id = ar.booking_id AND b.tenant_id = ar.tenant_id
    LEFT JOIN trips t ON t.id = ar.trip_id AND t.tenant_id = ar.tenant_id
    LEFT JOIN users u ON u.id = ar.requested_by
`;

export async function listAgentRequests(tenantId: string, params: AgentRequestListQuery) {
  const conditions = ['ar.tenant_id = $1'];
  const values: any[] = [tenantId];
  if (params.status) {
    conditions.push('ar.status = $2');
    values.push(params.status);
  }
  const rows = await query<any>(
    `${OFFICE_SELECT}
      WHERE ${conditions.join(' AND ')}
      ORDER BY CASE WHEN ar.status = 'pending' THEN 0 ELSE 1 END, ar.created_at DESC`,
    values,
  );
  return rows.map(mapOfficeRequest);
}

async function getOfficeRequest(tenantId: string, requestId: string) {
  const row = await queryOne<any>(
    `${OFFICE_SELECT} WHERE ar.id = $1 AND ar.tenant_id = $2`,
    [requestId, tenantId],
  );
  return row ? mapOfficeRequest(row) : null;
}

/** Tell the agent's portal logins about a decision (best-effort). */
async function notifyAgentRequestDecision(
  tenantId: string,
  agentId: string,
  input: { requestId: string; approved: boolean; message: string; bookingId?: string | null; tripId?: string | null },
) {
  try {
    const portalUsers = await query<any>(
      `SELECT id FROM users WHERE tenant_id = $1 AND agent_id = $2 AND is_active = true`,
      [tenantId, agentId],
    );
    for (const user of portalUsers || []) {
      await createNotification({
        tenantId,
        userId: user.id,
        type: input.approved ? 'agent_request_approved' : 'agent_request_rejected',
        title: input.approved ? 'Request approved' : 'Request rejected',
        message: input.message,
        data: {
          requestId: input.requestId,
          bookingId: input.bookingId || null,
          tripId: input.tripId || null,
          link: '/dashboard/agent',
        },
        resource: 'agent_request',
        resourceId: input.requestId,
      });
    }
  } catch {
    // Notification delivery is best-effort — never undo a decided request.
  }
}

export async function approveAgentRequest(
  tenantId: string,
  requestId: string,
  actor: { userId: string; ipAddress?: string | null; userAgent?: string | null },
  input?: AgentRequestDecisionInput,
) {
  const row = await queryOne<any>(
    'SELECT * FROM agent_requests WHERE id = $1 AND tenant_id = $2',
    [requestId, tenantId],
  );
  if (!row) throw new NotFoundError('Request not found');
  if (row.status !== 'pending') throw new ConflictError('Request has already been decided');

  const note = (input?.decisionNote || input?.reason || '').trim() || null;

  // Claim the request atomically BEFORE any side effect so two approvers can
  // never both create a draft booking for the same request.
  const claimed = await queryOne<any>(
    `UPDATE agent_requests
        SET status = 'approved', decision_note = $3, decided_by = $4, decided_at = NOW(), updated_at = NOW()
      WHERE id = $1 AND tenant_id = $2 AND status = 'pending'
      RETURNING id`,
    [requestId, tenantId, note, actor.userId],
  );
  if (!claimed) throw new ConflictError('Request has already been decided');

  const revertClaim = async () => {
    try {
      await query(
        `UPDATE agent_requests
            SET status = 'pending', decision_note = NULL, decided_by = NULL, decided_at = NULL, updated_at = NOW()
          WHERE id = $1 AND tenant_id = $2 AND status = 'approved'`,
        [requestId, tenantId],
      );
    } catch {
      // Best-effort compensation.
    }
  };

  const payload = parseObject(row.payload);
  let bookingId: string | null = row.booking_id || null;
  let decisionMessage = '';

  if (row.request_type === 'new_booking') {
    const bookingType = payload.bookingType === 'seat' ? 'seat' : 'programme';
    const notes = [
      payload.notes ? String(payload.notes) : null,
      note ? `Office note: ${note}` : null,
    ].filter(Boolean).join('\n');
    const bookingInput: any = {
      customer_id: row.agent_id,
      booking_type: bookingType,
      trip_id: payload.tripId || row.trip_id || null,
      total_amount: 0,
      paid_amount: 0,
      channel: 'b2b_portal',
      notes: notes || undefined,
    };
    if (bookingType === 'programme') {
      const pax = Number(payload.noOfPax);
      const numberOfPassengers = Number.isFinite(pax) && pax > 0 ? Math.round(pax) : 1;
      bookingInput.number_of_passengers = numberOfPassengers;
      bookingInput.group_name = payload.groupName || null;
      bookingInput.group_no = payload.groupNo || null;
      bookingInput.nusuk_group_no = payload.nusukGroupNo || null;
      bookingInput.supervisor_name = payload.supervisorName || null;
      bookingInput.supervisor_phone = payload.supervisorPhone || null;
      bookingInput.flights = Array.isArray(payload.flights) ? payload.flights : [];
      bookingInput.hotels = Array.isArray(payload.hotels) ? payload.hotels : [];
      bookingInput.language = payload.language === 'ar' ? 'ar' : 'en';
      bookingInput.programme_json = {
        noOfPax: numberOfPassengers,
        vehicleType: payload.vehicleType || null,
        vehicleCount: payload.vehicleCount ? Number(payload.vehicleCount) : undefined,
        ...(Array.isArray(payload.legs) ? { legs: payload.legs } : {}),
        requestId: row.id,
      };
    }
    try {
      const created: any = await bookingService.createBooking(tenantId, bookingInput);
      if (created?.id) {
        bookingId = created.id;
        await query(
          `UPDATE agent_requests SET booking_id = $3, updated_at = NOW() WHERE id = $1 AND tenant_id = $2`,
          [requestId, tenantId, bookingId],
        );
      }
    } catch (err: any) {
      await revertClaim();
      throw new ValidationError([{
        field: 'payload',
        message: err?.message || 'Could not create the booking draft from this request',
      }]);
    }
    decisionMessage = `Your booking request was approved${bookingId ? ' and a draft booking was created' : ''}.${note ? ` Office note: ${note}` : ''}`;
  } else if (row.request_type === 'change_request') {
    const detail = typeof payload.changes === 'string'
      ? payload.changes
      : payload.changes && typeof payload.changes === 'object'
        ? JSON.stringify(payload.changes)
        : String(payload.notes || payload.description || '').trim();
    const line = `Agent change request approved (${String(row.id).slice(0, 8)})${detail ? `: ${detail}` : ''}${note ? ` — ${note}` : ''}`;
    try {
      if (row.booking_id) {
        await query(
          `UPDATE bookings
              SET notes = CASE WHEN notes IS NULL OR notes = '' THEN $3 ELSE notes || E'\n' || $3 END,
                  updated_at = NOW()
            WHERE id = $1 AND tenant_id = $2 AND deleted_at IS NULL`,
          [row.booking_id, tenantId, line],
        );
      }
      if (row.trip_id) {
        await query(
          `UPDATE trips
              SET notes = CASE WHEN notes IS NULL OR notes = '' THEN $3 ELSE notes || E'\n' || $3 END,
                  updated_at = NOW()
            WHERE id = $1 AND tenant_id = $2 AND deleted_at IS NULL`,
          [row.trip_id, tenantId, line],
        );
      }
    } catch (err: any) {
      await revertClaim();
      throw new ValidationError([{
        field: 'payload',
        message: err?.message || 'Could not apply the change request',
      }]);
    }
    decisionMessage = `Your change request was approved.${note ? ` Office note: ${note}` : ''}`;
  }

  await createAuditLog({
    tenantId,
    actorId: actor.userId,
    action: 'agent.request.approve',
    resource: 'agent_requests',
    resourceId: requestId,
    oldValue: { status: 'pending' },
    newValue: { status: 'approved', decisionNote: note, bookingId },
    ipAddress: actor.ipAddress || null,
    userAgent: actor.userAgent || null,
  });
  await notifyAgentRequestDecision(tenantId, row.agent_id, {
    requestId,
    approved: true,
    message: decisionMessage,
    bookingId,
    tripId: row.trip_id || null,
  });
  return getOfficeRequest(tenantId, requestId);
}

export async function rejectAgentRequest(
  tenantId: string,
  requestId: string,
  actor: { userId: string; ipAddress?: string | null; userAgent?: string | null },
  input?: AgentRequestDecisionInput,
) {
  const note = (input?.decisionNote || input?.reason || '').trim();
  if (!note) {
    throw new ValidationError([{ field: 'reason', message: 'A reason is required to reject a request' }]);
  }
  const row = await queryOne<any>(
    'SELECT id, status, agent_id, booking_id, trip_id FROM agent_requests WHERE id = $1 AND tenant_id = $2',
    [requestId, tenantId],
  );
  if (!row) throw new NotFoundError('Request not found');
  if (row.status !== 'pending') throw new ConflictError('Request has already been decided');

  const updated = await queryOne<any>(
    `UPDATE agent_requests
        SET status = 'rejected', decision_note = $3, decided_by = $4, decided_at = NOW(), updated_at = NOW()
      WHERE id = $1 AND tenant_id = $2 AND status = 'pending'
      RETURNING id`,
    [requestId, tenantId, note, actor.userId],
  );
  if (!updated) throw new ConflictError('Request has already been decided');

  await createAuditLog({
    tenantId,
    actorId: actor.userId,
    action: 'agent.request.reject',
    resource: 'agent_requests',
    resourceId: requestId,
    oldValue: { status: 'pending' },
    newValue: { status: 'rejected', decisionNote: note },
    ipAddress: actor.ipAddress || null,
    userAgent: actor.userAgent || null,
  });
  await notifyAgentRequestDecision(tenantId, row.agent_id, {
    requestId,
    approved: false,
    message: `Your request was rejected: ${note}`,
    bookingId: row.booking_id || null,
    tripId: row.trip_id || null,
  });
  return getOfficeRequest(tenantId, requestId);
}
