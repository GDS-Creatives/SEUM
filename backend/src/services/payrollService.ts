import { v4 as uuid } from 'uuid';
import { query, queryOne, transaction } from '../db';

interface PayrollBatch {
  id: string; tenant_id: string; period_start: string; period_end: string;
  total_salaries: string; total_allowances: string; total_deductions: string;
  net_payable: string; employee_count: number; status: string;
  approved_by: string | null; paid_at: string | null;
  created_by: string | null; created_at: string; updated_at: string;
}

interface PayrollItem {
  id: string; payroll_batch_id: string; tenant_id: string;
  driver_id: string; employee_code: string | null; employee_name: string;
  base_salary: string; trip_allowance: string;
  overtime_hours: string; overtime_rate: string; overtime_pay: string;
  bonuses: string; deductions: string; net_pay: string;
}

// ─── Create batch ───

export async function createBatch(tenantId: string, periodStart: string, periodEnd: string, createdBy?: string) {
  // Validate period
  if (new Date(periodStart) >= new Date(periodEnd)) {
    throw new Error('period_start must be before period_end');
  }

  const createdBatchId = await transaction(async (client) => {
    const query = async <T = any>(text: string, params?: any[]): Promise<T[]> => {
      const result = await client.query(text, params);
      return result.rows as T[];
    };
    const queryOne = async <T = any>(text: string, params?: any[]): Promise<T | null> => {
      const result = await client.query(text, params);
      return (result.rows[0] as T) || null;
    };

    // Serialize batches for the same tenant/period. Together with the allowance
    // row locks below, concurrent runs cannot read and pay the same rows twice.
    await query('SELECT pg_advisory_xact_lock(hashtext($1)::bigint)', [
      `payroll_batches:${tenantId}:${periodStart}:${periodEnd}`,
    ]);

  // Check for existing batch in same period
  const existing = await queryOne<PayrollBatch>(
    `SELECT id FROM payroll_batches WHERE tenant_id = $1 AND period_start = $2 AND period_end = $3 AND deleted_at IS NULL`,
    [tenantId, periodStart, periodEnd],
  );
  if (existing) throw new Error('A payroll batch already exists for this period');

  // Get all active drivers with their base salary
  const drivers = await query<any>(
    `SELECT d.id, d.employee_code, COALESCE(u.name, d.employee_code, 'Unknown') AS employee_name, d.base_salary
     FROM drivers d
     LEFT JOIN users u ON u.id = d.user_id
     WHERE d.tenant_id = $1 AND d.deleted_at IS NULL AND d.status IN ('active','on_leave')
     ORDER BY d.employee_code`,
    [tenantId],
  );

  if (drivers.length === 0) throw new Error('No active drivers found to include in payroll');

  const tripCounts = await query<{ driver_id: string; count: string }>(
    `SELECT d.id AS driver_id, COUNT(*)::text AS count
       FROM trips t
       JOIN drivers d ON d.user_id = t.driver_id AND d.tenant_id = t.tenant_id
      WHERE t.tenant_id = $1 AND t.status = 'completed'
        AND t.scheduled_date >= $2 AND t.scheduled_date <= $3 AND t.deleted_at IS NULL
        AND d.id = ANY($4::uuid[])
      GROUP BY d.id`,
    [tenantId, periodStart, periodEnd, drivers.map((d) => d.id)],
  );
  const tripCountByDriver = new Map(tripCounts.map((r) => [r.driver_id, parseInt(r.count, 10)]));

  // C5: payroll must use the company's configured driver allowances — the rows
  // created when a matching leg is completed — not a hard-coded per-trip rate.
  const allowanceTotals = await query<{ driver_id: string; total: string; count: string; period_count: string }>(
    `WITH locked_allowances AS (
       SELECT da.id, da.driver_id, da.amount, da.status
         FROM driver_allowances da
         JOIN trip_legs tl ON tl.id = da.leg_id
        WHERE da.tenant_id = $1 AND da.deleted_at IS NULL
          AND da.status IN ('pending', 'included', 'paid')
          AND tl.status = 'completed'
          AND tl.leg_date >= $2 AND tl.leg_date <= $3
          AND da.driver_id = ANY($4::uuid[])
        FOR UPDATE OF da
     )
     SELECT driver_id,
            COALESCE(SUM(amount) FILTER (WHERE status = 'pending'), 0)::text AS total,
            COUNT(*) FILTER (WHERE status = 'pending')::text AS count,
            COUNT(*)::text AS period_count
       FROM locked_allowances
      GROUP BY driver_id`,
    [tenantId, periodStart, periodEnd, drivers.map((d) => d.id)],
  );
  const allowanceByDriver = new Map(allowanceTotals.map((r) => [r.driver_id, {
    total: parseFloat(r.total),
    count: parseInt(r.count, 10),
  }]));
  // The legacy flat rate is only for a company with no configured allowance
  // rows in this period. Already-claimed rows must never re-enable that fallback.
  const hasConfiguredAllowances = allowanceTotals.some((r) => parseInt(r.period_count, 10) > 0);

  // For each driver, calculate trip allowance and overtime
  const items: any[] = [];
  for (const driver of drivers) {
    const baseSalary = parseFloat(driver.base_salary || '3000');

    const tripCount = tripCountByDriver.get(driver.id) ?? 0;
    const configuredAllowance = allowanceByDriver.get(driver.id);
    const tripAllowance = hasConfiguredAllowances
      ? (configuredAllowance?.total ?? 0)
      : tripCount * 25;

    // Overtime: trips above 30 threshold
    const overtimeHours = Math.max(0, (tripCount - 30) * 0.5);
    const overtimeRate = baseSalary / 160 * 1.5;
    const overtimePay = overtimeHours * overtimeRate;

    const bonuses = 0;
    const deductions = 0;
    const netPay = baseSalary + tripAllowance + overtimePay + bonuses - deductions;

    items.push({
      driverId: driver.id,
      employeeCode: driver.employee_code,
      employeeName: driver.employee_name,
      baseSalary,
      tripAllowance,
      overtimeHours,
      overtimeRate,
      overtimePay,
      bonuses,
      deductions,
      netPay,
    });
  }

  const totalSalaries = items.reduce((s, i) => s + i.baseSalary, 0);
  const totalAllowances = items.reduce((s, i) => s + i.tripAllowance + i.overtimePay, 0);
  const totalDeductions = items.reduce((s, i) => s + i.deductions, 0);
  const netPayable = items.reduce((s, i) => s + i.netPay, 0);
  const employeeCount = items.length;

  // Insert batch
  const batchId = uuid();
  await queryOne<PayrollBatch>(
    `INSERT INTO payroll_batches (id, tenant_id, period_start, period_end, total_salaries, total_allowances, total_deductions, net_payable, employee_count, status, created_by)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,'draft',$10) RETURNING *`,
    [batchId, tenantId, periodStart, periodEnd, totalSalaries, totalAllowances, totalDeductions, netPayable, employeeCount, createdBy || null],
  );

  // Insert items
  for (const item of items) {
    await query(
      `INSERT INTO payroll_items (id, payroll_batch_id, tenant_id, driver_id, employee_code, employee_name, base_salary, trip_allowance, overtime_hours, overtime_rate, overtime_pay, bonuses, deductions, net_pay)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14)`,
      [uuid(), batchId, tenantId, item.driverId, item.employeeCode, item.employeeName,
       item.baseSalary, item.tripAllowance, item.overtimeHours, item.overtimeRate,
       item.overtimePay, item.bonuses, item.deductions, item.netPay],
    );
  }

  // C5: mark the allowances that this batch just paid out as included, so they
  // cannot be claimed by a second payroll run and show as included on the trip.
  await query(
    `UPDATE driver_allowances da
        SET status = 'included', payroll_batch_id = $2, updated_at = NOW()
       FROM trip_legs tl
      WHERE da.leg_id = tl.id
        AND da.tenant_id = $1
        AND da.status = 'pending'
        AND da.deleted_at IS NULL
        AND tl.status = 'completed'
        AND tl.leg_date >= $3 AND tl.leg_date <= $4
        AND da.driver_id = ANY($5::uuid[])`,
    [tenantId, batchId, periodStart, periodEnd, drivers.map((d) => d.id)],
  );

    return batchId;
  });

  return getBatchDetail(tenantId, createdBatchId);
}

