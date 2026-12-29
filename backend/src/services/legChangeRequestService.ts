import { v4 as uuid } from 'uuid';
import { query, queryOne, transaction } from '../db';
import { ConflictError, NotFoundError, ValidationError } from '../utils/errors';
import { logger } from '../utils/logger';
import { recordAssignmentHistory, pickupAtFromRiyadhWallClock, syncTripRollup, syncTripScheduleFromEarliestLeg } from './tripLegService';
import { notifyLegEvent } from './legMessageService';

/**
 * D18: change requests for approved/assigned legs.
 *
 * Changing the date, time, pax or pickup/destination of a leg is a request:
 * the old values stay in force until the company accepts it. Every request
 * keeps old + new values side by side and is recorded in the leg's assignment
 * history.
 */

export interface ChangeRequestActor {
  userId: string;
  roles?: string[];
}

interface LegChangeRow {
  id: string;
  trip_id: string;
  leg_code: string | null;
  leg_date: string | Date;
  departure_time: string | null;
  arrival_time: string | null;
  pax_planned: number | string | null;
  pickup_point: string | null;
  origin: string | null;
  destination: string | null;
  status: string;
  trip_number?: string | null;
  trip_closing_status?: string | null;
  trip_status?: string | null;
}

export interface LegChangeValues {
  legDate: string | null;
  departureTime: string | null;
  arrivalTime: string | null;
  paxPlanned: number | null;
  pickupPoint: string | null;
  origin: string | null;
  destination: string | null;
}

const CHANGE_FIELD_KEYS: Array<keyof LegChangeValues> = [
  'legDate', 'departureTime', 'arrivalTime', 'paxPlanned', 'pickupPoint', 'origin', 'destination',
];

// D27/D20: a time or pickup-point change asks both drivers to confirm receipt again.
const RECEIPT_RELEVANT_FIELDS: Array<keyof LegChangeValues> = [
  'legDate', 'departureTime', 'arrivalTime', 'pickupPoint',
];

// Any accepted field that appears on the work-order snapshot invalidates it
// and triggers the D23 automatic message.
const SNAPSHOT_RELEVANT_FIELDS: Array<keyof LegChangeValues> = [
  'legDate', 'departureTime', 'arrivalTime', 'paxPlanned', 'pickupPoint', 'origin', 'destination',
];

function normDate(value: any): string | null {
  if (!value) return null;
  if (value instanceof Date) return value.toISOString().slice(0, 10);
  return String(value).slice(0, 10);
}

function normTime(value: any): string | null {
  if (value === null || value === undefined || value === '') return null;
  return String(value).slice(0, 5);
}

function normText(value: any): string | null {
  if (value === null || value === undefined) return null;
  const trimmed = String(value).trim();
  return trimmed.length > 0 ? trimmed : null;
}

function valuesFromLeg(leg: LegChangeRow): LegChangeValues {
  return {
    legDate: normDate(leg.leg_date),
    departureTime: normTime(leg.departure_time),
    arrivalTime: normTime(leg.arrival_time),
    paxPlanned:
      leg.pax_planned === null || leg.pax_planned === undefined ? null : Number(leg.pax_planned),
    pickupPoint: normText(leg.pickup_point),
    origin: normText(leg.origin),
    destination: normText(leg.destination),
  };
}

function sameValue(a: any, b: any): boolean {
  if (a === null || a === undefined) return b === null || b === undefined;
  if (b === null || b === undefined) return false;
  return String(a) === String(b);
}

function parseChanges(raw: any): { old: Record<string, any>; new: Record<string, any>; fields?: string[] } {
  if (!raw) return { old: {}, new: {} };
  if (typeof raw === 'string') {
    try {
      const parsed = JSON.parse(raw);
      return parsed && typeof parsed === 'object' ? parsed : { old: {}, new: {} };
    } catch {
      return { old: {}, new: {} };
    }
  }
  return raw;
}

function mapRequest(r: any) {
  const changes = parseChanges(r.changes);
  const oldValues = changes.old || {};
  const newValues = changes.new || {};
  return {
    id: r.id,
    legId: r.trip_leg_id ?? r.legId ?? null,
    legCode: r.leg_code ?? null,
    tripId: r.trip_id ?? null,
    tripNumber: r.trip_number ?? null,
    status: r.status,
    requestedBy: r.requested_by ?? null,
    requestedByName: r.requested_by_name ?? null,
    requestedByType: r.requested_by_type ?? 'company',
    reason: r.reason ?? null,
    oldValues,
    newValues,
    changes,
    decidedBy: r.decided_by ?? null,
    decidedByName: r.decided_by_name ?? null,
    decidedAt: r.decided_at ?? null,
    decisionNote: r.decision_note ?? null,
    createdAt: r.created_at ?? null,
  };
}

