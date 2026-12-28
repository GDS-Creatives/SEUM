import { query, queryOne } from '../db';
import { createAuditLog } from '../middleware/audit';
import { ConflictError, NotFoundError, ValidationError } from '../utils/errors';
import * as bookingService from './bookingService';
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
  let bookingId: string | null = row.booking_id || null;

  if (row.request_type === 'new_booking') {
    const payload = parseObject(row.payload);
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
      if (created?.id) bookingId = created.id;
    } catch (err: any) {
      throw new ValidationError([{
        field: 'payload',
        message: err?.message || 'Could not create the booking draft from this request',
      }]);
    }
  }

  const updated = await queryOne<any>(
    `UPDATE agent_requests
        SET status = 'approved', decision_note = $3, decided_by = $4, decided_at = NOW(),
            booking_id = COALESCE($5, booking_id), updated_at = NOW()
      WHERE id = $1 AND tenant_id = $2 AND status = 'pending'
      RETURNING id`,
    [requestId, tenantId, note, actor.userId, bookingId],
  );
  if (!updated) throw new ConflictError('Request has already been decided');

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
    'SELECT id, status FROM agent_requests WHERE id = $1 AND tenant_id = $2',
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
  return getOfficeRequest(tenantId, requestId);
}
