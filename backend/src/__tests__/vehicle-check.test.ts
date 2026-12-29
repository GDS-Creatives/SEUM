import * as fs from 'fs';
import { query, queryOne } from '../db';
import { createTask } from '../services/maintenanceService';
import { getTripSettings } from '../services/companySettingsService';
import {
  ConflictError,
  ForbiddenError,
  NotFoundError,
  ValidationError,
} from '../utils/errors';
import {
  clearVehicleCheck,
  getChecklist,
  getMyVehicleCheck,
  listVehicleChecks,
  resolveDriverBus,
  submitVehicleCheck,
} from '../services/vehicleCheckService';
import { uploadPhoto } from '../controllers/vehicleCheckController';

jest.mock('../db', () => ({
  query: jest.fn(),
  queryOne: jest.fn(),
}));

jest.mock('../services/maintenanceService', () => ({
  createTask: jest.fn(),
}));

jest.mock('../services/companySettingsService', () => {
  const actual = jest.requireActual('../services/companySettingsService');
  return {
    ...actual,
    getTripSettings: jest.fn(),
  };
});

jest.mock('fs', () => {
  const actual = jest.requireActual('fs');
  return { ...actual, unlinkSync: jest.fn() };
});

const mockQ = query as jest.Mock;
const mockQ1 = queryOne as jest.Mock;
const mockCreateTask = createTask as jest.Mock;
const mockGetTripSettings = getTripSettings as jest.Mock;

const TID = 'tenant-1';
const BUS_ID = 'bus-1';
const DRIVER_ID = 'driver-user-1';
const DATE = '2026-12-29';

const CHECKLIST = [
  { key: 'tyres', label: 'Tyres', labelAr: 'الإطارات', critical: false },
  { key: 'brakes', label: 'Brakes', labelAr: 'الفرامل', critical: true },
  { key: 'lights', label: 'Lights', labelAr: 'الأنوار', critical: false },
];

function allOkItems(overrides: Record<string, Record<string, any>> = {}) {
  return CHECKLIST.map((item) => ({ key: item.key, ok: true, ...(overrides[item.key] || {}) }));
}

function checkRow(over: Record<string, any> = {}) {
  return {
    id: 'chk-1',
    tenant_id: TID,
    bus_id: BUS_ID,
    driver_id: DRIVER_ID,
    check_date: DATE,
    odometer_km: null,
    items: [],
    overall_status: 'passed',
    notes: null,
    maintenance_task_id: null,
    cleared_at: null,
    cleared_by: null,
    clear_note: null,
    created_at: '2026-12-29T06:00:00.000Z',
    updated_at: '2026-12-29T06:00:00.000Z',
    ...over,
  };
}

function insertedFromParams(params: any[]) {
  return checkRow({
    tenant_id: params[0],
    bus_id: params[1],
    driver_id: params[2],
    check_date: params[3],
    odometer_km: params[4],
    items: JSON.parse(params[5]),
    overall_status: params[6],
    notes: params[7],
  });
}

beforeEach(() => {
  jest.resetAllMocks();
  mockGetTripSettings.mockResolvedValue({ vehicleChecklist: CHECKLIST });
});

