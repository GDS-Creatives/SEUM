import { v4 as uuid } from 'uuid';
import { query, queryOne } from '../db';
import { createAuditLog } from '../middleware/audit';
import { ConflictError, NotFoundError } from '../utils/errors';
import { intervalsOverlap } from '../utils/time';
import type {
  PartnerAssignmentInput,
  PartnerCompanyInput,
  PartnerDriverInput,
  PartnerQuery,
  PartnerVehicleInput,
  UpdatePartnerAssignmentInput,
  UpdatePartnerCompanyInput,
  UpdatePartnerDriverInput,
  UpdatePartnerVehicleInput,
} from '../validators/operations';
import { getLegById, recordAssignmentHistory, syncLegAssignmentStatus, syncTripRollup } from './tripLegService';

interface CompanyRow {
  id: string;
  tenant_id: string;
  name: string;
  contact_name: string | null;
  contact_phone: string | null;
  contact_email: string | null;
  notes: string | null;
  is_active: boolean;
  created_at: string;
  updated_at: string;
}

interface VehicleRow {
  id: string;
  tenant_id: string;
  partner_company_id: string;
  plate_number: string;
  vehicle_type: string | null;
  make: string | null;
  model: string | null;
  year: number | null;
  capacity_seated: number;
  notes: string | null;
  is_active: boolean;
  created_at?: string;
  updated_at?: string;
}

interface DriverRow {
  id: string;
  tenant_id: string;
  partner_company_id: string;
  name: string;
  phone: string | null;
  license_number: string | null;
  license_expiry: string | null;
  notes: string | null;
  is_active: boolean;
  created_at?: string;
  updated_at?: string;
}

