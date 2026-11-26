import { pool } from './db';

/**
 * Phase 11 — legacy consolidation.
 *
 * Makes `trip_legs` the single source of truth for every trip:
 *  1. Every non-deleted trip gets at least one leg (synthesised from its route + schedule).
 *  2. Existing trip-level bus/driver values are copied into leg assignments.
 *  3. Missing leg requirements (vehicle count, vehicle type, route type) are filled.
 *  4. Legacy trip status 'active' is normalised to 'scheduled'.
 *
 * Safe to re-run: every statement is guarded by NOT EXISTS / IS NULL / COALESCE.
 */
const migration = `
-- ─── 1. Synthesise one leg for trips that have none ───
-- Legacy trips predate hotels/flights JSON, so the route + schedule is the only
-- reliable source. Cancelled/completed trips keep their status on the leg.
INSERT INTO trip_legs (
  id, tenant_id, trip_id, leg_no, leg_code, origin, destination,
  leg_date, departure_time, arrival_time, overnight_flag, route_type, notes,
  status, required_vehicle_count, vehicle_type, source, created_at, updated_at
)
SELECT
  uuid_generate_v4(),
  t.tenant_id,
  t.id,
  1,
  COALESCE(t.trip_number, 'TRIP-' || LEFT(t.id::text, 8)) || '-S1',
  COALESCE(NULLIF(r.origin, ''), 'Unknown'),
  COALESCE(NULLIF(r.destination, ''), 'Unknown'),
  COALESCE(t.scheduled_date, CURRENT_DATE),
  t.scheduled_start_time,
  t.scheduled_end_time,
  false,
  CASE
    WHEN r.distance_km IS NOT NULL AND r.distance_km <= 40 THEN 'intracity'
    ELSE 'intercity'
  END,
  NULL,
  CASE
    WHEN t.status = 'completed' THEN 'completed'
    WHEN t.status = 'cancelled' THEN 'cancelled'
    WHEN t.status IN ('en_route', 'in_progress') THEN 'en_route'
    ELSE 'scheduled'
  END,
  COALESCE(NULLIF(t.vehicle_count, 0), 1),
  t.vehicle_type,
  'manual',
  NOW(),
  NOW()
FROM trips t
LEFT JOIN routes r ON r.id = t.route_id
WHERE t.deleted_at IS NULL
  AND NOT EXISTS (SELECT 1 FROM trip_legs l WHERE l.trip_id = t.id);

-- ─── 2. Copy trip-level bus/driver into leg assignments ───
-- Only for legs with no assignment yet, so real dispatch work is never overwritten.
INSERT INTO trip_leg_assignments (
  id, tenant_id, trip_leg_id, bus_id, driver_id, created_at, updated_at
)
SELECT
  uuid_generate_v4(),
  t.tenant_id,
  l.id,
  t.bus_id,
  t.driver_id,
  NOW(),
  NOW()
FROM trips t
JOIN trip_legs l ON l.trip_id = t.id
WHERE t.deleted_at IS NULL
  AND t.bus_id IS NOT NULL
  AND NOT EXISTS (SELECT 1 FROM trip_leg_assignments a WHERE a.trip_leg_id = l.id)
ON CONFLICT (trip_leg_id, bus_id) DO NOTHING;

-- ─── 3. Fill missing leg requirements from the parent trip ───
UPDATE trip_legs tl
   SET required_vehicle_count = COALESCE(NULLIF(tl.required_vehicle_count, 0), NULLIF(t.vehicle_count, 0), 1),
       vehicle_type = COALESCE(tl.vehicle_type, t.vehicle_type),
       updated_at = NOW()
  FROM trips t
 WHERE tl.trip_id = t.id
   AND (tl.required_vehicle_count IS NULL OR tl.required_vehicle_count = 0 OR tl.vehicle_type IS NULL);

-- Vehicle type can also come from the bus already assigned to the leg.
UPDATE trip_legs tl
   SET vehicle_type = sub.vehicle_type,
       updated_at = NOW()
  FROM (
    SELECT DISTINCT ON (a.trip_leg_id)
           a.trip_leg_id,
           b.vehicle_type
      FROM trip_leg_assignments a
      JOIN buses b ON b.id = a.bus_id
     WHERE b.vehicle_type IS NOT NULL
     ORDER BY a.trip_leg_id, a.created_at
  ) sub
 WHERE sub.trip_leg_id = tl.id
   AND tl.vehicle_type IS NULL;

-- ─── 3b. Normalise leg codes ───
-- trips.trip_number is nullable, so the code falls back to the trip id.
UPDATE trip_legs tl
   SET leg_code = COALESCE(NULLIF(t.trip_number, ''), 'TRIP-' || LEFT(t.id::text, 8)) || '-S' || tl.leg_no,
       updated_at = NOW()
  FROM trips t
 WHERE tl.trip_id = t.id
   AND tl.leg_code IS DISTINCT FROM (
     COALESCE(NULLIF(t.trip_number, ''), 'TRIP-' || LEFT(t.id::text, 8)) || '-S' || tl.leg_no
   );

-- ─── 4. Derive route type for legs created before route types existed ───
-- Order matters: a ziyarah leg is checked before airport/IATA heuristics.
UPDATE trip_legs
   SET route_type = CASE
         WHEN destination ILIKE '%ZIYARAH%' THEN 'ziyarah'
         WHEN origin ~ '^[A-Z]{3}$' OR origin ILIKE '%airport%' OR origin ILIKE '%terminal%' THEN 'arrival'
         WHEN destination ~ '^[A-Z]{3}$' OR destination ILIKE '%airport%' OR destination ILIKE '%terminal%' THEN 'departure'
         WHEN LOWER(TRIM(origin)) = LOWER(TRIM(destination)) THEN 'intracity'
         ELSE 'intercity'
       END,
       updated_at = NOW()
 WHERE route_type IS NULL;

-- ─── 5. Normalise legacy trip status ───
UPDATE trips
   SET status = 'scheduled', updated_at = NOW()
 WHERE status = 'active' AND deleted_at IS NULL;

-- ─── 6. Roll trip-level bus/driver up from the first leg assignment ───
-- Keeps legacy reports (analytics, cost, monitoring) accurate while the
-- application moves its reads to the leg tables.
UPDATE trips t
   SET bus_id = sub.bus_id,
       driver_id = sub.driver_id,
       updated_at = NOW()
  FROM (
    SELECT DISTINCT ON (l.trip_id)
           l.trip_id,
           a.bus_id,
           a.driver_id
      FROM trip_leg_assignments a
      JOIN trip_legs l ON l.id = a.trip_leg_id
     ORDER BY l.trip_id, l.leg_no, a.created_at
  ) sub
 WHERE sub.trip_id = t.id
   AND (t.bus_id IS DISTINCT FROM sub.bus_id OR t.driver_id IS DISTINCT FROM sub.driver_id);

-- ─── 7. Indexes used by the rollup and dispatch reads ───
CREATE INDEX IF NOT EXISTS idx_trip_legs_trip_no ON trip_legs(trip_id, leg_no);
CREATE INDEX IF NOT EXISTS idx_trip_legs_route_type ON trip_legs(tenant_id, route_type);
`;