describe('D28 checklist and driver day lookup', () => {
  it('returns the tenant checklist and falls back to defaults when empty', async () => {
    const list = await getChecklist(TID);
    expect(list).toEqual(CHECKLIST);

    mockGetTripSettings.mockResolvedValueOnce({ vehicleChecklist: [] });
    const fallback = await getChecklist(TID);
    expect(fallback.length).toBe(8);
    expect(fallback.find((item) => item.key === 'brakes')?.critical).toBe(true);
  });

  it('resolves the driver assigned bus and leg for the day', async () => {
    mockQ1.mockResolvedValueOnce({
      bus_id: BUS_ID,
      plate_number: 'ABC 123',
      vehicle_type: 'Bus',
      leg_id: 'leg-1',
      leg_code: 'TR-1-L1',
      trip_number: 'TR-2026-0001',
      origin: 'Jeddah',
      destination: 'Makkah',
      departure_time: '10:00:00',
    });

    const result = await resolveDriverBus(TID, DRIVER_ID, DATE);
    expect(result.bus).toEqual({ id: BUS_ID, plateNumber: 'ABC 123', vehicleType: 'Bus' });
    expect(result.leg).toEqual({
      legId: 'leg-1',
      legCode: 'TR-1-L1',
      tripNumber: 'TR-2026-0001',
      origin: 'Jeddah',
      destination: 'Makkah',
      departureTime: '10:00',
    });

    const [sql, params] = mockQ1.mock.calls[0];
    const text = String(sql);
    expect(text).toContain('a.driver_id = $2 OR a.second_driver_id = $2');
    expect(text).toContain("COALESCE(a.approval_status, 'approved') = 'approved'");
    expect(text).toContain("tl.status");
    expect(text).toContain('a.tenant_id = $1');
    expect(text).toContain('t.deleted_at IS NULL');
    expect(params).toEqual([TID, DRIVER_ID, DATE]);
  });

  it('getMyVehicleCheck returns bus, leg, checklist and the latest check for that bus/day', async () => {
    mockQ1.mockImplementation((sql: string) => {
      const s = String(sql);
      if (s.includes('FROM trip_leg_assignments a')) {
        return Promise.resolve({
          bus_id: BUS_ID,
          plate_number: 'ABC 123',
          vehicle_type: 'Bus',
          leg_id: 'leg-1',
          leg_code: 'TR-1-L1',
          trip_number: 'TR-2026-0001',
          origin: 'Jeddah',
          destination: 'Makkah',
          departure_time: '10:00:00',
        });
      }
      if (s.includes('FROM vehicle_checks')) {
        return Promise.resolve(
          checkRow({
            overall_status: 'failed',
            items: [{ key: 'tyres', ok: false, note: 'Worn', photoUrl: '/uploads/t.jpg' }],
          }),
        );
      }
      return Promise.resolve(null);
    });

    const res = await getMyVehicleCheck(TID, DRIVER_ID, DATE);
    expect(res.date).toBe(DATE);
    expect(res.bus?.plateNumber).toBe('ABC 123');
    expect(res.leg?.legCode).toBe('TR-1-L1');
    expect(res.checklist).toEqual(CHECKLIST);
    expect(res.check?.id).toBe('chk-1');
    expect(res.check?.checkDate).toBe(DATE);
    expect(res.check?.overallStatus).toBe('failed');

    const latestCall = mockQ1.mock.calls.find(([sql]) => String(sql).includes('FROM vehicle_checks'));
    expect(String(latestCall[0])).toContain('tenant_id = $1 AND bus_id = $2 AND check_date = $3::date');
    expect(latestCall[1]).toEqual([TID, BUS_ID, DATE]);
  });

  it('getMyVehicleCheck returns a null bus and null check when nothing is assigned', async () => {
    mockQ1.mockResolvedValue(null);
    const res = await getMyVehicleCheck(TID, DRIVER_ID, DATE);
    expect(res.bus).toBeNull();
    expect(res.leg).toBeNull();
    expect(res.check).toBeNull();
    expect(res.checklist).toEqual(CHECKLIST);
    expect(mockQ1).toHaveBeenCalledTimes(1);
  });
});

