/**
 * D8 — partner (rented) companies, vehicles, drivers and cost per leg.
 */

const mockQuery = jest.fn();
const mockQueryOne = jest.fn();
const mockCreateAuditLog = jest.fn();
const mockGetLegById = jest.fn();
const mockSyncLegAssignmentStatus = jest.fn();
const mockSyncTripRollup = jest.fn();

jest.mock('../db', () => ({
  query: (...args: any[]) => mockQuery(...args),
  queryOne: (...args: any[]) => mockQueryOne(...args),
}));

jest.mock('../middleware/audit', () => ({
  createAuditLog: (...args: any[]) => mockCreateAuditLog(...args),
}));

jest.mock('../services/tripLegService', () => ({
  getLegById: (...args: any[]) => mockGetLegById(...args),
  syncLegAssignmentStatus: (...args: any[]) => mockSyncLegAssignmentStatus(...args),
  syncTripRollup: (...args: any[]) => mockSyncTripRollup(...args),
  recordAssignmentHistory: jest.fn(async () => undefined),
  isFullyAssigned: jest.requireActual('../services/tripLegService').isFullyAssigned,
}));

import {
  addPartnerLegAssignment,
  createPartnerCompany,
  createPartnerDriver,
  createPartnerVehicle,
  deletePartnerCompany,
  listPartnerCompanies,
  updatePartnerLegAssignment,
} from '../services/partnerService';
import { isFullyAssigned } from '../services/tripLegService';
import { partnerAssignmentSchema } from '../validators/operations';

const TID = 'tenant-1';
const ACTOR = 'actor-1';
const LEG_ID = '11111111-1111-4111-8111-111111111111';
const TRIP_ID = '22222222-2222-4222-8222-222222222222';
const COMPANY_ID = '33333333-3333-4333-8333-333333333333';
const OTHER_COMPANY_ID = '44444444-4444-4444-8444-444444444444';
const VEHICLE_ID = '55555555-5555-4555-8555-555555555555';
const DRIVER_ID = '66666666-6666-4666-8666-666666666666';
const ASSIGNMENT_ID = '77777777-7777-4777-8777-777777777777';

function companyRow(overrides: Record<string, any> = {}) {
  return {
    id: COMPANY_ID,
    tenant_id: TID,
    name: 'Al Safar Rentals',
    contact_name: 'Saleh',
    contact_phone: '+966500000000',
    contact_email: 'ops@alsafar.example',
    notes: null,
    is_active: true,
    created_at: '2026-12-17T00:00:00Z',
    updated_at: '2026-12-17T00:00:00Z',
    ...overrides,
  };
}

function vehicleRow(overrides: Record<string, any> = {}) {
  return {
    id: VEHICLE_ID,
    tenant_id: TID,
    partner_company_id: COMPANY_ID,
    plate_number: 'PARTNER-1',
    vehicle_type: 'Bus',
    make: 'Volvo',
    model: '9700',
    year: 2024,
    capacity_seated: 45,
    notes: null,
    is_active: true,
    ...overrides,
  };
}

function driverRow(overrides: Record<string, any> = {}) {
  return {
    id: DRIVER_ID,
    tenant_id: TID,
    partner_company_id: COMPANY_ID,
    name: 'Partner Driver',
    phone: '+966511111111',
    license_number: 'LIC-1',
    license_expiry: '2027-12-31',
    notes: null,
    is_active: true,
    ...overrides,
  };
}

function legRow(overrides: Record<string, any> = {}) {
  return {
    id: LEG_ID,
    trip_id: TRIP_ID,
    leg_code: 'TR-1-S1',
    leg_date: '2099-12-20',
    departure_time: '08:00:00',
    arrival_time: '10:00:00',
    status: 'scheduled',
    required_vehicle_count: 1,
    trip_status: 'scheduled',
    trip_closing_status: 'open',
    trip_vehicles_required: 1,
    ...overrides,
  };
}

beforeEach(() => {
  jest.resetAllMocks();
  mockGetLegById.mockResolvedValue({ id: LEG_ID, warnings: [] });
  mockCreateAuditLog.mockResolvedValue(undefined);
  mockQuery.mockResolvedValue([]);
});

