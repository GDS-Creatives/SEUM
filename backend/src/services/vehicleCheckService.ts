import { query, queryOne } from '../db';
import { CAPABILITIES as CAP } from '../auth/roles';
import {
  ConflictError,
  ForbiddenError,
  NotFoundError,
  ValidationError,
} from '../utils/errors';
import {
  DEFAULT_TRIP_SETTINGS,
  getTripSettings,
} from './companySettingsService';
import * as maintenanceService from './maintenanceService';

/**
 * D28 — daily vehicle check by the driver (27 Dec 2026 client report).
 *
 * The driver answers the company checklist before starting the day. Every
 * failed item needs a note and a photo and opens a maintenance request; any
 * failed CRITICAL item takes the bus out of service (bus_readiness +
 * buses.status = 'maintenance') until the workshop clears the check.
 */

export interface VehicleChecklistItem {
  key: string;
  label: string;
  labelAr: string;
  critical: boolean;
}

export interface VehicleCheckItem {
  key: string;
  label: string;
  labelAr: string;
  critical: boolean;
  ok: boolean;
  note: string | null;
  photoUrl: string | null;
}

export interface VehicleCheckDto {
  id: string;
  busId: string;
  driverId: string | null;
  checkDate: string;
  odometerKm: number | null;
  items: VehicleCheckItem[];
  overallStatus: 'passed' | 'failed';
  notes: string | null;
  maintenanceTaskId: string | null;
  clearedAt: string | null;
  clearedBy: string | null;
  clearNote: string | null;
  createdAt: string | null;
}

export interface ListedVehicleCheck extends VehicleCheckDto {
  plateNumber: string | null;
  vehicleType: string | null;
  driverName: string | null;
}

export interface DriverAssignmentInfo {
  bus: { id: string; plateNumber: string; vehicleType: string | null } | null;
  leg: {
    legId: string;
    legCode: string | null;
    tripNumber: string | null;
    origin: string;
    destination: string;
    departureTime: string | null;
  } | null;
}

export interface SubmitVehicleCheckInput {
  busId: string;
  checkDate?: string;
  odometerKm?: number | null;
  items: Array<{
    key: string;
    ok: boolean;
    note?: string | null;
    photoUrl?: string | null;
  }>;
  notes?: string | null;
}

export interface CreatedMaintenanceTask {
  id: string;
  taskType: string;
  priority: string;
  description: string;
  itemKey: string;
}

export interface SubmitVehicleCheckResult {
  check: VehicleCheckDto;
  criticalFailure: boolean;
  busBlocked: boolean;
  maintenanceTasks: CreatedMaintenanceTask[];
}

/** Riyadh is UTC+3 year-round (no DST). */
export function todayRiyadh(): string {
  return new Date(Date.now() + 3 * 3600 * 1000).toISOString().slice(0, 10);
}

function normalizeDate(value: unknown): string | null {
  if (!value) return null;
  if (value instanceof Date) {
    if (Number.isNaN(value.getTime())) return null;
    return value.toISOString().slice(0, 10);
  }
  return String(value).slice(0, 10);
}

function parseItems(value: unknown): VehicleCheckItem[] {
  if (Array.isArray(value)) return value as VehicleCheckItem[];
  if (typeof value === 'string') {
    try {
      const parsed = JSON.parse(value);
      return Array.isArray(parsed) ? (parsed as VehicleCheckItem[]) : [];
    } catch {
      return [];
    }
  }
  return [];
}

/** Camel-case view of a vehicle_checks row, used by every endpoint. */
export function mapCheck(row: any): VehicleCheckDto {
  return {
    id: row.id,
    busId: row.bus_id,
    driverId: row.driver_id ?? null,
    checkDate: normalizeDate(row.check_date) ?? '',
    odometerKm:
      row.odometer_km === null || row.odometer_km === undefined
        ? null
        : Number(row.odometer_km),
    items: parseItems(row.items),
    overallStatus: row.overall_status === 'failed' ? 'failed' : 'passed',
    notes: row.notes ?? null,
    maintenanceTaskId: row.maintenance_task_id ?? null,
    clearedAt: row.cleared_at ?? null,
    clearedBy: row.cleared_by ?? null,
    clearNote: row.clear_note ?? null,
    createdAt: row.created_at ?? null,
  };
}

