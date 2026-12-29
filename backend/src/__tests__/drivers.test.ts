import { query, queryOne } from '../db';
import bcrypt from 'bcrypt';

jest.mock('../db', () => ({ query: jest.fn(), queryOne: jest.fn() }));
jest.mock('bcrypt');

const mockQuery = query as jest.Mock;
const mockQueryOne = queryOne as jest.Mock;
const mockBcryptHash = bcrypt.hash as jest.Mock;

const TID = 'tenant-1';
const UID = 'user-1';
const DRIVER_ID = 'driver-1';

beforeEach(() => { jest.resetAllMocks(); });

describe('createDriver', () => {
  it('creates driver with user account', async () => {
    mockQueryOne.mockResolvedValueOnce(null).mockResolvedValueOnce(null).mockResolvedValueOnce({ id: 'role-driver' }).mockResolvedValueOnce({ id: DRIVER_ID, tenant_id: TID, user_id: UID, employee_code: 'D001', status: 'active', created_at: '2025-01-01', updated_at: '2025-01-01' });
    mockBcryptHash.mockResolvedValue('hashed');
    mockQuery.mockResolvedValue([]);
    const { createDriver } = require('../services/driverService');
    const result = await createDriver(TID, UID, { email: 'driver@test.com', password: 'pass123', name: 'John', employeeCode: 'D001', status: 'active' });
    expect(result.name).toBe('John');
    expect(result.employeeCode).toBe('D001');
  });

  it('persists baseCity on create and maps it back', async () => {
    mockQueryOne
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce({ id: 'role-driver' })
      .mockResolvedValueOnce({
        id: DRIVER_ID, tenant_id: TID, user_id: UID, employee_code: null, base_city: 'Jeddah',
        status: 'active', created_at: '2025-01-01', updated_at: '2025-01-01',
      });
    mockBcryptHash.mockResolvedValue('hashed');
    mockQuery.mockResolvedValue([]);
    const { createDriver } = require('../services/driverService');
    const result = await createDriver(TID, UID, {
      email: 'base@test.com', password: 'pass123', name: 'Base Driver', baseCity: ' Jeddah ', status: 'active',
    });
    const insertCall = mockQueryOne.mock.calls.find((c: any[]) => String(c[0]).includes('INSERT INTO drivers'));
    expect(insertCall).toBeDefined();
    expect(insertCall[0]).toContain('base_city');
    expect(insertCall[1]).toContain('Jeddah');
    expect(insertCall[1]).toHaveLength(17);
    expect(result.baseCity).toBe('Jeddah');
  });

  it('throws if email already exists', async () => {
    mockQueryOne.mockResolvedValue({ id: 'existing-user' });
    const { createDriver } = require('../services/driverService');
    await expect(createDriver(TID, UID, { email: 'dup@test.com', password: 'pass', name: 'Dup' })).rejects.toThrow('already exists');
  });
});

describe('listDrivers', () => {
  it('returns paginated drivers including baseCity', async () => {
    mockQueryOne.mockResolvedValue({ count: 1 });
    mockQuery.mockResolvedValue([{ id: DRIVER_ID, tenant_id: TID, status: 'active', user_name: 'John', user_email: 'j@t.com', employee_code: 'D001', base_city: 'Jeddah', created_at: '2025-01-01', updated_at: '2025-01-01' }]);
    const { listDrivers } = require('../services/driverService');
    const result = await listDrivers(TID, { page: 1, pageSize: 20 }, false);
    expect(result.data).toHaveLength(1);
    expect(result.data[0].baseCity).toBe('Jeddah');
    expect(result.meta.total).toBe(1);
  });
});

describe('getDriverById', () => {
  it('returns driver with documents', async () => {
    mockQueryOne.mockResolvedValue({ id: DRIVER_ID, tenant_id: TID, user_name: 'John', user_email: 'j@t.com', employee_code: 'D001', status: 'active', created_at: '2025-01-01', updated_at: '2025-01-01' });
    mockQuery.mockResolvedValue([]);
    const { getDriverById } = require('../services/driverService');
    const driver = await getDriverById(TID, DRIVER_ID, false);
    expect(driver.name).toBe('John');
    expect(driver.documents).toEqual([]);
  });

  it('throws if not found', async () => {
    mockQueryOne.mockResolvedValue(null);
    const { getDriverById } = require('../services/driverService');
    await expect(getDriverById(TID, 'bad-id', false)).rejects.toThrow('not found');
  });
});

