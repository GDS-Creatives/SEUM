import { pool } from './db';
import { requiredVehiclesForPax, syncVehicleRequirementsForTrip } from './services/tripService';

/**
 * B4 data fix (13 Dec 2026 report).
 *
 * TR-2026-0035 (50 pax, Bus) showed 2 vehicles on the trip but 1 in Dispatch,
 * and the trip API returned `requiredVehicleCount: null` / pax 0 on its legs.
 * The sync used to update only `source = 'auto'` legs; this backfills every
 * open leg with the trip's pax, vehicle type and required count.
 *
 * Idempotent: legs that already match are left untouched.
 */
async function run() {
  console.log('Running B4 migration (propagate required vehicles to every leg)...');
  const client = await pool.connect();
  let fixed = 0;
  let skipped = 0;
  let failed = 0;

  try {
    const trips = await client.query(`
      SELECT id, tenant_id, trip_number, vehicle_count, no_of_pax, vehicle_type
        FROM trips
       WHERE deleted_at IS NULL
       ORDER BY tenant_id, scheduled_date
    `);

    for (const trip of trips.rows) {
      const target = trip.vehicle_count != null
        ? Number(trip.vehicle_count)
        : requiredVehiclesForPax(trip.no_of_pax, trip.vehicle_type);

      if (target == null) {
        skipped++;
        continue;
      }

      try {
        const stale = await client.query(
          `SELECT COUNT(*)::int AS n
             FROM trip_legs
            WHERE trip_id = $1
              AND status NOT IN ('completed', 'cancelled')
              AND (
                required_vehicle_count IS DISTINCT FROM $2
                OR pax_planned IS DISTINCT FROM $3
                OR (vehicle_type IS NULL AND $4::text IS NOT NULL)
              )`,
          [trip.id, target, trip.no_of_pax, trip.vehicle_type],
        );

        if (Number(stale.rows[0]?.n || 0) > 0) {
          await syncVehicleRequirementsForTrip(trip.tenant_id, trip.id, target);
          fixed++;
          console.log(
            `  ${trip.trip_number || trip.id}: ${trip.no_of_pax ?? 0} pax / ${trip.vehicle_type || '—'}`
            + ` → ${target} vehicle(s), ${stale.rows[0].n} leg(s) updated`,
          );
        } else {
          skipped++;
        }
      } catch (err) {
        failed++;
        console.error(`  ${trip.trip_number || trip.id}: failed —`, err);
      }
    }

    console.log(`B4 migration done: ${fixed} trip(s) fixed, ${skipped} already correct/skipped, ${failed} failed.`);
  } finally {
    client.release();
    await pool.end();
  }

  if (failed > 0) process.exitCode = 1;
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