describe('D28 submit vehicle check', () => {
  function setupHappyPath(options: {
    onInsert?: (params: any[]) => any;
    onUpdate?: (params: any[]) => any;
    onUploadCheck?: (params: any[]) => any;
  } = {}) {
    let inserted: any = null;
    mockQ1.mockImplementation((sql: string, params?: any[]) => {
      const s = String(sql);
      if (s.includes('SELECT id, is_active FROM buses')) {
        return Promise.resolve({ id: BUS_ID, is_active: true });
      }
      if (s.includes('FROM trip_leg_assignments a')) {
        return Promise.resolve({ ok: 1 });
      }
      if (s.includes('FROM upload_uploads')) {
        return Promise.resolve(
          options.onUploadCheck
            ? options.onUploadCheck(params || [])
            : { url: params?.[0], tenant_id: params?.[1], uploaded_by: params?.[2] },
        );
      }
      if (s.includes('INSERT INTO vehicle_checks')) {
        inserted = options.onInsert ? options.onInsert(params || []) : insertedFromParams(params || []);
        return Promise.resolve(inserted);
      }
      if (s.includes('UPDATE vehicle_checks')) {
        return Promise.resolve(
          options.onUpdate
            ? options.onUpdate(params || [])
            : { ...inserted, maintenance_task_id: params?.[0], updated_at: params?.[3] },
        );
      }
      return Promise.resolve(null);
    });
  }

  it('passes when every checklist item is ok and never touches maintenance/readiness', async () => {
    setupHappyPath();
    mockQ.mockResolvedValue([]);

    const res = await submitVehicleCheck(TID, DRIVER_ID, ['driver'], {
      busId: BUS_ID,
      checkDate: DATE,
      odometerKm: 45000,
      items: allOkItems(),
      notes: 'All good',
    });

    expect(res.check.overallStatus).toBe('passed');
    expect(res.check.checkDate).toBe(DATE);
    expect(res.check.odometerKm).toBe(45000);
    expect(res.check.notes).toBe('All good');
    expect(res.check.items).toHaveLength(3);
    expect(res.check.items[0]).toMatchObject({
      key: 'tyres',
      label: 'Tyres',
      labelAr: 'الإطارات',
      critical: false,
      ok: true,
      note: null,
      photoUrl: null,
    });
    expect(res.criticalFailure).toBe(false);
    expect(res.busBlocked).toBe(false);
    expect(res.maintenanceTasks).toEqual([]);
    expect(mockCreateTask).not.toHaveBeenCalled();
    expect(mockQ).not.toHaveBeenCalled();

    const insertCall = mockQ1.mock.calls.find(([sql]) => String(sql).includes('INSERT INTO vehicle_checks'));
    expect(String(insertCall[0])).toContain('RETURNING *');
    expect(insertCall[1]).toEqual([
      TID,
      BUS_ID,
      DRIVER_ID,
      DATE,
      45000,
      expect.any(String),
      'passed',
      'All good',
    ]);
  });

  it('requires a note and a valid photo for every failed item', async () => {
    setupHappyPath();

    const items = allOkItems({
      brakes: { ok: false },
      tyres: { ok: false, note: 'Worn tread', photoUrl: 'javascript:alert(1)' },
    });

    let error: any;
    try {
      await submitVehicleCheck(TID, DRIVER_ID, ['driver'], {
        busId: BUS_ID,
        checkDate: DATE,
        items,
      });
    } catch (err) {
      error = err;
    }

    expect(error).toBeInstanceOf(ValidationError);
    expect(error.statusCode).toBe(422);
    const fields = error.errors.map((e: any) => e.field);
    expect(fields).toContain('items.brakes');
    expect(fields).toContain('items.tyres');
    expect(
      error.errors.some((e: any) => e.field === 'items.brakes' && /note/i.test(e.message)),
    ).toBe(true);
    expect(
      error.errors.some((e: any) => e.field === 'items.brakes' && /photo/i.test(e.message)),
    ).toBe(true);
    expect(
      error.errors.some((e: any) => e.field === 'items.tyres' && /photo/i.test(e.message)),
    ).toBe(true);
    expect(mockQ1.mock.calls.some(([sql]) => String(sql).includes('INSERT INTO vehicle_checks'))).toBe(false);
    expect(mockCreateTask).not.toHaveBeenCalled();
  });

  it('rejects a photo uploaded by another tenant or user', async () => {
    setupHappyPath({ onUploadCheck: () => null });

    let error: any;
    try {
      await submitVehicleCheck(TID, DRIVER_ID, ['driver'], {
        busId: BUS_ID,
        checkDate: DATE,
        items: allOkItems({
          tyres: { ok: false, note: 'Worn tread', photoUrl: '/uploads/foreign.jpg' },
        }),
      });
    } catch (err) {
      error = err;
    }

    expect(error).toBeInstanceOf(ValidationError);
    expect(error.errors).toEqual([
      { field: 'items.tyres', message: 'Upload the photo through the vehicle check form' },
    ]);
    const uploadCall = mockQ1.mock.calls.find(([sql]) => String(sql).includes('FROM upload_uploads'));
    expect(uploadCall).toBeTruthy();
    expect(String(uploadCall[0])).toContain('url = $1');
    expect(String(uploadCall[0])).toContain('tenant_id = $2');
    expect(String(uploadCall[0])).toContain('(uploaded_by = $3 OR uploaded_by IS NULL)');
    expect(uploadCall[1]).toEqual(['/uploads/foreign.jpg', TID, DRIVER_ID]);
    expect(
      mockQ1.mock.calls.some(([sql]) => String(sql).includes('INSERT INTO vehicle_checks')),
    ).toBe(false);
    expect(mockCreateTask).not.toHaveBeenCalled();
  });

  it('rejects a tenant upload registered to a different user', async () => {
    setupHappyPath({
      onUploadCheck: (params) => ({
        url: params[0],
        tenant_id: params[1],
        uploaded_by: 'someone-else',
      }),
    });

    await expect(
      submitVehicleCheck(TID, DRIVER_ID, ['driver'], {
        busId: BUS_ID,
        checkDate: DATE,
        items: allOkItems({
          tyres: { ok: false, note: 'Worn tread', photoUrl: '/uploads/other-user.jpg' },
        }),
      }),
    ).rejects.toMatchObject({
      statusCode: 422,
      errors: [
        { field: 'items.tyres', message: 'Upload the photo through the vehicle check form' },
      ],
    });
    expect(
      mockQ1.mock.calls.some(([sql]) => String(sql).includes('INSERT INTO vehicle_checks')),
    ).toBe(false);
  });

  it('rejects external http(s) photo URLs without trusting them', async () => {
    setupHappyPath();

    let error: any;
    try {
      await submitVehicleCheck(TID, DRIVER_ID, ['driver'], {
        busId: BUS_ID,
        checkDate: DATE,
        items: allOkItems({
          tyres: { ok: false, note: 'Worn tread', photoUrl: 'https://cdn.example.com/tyre.jpg' },
          lights: { ok: false, note: 'Broken', photoUrl: 'http://evil.example/light.jpg' },
        }),
      });
    } catch (err) {
      error = err;
    }

    expect(error).toBeInstanceOf(ValidationError);
    expect(error.errors).toEqual([
      { field: 'items.tyres', message: 'Upload the photo through the vehicle check form' },
      { field: 'items.lights', message: 'Upload the photo through the vehicle check form' },
    ]);
    expect(
      mockQ1.mock.calls.some(([sql]) => String(sql).includes('FROM upload_uploads')),
    ).toBe(false);
    expect(
      mockQ1.mock.calls.some(([sql]) => String(sql).includes('INSERT INTO vehicle_checks')),
    ).toBe(false);
    expect(mockCreateTask).not.toHaveBeenCalled();
  });

  it('accepts a photo registered to the uploading user in upload_uploads', async () => {
    setupHappyPath();
    mockCreateTask.mockResolvedValue({ id: 'task-tyre-1' });
    mockQ.mockResolvedValue([]);

    const res = await submitVehicleCheck(TID, DRIVER_ID, ['driver'], {
      busId: BUS_ID,
      checkDate: DATE,
      items: allOkItems({
        tyres: { ok: true, photoUrl: '/uploads/passed-item.jpg' },
        brakes: { ok: false, note: 'Pedal soft', photoUrl: '/uploads/owned.jpg' },
      }),
    });

    expect(res.check.overallStatus).toBe('failed');
    expect(res.check.items.find((item) => item.key === 'brakes')).toMatchObject({
      ok: false,
      critical: true,
      photoUrl: '/uploads/owned.jpg',
    });
    expect(res.check.items.find((item) => item.key === 'tyres')?.photoUrl).toBe(
      '/uploads/passed-item.jpg',
    );
    const uploadCalls = mockQ1.mock.calls.filter(([sql]) =>
      String(sql).includes('FROM upload_uploads'),
    );
    expect(uploadCalls.map(([, params]) => params)).toEqual([
      ['/uploads/passed-item.jpg', TID, DRIVER_ID],
      ['/uploads/owned.jpg', TID, DRIVER_ID],
    ]);
    expect(mockCreateTask).toHaveBeenCalledTimes(1);
  });

  it('allows a legacy tenant upload whose uploaded_by is null', async () => {
    setupHappyPath({
      onUploadCheck: (params) => ({ url: params[0], tenant_id: params[1], uploaded_by: null }),
    });
    mockCreateTask.mockResolvedValue({ id: 'task-tyre-1' });
    mockQ.mockResolvedValue([]);

    const res = await submitVehicleCheck(TID, DRIVER_ID, ['driver'], {
      busId: BUS_ID,
      checkDate: DATE,
      items: allOkItems({
        tyres: { ok: false, note: 'Worn tread', photoUrl: '/uploads/legacy.jpg' },
      }),
    });

    expect(res.maintenanceTasks).toHaveLength(1);
    expect(res.check.items.find((item) => item.key === 'tyres')?.photoUrl).toBe(
      '/uploads/legacy.jpg',
    );
  });

  it('rejects missing, duplicate and unknown checklist items', async () => {
    setupHappyPath();

    // Missing "brakes".
    let error: any;
    try {
      await submitVehicleCheck(TID, DRIVER_ID, ['driver'], {
        busId: BUS_ID,
        checkDate: DATE,
        items: allOkItems().filter((item) => item.key !== 'brakes'),
      });
    } catch (err) {
      error = err;
    }
    expect(error).toBeInstanceOf(ValidationError);
    expect(error.errors.some((e: any) => e.field === 'items' && e.message.includes('brakes'))).toBe(true);

    // Duplicate "tyres" + unknown "ghost".
    error = undefined;
    try {
      await submitVehicleCheck(TID, DRIVER_ID, ['driver'], {
        busId: BUS_ID,
        checkDate: DATE,
        items: [...allOkItems(), { key: 'tyres', ok: true }, { key: 'ghost', ok: true }],
      });
    } catch (err) {
      error = err;
    }
    expect(error).toBeInstanceOf(ValidationError);
    const fields = error.errors.map((e: any) => e.field);
    expect(fields).toContain('items.tyres');
    expect(fields).toContain('items.ghost');
    expect(mockQ1.mock.calls.some(([sql]) => String(sql).includes('INSERT INTO vehicle_checks'))).toBe(false);
  });

  it('a failed brake opens a critical brake_inspection task and blocks the bus', async () => {
    setupHappyPath();
    mockCreateTask.mockResolvedValue({ id: 'task-brake-1' });
    mockQ.mockResolvedValue([]);

    const res = await submitVehicleCheck(TID, DRIVER_ID, ['driver'], {
      busId: BUS_ID,
      checkDate: DATE,
      items: allOkItems({
        brakes: { ok: false, note: 'Pedal soft', photoUrl: '/uploads/brake.jpg' },
      }),
    });

    const expectedDescription =
      'Daily vehicle check: Brakes — Pedal soft (photo: /uploads/brake.jpg, check: chk-1)';
    expect(mockCreateTask).toHaveBeenCalledTimes(1);
    expect(mockCreateTask).toHaveBeenCalledWith(TID, DRIVER_ID, {
      bus_id: BUS_ID,
      task_type: 'brake_inspection',
      description: expectedDescription,
      priority: 'critical',
      scheduled_date: DATE,
    });

    expect(res.criticalFailure).toBe(true);
    expect(res.busBlocked).toBe(true);
    expect(res.check.overallStatus).toBe('failed');
    expect(res.check.maintenanceTaskId).toBe('task-brake-1');
    expect(res.maintenanceTasks).toEqual([
      {
        id: 'task-brake-1',
        taskType: 'brake_inspection',
        priority: 'critical',
        description: expectedDescription,
        itemKey: 'brakes',
      },
    ]);

    // The failed item is still stored on the check with its note and photo.
    expect(res.check.items.find((item) => item.key === 'brakes')).toMatchObject({
      ok: false,
      critical: true,
      note: 'Pedal soft',
      photoUrl: '/uploads/brake.jpg',
    });

    const readiness = mockQ.mock.calls.find(([sql]) => String(sql).includes('INSERT INTO bus_readiness'));
    expect(readiness).toBeTruthy();
    expect(String(readiness[0])).toContain("'out_of_service'");
    expect(String(readiness[0])).toContain('ON CONFLICT (bus_id, tenant_id) DO UPDATE');
    expect(readiness[1].slice(0, 2)).toEqual([BUS_ID, TID]);
    expect(readiness[1][3]).toBe(DRIVER_ID);
    expect(String(readiness[1][2])).toContain('Brakes');

    const busUpdate = mockQ.mock.calls.find(([sql]) =>
      String(sql).includes("UPDATE buses SET status = 'maintenance'"),
    );
    expect(busUpdate).toBeTruthy();
    expect(String(busUpdate[0])).toContain('tenant_id = $2');
    expect(busUpdate[1]).toEqual([BUS_ID, TID]);
  });

  it('a non-critical failure creates a high-priority task without blocking the bus', async () => {
    setupHappyPath();
    mockCreateTask.mockResolvedValue({ id: 'task-tyre-1' });
    mockQ.mockResolvedValue([]);

    const res = await submitVehicleCheck(TID, DRIVER_ID, ['driver'], {
      busId: BUS_ID,
      checkDate: DATE,
      items: allOkItems({
        tyres: { ok: false, note: 'Worn tread', photoUrl: '/uploads/tyre.jpg' },
      }),
    });

    expect(mockCreateTask).toHaveBeenCalledTimes(1);
    expect(mockCreateTask).toHaveBeenCalledWith(TID, DRIVER_ID, {
      bus_id: BUS_ID,
      task_type: 'tire_replacement',
      description:
        'Daily vehicle check: Tyres — Worn tread (photo: /uploads/tyre.jpg, check: chk-1)',
      priority: 'high',
      scheduled_date: DATE,
    });
    expect(res.criticalFailure).toBe(false);
    expect(res.busBlocked).toBe(false);
    expect(res.maintenanceTasks[0]).toMatchObject({
      id: 'task-tyre-1',
      taskType: 'tire_replacement',
      priority: 'high',
      itemKey: 'tyres',
    });
    expect(res.check.overallStatus).toBe('failed');
    expect(res.check.maintenanceTaskId).toBe('task-tyre-1');
    // No readiness upsert and no buses update.
    expect(mockQ).not.toHaveBeenCalled();
  });

  it('a driver-only user cannot check a bus not assigned to them that day', async () => {
    mockQ1.mockImplementation((sql: string) => {
      const s = String(sql);
      if (s.includes('SELECT id, is_active FROM buses')) {
        return Promise.resolve({ id: BUS_ID, is_active: true });
      }
      if (s.includes('FROM trip_leg_assignments a')) return Promise.resolve(null);
      return Promise.resolve(null);
    });

    await expect(
      submitVehicleCheck(TID, DRIVER_ID, ['driver'], {
        busId: BUS_ID,
        checkDate: DATE,
        items: allOkItems(),
      }),
    ).rejects.toMatchObject({
      statusCode: 403,
      message: 'You can only check a bus assigned to you for this day',
    });

    const assignmentCall = mockQ1.mock.calls.find(([sql]) =>
      String(sql).includes('FROM trip_leg_assignments a'),
    );
    expect(String(assignmentCall[0])).toContain('a.bus_id = $2');
    expect(String(assignmentCall[0])).toContain("COALESCE(a.approval_status, 'approved') = 'approved'");
    expect(assignmentCall[1]).toEqual([TID, BUS_ID, DRIVER_ID, DATE]);
    expect(mockQ1.mock.calls.some(([sql]) => String(sql).includes('INSERT INTO vehicle_checks'))).toBe(false);
    expect(mockCreateTask).not.toHaveBeenCalled();
  });

  it('allows staff with operations access to submit without a driver assignment lookup', async () => {
    mockQ1.mockImplementation((sql: string, params?: any[]) => {
      const s = String(sql);
      if (s.includes('SELECT id, is_active FROM buses')) {
        return Promise.resolve({ id: BUS_ID, is_active: true });
      }
      if (s.includes('INSERT INTO vehicle_checks')) return Promise.resolve(insertedFromParams(params || []));
      return Promise.resolve(null);
    });

    const res = await submitVehicleCheck(TID, 'staff-1', ['operations_manager'], {
      busId: BUS_ID,
      checkDate: DATE,
      items: allOkItems(),
    });

    expect(res.check.overallStatus).toBe('passed');
    expect(mockQ1.mock.calls.some(([sql]) => String(sql).includes('FROM trip_leg_assignments a'))).toBe(false);
  });

  it('tenant-scopes the bus validation and rejects a bus from another tenant', async () => {
    mockQ1.mockResolvedValue(null);

    await expect(
      submitVehicleCheck(TID, DRIVER_ID, ['company_admin'], {
        busId: BUS_ID,
        checkDate: DATE,
        items: allOkItems(),
      }),
    ).rejects.toBeInstanceOf(NotFoundError);

    const [sql, params] = mockQ1.mock.calls[0];
    expect(String(sql)).toContain('SELECT id, is_active FROM buses WHERE id = $1 AND tenant_id = $2');
    expect(params).toEqual([BUS_ID, TID]);
  });
});