async function run() {
  console.log('Running Phase 11 migration (legacy consolidation)...');
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query(migration);

    const gaps = await client.query(`
      SELECT
        (SELECT COUNT(*)::int FROM trips t
          WHERE t.deleted_at IS NULL
            AND NOT EXISTS (SELECT 1 FROM trip_legs l WHERE l.trip_id = t.id)) AS trips_without_legs,
        (SELECT COUNT(*)::int FROM trip_legs WHERE required_vehicle_count IS NULL) AS legs_without_vehicle_count,
        (SELECT COUNT(*)::int FROM trip_legs WHERE route_type IS NULL) AS legs_without_route_type,
        (SELECT COUNT(*)::int FROM trips WHERE status = 'active' AND deleted_at IS NULL) AS legacy_active_trips,
        (SELECT COUNT(*)::int FROM (
           SELECT tenant_id, leg_code FROM trip_legs GROUP BY tenant_id, leg_code HAVING COUNT(*) > 1
         ) d) AS duplicate_leg_codes,
        (SELECT COUNT(*)::int FROM trip_legs) AS total_legs,
        (SELECT COUNT(*)::int FROM trip_leg_assignments) AS total_assignments
    `);

    const row = gaps.rows[0];
    if (row.trips_without_legs > 0) {
      throw new Error(`Phase 11 verification failed: ${row.trips_without_legs} trips still have no legs`);
    }
    if (row.duplicate_leg_codes > 0) {
      throw new Error(`Phase 11 verification failed: ${row.duplicate_leg_codes} duplicate leg codes within a tenant`);
    }

    await client.query('COMMIT');
    console.log('Phase 11 migration completed successfully.');
    console.log('  total legs:                ', row.total_legs);
    console.log('  total leg assignments:     ', row.total_assignments);
    console.log('  trips without legs:        ', row.trips_without_legs);
    console.log('  legs without vehicle count:', row.legs_without_vehicle_count);
    console.log('  legs without route type:   ', row.legs_without_route_type);
    console.log('  legacy "active" trips left:', row.legacy_active_trips);
  } catch (err) {
    await client.query('ROLLBACK');
    console.error('Phase 11 migration failed:', err);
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