// ─── List batches ───

export async function listBatches(tenantId: string, status?: string) {
  let sql = `SELECT * FROM payroll_batches WHERE tenant_id = $1 AND deleted_at IS NULL`;
  const params: any[] = [tenantId];
  if (status) {
    sql += ` AND status = $2`;
    params.push(status);
  }
  sql += ` ORDER BY period_start DESC`;
  return query<PayrollBatch>(sql, params);
}

// ─── Batch detail ───

export async function getBatchDetail(tenantId: string, batchId: string) {
  const batch = await queryOne<PayrollBatch>(
    `SELECT * FROM payroll_batches WHERE id = $1 AND tenant_id = $2 AND deleted_at IS NULL`,
    [batchId, tenantId],
  );
  if (!batch) throw new Error('Payroll batch not found');

  const items = await query<PayrollItem>(
    `SELECT * FROM payroll_items WHERE payroll_batch_id = $1 ORDER BY employee_name`,
    [batchId],
  );

  return { ...batch, items };
}

// ─── Approve batch ───

export async function approveBatch(tenantId: string, batchId: string, userId: string) {
  const batch = await queryOne<PayrollBatch>(
    `SELECT * FROM payroll_batches WHERE id = $1 AND tenant_id = $2 AND deleted_at IS NULL`,
    [batchId, tenantId],
  );
  if (!batch) throw new Error('Payroll batch not found');
  if (batch.status !== 'draft') throw new Error(`Cannot approve batch with status "${batch.status}"`);

  const netPayable = parseFloat(batch.net_payable);

  // Create journal entry: Debit Salary Expense, Credit Accounts Payable
  const salaryExpenseAcct = await queryOne<any>(
    `SELECT id FROM accounts WHERE tenant_id = $1 AND code = '5200' AND deleted_at IS NULL`,
    [tenantId],
  );
  const apAcct = await queryOne<any>(
    `SELECT id FROM accounts WHERE tenant_id = $1 AND code = '2100' AND deleted_at IS NULL`,
    [tenantId],
  );

  if (salaryExpenseAcct && apAcct && netPayable > 0) {
    const entryId = uuid();
    const entryNumber = `PR-${new Date().getFullYear()}-${String(Math.floor(Math.random() * 9999)).padStart(4, '0')}`;
    await query(
      `INSERT INTO journal_entries (id, tenant_id, entry_number, date, description, reference_type, reference_id, status, created_by)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
      [entryId, tenantId, entryNumber, batch.period_end,
       `Payroll batch approval: ${batch.period_start} to ${batch.period_end}`,
       'payroll', batchId, 'posted', userId],
    );
    await query(
      `INSERT INTO journal_entry_lines (id, journal_entry_id, account_id, debit_amount, credit_amount, description)
       VALUES ($1,$2,$3,$4,0,'Salary expense - payroll batch'),
              ($5,$2,$6,0,$7,'Accounts payable - payroll batch')`,
      [uuid(), entryId, salaryExpenseAcct.id, netPayable,
       uuid(), apAcct.id, netPayable],
    );
  }

  await query(
    `UPDATE payroll_batches SET status = 'approved', approved_by = $1, updated_at = NOW() WHERE id = $2`,
    [userId, batchId],
  );

  return getBatchDetail(tenantId, batchId);
}

// ─── Pay batch ───

export async function payBatch(tenantId: string, batchId: string, userId: string) {
  const batch = await queryOne<PayrollBatch>(
    `SELECT * FROM payroll_batches WHERE id = $1 AND tenant_id = $2 AND deleted_at IS NULL`,
    [batchId, tenantId],
  );
  if (!batch) throw new Error('Payroll batch not found');
  if (batch.status !== 'approved') throw new Error(`Cannot pay batch with status "${batch.status}"`);

  const netPayable = parseFloat(batch.net_payable);

  // Create journal entry: Debit AP, Credit Cash
  const apAcct = await queryOne<any>(
    `SELECT id FROM accounts WHERE tenant_id = $1 AND code = '2100' AND deleted_at IS NULL`,
    [tenantId],
  );
  const cashAcct = await queryOne<any>(
    `SELECT id FROM accounts WHERE tenant_id = $1 AND code = '1100' AND deleted_at IS NULL`,
    [tenantId],
  );

  if (apAcct && cashAcct && netPayable > 0) {
    const entryId = uuid();
    const entryNumber = `PY-${new Date().getFullYear()}-${String(Math.floor(Math.random() * 9999)).padStart(4, '0')}`;
    await query(
      `INSERT INTO journal_entries (id, tenant_id, entry_number, date, description, reference_type, reference_id, status, created_by)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
      [entryId, tenantId, entryNumber, new Date().toISOString().split('T')[0],
       `Payroll payment: ${batch.period_start} to ${batch.period_end}`,
       'payroll', batchId, 'posted', userId],
    );
    await query(
      `INSERT INTO journal_entry_lines (id, journal_entry_id, account_id, debit_amount, credit_amount, description)
       VALUES ($1,$2,$3,$4,0,'Accounts payable payment - payroll'),
              ($5,$2,$6,0,$7,'Cash disbursement - payroll')`,
      [uuid(), entryId, apAcct.id, netPayable,
       uuid(), cashAcct.id, netPayable],
    );
  }

  await query(
    `UPDATE payroll_batches SET status = 'paid', paid_at = NOW(), approved_by = $1, updated_at = NOW() WHERE id = $2`,
    [userId, batchId],
  );

  // C5: the trip allowances included in this batch are now actually paid.
  await query(
    `UPDATE driver_allowances
        SET status = 'paid', updated_at = NOW()
      WHERE tenant_id = $1 AND payroll_batch_id = $2 AND status = 'included'`,
    [tenantId, batchId],
  );

  return getBatchDetail(tenantId, batchId);
}

// ─── Delete batch (draft only) ───

export async function deleteBatch(tenantId: string, batchId: string) {
  const batch = await queryOne<PayrollBatch>(
    `SELECT status FROM payroll_batches WHERE id = $1 AND tenant_id = $2 AND deleted_at IS NULL`,
    [batchId, tenantId],
  );
  if (!batch) throw new Error('Payroll batch not found');
  if (batch.status !== 'draft') throw new Error('Only draft batches can be deleted');

  await query(
    `UPDATE payroll_batches SET deleted_at = NOW() WHERE id = $1 AND tenant_id = $2`,
    [batchId, tenantId],
  );

  // C5: return its allowances to the pending pool so a later batch can use them.
  await query(
    `UPDATE driver_allowances
        SET status = 'pending', payroll_batch_id = NULL, updated_at = NOW()
      WHERE tenant_id = $1 AND payroll_batch_id = $2 AND status = 'included'`,
    [tenantId, batchId],
  );

  return { success: true };
}