describe('D28 clear vehicle check', () => {
  const failedBrakeItem = {
    key: 'brakes',
    label: 'Brakes',
    labelAr: 'الفرامل',
    critical: true,
    ok: false,
    note: 'Pedal soft',
    photoUrl: '/uploads/brake.jpg',
  };
  const failedTyreItem = {
    key: 'tyres',
    label: 'Tyres',
    labelAr: 'الإطارات',
    critical: false,
    ok: false,
    note: 'Worn tread',
    photoUrl: '/uploads/tyre.jpg',
  };

  function cleared(row: any) {
    return {
      ...row,
      cleared_at: '2026-12-29T09:00:00.000Z',
      cleared_by: 'mgr-1',
      clear_note: 'Brake pads replaced',
    };
  }

  it('clears the final critical check and restores the bus and readiness to ready/active', async () => {
    const failedRow = checkRow({ overall_status: 'failed', items: [failedBrakeItem] });
    mockQ1.mockImplementation((sql: string) => {
      const s = String(sql);
      if (s.includes('SELECT * FROM vehicle_checks')) {
        return Promise.resolve(failedRow);
      }
      if (s.includes('UPDATE vehicle_checks') && s.includes('cleared_at = NOW()')) {
        return Promise.resolve(cleared(failedRow));
      }
      return Promise.resolve(null);
    });
    mockQ.mockResolvedValue([]);

    const res = await clearVehicleCheck(TID, 'chk-1', 'mgr-1', ['company_admin'], {
      note: '  Brake pads replaced  ',
    });

    expect(res.clearedAt).toBe('2026-12-29T09:00:00.000Z');
    expect(res.clearedBy).toBe('mgr-1');
    expect(res.clearNote).toBe('Brake pads replaced');
    expect(res.overallStatus).toBe('failed');

    const updateCall = mockQ1.mock.calls.find(([sql]) =>
      String(sql).includes('UPDATE vehicle_checks') && String(sql).includes('cleared_at = NOW()'),
    );
    expect(String(updateCall[0])).toContain('WHERE id = $1 AND tenant_id = $2 AND cleared_at IS NULL');
    expect(String(updateCall[0])).toContain('RETURNING *');
    expect(updateCall[1]).toEqual(['chk-1', TID, 'mgr-1', 'Brake pads replaced']);

    const blockerCall = mockQ1.mock.calls.find(([sql]) =>
      String(sql).includes('FROM vehicle_checks vc'),
    );
    expect(blockerCall).toBeTruthy();
    const blockerSql = String(blockerCall[0]);
    expect(blockerSql).toContain('vc.tenant_id = $1');
    expect(blockerSql).toContain('vc.bus_id = $2');
    expect(blockerSql).toContain('vc.cleared_at IS NULL');
    expect(blockerSql).toContain("vc.overall_status = 'failed'");
    expect(blockerSql).toContain('jsonb_array_elements(vc.items)');
    expect(blockerSql).toContain("(it->>'critical')::boolean");
    expect(blockerSql).toContain("(it->>'ok')::boolean");
    expect(blockerSql).toContain('LIMIT 1');
    expect(blockerCall[1]).toEqual([TID, BUS_ID]);

    const readiness = mockQ.mock.calls.find(([sql]) => String(sql).includes('INSERT INTO bus_readiness'));
    expect(readiness).toBeTruthy();
    expect(String(readiness[0])).toContain("'ready'");
    expect(String(readiness[0])).toContain('ON CONFLICT (bus_id, tenant_id) DO UPDATE');
    expect(readiness[1]).toEqual([
      BUS_ID,
      TID,
      'Cleared after daily vehicle check (Brakes)',
      'mgr-1',
    ]);

    const busUpdate = mockQ.mock.calls.find(([sql]) =>
      String(sql).includes("UPDATE buses SET status = 'active'"),
    );
    expect(busUpdate).toBeTruthy();
    expect(String(busUpdate[0])).toContain("status = 'maintenance'");
    expect(busUpdate[1]).toEqual([BUS_ID, TID]);
  });

  it('keeps the bus in maintenance while another uncleared critical check remains', async () => {
    const failedRow = checkRow({ overall_status: 'failed', items: [failedBrakeItem] });
    mockQ1.mockImplementation((sql: string) => {
      const s = String(sql);
      if (s.includes('SELECT * FROM vehicle_checks')) {
        return Promise.resolve(failedRow);
      }
      if (s.includes('UPDATE vehicle_checks') && s.includes('cleared_at = NOW()')) {
        return Promise.resolve(cleared(failedRow));
      }
      if (s.includes('FROM vehicle_checks vc')) {
        return Promise.resolve({ blocker: 1 });
      }
      return Promise.resolve(null);
    });
    mockQ.mockResolvedValue([]);

    const res = await clearVehicleCheck(TID, 'chk-1', 'mgr-1', ['company_admin']);

    expect(res.clearedAt).toBe('2026-12-29T09:00:00.000Z');
    expect(res.overallStatus).toBe('failed');
    const blockerCall = mockQ1.mock.calls.find(([sql]) =>
      String(sql).includes('FROM vehicle_checks vc'),
    );
    expect(blockerCall).toBeTruthy();
    expect(blockerCall[1]).toEqual([TID, BUS_ID]);
    // Bus readiness and buses.status must stay untouched (maintenance/out_of_service).
    expect(mockQ).not.toHaveBeenCalled();
  });

  it('clearing a non-critical failed check does not restore the bus', async () => {
    const failedRow = checkRow({ overall_status: 'failed', items: [failedTyreItem] });
    mockQ1.mockImplementation((sql: string) => {
      const s = String(sql);
      if (s.includes('SELECT * FROM vehicle_checks')) {
        return Promise.resolve(failedRow);
      }
      if (s.includes('UPDATE vehicle_checks') && s.includes('cleared_at = NOW()')) {
        return Promise.resolve(cleared(failedRow));
      }
      return Promise.resolve(null);
    });
    mockQ.mockResolvedValue([]);

    const res = await clearVehicleCheck(TID, 'chk-1', 'mgr-1', ['company_admin']);

    expect(res.clearedAt).toBe('2026-12-29T09:00:00.000Z');
    expect(res.overallStatus).toBe('failed');
    expect(
      mockQ1.mock.calls.some(([sql]) => String(sql).includes('FROM vehicle_checks vc')),
    ).toBe(false);
    expect(mockQ).not.toHaveBeenCalled();
  });

  it('rejects clearing a check that was already cleared without touching the bus', async () => {
    mockQ1.mockImplementation((sql: string) => {
      const s = String(sql);
      if (s.includes('SELECT * FROM vehicle_checks')) {
        return Promise.resolve(checkRow({ cleared_at: '2026-12-29T09:00:00.000Z' }));
      }
      if (s.includes('UPDATE vehicle_checks')) return Promise.resolve(null);
      if (s.includes('SELECT id FROM vehicle_checks')) return Promise.resolve({ id: 'chk-1' });
      return Promise.resolve(null);
    });

    await expect(
      clearVehicleCheck(TID, 'chk-1', 'mgr-1', ['company_admin']),
    ).rejects.toMatchObject({
      message: 'This check has already been cleared',
      statusCode: 409,
    });
    const updateCall = mockQ1.mock.calls.find(([sql]) =>
      String(sql).includes('UPDATE vehicle_checks'),
    );
    expect(updateCall).toBeTruthy();
    expect(String(updateCall[0])).toContain('cleared_at IS NULL');
    expect(mockQ).not.toHaveBeenCalled();
  });

  it('double clear throws ConflictError and restores the bus only once', async () => {
    const row = checkRow({ overall_status: 'failed', items: [failedBrakeItem] });
    let clearedOnce = false;
    mockQ1.mockImplementation((sql: string) => {
      const s = String(sql);
      if (s.includes('SELECT * FROM vehicle_checks')) return Promise.resolve(row);
      if (s.includes('UPDATE vehicle_checks') && s.includes('cleared_at = NOW()')) {
        if (clearedOnce) return Promise.resolve(null);
        clearedOnce = true;
        return Promise.resolve(cleared(row));
      }
      if (s.includes('SELECT id FROM vehicle_checks')) return Promise.resolve({ id: 'chk-1' });
      return Promise.resolve(null);
    });
    mockQ.mockResolvedValue([]);

    const first = await clearVehicleCheck(TID, 'chk-1', 'mgr-1', ['company_admin']);
    expect(first.clearedAt).toBe('2026-12-29T09:00:00.000Z');

    await expect(
      clearVehicleCheck(TID, 'chk-1', 'mgr-1', ['company_admin']),
    ).rejects.toMatchObject({
      message: 'This check has already been cleared',
      statusCode: 409,
    });

    const readinessCalls = mockQ.mock.calls.filter(([sql]) =>
      String(sql).includes('INSERT INTO bus_readiness'),
    );
    expect(readinessCalls).toHaveLength(1);
    const busUpdates = mockQ.mock.calls.filter(([sql]) =>
      String(sql).includes("UPDATE buses SET status = 'active'"),
    );
    expect(busUpdates).toHaveLength(1);
  });

  it('returns 404 for a missing or other-tenant check', async () => {
    mockQ1.mockResolvedValue(null);

    await expect(
      clearVehicleCheck(TID, 'chk-missing', 'mgr-1', ['company_admin']),
    ).rejects.toBeInstanceOf(NotFoundError);

    const [sql, params] = mockQ1.mock.calls[0];
    expect(String(sql)).toContain('WHERE id = $1 AND tenant_id = $2');
    expect(params).toEqual(['chk-missing', TID]);
  });
});

