import { pool } from './db';

/**
 * Phase 24 — B16: targeted read-path indexes for dispatch, driver
 * availability, notifications and vehicle suggestions.
 *
 * The 15 Dec re-test showed each DB round-trip costs ~300ms on the deployed
 * database while the queries themselves run in <1ms. These composite/partial
 * indexes keep the hot filters and joins cheap as the tables grow. Idempotent
 * so it can be re-run safely on every environment.
 */
export const PHASE24_INDEXES = [
  'idx_notifications_unread_user_tenant',
  'idx_leg_assignments_tenant_bus_leg',
  'idx_leg_assignments_tenant_driver_leg',
  'idx_maintenance_tasks_tenant_bus_status',
  'idx_driver_leaves_tenant_driver_dates',
  'idx_trips_tenant_driver_date',
  'idx_trip_legs_trip_date_status',
] as const;

async function run() {
  console.log('Running Phase 24 migration (B16 read indexes)...');
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query(`
      CREATE INDEX IF NOT EXISTS idx_notifications_unread_user_tenant
        ON notifications (user_id, tenant_id) WHERE is_read = false;
      CREATE INDEX IF NOT EXISTS idx_leg_assignments_tenant_bus_leg
        ON trip_leg_assignments (tenant_id, bus_id, trip_leg_id);
      CREATE INDEX IF NOT EXISTS idx_leg_assignments_tenant_driver_leg
        ON trip_leg_assignments (tenant_id, driver_id, trip_leg_id) WHERE driver_id IS NOT NULL;
      CREATE INDEX IF NOT EXISTS idx_maintenance_tasks_tenant_bus_status
        ON maintenance_tasks (tenant_id, bus_id, status) WHERE deleted_at IS NULL;
      CREATE INDEX IF NOT EXISTS idx_driver_leaves_tenant_driver_dates
        ON driver_leaves (tenant_id, driver_id, start_date, end_date)
        WHERE deleted_at IS NULL AND status = 'approved';
      CREATE INDEX IF NOT EXISTS idx_trips_tenant_driver_date
        ON trips (tenant_id, driver_id, scheduled_date)
        WHERE driver_id IS NOT NULL AND deleted_at IS NULL;
      CREATE INDEX IF NOT EXISTS idx_trip_legs_trip_date_status
        ON trip_legs (trip_id, leg_date, status) WHERE status <> 'cancelled';
    `);
    const found = await client.query(
      `SELECT indexname FROM pg_indexes
        WHERE schemaname = 'public' AND indexname = ANY($1::text[])
        ORDER BY indexname`,
      [PHASE24_INDEXES],
    );
    if (found.rowCount !== PHASE24_INDEXES.length) {
      throw new Error(`Expected ${PHASE24_INDEXES.length} indexes, found ${found.rowCount}`);
    }
    await client.query('COMMIT');
    console.log('Phase 24 migration completed successfully.', {
      indexes: found.rows.map((r: any) => r.indexname),
    });
  } catch (err) {
    await client.query('ROLLBACK');
    console.error('Phase 24 migration failed:', err);
    throw err;
  } finally {
    client.release();
    await pool.end();
  }
}

if (require.main === module) {
  run().catch((err) => {
    console.error(err);
    process.exit(1);
  });
}