/** The company's checklist, falling back to the default items when empty. */
export async function getChecklist(tenantId: string): Promise<VehicleChecklistItem[]> {
  const settings = await getTripSettings(tenantId);
  const list =
    Array.isArray(settings.vehicleChecklist) && settings.vehicleChecklist.length > 0
      ? settings.vehicleChecklist
      : DEFAULT_TRIP_SETTINGS.vehicleChecklist;
  return list.map((item: VehicleChecklistItem) => ({
    key: item.key,
    label: item.label,
    labelAr: item.labelAr,
    critical: Boolean(item.critical),
  }));
}

/** First approved active assignment of this driver for the given day. */
export async function resolveDriverBus(
  tenantId: string,
  userId: string,
  date: string,
): Promise<DriverAssignmentInfo> {
  const row = await queryOne<any>(
    `SELECT b.id AS bus_id, b.plate_number, b.vehicle_type,
            tl.id AS leg_id, tl.leg_code, tl.origin, tl.destination, tl.departure_time,
            t.trip_number
       FROM trip_leg_assignments a
       JOIN trip_legs tl ON tl.id = a.trip_leg_id AND tl.tenant_id = a.tenant_id
       JOIN trips t ON t.id = tl.trip_id AND t.deleted_at IS NULL
       JOIN buses b ON b.id = a.bus_id AND b.tenant_id = a.tenant_id
      WHERE a.tenant_id = $1
        AND (a.driver_id = $2 OR a.second_driver_id = $2)
        AND COALESCE(a.approval_status, 'approved') = 'approved'
        AND tl.leg_date = $3::date
        AND COALESCE(tl.status, '') NOT IN ('completed', 'cancelled')
        AND COALESCE(t.status, '') <> 'cancelled'
      ORDER BY tl.departure_time NULLS LAST, tl.created_at ASC
      LIMIT 1`,
    [tenantId, userId, date],
  );

  if (!row) return { bus: null, leg: null };

  return {
    bus: {
      id: row.bus_id,
      plateNumber: row.plate_number,
      vehicleType: row.vehicle_type ?? null,
    },
    leg: {
      legId: row.leg_id,
      legCode: row.leg_code ?? null,
      tripNumber: row.trip_number ?? null,
      origin: row.origin,
      destination: row.destination,
      departureTime: row.departure_time
        ? String(row.departure_time).slice(0, 5)
        : null,
    },
  };
}

/** Driver screen bootstrap: today's bus + leg, checklist and latest check. */
export async function getMyVehicleCheck(tenantId: string, userId: string, date?: string) {
  const checkDate = date || todayRiyadh();
  const { bus, leg } = await resolveDriverBus(tenantId, userId, checkDate);
  const checklist = await getChecklist(tenantId);

  let check: VehicleCheckDto | null = null;
  if (bus) {
    const row = await queryOne<any>(
      `SELECT * FROM vehicle_checks
        WHERE tenant_id = $1 AND bus_id = $2 AND check_date = $3::date
        ORDER BY created_at DESC
        LIMIT 1`,
      [tenantId, bus.id, checkDate],
    );
    check = row ? mapCheck(row) : null;
  }

  return { date: checkDate, bus, leg, checklist, check };
}

const PHOTO_UPLOAD_MESSAGE = 'Upload the photo through the vehicle check form';

/**
 * Check photos must be uploads registered for this tenant (and, when a user is
 * known, uploaded by that user or by an unowned legacy row). External URLs and
 * files uploaded by another tenant/user are rejected.
 */
async function isOwnedVehiclePhoto(
  tenantId: string,
  photoUrl: string,
  userId?: string,
): Promise<boolean> {
  if (!photoUrl.startsWith('/uploads/')) return false;
  const row = await queryOne<{ url?: string; tenant_id?: string; uploaded_by?: string | null }>(
    userId
      ? `SELECT url, tenant_id, uploaded_by
           FROM upload_uploads
          WHERE url = $1 AND tenant_id = $2 AND (uploaded_by = $3 OR uploaded_by IS NULL)
          LIMIT 1`
      : `SELECT url, tenant_id, uploaded_by
           FROM upload_uploads
          WHERE url = $1 AND tenant_id = $2
          LIMIT 1`,
    userId ? [photoUrl, tenantId, userId] : [photoUrl, tenantId],
  );
  if (!row) return false;
  if (row.tenant_id !== undefined && row.tenant_id !== tenantId) return false;
  if (userId && row.uploaded_by && row.uploaded_by !== userId) return false;
  return true;
}

type MaintenanceTaskType =
  | 'tire_replacement'
  | 'brake_inspection'
  | 'electrical'
  | 'ac_service'
  | 'body_repair'
  | 'general_service'
  | 'other';