const REQUEST_SELECT = `
  SELECT r.*, tl.leg_code, tl.trip_id, tl.leg_date, tl.departure_time, tl.arrival_time,
         tl.origin, tl.destination, t.trip_number,
         ru.name AS requested_by_name, du.name AS decided_by_name
    FROM trip_leg_change_requests r
    JOIN trip_legs tl ON tl.id = r.trip_leg_id AND tl.tenant_id = r.tenant_id
    JOIN trips t ON t.id = tl.trip_id AND t.deleted_at IS NULL
    LEFT JOIN users ru ON ru.id = r.requested_by
    LEFT JOIN users du ON du.id = r.decided_by
`;

async function getRequestById(tenantId: string, requestId: string) {
  const row = await queryOne<any>(
    `${REQUEST_SELECT} WHERE r.id = $1 AND r.tenant_id = $2`,
    [requestId, tenantId],
  );
  if (!row) throw new NotFoundError('Change request not found');
  return mapRequest(row);
}

export async function createLegChangeRequest(
  tenantId: string,
  legId: string,
  actor: ChangeRequestActor | undefined,
  input: { changes: Record<string, any>; reason?: string | null },
) {
  const leg = await queryOne<LegChangeRow>(
    `SELECT tl.id, tl.trip_id, tl.leg_code, tl.leg_date, tl.departure_time, tl.arrival_time,
            tl.pax_planned, tl.pickup_point, tl.origin, tl.destination, tl.status,
            t.trip_number, t.closing_status AS trip_closing_status, t.status AS trip_status
       FROM trip_legs tl
       JOIN trips t ON t.id = tl.trip_id AND t.deleted_at IS NULL
      WHERE tl.id = $1 AND tl.tenant_id = $2`,
    [legId, tenantId],
  );
  if (!leg) throw new NotFoundError('Trip leg not found');
  if (leg.trip_closing_status === 'closed' || leg.trip_closing_status === 'locked') {
    throw new ConflictError('Trip is closed and read-only. Reopen it before making changes.');
  }
  if (
    ['completed', 'cancelled'].includes(String(leg.status))
    || ['completed', 'cancelled'].includes(String(leg.trip_status || ''))
  ) {
    throw new ConflictError('Cannot request a change on a completed or cancelled leg');
  }

  const current = valuesFromLeg(leg);
  const incoming = input.changes || {};
  const proposed: Partial<LegChangeValues> = {};
  if (incoming.legDate !== undefined) proposed.legDate = normDate(incoming.legDate);
  if (incoming.departureTime !== undefined) proposed.departureTime = normTime(incoming.departureTime);
  if (incoming.arrivalTime !== undefined) {
    proposed.arrivalTime = incoming.arrivalTime === null ? null : normTime(incoming.arrivalTime);
  }
  if (incoming.paxPlanned !== undefined) {
    proposed.paxPlanned = incoming.paxPlanned === null ? null : Number(incoming.paxPlanned);
  }
  if (incoming.pickupPoint !== undefined) proposed.pickupPoint = normText(incoming.pickupPoint);
  if (incoming.origin !== undefined) proposed.origin = normText(incoming.origin);
  if (incoming.destination !== undefined) proposed.destination = normText(incoming.destination);

  const changedFields = (Object.keys(proposed) as Array<keyof LegChangeValues>)
    .filter((key) => !sameValue(proposed[key], current[key]));
  if (changedFields.length === 0) {
    throw new ValidationError([
      { field: 'changes', message: 'At least one changed value is required to request a change' },
    ]);
  }
  // Only keep genuinely changed fields in the proposal so unchanged submitted
  // values never show up as changes.
  const changedProposal: Partial<LegChangeValues> = {};
  for (const key of changedFields) changedProposal[key] = proposed[key] as any;
  const oldValues: LegChangeValues = { ...current };
  const newValues: LegChangeValues = { ...current, ...changedProposal };
  const changes = { old: oldValues, new: newValues, fields: changedFields };

  const reason = normText(input.reason);
  const requestedByType = actor?.roles?.includes('agent') ? 'agent' : 'company';
  const requestId = uuid();
  await query(
    `INSERT INTO trip_leg_change_requests
       (id, tenant_id, trip_leg_id, requested_by, requested_by_type, changes, reason, status)
     VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7, 'pending')`,
    [requestId, tenantId, legId, actor?.userId ?? null, requestedByType, JSON.stringify(changes), reason],
  );

  await recordAssignmentHistory({
    tenantId,
    legId,
    assignmentId: null,
    action: 'change_requested',
    reason,
    actorId: actor?.userId ?? null,
    snapshot: {
      requestId,
      legCode: leg.leg_code,
      legDate: current.legDate,
      changes,
      reason,
    },
  });

  const created = await queryOne<any>(
    `${REQUEST_SELECT} WHERE r.id = $1 AND r.tenant_id = $2`,
    [requestId, tenantId],
  );
  if (created) return mapRequest(created);
  return mapRequest({
    id: requestId,
    trip_leg_id: legId,
    leg_code: leg.leg_code,
    trip_id: leg.trip_id,
    trip_number: leg.trip_number,
    status: 'pending',
    requested_by: actor?.userId ?? null,
    requested_by_type: requestedByType,
    changes,
    reason,
    created_at: new Date().toISOString(),
  });
}