describe('D8 partner companies, vehicles and drivers', () => {
  it('creates a partner company with trimmed fields and audit log', async () => {
    mockQueryOne
      .mockResolvedValueOnce(null) // duplicate check
      .mockResolvedValueOnce(companyRow());
    const result = await createPartnerCompany(TID, {
      name: '  Al Safar Rentals ',
      contactName: 'Saleh',
      contactPhone: '+966500000000',
      contactEmail: 'ops@alsafar.example',
    }, ACTOR);

    expect(result.id).toBe(COMPANY_ID);
    expect(result.name).toBe('Al Safar Rentals');
    expect(mockQueryOne.mock.calls[0][0]).toContain('LOWER(name) = LOWER');
    expect(mockCreateAuditLog).toHaveBeenCalledWith(expect.objectContaining({
      action: 'partner.company_created',
      resourceId: COMPANY_ID,
    }));
  });

  it('rejects a duplicate partner company name in the same tenant', async () => {
    mockQueryOne.mockResolvedValueOnce({ id: 'existing' });
    await expect(createPartnerCompany(TID, { name: 'Al Safar Rentals' }, ACTOR))
      .rejects.toThrow(/already exists/i);
  });

  it('lists partner companies with their active vehicles and drivers', async () => {
    mockQuery
      .mockResolvedValueOnce([companyRow()])
      .mockResolvedValueOnce([vehicleRow()])
      .mockResolvedValueOnce([driverRow()]);

    const result = await listPartnerCompanies(TID, {});
    expect(result).toHaveLength(1);
    expect(result[0].vehicleCount).toBe(1);
    expect(result[0].driverCount).toBe(1);
    expect(result[0].vehicles[0].plateNumber).toBe('PARTNER-1');
    expect(result[0].drivers[0].name).toBe('Partner Driver');
  });

  it('adds a partner vehicle with capacity and blocks duplicate plate on the same partner', async () => {
    mockQueryOne
      .mockResolvedValueOnce(companyRow()) // company lookup
      .mockResolvedValueOnce({ id: 'dup' }); // duplicate plate
    await expect(createPartnerVehicle(TID, COMPANY_ID, {
      plateNumber: 'partner-1', capacitySeated: 45,
    }, ACTOR)).rejects.toThrow(/already registered/i);

    mockQueryOne
      .mockResolvedValueOnce(companyRow())
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce(vehicleRow({ capacity_seated: 45 }));
    const vehicle = await createPartnerVehicle(TID, COMPANY_ID, {
      plateNumber: 'PARTNER-1', vehicleType: 'Bus', capacitySeated: 45,
    }, ACTOR);
    expect(vehicle.capacitySeated).toBe(45);
    expect(vehicle.partnerCompanyId).toBe(COMPANY_ID);
  });

  it('adds a partner driver and blocks additions to an inactive partner', async () => {
    mockQueryOne
      .mockResolvedValueOnce(companyRow({ is_active: false }));
    await expect(createPartnerDriver(TID, COMPANY_ID, { name: 'Driver' }, ACTOR))
      .rejects.toThrow(/inactive partner/i);

    mockQueryOne
      .mockResolvedValueOnce(companyRow())
      .mockResolvedValueOnce(driverRow());
    const driver = await createPartnerDriver(TID, COMPANY_ID, {
      name: 'Partner Driver', licenseExpiry: '2027-12-31',
    }, ACTOR);
    expect(driver.name).toBe('Partner Driver');
    expect(driver.licenseExpiry).toBe('2027-12-31');
  });

  it('refuses to delete a partner company that is used on trip legs', async () => {
    mockQueryOne
      .mockResolvedValueOnce(companyRow())
      .mockResolvedValueOnce({ count: 2 });
    await expect(deletePartnerCompany(TID, COMPANY_ID, ACTOR))
      .rejects.toThrow(/used on trip legs/i);
  });
});