function taskTypeForChecklistItem(key: string): MaintenanceTaskType {
  const k = key.toLowerCase();
  if (k.includes('tyre') || k.includes('tire')) return 'tire_replacement';
  if (k.includes('brake')) return 'brake_inspection';
  if (k.includes('light') || k.includes('electrical')) return 'electrical';
  if (
    k === 'ac' ||
    k.startsWith('ac_') ||
    k.includes('air_condition') ||
    k.includes('air-condition') ||
    k.includes('aircond') ||
    k.includes('cooling')
  ) {
    return 'ac_service';
  }
  if (k.includes('door') || k.includes('body')) return 'body_repair';
  if (k.includes('clean')) return 'general_service';
  return 'other';
}

/**
 * Record a driver's daily check. Failed items create maintenance requests and
 * a critical failure blocks the bus until the workshop clears the check.
 */
export async function submitVehicleCheck(
  tenantId: string,
  userId: string,
  roles: string[],
  input: SubmitVehicleCheckInput,
): Promise<SubmitVehicleCheckResult> {
  const checkDate = input.checkDate || todayRiyadh();

  // 1. Bus must belong to this tenant and still be active.
  const bus = await queryOne<{ id: string; is_active: boolean }>(
    `SELECT id, is_active FROM buses WHERE id = $1 AND tenant_id = $2`,
    [input.busId, tenantId],
  );
  if (!bus || bus.is_active === false) throw new NotFoundError('Bus not found');

  // 2. A driver may only check a bus assigned to them for this day.
  const operationsRoles = CAP.operationsRead as readonly string[];
  const isDriverOnly =
    roles.includes('driver') && !roles.some((role) => operationsRoles.includes(role));
  if (isDriverOnly) {
    const assignment = await queryOne<{ ok: number }>(
      `SELECT 1 AS ok
         FROM trip_leg_assignments a
         JOIN trip_legs tl ON tl.id = a.trip_leg_id AND tl.tenant_id = a.tenant_id
         JOIN trips t ON t.id = tl.trip_id AND t.deleted_at IS NULL
        WHERE a.tenant_id = $1
          AND a.bus_id = $2
          AND (a.driver_id = $3 OR a.second_driver_id = $3)
          AND COALESCE(a.approval_status, 'approved') = 'approved'
          AND tl.leg_date = $4::date
          AND COALESCE(tl.status, '') NOT IN ('completed', 'cancelled')
          AND COALESCE(t.status, '') <> 'cancelled'
        LIMIT 1`,
      [tenantId, input.busId, userId, checkDate],
    );
    if (!assignment) {
      throw new ForbiddenError('You can only check a bus assigned to you for this day');
    }
  }

  // 3. Validate the answers against the tenant's checklist.
  const checklist = await getChecklist(tenantId);
  const byKey = new Map(checklist.map((item) => [item.key, item]));
  const errors: { field?: string; message: string }[] = [];
  const seen = new Set<string>();
  const inputByKey = new Map<string, SubmitVehicleCheckInput['items'][number]>();

  for (const item of input.items) {
    if (seen.has(item.key)) {
      errors.push({ field: `items.${item.key}`, message: `Duplicate checklist item: ${item.key}` });
      continue;
    }
    seen.add(item.key);
    if (!byKey.has(item.key)) {
      errors.push({ field: `items.${item.key}`, message: `Unknown checklist item: ${item.key}` });
      continue;
    }
    inputByKey.set(item.key, item);
  }

  const missing = checklist.filter((item) => !seen.has(item.key)).map((item) => item.key);
  if (missing.length > 0) {
    errors.push({
      field: 'items',
      message: `Missing checklist items: ${missing.join(', ')}`,
    });
  }

  for (const item of checklist) {
    const answer = inputByKey.get(item.key);
    if (!answer) continue;
    if (typeof answer.ok !== 'boolean') {
      errors.push({
        field: `items.${item.key}`,
        message: `Checklist item "${item.label}" must be marked pass or fail`,
      });
      continue;
    }
    const note = typeof answer.note === 'string' ? answer.note.trim() : '';
    const photoUrl = typeof answer.photoUrl === 'string' ? answer.photoUrl.trim() : '';
    if (answer.ok === false) {
      if (!note) {
        errors.push({
          field: `items.${item.key}`,
          message: `A note is required for failed item "${item.label}"`,
        });
      }
      if (!photoUrl) {
        errors.push({
          field: `items.${item.key}`,
          message: `A photo is required for failed item "${item.label}"`,
        });
      } else if (!(await isOwnedVehiclePhoto(tenantId, photoUrl, userId))) {
        errors.push({
          field: `items.${item.key}`,
          message: PHOTO_UPLOAD_MESSAGE,
        });
      }
      continue;
    }
    if (photoUrl && !(await isOwnedVehiclePhoto(tenantId, photoUrl, userId))) {
      errors.push({
        field: `items.${item.key}`,
        message: PHOTO_UPLOAD_MESSAGE,
      });
    }
  }

  if (errors.length > 0) throw new ValidationError(errors);

  // 4. Build the enriched item snapshot in checklist order.
  const enriched: VehicleCheckItem[] = checklist.map((def) => {
    const answer = inputByKey.get(def.key)!;
    const ok = answer.ok === true;
    const rawNote = typeof answer.note === 'string' ? answer.note.trim() : '';
    const rawPhoto = typeof answer.photoUrl === 'string' ? answer.photoUrl.trim() : '';
    return {
      key: def.key,
      label: def.label,
      labelAr: def.labelAr,
      critical: Boolean(def.critical),
      ok,
      note: rawNote || null,
      photoUrl: rawPhoto || null,
    };
  });

  const failed = enriched.filter((item) => !item.ok);
  const overallStatus: 'passed' | 'failed' = failed.length > 0 ? 'failed' : 'passed';

  // 5. Persist the check.
  const inserted = await queryOne<any>(
    `INSERT INTO vehicle_checks
       (tenant_id, bus_id, driver_id, check_date, odometer_km, items, overall_status, notes)
     VALUES ($1, $2, $3, $4::date, $5, $6::jsonb, $7, $8)
     RETURNING *`,
    [
      tenantId,
      input.busId,
      userId,
      checkDate,
      input.odometerKm ?? null,
      JSON.stringify(enriched),
      overallStatus,
      typeof input.notes === 'string' ? input.notes.trim() || null : null,
    ],
  );
  if (!inserted) throw new Error('Failed to save vehicle check');
  const checkId: string = inserted.id;

  // 6. One maintenance request per failed item.
  const maintenanceTasks: CreatedMaintenanceTask[] = [];
  for (const item of failed) {
    const taskType = taskTypeForChecklistItem(item.key);
    const priority = item.critical ? 'critical' : 'high';
    const description = `Daily vehicle check: ${item.label} — ${item.note} (photo: ${item.photoUrl}, check: ${checkId})`;
    const task = await maintenanceService.createTask(tenantId, userId, {
      bus_id: input.busId,
      task_type: taskType,
      description,
      priority,
      scheduled_date: checkDate,
    });
    maintenanceTasks.push({
      id: task.id,
      taskType,
      priority,
      description,
      itemKey: item.key,
    });
  }

  let row = inserted;
  if (maintenanceTasks.length > 0) {
    const updated = await queryOne<any>(
      `UPDATE vehicle_checks
          SET maintenance_task_id = $1, updated_at = NOW()
        WHERE id = $2 AND tenant_id = $3
        RETURNING *`,
      [maintenanceTasks[0].id, checkId, tenantId],
    );
    row = updated || { ...inserted, maintenance_task_id: maintenanceTasks[0].id };
  }

  // 7. A critical failure blocks the bus until the workshop clears it.
  const criticalFailure = failed.some((item) => item.critical);
  let busBlocked = false;
  if (criticalFailure) {
    const criticalLabels = failed
      .filter((item) => item.critical)
      .map((item) => item.label)
      .join(', ');
    const notes = `Daily vehicle check failed (critical): ${criticalLabels} (check: ${checkId})`;
    await query(
      `INSERT INTO bus_readiness (bus_id, tenant_id, status, notes, checked_by, checked_at)
       VALUES ($1, $2, 'out_of_service', $3, $4, NOW())
       ON CONFLICT (bus_id, tenant_id) DO UPDATE
         SET status = 'out_of_service',
             notes = EXCLUDED.notes,
             checked_by = EXCLUDED.checked_by,
             checked_at = NOW(),
             updated_at = NOW()`,
      [input.busId, tenantId, notes, userId],
    );
    await query(
      `UPDATE buses SET status = 'maintenance', updated_at = NOW()
        WHERE id = $1 AND tenant_id = $2 AND status = 'active'`,
      [input.busId, tenantId],
    );
    busBlocked = true;
  }

  return {
    check: mapCheck(row),
    criticalFailure,
    busBlocked,
    maintenanceTasks,
  };
}

