import { pool } from './db';

/**
 * Phase 18 — B8 (13 Dec report): link a breakdown report to its workshop
 * maintenance order (`maintenance_tasks`).
 *
 * A breakdown can create/own one maintenance order. Nullable so existing
 * reports stay valid. Safe to re-run.
 */
const migration = `
ALTER TABLE breakdown_reports
  ADD COLUMN IF NOT EXISTS maintenance_task_id UUID REFERENCES maintenance_tasks(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS idx_breakdown_reports_maintenance_task
  ON breakdown_reports(maintenance_task_id);
`;

async function run() {
  console.log('Running Phase 18 migration (breakdown ↔ maintenance order link)...');
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query(migration);

    const check = await client.query(`
      SELECT column_name, data_type
        FROM information_schema.columns
       WHERE table_name = 'breakdown_reports' AND column_name = 'maintenance_task_id'
    `);

    await client.query('COMMIT');

    console.log('Phase 18 migration completed successfully.');
    for (const row of check.rows) {
      console.log(`  breakdown_reports.maintenance_task_id: ${row.data_type}`);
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
  console.error('Phase 18 migration failed:', err);
  process.exit(1);
});