export async function listLegChangeRequests(
  tenantId: string,
  filters: { legId?: string | null; tripId?: string | null; status?: string | null } = {},
) {
  const conditions: string[] = ['r.tenant_id = $1'];
  const values: any[] = [tenantId];
  let idx = 2;
  if (filters.legId) {
    conditions.push(`r.trip_leg_id = $${idx++}`);
    values.push(filters.legId);
  }
  if (filters.tripId) {
    conditions.push(`tl.trip_id = $${idx++}`);
    values.push(filters.tripId);
  }
  if (filters.status) {
    conditions.push(`r.status = $${idx++}`);
    values.push(filters.status);
  }
  const rows = await query<any>(
    `${REQUEST_SELECT} WHERE ${conditions.join(' AND ')}
     ORDER BY CASE WHEN r.status = 'pending' THEN 0 ELSE 1 END, r.created_at DESC`,
    values,
  );
  return (rows || []).map(mapRequest);
}

function normaliseChangeValue(key: keyof LegChangeValues, value: any): any {
  switch (key) {
    case 'legDate':
      return normDate(value);
    case 'departureTime':
      return normTime(value);
    case 'arrivalTime':
      return value === null || value === undefined ? null : normTime(value);
    case 'paxPlanned':
      return value === null || value === undefined ? null : Number(value);
    case 'pickupPoint':
    case 'origin':
    case 'destination':
      return normText(value);
    default:
      return value;
  }
}

/**
 * The fields the request actually asked to change. Prefers the stored `fields`
 * list and falls back to diffing old/new; ignores unknown keys, undefined new
 * values and fields whose old and new values are identical.
 */
function requestedChangeFields(changes: {
  old?: Record<string, any>;
  new?: Record<string, any>;
  fields?: unknown;
}): Array<keyof LegChangeValues> {
  const oldValues = changes.old || {};
  const newValues = changes.new || {};
  const isKnownKey = (key: unknown): key is keyof LegChangeValues =>
    typeof key === 'string' && (CHANGE_FIELD_KEYS as string[]).includes(key);
  const stored = Array.isArray(changes.fields) ? changes.fields.filter(isKnownKey) : [];
  const candidates = stored.length > 0
    ? stored
    : CHANGE_FIELD_KEYS.filter((key) => {
        if (newValues[key] === undefined) return false;
        if (oldValues[key] === undefined) return true;
        return !sameValue(oldValues[key], newValues[key]);
      });

  const out: Array<keyof LegChangeValues> = [];
  for (const key of candidates) {
    if (!isKnownKey(key)) continue;
    if (newValues[key] === undefined) continue;
    if (oldValues[key] !== undefined && sameValue(oldValues[key], newValues[key])) continue;
    out.push(key);
  }
  return out;
}

/**
 * Apply ONLY the requested fields from the request onto the FRESH current leg
 * values. Unrelated fields that changed after the request was filed (e.g. a
 * dispatcher's newer departure/pax/route edit) are preserved.
 */
function applyRequestedChanges(
  current: LegChangeValues,
  changes: { old?: Record<string, any>; new?: Record<string, any>; fields?: unknown },
): { next: LegChangeValues; requested: Array<keyof LegChangeValues>; changedFields: Array<keyof LegChangeValues> } {
  const newValues = changes.new || {};
  const requested = requestedChangeFields(changes);
  const next: LegChangeValues = { ...current };
  for (const key of requested) {
    const raw = newValues[key];
    if (raw === undefined) continue;
    (next as any)[key] = normaliseChangeValue(key, raw);
  }
  const changedFields = requested.filter((key) => !sameValue(next[key], current[key]));
  return { next, requested, changedFields };
}