describe('D28 list vehicle checks', () => {
  it('maps rows with bus/driver info and tenant-scopes the query', async () => {
    mockQ.mockResolvedValue([
      {
        ...checkRow({
          check_date: new Date('2026-12-28T00:00:00.000Z'),
          overall_status: 'failed',
          cleared_at: '2026-12-28T10:00:00.000Z',
          cleared_by: 'mgr-1',
        }),
        plate_number: 'ABC 123',
        vehicle_type: 'Bus',
        driver_name: 'Ali Hassan',
      },
    ]);

    const rows = await listVehicleChecks(TID, {
      busId: BUS_ID,
      date: '2026-12-28',
      status: 'failed',
    });

    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      id: 'chk-1',
      busId: BUS_ID,
      plateNumber: 'ABC 123',
      vehicleType: 'Bus',
      driverId: DRIVER_ID,
      driverName: 'Ali Hassan',
      checkDate: '2026-12-28',
      overallStatus: 'failed',
      clearedBy: 'mgr-1',
    });

    const [sql, params] = mockQ.mock.calls[0];
    const text = String(sql);
    expect(text).toContain('vc.tenant_id = $1');
    expect(text).toContain('vc.bus_id = $2');
    expect(text).toContain('vc.check_date = $3::date');
    expect(text).toContain('vc.overall_status = $4');
    expect(text).toContain('JOIN buses b ON b.id = vc.bus_id');
    expect(text).toContain('u.name AS driver_name');
    expect(text).toContain('ORDER BY vc.check_date DESC, vc.created_at DESC');
    expect(text).toContain('LIMIT 100');
    expect(params).toEqual([TID, BUS_ID, '2026-12-28', 'failed']);
  });

  it('applies only the tenant filter when no filters are given', async () => {
    mockQ.mockResolvedValue([]);
    await listVehicleChecks(TID);
    const [sql, params] = mockQ.mock.calls[0];
    expect(String(sql)).toContain('WHERE vc.tenant_id = $1');
    expect(params).toEqual([TID]);
  });
});