/** Workshop clears a check: restores readiness and puts the bus back in service. */
export async function clearVehicleCheck(
  tenantId: string,
  checkId: string,
  actorId: string,
  _roles: string[],
  input?: { note?: string | null },
): Promise<VehicleCheckDto> {
  const existing = await queryOne<any>(
    `SELECT * FROM vehicle_checks WHERE id = $1 AND tenant_id = $2`,
    [checkId, tenantId],
  );
  if (!existing) throw new NotFoundError('Vehicle check not found');

  const note = typeof input?.note === 'string' ? input.note.trim() || null : null;
  const updated = await queryOne<any>(
    `UPDATE vehicle_checks
        SET cleared_at = NOW(), cleared_by = $3, clear_note = $4, updated_at = NOW()
      WHERE id = $1 AND tenant_id = $2 AND cleared_at IS NULL
      RETURNING *`,
    [checkId, tenantId, actorId, note],
  );
  if (!updated) {
    const stillExists = await queryOne<{ id: string }>(
      `SELECT id FROM vehicle_checks WHERE id = $1 AND tenant_id = $2`,
      [checkId, tenantId],
    );
    if (stillExists) throw new ConflictError('This check has already been cleared');
    throw new NotFoundError('Vehicle check not found');
  }

  const items = parseItems(updated.items ?? existing.items);
  const hadCriticalFailure = items.some((item) => Boolean(item.critical) && item.ok === false);
  if (!hadCriticalFailure) {
    // Nothing critical was failed by this check, so the bus state is untouched.
    return mapCheck(updated);
  }

  // Do not re-enable the bus if another uncleared check still has a critical failure.
  const remainingCritical = await queryOne<{ blocker?: number }>(
    `SELECT 1 AS blocker
       FROM vehicle_checks vc
      WHERE vc.tenant_id = $1
        AND vc.bus_id = $2
        AND vc.cleared_at IS NULL
        AND vc.overall_status = 'failed'
        AND EXISTS (
          SELECT 1
            FROM jsonb_array_elements(vc.items) it
           WHERE COALESCE((it->>'critical')::boolean, false)
             AND NOT COALESCE((it->>'ok')::boolean, true)
        )
      LIMIT 1`,
    [tenantId, existing.bus_id],
  );
  if (remainingCritical) {
    return mapCheck(updated);
  }

  const criticalLabels = items
    .filter((item) => item.ok === false && Boolean(item.critical))
    .map((item) => item.label || item.key)
    .join(', ');
  const readyNote = `Cleared after daily vehicle check (${criticalLabels || 'check'})`;

  await query(
    `INSERT INTO bus_readiness (bus_id, tenant_id, status, notes, checked_by, checked_at)
     VALUES ($1, $2, 'ready', $3, $4, NOW())
     ON CONFLICT (bus_id, tenant_id) DO UPDATE
       SET status = 'ready',
           notes = EXCLUDED.notes,
           checked_by = EXCLUDED.checked_by,
           checked_at = NOW(),
           updated_at = NOW()`,
    [existing.bus_id, tenantId, readyNote, actorId],
  );
  await query(
    `UPDATE buses SET status = 'active', updated_at = NOW()
      WHERE id = $1 AND tenant_id = $2 AND status = 'maintenance'`,
    [existing.bus_id, tenantId],
  );

  return mapCheck(updated);
}

