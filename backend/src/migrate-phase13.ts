import { pool } from './db';

/**
 * Phase 13 — Update demo driver licence and medical expiry dates.
 *
 * The 4 Dec remaining-issues report (item 8) noted that both demo drivers
 * have expired licences, preventing full bus + driver assignment tests.
 * This migration updates existing records to valid future dates.
 *
 * Safe to re-run: only touches records where the date is in the past.
 */
const migration = `
-- Update expired driver licences to valid future dates.
UPDATE drivers
SET license_expiry = '2027-06-15'
WHERE license_expiry < CURRENT_DATE
  AND employee_code = 'DRV-001'
  AND tenant_id = 'a0000000-0000-0000-0000-000000000002';

UPDATE drivers
SET license_expiry = '2027-09-20'
WHERE license_expiry < CURRENT_DATE
  AND employee_code = 'DRV-002'
  AND tenant_id = 'a0000000-0000-0000-0000-000000000002';

-- Update expired medical fitness dates to valid future dates.
UPDATE drivers
SET medical_fitness_expiry = '2027-01-31'
WHERE medical_fitness_expiry < CURRENT_DATE
  AND employee_code = 'DRV-001'
  AND tenant_id = 'a0000000-0000-0000-0000-000000000002';

UPDATE drivers
SET medical_fitness_expiry = '2027-03-15'
WHERE medical_fitness_expiry < CURRENT_DATE
  AND employee_code = 'DRV-002'
  AND tenant_id = 'a0000000-0000-0000-0000-000000000002';
`;

async function run() {
  console.log('Running Phase 13 migration (update demo driver expiry dates)...');
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query(migration);

    const checks = await client.query(`
      SELECT employee_code, license_expiry, medical_fitness_expiry
        FROM drivers
       WHERE tenant_id = 'a0000000-0000-0000-0000-000000000002'
         AND employee_code IN ('DRV-001', 'DRV-002')
       ORDER BY employee_code
    `);

    await client.query('COMMIT');

    console.log('Phase 13 migration completed successfully.');
    for (const row of checks.rows) {
      console.log(`  ${row.employee_code}: licence=${row.license_expiry}, medical=${row.medical_fitness_expiry}`);
    }
  } catch (err) {
    await client.query('ROLLBACK');
    console.error('Phase 13 migration failed:', err);
    throw err;
  } finally {
    client.release();
    await pool.end();
  }
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
