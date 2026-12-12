import { pool } from './db';

const migration = `
-- ============================================================
-- PHASE 2.12: Overnight-aware driver allowance rules
-- NULL = applies to both overnight and non-overnight legs.
-- ============================================================

ALTER TABLE allowance_rules ADD COLUMN IF NOT EXISTS overnight BOOLEAN;

CREATE INDEX IF NOT EXISTS idx_allowance_rules_overnight
  ON allowance_rules(tenant_id, leg_type, overnight);
`;

async function run() {
  console.log('Running Phase 2.12 migration (overnight allowance rules)...');
  try {
    await pool.query(migration);
    console.log('Phase 2.12 migration completed successfully.');
  } catch (err) {
    console.error('Phase 2.12 migration failed:', err);
    process.exitCode = 1;
  } finally {
    await pool.end();
  }
}

run();
