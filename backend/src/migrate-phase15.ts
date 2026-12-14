import { pool } from './db';

/**
 * Phase 15 — C3 (13 Dec report): drive times per vehicle type.
 *
 * `vehicle_type` NULL keeps the existing row as the generic/default drive time
 * for the location pair. A row with a value is used for that vehicle type and
 * takes precedence over the generic row in lookups.
 *
 * Safe to re-run.
 */
const migration = `
ALTER TABLE location_travel_times
  ADD COLUMN IF NOT EXISTS vehicle_type VARCHAR(50);

-- The old UNIQUE (tenant, from, to) blocks a second row per vehicle type.
DO $$
DECLARE c record;
BEGIN
  FOR c IN
    SELECT conname
      FROM pg_constraint
     WHERE conrelid = 'location_travel_times'::regclass
       AND contype = 'u'
  LOOP
    EXECUTE format('ALTER TABLE location_travel_times DROP CONSTRAINT %I', c.conname);
  END LOOP;
END $$;

CREATE UNIQUE INDEX IF NOT EXISTS idx_travel_times_pair_vehicle
  ON location_travel_times (tenant_id, from_location_id, to_location_id, COALESCE(vehicle_type, ''));
`;

async function run() {
  console.log('Running Phase 15 migration (drive times per vehicle type)...');
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query(migration);

    const check = await client.query(`
      SELECT column_name, is_nullable, data_type
        FROM information_schema.columns
       WHERE table_name = 'location_travel_times' AND column_name = 'vehicle_type'
    `);
    const indexes = await client.query(`
      SELECT indexname FROM pg_indexes
       WHERE tablename = 'location_travel_times' AND indexname = 'idx_travel_times_pair_vehicle'
    `);

    await client.query('COMMIT');

    console.log('Phase 15 migration completed successfully.');
    for (const row of check.rows) {
      console.log(`  location_travel_times.vehicle_type: ${row.data_type} nullable=${row.is_nullable}`);
    }
    console.log(`  unique index present: ${(indexes.rowCount ?? 0) > 0}`);
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
    await pool.end();
  }
}

run().catch((err) => {
  console.error('Phase 15 migration failed:', err);
  process.exit(1);
});