/** Manager/workshop list of recent checks, newest first. */
export async function listVehicleChecks(
  tenantId: string,
  params: { busId?: string; date?: string; status?: 'passed' | 'failed' } = {},
): Promise<ListedVehicleCheck[]> {
  const conditions: string[] = ['vc.tenant_id = $1'];
  const values: any[] = [tenantId];
  let idx = 2;

  if (params.busId) {
    conditions.push(`vc.bus_id = $${idx}`);
    values.push(params.busId);
    idx++;
  }
  if (params.date) {
    conditions.push(`vc.check_date = $${idx}::date`);
    values.push(params.date);
    idx++;
  }
  if (params.status) {
    conditions.push(`vc.overall_status = $${idx}`);
    values.push(params.status);
    idx++;
  }

  const rows = await query<any>(
    `SELECT vc.*, b.plate_number, b.vehicle_type, u.name AS driver_name
       FROM vehicle_checks vc
       LEFT JOIN buses b ON b.id = vc.bus_id AND b.tenant_id = vc.tenant_id
       LEFT JOIN users u ON u.id = vc.driver_id
      WHERE ${conditions.join(' AND ')}
      ORDER BY vc.check_date DESC, vc.created_at DESC
      LIMIT 100`,
    values,
  );

  return rows.map((row) => ({
    ...mapCheck(row),
    plateNumber: row.plate_number ?? null,
    vehicleType: row.vehicle_type ?? null,
    driverName: row.driver_name ?? null,
  }));
}