describe('D28 photo upload controller', () => {
  function resMock() {
    return {
      status: jest.fn().mockReturnThis(),
      json: jest.fn().mockReturnThis(),
    } as any;
  }

  it('returns the private upload url and registers the upload for the tenant', async () => {
    mockQ.mockResolvedValue([]);
    mockGetTripSettings.mockResolvedValue({ vehicleChecklist: CHECKLIST });
    const req = {
      file: { filename: 'photo-1.jpg', path: 'uploads/photo-1.jpg', mimetype: 'image/jpeg' },
      user: { tenantId: TID, userId: DRIVER_ID, roles: ['driver'] },
    } as any;
    const res = resMock();
    const next = jest.fn();

    await uploadPhoto(req, res, next);

    expect(next).not.toHaveBeenCalled();
    expect(res.status).toHaveBeenCalledWith(200);
    expect(res.json).toHaveBeenCalledWith(
      expect.objectContaining({ success: true, data: { url: '/uploads/photo-1.jpg' } }),
    );
    const insertCall = mockQ.mock.calls.find(([sql]) =>
      String(sql).includes('INSERT INTO upload_uploads'),
    );
    expect(insertCall).toBeTruthy();
    expect(String(insertCall[0])).toContain('(url, tenant_id, uploaded_by)');
    expect(String(insertCall[0])).toContain('VALUES ($1, $2, $3)');
    expect(String(insertCall[0])).toContain('ON CONFLICT (url) DO NOTHING');
    expect(insertCall[1]).toEqual(['/uploads/photo-1.jpg', TID, DRIVER_ID]);
  });

  it('deletes the saved file when registering the upload fails', async () => {
    mockQ.mockRejectedValueOnce(new Error('db down'));
    const req = {
      file: { filename: 'photo-2.jpg', path: 'uploads/photo-2.jpg', mimetype: 'image/png' },
      user: { tenantId: TID, userId: DRIVER_ID, roles: ['driver'] },
    } as any;
    const res = resMock();
    const next = jest.fn();

    await uploadPhoto(req, res, next);

    expect(fs.unlinkSync).toHaveBeenCalledWith('uploads/photo-2.jpg');
    const err = next.mock.calls[0][0];
    expect(err.message).toBe('db down');
    expect(res.json).not.toHaveBeenCalled();
  });

  it('deletes the temp file and throws ValidationError for an invalid type', async () => {
    const req = {
      file: { filename: 'evil.pdf', path: 'uploads/evil.pdf', mimetype: 'application/pdf' },
      user: { tenantId: TID, userId: DRIVER_ID, roles: ['driver'] },
    } as any;
    const res = resMock();
    const next = jest.fn();

    await uploadPhoto(req, res, next);

    expect(fs.unlinkSync).toHaveBeenCalledWith('uploads/evil.pdf');
    const err = next.mock.calls[0][0];
    expect(err).toBeInstanceOf(ValidationError);
    expect(err.statusCode).toBe(422);
    expect(res.json).not.toHaveBeenCalled();
    expect(mockQ).not.toHaveBeenCalled();
  });

  it('throws ValidationError when no file is sent', async () => {
    const req = {
      user: { tenantId: TID, userId: DRIVER_ID, roles: ['driver'] },
    } as any;
    const res = resMock();
    const next = jest.fn();

    await uploadPhoto(req, res, next);

    const err = next.mock.calls[0][0];
    expect(err).toBeInstanceOf(ValidationError);
    expect(err.errors[0].field).toBe('photo');
    expect(mockQ).not.toHaveBeenCalled();
  });
});
