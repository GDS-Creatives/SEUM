import { pool } from './db';

/**
 * Phase 22 — B20: normalize legacy trip status after leg roll-ups.
 *
 * trips.ops_status uses in_progress for active legs, while the legacy
 * trips.status lifecycle uses en_route. Older roll-ups incorrectly wrote
 * in_progress into trips.status, which made Complete Trip reject the trip.
 * Safe to re-run.
 */
async function run() {
  console.log('Running Phase 22 migration (trip status normalization)...');
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const normalized = await client.query(
      `UPDATE trips
          SET status = 'en_route', updated_at = NOW()
        WHERE status = 'in_progress'`
    );
    const invalid = await client.query(
      `SELECT status, COUNT(*)::int AS count
         FROM trips
        WHERE status NOT IN ('scheduled', 'en_route', 'completed', 'cancelled', 'delayed')
        GROUP BY status`
    );
    await client.query('COMMIT');
    console.log('Phase 22 migration completed successfully.', {
      normalizedRows: normalized.rowCount,
      remainingUnexpectedStatuses: invalid.rows,
    });
  } catch (err) {
    await client.query('ROLLBACK');
    console.error('Phase 22 migration failed:', err);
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
