import { query, queryOne, transaction } from '../db';

jest.mock('../db', () => ({ query: jest.fn(), queryOne: jest.fn(), transaction: jest.fn() }));

const mockQ = query as jest.Mock;
const mockQ1 = queryOne as jest.Mock;
const mockTransaction = transaction as jest.Mock;
const mockClientQuery = jest.fn();
const TID = 't1', DID = 'd1', PID = 'p1';

beforeEach(() => {
  jest.resetAllMocks();
  mockTransaction.mockImplementation(async (fn: any) => fn({ query: mockClientQuery }));
});

describe('generatePayroll', () => {
  function mockRun(options: { existing?: any[]; tripCounts?: any[]; allowances?: any[] } = {}) {
    mockClientQuery.mockImplementation((sql: string, params: any[]) => {
      const s = String(sql);
      if (s.includes('pg_advisory_xact_lock')) return { rows: [] };
      if (s.includes('FROM drivers d')) {
        return { rows: [{ id: DID, driver_name: 'John', employee_code: 'D001', base_salary: '3000' }] };
      }
      if (s.includes('FROM driver_payroll') && s.includes('FOR UPDATE')) return { rows: options.existing ?? [] };
      if (s.includes('FROM trips t')) return { rows: options.tripCounts ?? [] };
      if (s.includes('WITH locked_allowances')) return { rows: options.allowances ?? [] };
      if (s.includes('INSERT INTO driver_payroll')) {
        return { rows: [{
          id: PID, tenant_id: TID, driver_id: DID,
          period_start: '2025-01-01', period_end: '2025-01-31',
          base_salary: String(params[4]), trip_allowance: String(params[5]),
          overtime_hours: String(params[6]), overtime_rate: String(params[7]),
          overtime_pay: String(params[8]), bonuses: String(params[9]),
          deductions: String(params[10]), total_payable: String(params[11]),
          status: 'draft', paid_at: null, payment_reference: null,
          created_at: '2025-02-01', updated_at: '2025-02-01', deleted_at: null,
        }] };
      }
      return { rows: [] };
    });
  }

  const input = { driverIds: [DID], periodStart: '2025-01-01', periodEnd: '2025-01-31', tripRate: 25 };

  it('generates payroll atomically and calculates the legacy fallback from real driver IDs', async () => {
    mockRun({ tripCounts: [{ driver_id: DID, count: '5' }] });
    const { generatePayroll } = require('../services/driverPayrollService');
    const p = await generatePayroll(TID, input);

    expect(p.records).toHaveLength(1);
    expect(p.records[0].tripAllowance).toBe(125);
    expect(mockTransaction).toHaveBeenCalledTimes(1);
    const tripQuery = mockClientQuery.mock.calls.find((c) => String(c[0]).includes('FROM trips t'));
    expect(tripQuery![0]).toContain('d.user_id = t.driver_id');
    const allowanceRead = mockClientQuery.mock.calls.find((c) => String(c[0]).includes('WITH locked_allowances'));
    expect(allowanceRead![0]).toContain('FOR UPDATE OF da');
  });

  it('does not pay a flat-rate fallback when configured allowances are already claimed', async () => {
    mockRun({
      tripCounts: [{ driver_id: DID, count: '5' }],
      allowances: [{ driver_id: DID, total: '0', count: '0', period_count: '2' }],
    });
    const { generatePayroll } = require('../services/driverPayrollService');
    const p = await generatePayroll(TID, input);

    expect(p.records[0].tripAllowance).toBe(0);
    expect(p.records[0].totalPayable).toBe(3000);
  });

  it('reuses allowances linked to the same draft when regenerating', async () => {
    mockRun({
      existing: [{ id: PID, driver_id: DID, status: 'draft' }],
      allowances: [{ driver_id: DID, total: '60', count: '2', period_count: '2' }],
    });
    const { generatePayroll } = require('../services/driverPayrollService');
    const p = await generatePayroll(TID, input);

    expect(p.records[0].tripAllowance).toBe(60);
    const allowanceRead = mockClientQuery.mock.calls.find((c) => String(c[0]).includes('WITH locked_allowances'));
    expect(allowanceRead![1][4]).toEqual([PID]);
  });

  it('refuses to reset approved or paid payroll to draft', async () => {
    mockRun({ existing: [{ id: PID, driver_id: DID, status: 'paid' }] });
    const { generatePayroll } = require('../services/driverPayrollService');

    await expect(generatePayroll(TID, input)).rejects.toThrow('Approved or paid payroll cannot be regenerated');
    expect(mockClientQuery.mock.calls.some((c) => String(c[0]).includes('INSERT INTO driver_payroll'))).toBe(false);
  });
});

describe('listPayroll', () => {
  it('returns paginated', async () => {
    mockQ1.mockResolvedValue({ count: 2 });
    mockQ.mockResolvedValue([{ id: PID, driver_id: DID, period_start: '2025-01-01', period_end: '2025-01-31', base_salary: '3000', total_payable: '3125', status: 'draft', driver_name: 'John', driver_employee_code: 'D001', created_at: '2025-02-01' }]);
    const { listPayroll } = require('../services/driverPayrollService');
    const r = await listPayroll(TID, { page: 1, pageSize: 20 });
    expect(r.data).toHaveLength(1);
  });
});

describe('approvePayroll', () => {
  it('approves draft', async () => {
    mockQ1.mockResolvedValueOnce({ id: PID, status: 'draft' }).mockResolvedValueOnce({ id: PID, tenant_id: TID, driver_id: DID, period_start: '2025-01-01', period_end: '2025-01-31', base_salary: '3000', trip_allowance: '125', overtime_hours: '0', overtime_rate: '0', overtime_pay: '0', bonuses: '0', deductions: '0', total_payable: '3125', status: 'approved', paid_at: null, payment_reference: null, created_at: '2025-02-01', updated_at: '2025-02-01', deleted_at: null });
    mockQ.mockResolvedValue([]);
    const { approvePayroll } = require('../services/driverPayrollService');
    const p = await approvePayroll(TID, PID);
    expect(p.status).toBe('approved');
  });

  it('throws for non-draft', async () => {
    mockQ1.mockResolvedValue({ id: PID, status: 'paid' });
    const { approvePayroll } = require('../services/driverPayrollService');
    await expect(approvePayroll(TID, PID)).rejects.toThrow();
  });
});

describe('payPayroll', () => {
  it('pays approved', async () => {
    mockQ1.mockResolvedValueOnce({ id: PID, status: 'approved' }).mockResolvedValueOnce({ id: PID, tenant_id: TID, driver_id: DID, period_start: '2025-01-01', period_end: '2025-01-31', base_salary: '3000', trip_allowance: '125', overtime_hours: '0', overtime_rate: '0', overtime_pay: '0', bonuses: '0', deductions: '0', total_payable: '3125', status: 'paid', paid_at: '2025-02-01T00:00:00Z', payment_reference: 'REF001', created_at: '2025-02-01', updated_at: '2025-02-01', deleted_at: null });
    const { payPayroll } = require('../services/driverPayrollService');
    const p = await payPayroll(TID, PID, 'REF001');
    expect(p.status).toBe('paid');
  });
});

describe('getPayrollSummary', () => {
  it('returns summary', async () => {
    mockQ.mockResolvedValue([{ status: 'draft', total: '5000', count: '2' }]);
    const { getPayrollSummary } = require('../services/driverPayrollService');
    const s = await getPayrollSummary(TID, '2025-01-01', '2025-01-31');
    expect(s.draft.total).toBe(5000);
  });
});