async function clientRows<T = any>(client: any, sql: string, params: any[]): Promise<T[]> {
  const result = await client.query(sql, params);
  if (Array.isArray(result)) return result as T[];
  return (result?.rows || []) as T[];
}

export async function acceptLegChangeRequest(
  tenantId: string,
  requestId: string,
  actor: ChangeRequestActor | undefined,
  input: { decisionNote?: string | null; reason?: string | null } = {},
) {
  const decisionNote = normText(input.decisionNote) ?? normText(input.reason);

  const outcome = await transaction(async (client) => {
    // Atomic claim: lock the pending request row so two accepts can never both
    // apply it (the loser sees the committed status and gets 409).
    const requestRows = await clientRows<any>(
      client,
      `SELECT * FROM trip_leg_change_requests WHERE id = $1 AND tenant_id = $2 FOR UPDATE`,
      [requestId, tenantId],
    );
    const requestRow = requestRows[0];
    if (!requestRow) throw new NotFoundError('Change request not found');
    if (requestRow.status !== 'pending') {
      throw new ConflictError('This change request has already been decided');
    }

    const legRows = await clientRows<LegChangeRow>(
      client,
      `SELECT tl.id, tl.trip_id, tl.leg_code, tl.leg_date, tl.departure_time, tl.arrival_time,
              tl.pax_planned, tl.pickup_point, tl.origin, tl.destination, tl.status,
              t.trip_number, t.closing_status AS trip_closing_status, t.status AS trip_status
         FROM trip_legs tl
         JOIN trips t ON t.id = tl.trip_id AND t.deleted_at IS NULL
        WHERE tl.id = $1 AND tl.tenant_id = $2`,
      [requestRow.trip_leg_id, tenantId],
    );
    const leg = legRows[0];
    if (!leg) throw new NotFoundError('Trip leg not found');
    if (leg.trip_closing_status === 'closed' || leg.trip_closing_status === 'locked') {
      throw new ConflictError('Trip is closed and read-only. Reopen it before making changes.');
    }
    if (
      ['completed', 'cancelled'].includes(String(leg.status))
      || ['completed', 'cancelled'].includes(String(leg.trip_status || ''))
    ) {
      throw new ConflictError('Cannot apply a change to a completed or cancelled leg');
    }

    const changes = parseChanges(requestRow.changes);
    const current = valuesFromLeg(leg);
    const { next, requested, changedFields } = applyRequestedChanges(current, changes);
    const receiptRelevant = changedFields.some((key) => RECEIPT_RELEVANT_FIELDS.includes(key));
    const rollupRelevant = changedFields.includes('legDate');
    const snapshotRelevant = changedFields.some((key) => SNAPSHOT_RELEVANT_FIELDS.includes(key));

    // Merged values: only the requested fields come from the request; every
    // other field keeps the fresh leg value read inside this transaction.
    // B32: a changed departure time/date recomputes pickup_at (same wall-clock
    // in Asia/Riyadh) and moves the trip's scheduled date/start time to the
    // earliest leg in the SAME transaction so every screen agrees.
    const dateOrTimeChanged =
      changedFields.includes('departureTime') || changedFields.includes('legDate');
    const nextPickupAt = dateOrTimeChanged
      ? pickupAtFromRiyadhWallClock(next.legDate, next.departureTime)
      : null;
    const legUpdateParams: any[] = [
      next.legDate,
      next.departureTime,
      next.arrivalTime,
      next.paxPlanned,
      next.pickupPoint,
      next.origin,
      next.destination,
    ];
    if (dateOrTimeChanged) legUpdateParams.push(nextPickupAt);
    legUpdateParams.push(requestRow.trip_leg_id, tenantId);
    const idParam = dateOrTimeChanged ? 9 : 8;
    await client.query(
      `UPDATE trip_legs
          SET leg_date = $1,
              departure_time = $2,
              arrival_time = $3,
              pax_planned = $4,
              pickup_point = $5,
              origin = $6,
              destination = $7,
              ${dateOrTimeChanged ? 'pickup_at = $8,' : ''}
              edited_manually = TRUE,
              updated_at = NOW()
        WHERE id = $${idParam} AND tenant_id = $${idParam + 1}`,
      legUpdateParams,
    );

    if (dateOrTimeChanged) {
      await syncTripScheduleFromEarliestLeg(
        tenantId,
        String(leg.trip_id),
        (sql, params) => client.query(sql, params),
      );
    }

    if (receiptRelevant) {
      await client.query(
        `UPDATE trip_leg_assignments
            SET driver_received_at = NULL,
                second_driver_received_at = NULL
          WHERE trip_leg_id = $1 AND tenant_id = $2
            AND (driver_received_at IS NOT NULL OR second_driver_received_at IS NOT NULL)`,
        [requestRow.trip_leg_id, tenantId],
      );
    }

    const acceptedRows = await clientRows<{ id: string }>(
      client,
      `UPDATE trip_leg_change_requests
          SET status = 'accepted',
              decided_by = $1,
              decided_at = NOW(),
              decision_note = $2,
              updated_at = NOW()
        WHERE id = $3 AND tenant_id = $4 AND status = 'pending'
        RETURNING id`,
      [actor?.userId ?? null, decisionNote, requestId, tenantId],
    );
    if (acceptedRows.length === 0) {
      throw new ConflictError('This change request has already been decided');
    }

    // History is written in the same transaction so acceptance, leg update and
    // audit trail commit or roll back together.
    await client.query(
      `INSERT INTO trip_leg_assignment_history
         (id, tenant_id, trip_leg_id, assignment_id, action, bus_id, driver_id, second_driver_id,
          partner_vehicle_id, partner_driver_id, reason, actor_id, snapshot)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13::jsonb)`,
      [
        uuid(),
        tenantId,
        requestRow.trip_leg_id,
        null,
        'change_request_accepted',
        null,
        null,
        null,
        null,
        null,
        decisionNote,
        actor?.userId ?? null,
        JSON.stringify({
          requestId,
          legCode: leg.leg_code ?? null,
          requestedFields: requested,
          changedFields,
          old: changes.old || {},
          new: next,
          decisionNote,
        }),
      ],
    );

    return {
      legId: String(requestRow.trip_leg_id),
      tripId: String(leg.trip_id),
      rollupRelevant,
      snapshotRelevant,
    };
  });

  // Post-commit side effects: trip rollup for a date move; D23 work order +
  // automatic message only when a snapshot-relevant field actually changed.
  if (outcome.rollupRelevant) {
    await syncTripRollup(tenantId, outcome.tripId);
  }
  if (outcome.snapshotRelevant) {
    try {
      // B37: D23 dispatch is fire-and-forget after the DB commit so accepting a
      // change request returns without waiting for SMTP/WhatsApp delivery.
      const pending = notifyLegEvent(tenantId, {
        legId: outcome.legId,
        eventType: 'time_changed',
        actorId: actor?.userId ?? null,
      });
      Promise.resolve(pending).catch((err) => {
        logger.warn({ err, tenantId, legId: outcome.legId }, 'Failed to send leg change-request message');
      });
    } catch (err) {
      logger.warn({ err, tenantId, legId: outcome.legId }, 'Failed to send leg change-request message');
    }
  }

  return getRequestById(tenantId, requestId);
}