describe('updateDriver', () => {
  it('updates driver fields', async () => {
    mockQueryOne.mockResolvedValueOnce({ id: DRIVER_ID }).mockResolvedValueOnce({ id: DRIVER_ID, tenant_id: TID, user_name: 'John Updated', user_email: 'j@t.com', employee_code: 'D001', status: 'active', created_at: '2025-01-01', updated_at: '2025-01-01' });
    mockQuery.mockResolvedValue([]);
    const { updateDriver } = require('../services/driverService');
    const driver = await updateDriver(TID, DRIVER_ID, { status: 'on_leave' }, false);
    expect(driver.name).toBe('John Updated');
  });

  it('uses snake_case column names in the UPDATE query', async () => {
    mockQueryOne.mockResolvedValueOnce({ id: DRIVER_ID }).mockResolvedValueOnce({ id: DRIVER_ID, tenant_id: TID, user_name: 'John', user_email: 'j@t.com', employee_code: 'D001', status: 'active', created_at: '2025-01-01', updated_at: '2025-01-01' });
    mockQuery.mockResolvedValue([]);
    const { updateDriver } = require('../services/driverService');
    await updateDriver(TID, DRIVER_ID, { licenseExpiry: '2027-06-15', licenseNumber: 'SA-1234567', employeeCode: 'D001' }, false);

    const updateCall = mockQuery.mock.calls.find((c: any[]) => String(c[0]).includes('UPDATE drivers'));
    expect(updateCall).toBeDefined();
    const sql = updateCall[0] as string;
    expect(sql).toContain('license_expiry');
    expect(sql).toContain('license_number');
    expect(sql).toContain('employee_code');
    expect(sql).not.toContain('licenseExpiry');
    expect(sql).not.toContain('licenseNumber');
    expect(sql).not.toContain('employeeCode');
  });

  it('maps baseCity to base_city on update and allows clearing it', async () => {
    mockQueryOne
      .mockResolvedValueOnce({ id: DRIVER_ID })
      .mockResolvedValueOnce({ id: DRIVER_ID, tenant_id: TID, user_name: 'John', user_email: 'j@t.com', base_city: 'Makkah', status: 'active', created_at: '2025-01-01', updated_at: '2025-01-01' });
    mockQuery.mockResolvedValue([]);
    const { updateDriver } = require('../services/driverService');
    const updated = await updateDriver(TID, DRIVER_ID, { baseCity: 'Makkah' }, false);
    const updateCall = mockQuery.mock.calls.find((c: any[]) => String(c[0]).includes('UPDATE drivers'));
    expect(updateCall[0]).toContain('base_city');
    expect(updateCall[1]).toContain('Makkah');
    expect(updated.baseCity).toBe('Makkah');

    mockQueryOne
      .mockReset()
      .mockResolvedValueOnce({ id: DRIVER_ID })
      .mockResolvedValueOnce({ id: DRIVER_ID, tenant_id: TID, user_name: 'John', user_email: 'j@t.com', base_city: null, status: 'active', created_at: '2025-01-01', updated_at: '2025-01-01' });
    mockQuery.mockClear();
    mockQuery.mockResolvedValue([]);
    const cleared = await updateDriver(TID, DRIVER_ID, { baseCity: '' }, false);
    const clearCall = mockQuery.mock.calls.find((c: any[]) => String(c[0]).includes('UPDATE drivers'));
    expect(clearCall[0]).toContain('base_city = $1');
    expect(clearCall[1][0]).toBeNull();
    expect(cleared.baseCity).toBeNull();
  });

  it('validates baseCity in create/update schemas (trim, nullable, max 120)', () => {
    const { createDriverSchema, updateDriverSchema } = require('../validators/drivers');
    expect(createDriverSchema.parse({
      email: 'a@b.com', password: 'pass123', name: 'A', baseCity: '  Riyadh ',
    }).baseCity).toBe('Riyadh');
    expect(updateDriverSchema.parse({ baseCity: null }).baseCity).toBeNull();
    expect(updateDriverSchema.parse({ baseCity: '' }).baseCity).toBe('');
    expect(() => updateDriverSchema.parse({ baseCity: 'x'.repeat(121) })).toThrow();
  });

  it('super admin update does not require tenant_id in the WHERE clause', async () => {
    mockQueryOne.mockResolvedValueOnce({ id: DRIVER_ID }).mockResolvedValueOnce({ id: DRIVER_ID, tenant_id: TID, user_name: 'John', user_email: 'j@t.com', employee_code: 'D001', status: 'active', created_at: '2025-01-01', updated_at: '2025-01-01' });
    mockQuery.mockResolvedValue([]);
    const { updateDriver } = require('../services/driverService');
    await updateDriver(TID, DRIVER_ID, { licenseExpiry: '2027-06-15' }, true);

    const updateCall = mockQuery.mock.calls.find((c: any[]) => String(c[0]).includes('UPDATE drivers'));
    expect(updateCall).toBeDefined();
    const sql = updateCall[0] as string;
    expect(sql).not.toContain('tenant_id = $');
    expect(updateCall[1]).toHaveLength(2); // value + driverId only
  });

  it('company admin update includes tenant_id in the WHERE clause', async () => {
    mockQueryOne.mockResolvedValueOnce({ id: DRIVER_ID }).mockResolvedValueOnce({ id: DRIVER_ID, tenant_id: TID, user_name: 'John', user_email: 'j@t.com', employee_code: 'D001', status: 'active', created_at: '2025-01-01', updated_at: '2025-01-01' });
    mockQuery.mockResolvedValue([]);
    const { updateDriver } = require('../services/driverService');
    await updateDriver(TID, DRIVER_ID, { licenseExpiry: '2027-06-15' }, false);

    const updateCall = mockQuery.mock.calls.find((c: any[]) => String(c[0]).includes('UPDATE drivers'));
    expect(updateCall).toBeDefined();
    const sql = updateCall[0] as string;
    expect(sql).toContain('tenant_id = $');
    expect(updateCall[1]).toHaveLength(3); // value + driverId + tenantId
  });
});