describe('D8 partner leg assignments and cost per leg', () => {
  it('validates the cost per leg and rejects negative cost', () => {
    expect(() => partnerAssignmentSchema.parse({
      partnerVehicleId: VEHICLE_ID,
      partnerDriverId: DRIVER_ID,
      costPerLeg: -10,
    })).toThrow(/cannot be negative/i);
    const parsed = partnerAssignmentSchema.parse({
      partnerVehicleId: VEHICLE_ID,
      partnerDriverId: DRIVER_ID,
      costPerLeg: '850.50',
    });
    expect(parsed.costPerLeg).toBe(850.5);
  });

  it('assigns a partner vehicle + driver with cost per leg into trip_leg_assignments', async () => {
    mockQueryOne
      .mockResolvedValueOnce(legRow())
      .mockResolvedValueOnce({ ...vehicleRow(), partner_company_name: 'Al Safar Rentals', company_is_active: true })
      .mockResolvedValueOnce(driverRow())
      .mockResolvedValueOnce({ count: 0 })
      .mockResolvedValueOnce(null);

    const result = await addPartnerLegAssignment(TID, LEG_ID, {
      partnerVehicleId: VEHICLE_ID,
      partnerDriverId: DRIVER_ID,
      costPerLeg: 850.5,
      currency: 'sar',
    }, ACTOR);

    expect(result.assignmentId).toBeTruthy();
    expect(result.leg.id).toBe(LEG_ID);

    const insertCall = mockQuery.mock.calls.find((call: any[]) =>
      String(call[0]).includes('INSERT INTO trip_leg_assignments')
    );
    expect(insertCall).toBeTruthy();
    expect(insertCall![0]).toContain('partner_vehicle_id');
    expect(insertCall![0]).toContain('partner_cost');
    expect(insertCall![0]).toContain('NULL, NULL');
    const params = insertCall![1];
    expect(params[4]).toBe(COMPANY_ID); // partner_company_id
    expect(params[5]).toBe(VEHICLE_ID);
    expect(params[6]).toBe(DRIVER_ID);
    expect(params[7]).toBe(850.5);
    expect(params[8]).toBe('SAR');

    expect(mockSyncTripRollup).toHaveBeenCalledWith(TID, TRIP_ID);
    expect(mockSyncLegAssignmentStatus).toHaveBeenCalledWith(TID, LEG_ID, { userId: ACTOR, roles: [] });
    expect(mockCreateAuditLog).toHaveBeenCalledWith(expect.objectContaining({
      action: 'leg.partner_assignment_added',
      resourceId: LEG_ID,
      newValue: expect.objectContaining({ costPerLeg: 850.5, currency: 'SAR' }),
    }));
  });

  it('rejects a partner driver that belongs to a different partner company', async () => {
    mockQueryOne
      .mockResolvedValueOnce(legRow())
      .mockResolvedValueOnce({ ...vehicleRow(), partner_company_name: 'Al Safar Rentals', company_is_active: true })
      .mockResolvedValueOnce(driverRow({ partner_company_id: OTHER_COMPANY_ID }));

    await expect(addPartnerLegAssignment(TID, LEG_ID, {
      partnerVehicleId: VEHICLE_ID,
      partnerDriverId: DRIVER_ID,
      costPerLeg: 500,
    }, ACTOR)).rejects.toThrow(/same partner company/i);
    expect(mockQuery).not.toHaveBeenCalledWith(
      expect.stringContaining('INSERT INTO trip_leg_assignments'),
      expect.anything(),
    );
  });

  it('rejects a partner vehicle that is already assigned on an overlapping leg', async () => {
    mockQueryOne
      .mockResolvedValueOnce(legRow())
      .mockResolvedValueOnce({ ...vehicleRow(), partner_company_name: 'Al Safar Rentals', company_is_active: true })
      .mockResolvedValueOnce(driverRow())
      .mockResolvedValueOnce({ count: 0 })
      .mockResolvedValueOnce(null);
    mockQuery.mockResolvedValueOnce([{
      id: 'other-leg', leg_code: 'TR-2-S1', departure_time: '09:00:00', arrival_time: '11:00:00',
      trip_number: 'TR-2', partner_vehicle_id: VEHICLE_ID, partner_driver_id: null,
    }]);

    await expect(addPartnerLegAssignment(TID, LEG_ID, {
      partnerVehicleId: VEHICLE_ID,
      partnerDriverId: DRIVER_ID,
      costPerLeg: 500,
    }, ACTOR)).rejects.toThrow(/already assigned/i);
  });

  it('updates partner driver and cost per leg', async () => {
    mockQueryOne
      .mockResolvedValueOnce(legRow())
      .mockResolvedValueOnce({
        id: ASSIGNMENT_ID,
        partner_company_id: COMPANY_ID,
        partner_driver_id: DRIVER_ID,
        partner_cost: '500.00',
        partner_currency: 'SAR',
        notes: null,
      })
      .mockResolvedValueOnce(driverRow());

    const result = await updatePartnerLegAssignment(TID, LEG_ID, ASSIGNMENT_ID, {
      costPerLeg: 975,
    }, ACTOR);

    expect(result.assignmentId).toBe(ASSIGNMENT_ID);
    const updateCall = mockQuery.mock.calls.find((call: any[]) =>
      String(call[0]).includes('UPDATE trip_leg_assignments')
    );
    expect(updateCall).toBeTruthy();
    expect(updateCall![1][1]).toBe(975);
    expect(mockCreateAuditLog).toHaveBeenCalledWith(expect.objectContaining({
      action: 'leg.partner_assignment_updated',
    }));
  });

  it('treats a partner-driven vehicle as fully assigned without an own-fleet driverId', () => {
    expect(isFullyAssigned([{ driverId: null, partnerDriverId: DRIVER_ID }], 1)).toBe(true);
    expect(isFullyAssigned([{ driverId: null, partnerDriverId: null }], 1)).toBe(false);
  });
});

describe('D8 phase 20 migration schema', () => {
  it('creates partner tables, allows bus_id NULL and enforces one vehicle per leg', () => {
    const fs = require('fs');
    const path = require('path');
    const source = fs.readFileSync(
      path.join(__dirname, '..', 'migrate-phase20.ts'),
      'utf8',
    );
    expect(source).toContain('CREATE TABLE IF NOT EXISTS partner_companies');
    expect(source).toContain('CREATE TABLE IF NOT EXISTS partner_vehicles');
    expect(source).toContain('CREATE TABLE IF NOT EXISTS partner_drivers');
    expect(source).toContain('ALTER COLUMN bus_id DROP NOT NULL');
    expect(source).toContain('partner_cost NUMERIC(12, 2)');
    expect(source).toContain('idx_leg_assignments_partner_vehicle');
    expect(source).toContain('CHECK (bus_id IS NOT NULL OR partner_vehicle_id IS NOT NULL)');
  });
});