function mapCompany(row: CompanyRow) {
  return {
    id: row.id,
    tenantId: row.tenant_id,
    name: row.name,
    contactName: row.contact_name,
    contactPhone: row.contact_phone,
    contactEmail: row.contact_email,
    notes: row.notes,
    isActive: row.is_active,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function mapVehicle(row: VehicleRow) {
  return {
    id: row.id,
    partnerCompanyId: row.partner_company_id,
    plateNumber: row.plate_number,
    vehicleType: row.vehicle_type,
    make: row.make,
    model: row.model,
    year: row.year === null || row.year === undefined ? null : Number(row.year),
    capacitySeated: Number(row.capacity_seated || 0),
    notes: row.notes,
    isActive: row.is_active,
  };
}

function mapDriver(row: DriverRow) {
  return {
    id: row.id,
    partnerCompanyId: row.partner_company_id,
    name: row.name,
    phone: row.phone,
    licenseNumber: row.license_number,
    licenseExpiry: row.license_expiry,
    notes: row.notes,
    isActive: row.is_active,
  };
}

function cleanText(value: string | null | undefined): string | null {
  if (value === undefined || value === null) return null;
  const trimmed = String(value).trim();
  return trimmed.length > 0 ? trimmed : null;
}

async function audit(
  tenantId: string,
  actorId: string | undefined,
  action: string,
  resource: string,
  resourceId: string,
  oldValue: any,
  newValue: any,
) {
  if (!actorId) return;
  await createAuditLog({
    tenantId,
    actorId,
    action,
    resource,
    resourceId,
    oldValue,
    newValue,
    ipAddress: null,
    userAgent: null,
  });
}

// ─── Partner companies ───

export async function listPartnerCompanies(tenantId: string, params: PartnerQuery = {}) {
  const includeInactive = params.includeInactive === 'true';
  const values: any[] = [tenantId];
  const conditions = ['tenant_id = $1'];
  let idx = 2;
  if (!includeInactive) conditions.push('is_active = true');
  if (params.search) {
    conditions.push(`(name ILIKE $${idx} OR contact_name ILIKE $${idx} OR contact_phone ILIKE $${idx} OR contact_email ILIKE $${idx})`);
    values.push(`%${params.search}%`);
    idx++;
  }
  const companies = await query<CompanyRow>(
    `SELECT * FROM partner_companies WHERE ${conditions.join(' AND ')} ORDER BY LOWER(name)`,
    values,
  );
  if (companies.length === 0) return [];

  const vehicleConditions = ['tenant_id = $1'];
  const driverConditions = ['tenant_id = $1'];
  if (!includeInactive) {
    vehicleConditions.push('is_active = true');
    driverConditions.push('is_active = true');
  }
  const vehicles = await query<VehicleRow>(
    `SELECT * FROM partner_vehicles WHERE ${vehicleConditions.join(' AND ')} ORDER BY LOWER(plate_number)`,
    [tenantId],
  );
  const drivers = await query<DriverRow>(
    `SELECT * FROM partner_drivers WHERE ${driverConditions.join(' AND ')} ORDER BY LOWER(name)`,
    [tenantId],
  );

  const vehiclesByCompany = new Map<string, ReturnType<typeof mapVehicle>[]>();
  for (const vehicle of vehicles) {
    const list = vehiclesByCompany.get(vehicle.partner_company_id) || [];
    list.push(mapVehicle(vehicle));
    vehiclesByCompany.set(vehicle.partner_company_id, list);
  }
  const driversByCompany = new Map<string, ReturnType<typeof mapDriver>[]>();
  for (const driver of drivers) {
    const list = driversByCompany.get(driver.partner_company_id) || [];
    list.push(mapDriver(driver));
    driversByCompany.set(driver.partner_company_id, list);
  }

  return companies.map((company) => {
    const companyVehicles = vehiclesByCompany.get(company.id) || [];
    const companyDrivers = driversByCompany.get(company.id) || [];
    return {
      ...mapCompany(company),
      vehicles: companyVehicles,
      drivers: companyDrivers,
      vehicleCount: companyVehicles.length,
      driverCount: companyDrivers.length,
    };
  });
}

export async function getPartnerCompany(tenantId: string, id: string) {
  const row = await queryOne<CompanyRow>(
    'SELECT * FROM partner_companies WHERE id = $1 AND tenant_id = $2',
    [id, tenantId],
  );
  if (!row) throw new NotFoundError('Partner company not found');
  return mapCompany(row);
}

export async function createPartnerCompany(tenantId: string, input: PartnerCompanyInput, actorId?: string) {
  const name = input.name.trim();
  const duplicate = await queryOne<{ id: string }>(
    'SELECT id FROM partner_companies WHERE tenant_id = $1 AND LOWER(name) = LOWER($2)',
    [tenantId, name],
  );
  if (duplicate) throw new ConflictError(`A partner company named "${name}" already exists`);

  const row = await queryOne<CompanyRow>(
    `INSERT INTO partner_companies
       (tenant_id, name, contact_name, contact_phone, contact_email, notes, is_active)
     VALUES ($1, $2, $3, $4, $5, $6, $7)
     RETURNING *`,
    [
      tenantId,
      name,
      cleanText(input.contactName),
      cleanText(input.contactPhone),
      cleanText(input.contactEmail),
      cleanText(input.notes),
      input.isActive !== false,
    ],
  );
  await audit(tenantId, actorId, 'partner.company_created', 'partner_company', row!.id, null, mapCompany(row!));
  return mapCompany(row!);
}

export async function updatePartnerCompany(
  tenantId: string,
  id: string,
  input: UpdatePartnerCompanyInput,
  actorId?: string,
) {
  const existing = await queryOne<CompanyRow>(
    'SELECT * FROM partner_companies WHERE id = $1 AND tenant_id = $2',
    [id, tenantId],
  );
  if (!existing) throw new NotFoundError('Partner company not found');

  const nextName = input.name !== undefined ? input.name.trim() : existing.name;
  if (input.name !== undefined && nextName.toLowerCase() !== existing.name.toLowerCase()) {
    const duplicate = await queryOne<{ id: string }>(
      'SELECT id FROM partner_companies WHERE tenant_id = $1 AND LOWER(name) = LOWER($2) AND id <> $3',
      [tenantId, nextName, id],
    );
    if (duplicate) throw new ConflictError(`A partner company named "${nextName}" already exists`);
  }

  const row = await queryOne<CompanyRow>(
    `UPDATE partner_companies
        SET name = $1,
            contact_name = $2,
            contact_phone = $3,
            contact_email = $4,
            notes = $5,
            is_active = $6,
            updated_at = NOW()
      WHERE id = $7 AND tenant_id = $8
      RETURNING *`,
    [
      nextName,
      input.contactName !== undefined ? cleanText(input.contactName) : existing.contact_name,
      input.contactPhone !== undefined ? cleanText(input.contactPhone) : existing.contact_phone,
      input.contactEmail !== undefined ? cleanText(input.contactEmail) : existing.contact_email,
      input.notes !== undefined ? cleanText(input.notes) : existing.notes,
      input.isActive !== undefined ? input.isActive : existing.is_active,
      id,
      tenantId,
    ],
  );
  await audit(tenantId, actorId, 'partner.company_updated', 'partner_company', id, mapCompany(existing), mapCompany(row!));
  return mapCompany(row!);
}

export async function deletePartnerCompany(tenantId: string, id: string, actorId?: string) {
  const existing = await queryOne<CompanyRow>(
    'SELECT * FROM partner_companies WHERE id = $1 AND tenant_id = $2',
    [id, tenantId],
  );
  if (!existing) throw new NotFoundError('Partner company not found');
  const usage = await queryOne<{ count: number }>(
    `SELECT COUNT(*)::int AS count FROM trip_leg_assignments
      WHERE tenant_id = $1 AND partner_company_id = $2`,
    [tenantId, id],
  );
  if (Number(usage?.count || 0) > 0) {
    throw new ConflictError('This partner company is used on trip legs. Deactivate it instead of deleting.');
  }
  await query('DELETE FROM partner_companies WHERE id = $1 AND tenant_id = $2', [id, tenantId]);
  await audit(tenantId, actorId, 'partner.company_deleted', 'partner_company', id, mapCompany(existing), null);
  return { id, deleted: true };
}

// ─── Partner vehicles ───

async function assertCompanyExists(tenantId: string, companyId: string) {
  const company = await queryOne<CompanyRow>(
    'SELECT * FROM partner_companies WHERE id = $1 AND tenant_id = $2',
    [companyId, tenantId],
  );
  if (!company) throw new NotFoundError('Partner company not found');
  return company;
}

export async function createPartnerVehicle(
  tenantId: string,
  companyId: string,
  input: PartnerVehicleInput,
  actorId?: string,
) {
  const company = await assertCompanyExists(tenantId, companyId);
  if (!company.is_active) throw new ConflictError('Cannot add a vehicle to an inactive partner company');
  const plate = input.plateNumber.trim();
  const duplicate = await queryOne<{ id: string }>(
    `SELECT id FROM partner_vehicles
      WHERE tenant_id = $1 AND partner_company_id = $2 AND LOWER(plate_number) = LOWER($3)`,
    [tenantId, companyId, plate],
  );
  if (duplicate) throw new ConflictError(`Vehicle ${plate} is already registered for this partner`);

  const row = await queryOne<VehicleRow>(
    `INSERT INTO partner_vehicles
       (tenant_id, partner_company_id, plate_number, vehicle_type, make, model, year,
        capacity_seated, notes, is_active)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
     RETURNING *`,
    [
      tenantId,
      companyId,
      plate,
      cleanText(input.vehicleType),
      cleanText(input.make),
      cleanText(input.model),
      input.year ?? null,
      input.capacitySeated ?? 0,
      cleanText(input.notes),
      input.isActive !== false,
    ],
  );
  await audit(tenantId, actorId, 'partner.vehicle_created', 'partner_vehicle', row!.id, null, mapVehicle(row!));
  return mapVehicle(row!);
}

export async function updatePartnerVehicle(
  tenantId: string,
  id: string,
  input: UpdatePartnerVehicleInput,
  actorId?: string,
) {
  const existing = await queryOne<VehicleRow>(
    'SELECT * FROM partner_vehicles WHERE id = $1 AND tenant_id = $2',
    [id, tenantId],
  );
  if (!existing) throw new NotFoundError('Partner vehicle not found');

  const nextPlate = input.plateNumber !== undefined ? input.plateNumber.trim() : existing.plate_number;
  if (input.plateNumber !== undefined && nextPlate.toLowerCase() !== existing.plate_number.toLowerCase()) {
    const duplicate = await queryOne<{ id: string }>(
      `SELECT id FROM partner_vehicles
        WHERE tenant_id = $1 AND partner_company_id = $2
          AND LOWER(plate_number) = LOWER($3) AND id <> $4`,
      [tenantId, existing.partner_company_id, nextPlate, id],
    );
    if (duplicate) throw new ConflictError(`Vehicle ${nextPlate} is already registered for this partner`);
  }

  const row = await queryOne<VehicleRow>(
    `UPDATE partner_vehicles
        SET plate_number = $1,
            vehicle_type = $2,
            make = $3,
            model = $4,
            year = $5,
            capacity_seated = $6,
            notes = $7,
            is_active = $8,
            updated_at = NOW()
      WHERE id = $9 AND tenant_id = $10
      RETURNING *`,
    [
      nextPlate,
      input.vehicleType !== undefined ? cleanText(input.vehicleType) : existing.vehicle_type,
      input.make !== undefined ? cleanText(input.make) : existing.make,
      input.model !== undefined ? cleanText(input.model) : existing.model,
      input.year !== undefined ? input.year : existing.year,
      input.capacitySeated !== undefined ? input.capacitySeated : existing.capacity_seated,
      input.notes !== undefined ? cleanText(input.notes) : existing.notes,
      input.isActive !== undefined ? input.isActive : existing.is_active,
      id,
      tenantId,
    ],
  );
  await audit(tenantId, actorId, 'partner.vehicle_updated', 'partner_vehicle', id, mapVehicle(existing), mapVehicle(row!));
  return mapVehicle(row!);
}

export async function deletePartnerVehicle(tenantId: string, id: string, actorId?: string) {
  const existing = await queryOne<VehicleRow>(
    'SELECT * FROM partner_vehicles WHERE id = $1 AND tenant_id = $2',
    [id, tenantId],
  );
  if (!existing) throw new NotFoundError('Partner vehicle not found');
  const usage = await queryOne<{ count: number }>(
    `SELECT COUNT(*)::int AS count FROM trip_leg_assignments
      WHERE tenant_id = $1 AND partner_vehicle_id = $2`,
    [tenantId, id],
  );
  if (Number(usage?.count || 0) > 0) {
    throw new ConflictError('This partner vehicle is used on trip legs. Deactivate it instead of deleting.');
  }
  await query('DELETE FROM partner_vehicles WHERE id = $1 AND tenant_id = $2', [id, tenantId]);
  await audit(tenantId, actorId, 'partner.vehicle_deleted', 'partner_vehicle', id, mapVehicle(existing), null);
  return { id, deleted: true };
}

// ─── Partner drivers ───

export async function createPartnerDriver(
  tenantId: string,
  companyId: string,
  input: PartnerDriverInput,
  actorId?: string,
) {
  const company = await assertCompanyExists(tenantId, companyId);
  if (!company.is_active) throw new ConflictError('Cannot add a driver to an inactive partner company');
  const row = await queryOne<DriverRow>(
    `INSERT INTO partner_drivers
       (tenant_id, partner_company_id, name, phone, license_number, license_expiry, notes, is_active)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
     RETURNING *`,
    [
      tenantId,
      companyId,
      input.name.trim(),
      cleanText(input.phone),
      cleanText(input.licenseNumber),
      input.licenseExpiry || null,
      cleanText(input.notes),
      input.isActive !== false,
    ],
  );
  await audit(tenantId, actorId, 'partner.driver_created', 'partner_driver', row!.id, null, mapDriver(row!));
  return mapDriver(row!);
}

export async function updatePartnerDriver(
  tenantId: string,
  id: string,
  input: UpdatePartnerDriverInput,
  actorId?: string,
) {
  const existing = await queryOne<DriverRow>(
    'SELECT * FROM partner_drivers WHERE id = $1 AND tenant_id = $2',
    [id, tenantId],
  );
  if (!existing) throw new NotFoundError('Partner driver not found');
  const row = await queryOne<DriverRow>(
    `UPDATE partner_drivers
        SET name = $1,
            phone = $2,
            license_number = $3,
            license_expiry = $4,
            notes = $5,
            is_active = $6,
            updated_at = NOW()
      WHERE id = $7 AND tenant_id = $8
      RETURNING *`,
    [
      input.name !== undefined ? input.name.trim() : existing.name,
      input.phone !== undefined ? cleanText(input.phone) : existing.phone,
      input.licenseNumber !== undefined ? cleanText(input.licenseNumber) : existing.license_number,
      input.licenseExpiry !== undefined ? (input.licenseExpiry || null) : existing.license_expiry,
      input.notes !== undefined ? cleanText(input.notes) : existing.notes,
      input.isActive !== undefined ? input.isActive : existing.is_active,
      id,
      tenantId,
    ],
  );
  await audit(tenantId, actorId, 'partner.driver_updated', 'partner_driver', id, mapDriver(existing), mapDriver(row!));
  return mapDriver(row!);
}

export async function deletePartnerDriver(tenantId: string, id: string, actorId?: string) {
  const existing = await queryOne<DriverRow>(
    'SELECT * FROM partner_drivers WHERE id = $1 AND tenant_id = $2',
    [id, tenantId],
  );
  if (!existing) throw new NotFoundError('Partner driver not found');
  const usage = await queryOne<{ count: number }>(
    `SELECT COUNT(*)::int AS count FROM trip_leg_assignments
      WHERE tenant_id = $1 AND partner_driver_id = $2`,
    [tenantId, id],
  );
  if (Number(usage?.count || 0) > 0) {
    throw new ConflictError('This partner driver is used on trip legs. Deactivate them instead of deleting.');
  }
  await query('DELETE FROM partner_drivers WHERE id = $1 AND tenant_id = $2', [id, tenantId]);
  await audit(tenantId, actorId, 'partner.driver_deleted', 'partner_driver', id, mapDriver(existing), null);
  return { id, deleted: true };
}

// ─── Leg assignments (partner vehicle + driver + cost per leg) ───

function todayIso() {
  return new Date().toISOString().slice(0, 10);
}

async function getLegForPartnerAssignment(tenantId: string, legId: string) {
  const leg = await queryOne<any>(
    `SELECT tl.id, tl.trip_id, tl.leg_code, tl.leg_date, tl.departure_time, tl.arrival_time,
            tl.status, tl.required_vehicle_count,
            t.status AS trip_status, t.closing_status AS trip_closing_status,
            t.vehicles_required AS trip_vehicles_required
       FROM trip_legs tl
       JOIN trips t ON t.id = tl.trip_id AND t.deleted_at IS NULL
      WHERE tl.id = $1 AND tl.tenant_id = $2`,
    [legId, tenantId],
  );
  if (!leg) throw new NotFoundError('Trip leg not found');
  return leg;
}

function assertLegEditable(leg: any) {
  if (leg.trip_closing_status === 'closed') {
    throw new ConflictError('Trip is closed and read-only. Reopen it before making changes.');
  }
  if (['completed', 'cancelled'].includes(leg.trip_status)) {
    throw new ConflictError(`Cannot assign partner vehicles to a ${leg.trip_status} trip`);
  }
}

export async function addPartnerLegAssignment(
  tenantId: string,
  legId: string,
  input: PartnerAssignmentInput,
  actorId?: string,
) {
  const leg = await getLegForPartnerAssignment(tenantId, legId);
  assertLegEditable(leg);
  const legDate = String(leg.leg_date || '').slice(0, 10);
  if (legDate && legDate < todayIso()) {
    throw new ConflictError(`This leg is dated ${legDate}, which is already past.`);
  }

  const vehicle = await queryOne<any>(
    `SELECT pv.*, pc.name AS partner_company_name, pc.is_active AS company_is_active
       FROM partner_vehicles pv
       JOIN partner_companies pc ON pc.id = pv.partner_company_id AND pc.tenant_id = pv.tenant_id
      WHERE pv.id = $1 AND pv.tenant_id = $2`,
    [input.partnerVehicleId, tenantId],
  );
  if (!vehicle) throw new NotFoundError('Partner vehicle not found');
  if (!vehicle.is_active) throw new ConflictError(`Partner vehicle ${vehicle.plate_number} is inactive`);
  if (!vehicle.company_is_active) throw new ConflictError(`Partner company ${vehicle.partner_company_name} is inactive`);

  const driver = await queryOne<DriverRow>(
    'SELECT * FROM partner_drivers WHERE id = $1 AND tenant_id = $2',
    [input.partnerDriverId, tenantId],
  );
  if (!driver) throw new NotFoundError('Partner driver not found');
  if (!driver.is_active) throw new ConflictError(`Partner driver ${driver.name} is inactive`);
  if (driver.partner_company_id !== vehicle.partner_company_id) {
    throw new ConflictError('The selected driver and vehicle must belong to the same partner company');
  }

  const required = Math.max(1, Number(leg.required_vehicle_count ?? leg.trip_vehicles_required ?? 1) || 1);
  const countRow = await queryOne<{ count: number }>(
    'SELECT COUNT(*)::int AS count FROM trip_leg_assignments WHERE trip_leg_id = $1 AND tenant_id = $2',
    [legId, tenantId],
  );
  const assignedCount = Number(countRow?.count || 0);
  if (assignedCount >= required) {
    throw new ConflictError(`This leg already has ${assignedCount} of ${required} vehicle(s) assigned`);
  }

  const duplicate = await queryOne<{ id: string }>(
    `SELECT id FROM trip_leg_assignments
      WHERE trip_leg_id = $1 AND tenant_id = $2 AND partner_vehicle_id = $3`,
    [legId, tenantId, input.partnerVehicleId],
  );
  if (duplicate) {
    throw new ConflictError(`Partner vehicle ${vehicle.plate_number} is already assigned to this leg`);
  }

  if (legDate) {
    const overlapping = await query<any>(
      `SELECT tl.id, tl.leg_code, tl.departure_time, tl.arrival_time,
              t.trip_number, a.partner_vehicle_id, a.partner_driver_id
         FROM trip_leg_assignments a
         JOIN trip_legs tl ON tl.id = a.trip_leg_id
         JOIN trips t ON t.id = tl.trip_id AND t.deleted_at IS NULL
        WHERE a.tenant_id = $1 AND tl.tenant_id = $1
          AND tl.leg_date = $2 AND tl.id <> $3
          AND tl.status NOT IN ('completed', 'cancelled')
          AND (a.partner_vehicle_id = $4 OR a.partner_driver_id = $5)`,
      [tenantId, legDate, legId, input.partnerVehicleId, input.partnerDriverId],
    );
    for (const other of overlapping || []) {
      if (!intervalsOverlap(leg.departure_time, leg.arrival_time, other.departure_time, other.arrival_time)) continue;
      if (other.partner_vehicle_id === input.partnerVehicleId) {
        throw new ConflictError(
          `Partner vehicle ${vehicle.plate_number} is already assigned to ${other.trip_number || 'another trip'} ${other.leg_code || ''}`.trim(),
        );
      }
      if (other.partner_driver_id === input.partnerDriverId) {
        throw new ConflictError(
          `Partner driver ${driver.name} is already assigned to ${other.trip_number || 'another trip'} ${other.leg_code || ''}`.trim(),
        );
      }
    }
  }

  const assignmentId = uuid();
  const currency = String(input.currency || 'SAR').toUpperCase();
  await query(
    `INSERT INTO trip_leg_assignments
       (id, tenant_id, trip_leg_id, bus_id, driver_id, notes,
        partner_company_id, partner_vehicle_id, partner_driver_id, partner_cost, partner_currency)
     VALUES ($1, $2, $3, NULL, NULL, $4, $5, $6, $7, $8, $9)`,
    [
      assignmentId,
      tenantId,
      legId,
      cleanText(input.notes),
      vehicle.partner_company_id,
      input.partnerVehicleId,
      input.partnerDriverId,
      input.costPerLeg,
      currency,
    ],
  );

  await syncTripRollup(tenantId, leg.trip_id);
  await syncLegAssignmentStatus(tenantId, legId, actorId ? { userId: actorId, roles: [] } : undefined);

  // D18: partner assignments are part of the leg's assignment history too.
  await recordAssignmentHistory({
    tenantId,
    legId,
    assignmentId,
    action: 'assigned',
    partnerVehicleId: input.partnerVehicleId,
    partnerDriverId: input.partnerDriverId,
    reason: null,
    actorId: actorId ?? null,
    snapshot: {
      legCode: leg.leg_code,
      legDate: legDate,
      partnerPlate: vehicle.plate_number,
      partnerDriverName: driver.name,
      partnerCompanyName: vehicle.partner_company_name,
      partnerCost: input.costPerLeg,
      partnerCurrency: currency,
      approvalStatus: 'approved',
    },
  });

  await audit(tenantId, actorId, 'leg.partner_assignment_added', 'trip_leg', legId, null, {
    assignmentId,
    partnerCompanyId: vehicle.partner_company_id,
    partnerCompanyName: vehicle.partner_company_name,
    partnerVehicleId: input.partnerVehicleId,
    plateNumber: vehicle.plate_number,
    partnerDriverId: input.partnerDriverId,
    driverName: driver.name,
    costPerLeg: input.costPerLeg,
    currency,
  });

  const updatedLeg = await getLegById(tenantId, legId);
  return {
    leg: updatedLeg,
    warnings: updatedLeg.warnings,
    assignmentId,
  };
}

export async function updatePartnerLegAssignment(
  tenantId: string,
  legId: string,
  assignmentId: string,
  input: UpdatePartnerAssignmentInput,
  actorId?: string,
) {
  const leg = await getLegForPartnerAssignment(tenantId, legId);
  assertLegEditable(leg);

  const existing = await queryOne<any>(
    `SELECT * FROM trip_leg_assignments
      WHERE id = $1 AND trip_leg_id = $2 AND tenant_id = $3 AND partner_vehicle_id IS NOT NULL`,
    [assignmentId, legId, tenantId],
  );
  if (!existing) throw new NotFoundError('Partner leg assignment not found');

  let driverId = existing.partner_driver_id as string | null;
  if (input.partnerDriverId !== undefined) {
    const driver = await queryOne<DriverRow>(
      'SELECT * FROM partner_drivers WHERE id = $1 AND tenant_id = $2',
      [input.partnerDriverId, tenantId],
    );
    if (!driver) throw new NotFoundError('Partner driver not found');
    if (!driver.is_active) throw new ConflictError(`Partner driver ${driver.name} is inactive`);
    if (driver.partner_company_id !== existing.partner_company_id) {
      throw new ConflictError('The selected driver and vehicle must belong to the same partner company');
    }
    driverId = input.partnerDriverId;
  }

  const cost = input.costPerLeg !== undefined ? input.costPerLeg : existing.partner_cost;
  const currency = input.currency ? input.currency.toUpperCase() : existing.partner_currency || 'SAR';
  const notes = input.notes !== undefined ? cleanText(input.notes) : existing.notes;

  await query(
    `UPDATE trip_leg_assignments
        SET partner_driver_id = $1,
            partner_cost = $2,
            partner_currency = $3,
            notes = $4,
            updated_at = NOW()
      WHERE id = $5 AND trip_leg_id = $6 AND tenant_id = $7`,
    [driverId, cost, currency, notes, assignmentId, legId, tenantId],
  );
  await syncLegAssignmentStatus(tenantId, legId, actorId ? { userId: actorId, roles: [] } : undefined);

  if ((existing.partner_driver_id || null) !== (driverId || null)) {
    await recordAssignmentHistory({
      tenantId,
      legId,
      assignmentId,
      action: 'replaced',
      partnerVehicleId: existing.partner_vehicle_id ?? null,
      partnerDriverId: driverId ?? null,
      reason: null,
      actorId: actorId ?? null,
      snapshot: {
        legCode: leg.leg_code,
        legDate: String(leg.leg_date || '').slice(0, 10),
        old: { partnerDriverId: existing.partner_driver_id ?? null },
        new: { partnerDriverId: driverId ?? null },
      },
    });
  }

  await audit(tenantId, actorId, 'leg.partner_assignment_updated', 'trip_leg', legId, {
    assignmentId,
    partnerDriverId: existing.partner_driver_id,
    costPerLeg: existing.partner_cost,
    currency: existing.partner_currency,
  }, {
    assignmentId,
    partnerDriverId: driverId,
    costPerLeg: cost,
    currency,
  });

  const updatedLeg = await getLegById(tenantId, legId);
  return { leg: updatedLeg, warnings: updatedLeg.warnings, assignmentId };
}