describe('softDeleteDriver', () => {
  it('marks driver as terminated', async () => {
    mockQueryOne.mockResolvedValue({ id: DRIVER_ID });
    mockQuery.mockResolvedValue([]);
    const { softDeleteDriver } = require('../services/driverService');
    const result = await softDeleteDriver(TID, DRIVER_ID, false);
    expect(result.status).toBe('terminated');
  });
});

describe('getExpiringLicenses', () => {
  it('returns drivers with expiring licenses', async () => {
    mockQuery.mockResolvedValue([{ id: DRIVER_ID, user_name: 'John', user_email: 'j@t.com', employee_code: 'D001', license_expiry: '2025-02-01', status: 'active' }]);
    const { getExpiringLicenses } = require('../services/driverService');
    const drivers = await getExpiringLicenses(TID, 30);
    expect(drivers).toHaveLength(1);
  });

  it('includes already-expired licences and medical fitness in expiry alerts (B5)', async () => {
    mockQuery.mockResolvedValue([]);
    const { getExpiringLicenses, getExpiringMedicalFitness } = require('../services/driverService');
    await getExpiringLicenses(TID, 30);
    await getExpiringMedicalFitness(TID, 30);
    const sqls = mockQuery.mock.calls.map((c: any[]) => String(c[0]));
    const licSql = sqls.find((s) => s.includes('d.license_expiry IS NOT NULL'));
    const medSql = sqls.find((s) => s.includes('d.medical_fitness_expiry IS NOT NULL'));
    expect(licSql).toBeDefined();
    expect(medSql).toBeDefined();
    expect(licSql).not.toContain('>= CURRENT_DATE');
    expect(medSql).not.toContain('>= CURRENT_DATE');
  });
});
