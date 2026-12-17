import { pool } from './db';

/**
 * Phase 19 — D6: split a leg's passengers across its assigned vehicles.
 *
 * One allocation row per leg assignment. Count-only splits keep passengers_json
 * empty; named splits store a snapshot of the selected trip passengers so a
 * printed manifest remains complete even if the trip passenger list later changes.
 * Safe to re-run.
 */
const migration = `
CREATE TABLE IF NOT EXISTS trip_leg_vehicle_allocations (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  trip_leg_id UUID NOT NULL REFERENCES trip_legs(id) ON DELETE CASCADE,
  assignment_id UUID NOT NULL REFERENCES trip_leg_assignments(id) ON DELETE CASCADE,
  passenger_count INTEGER NOT NULL CHECK (passenger_count >= 0),
  passengers_json JSONB NOT NULL DEFAULT '[]'::jsonb
    CHECK (jsonb_typeof(passengers_json) = 'array'),
  created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
  UNIQUE (assignment_id),
  UNIQUE (trip_leg_id, assignment_id)
);

CREATE INDEX IF NOT EXISTS idx_leg_vehicle_allocations_leg
  ON trip_leg_vehicle_allocations(tenant_id, trip_leg_id);
`;

async function run() {
  console.log('Running Phase 19 migration (per-vehicle passenger allocations)...');
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query(migration);
    const check = await client.query(`
      SELECT column_name, data_type
        FROM information_schema.columns
       WHERE table_name = 'trip_leg_vehicle_allocations'
       ORDER BY ordinal_position
    `);
    await client.query('COMMIT');
    console.log('Phase 19 migration completed successfully.', check.rows);
  } catch (err) {
    await client.query('ROLLBACK');
    console.error('Phase 19 migration failed:', err);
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