export async function rejectLegChangeRequest(
  tenantId: string,
  requestId: string,
  actor: ChangeRequestActor | undefined,
  input: { decisionNote?: string | null; reason?: string | null } = {},
) {
  const requestRow = await queryOne<any>(
    `${REQUEST_SELECT} WHERE r.id = $1 AND r.tenant_id = $2`,
    [requestId, tenantId],
  );
  if (!requestRow) throw new NotFoundError('Change request not found');
  if (requestRow.status !== 'pending') {
    throw new ConflictError('This change request has already been decided');
  }

  const decisionNote = normText(input.decisionNote) ?? normText(input.reason);
  const updatedRows = await query<{ id: string }>(
    `UPDATE trip_leg_change_requests
        SET status = 'rejected',
            decided_by = $1,
            decided_at = NOW(),
            decision_note = $2,
            updated_at = NOW()
      WHERE id = $3 AND tenant_id = $4 AND status = 'pending'
      RETURNING id`,
    [actor?.userId ?? null, decisionNote, requestId, tenantId],
  );
  if (Array.isArray(updatedRows) && updatedRows.length === 0) {
    throw new ConflictError('This change request has already been decided');
  }

  const changes = parseChanges(requestRow.changes);
  await recordAssignmentHistory({
    tenantId,
    legId: requestRow.trip_leg_id,
    assignmentId: null,
    action: 'change_request_rejected',
    reason: decisionNote,
    actorId: actor?.userId ?? null,
    snapshot: {
      requestId,
      legCode: requestRow.leg_code ?? null,
      old: changes.old || null,
      new: changes.new || null,
      decisionNote,
    },
  });

  return getRequestById(tenantId, requestId);
}
