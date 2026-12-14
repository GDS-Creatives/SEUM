import { pool } from './db';

/**
 * Phase 17 — C5 (13 Dec report): link completed-leg allowances to payroll
 * batches (`payroll_batches`), alongside the existing `driver_payroll` link.
 *
 * `payroll_id` already references driver_payroll. The accounting payroll screen
 * creates payroll_batches, so it needs its own column to mark allowances as
 * included/paid and prevent double payment.
 *
 * Safe to re-run.
 */
const migration = `
ALTER TABLE driver_allowances
  ADD COLUMN IF NOT EXISTS payroll_batch_id UUID REFERENCES payroll_batches(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS idx_driver_allowances_payroll_batch
  ON driver_allowances(payroll_batch_id);
`;

async function run() {
  console.log('Running Phase 17 migration (allowance ↔ payroll batch link)...');
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query(migration);

    const check = await client.query(`
      SELECT column_name, data_type
        FROM information_schema.columns
       WHERE table_name = 'driver_allowances' AND column_name = 'payroll_batch_id'
    `);

    await client.query('COMMIT');

    console.log('Phase 17 migration completed successfully.');
    for (const row of check.rows) {
      console.log(`  driver_allowances.payroll_batch_id: ${row.data_type}`);
    }
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
    await pool.end();
  }
}

run().catch((err) => {
  console.error('Phase 17 migration failed:', err);
  process.exit(1);
});
