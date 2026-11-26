import { pool } from '../db';

/**
 * Phase 2.0 foundation verification.
 *
 * Fails with a non-zero exit code when any Phase 2 foundation invariant is broken.
 * Safe to run in dev and CI after `npm run migrate:phase12`.
 */
type Check = { name: string; sql: string; expectZero: boolean };

const checks: Check[] = [
  {
    name: 'trips without program_status',
    sql: `SELECT COUNT(*)::int AS c FROM trips WHERE program_status IS NULL`,
    expectZero: true,
  },
  {
    name: 'trips without ops_status',
    sql: `SELECT COUNT(*)::int AS c FROM trips WHERE ops_status IS NULL`,
    expectZero: true,
  },
  {
    name: 'trips without closing_status',
    sql: `SELECT COUNT(*)::int AS c FROM trips WHERE closing_status IS NULL`,
    expectZero: true,
  },
  {
    name: 'trips without vehicles_required',
    sql: `SELECT COUNT(*)::int AS c FROM trips WHERE vehicles_required IS NULL`,
    expectZero: true,
  },
  {
    name: 'legs with route_type but no leg_type',
    sql: `SELECT COUNT(*)::int AS c FROM trip_legs WHERE leg_type IS NULL AND route_type IS NOT NULL`,
    expectZero: true,
  },
  {
    name: 'legs with date+time but no pickup_at',
    sql: `SELECT COUNT(*)::int AS c FROM trip_legs WHERE pickup_at IS NULL AND departure_time IS NOT NULL`,
    expectZero: true,
  },
  {
    name: 'legs without pax_planned where the trip has pax',
    sql: `SELECT COUNT(*)::int AS c FROM trip_legs tl
            JOIN trips t ON t.id = tl.trip_id
           WHERE tl.pax_planned IS NULL AND t.no_of_pax IS NOT NULL`,
    expectZero: true,
  },
  {
    name: 'assignments without assigned_at',
    sql: `SELECT COUNT(*)::int AS c FROM trip_leg_assignments WHERE assigned_at IS NULL`,
    expectZero: true,
  },
  {
    name: 'legs with origin text but no origin_location_id',
    sql: `SELECT COUNT(*)::int AS c FROM trip_legs
           WHERE origin IS NOT NULL AND origin_location_id IS NULL`,
    expectZero: true,
  },
  {
    name: 'legs with destination text but no destination_location_id',
    sql: `SELECT COUNT(*)::int AS c FROM trip_legs
           WHERE destination IS NOT NULL AND destination_location_id IS NULL`,
    expectZero: true,
  },
  {
    name: 'airports without a code',
    sql: `SELECT COUNT(*)::int AS c FROM locations WHERE type = 'airport' AND code IS NULL`,
    expectZero: true,
  },
  {
    name: 'orphan origin_location_id',
    sql: `SELECT COUNT(*)::int AS c FROM trip_legs tl
           WHERE tl.origin_location_id IS NOT NULL
             AND NOT EXISTS (SELECT 1 FROM locations l WHERE l.id = tl.origin_location_id)`,
    expectZero: true,
  },
  {
    name: 'orphan destination_location_id',
    sql: `SELECT COUNT(*)::int AS c FROM trip_legs tl
           WHERE tl.destination_location_id IS NOT NULL
             AND NOT EXISTS (SELECT 1 FROM locations l WHERE l.id = tl.destination_location_id)`,
    expectZero: true,
  },
  {
    name: 'duplicate leg codes inside a tenant',
    sql: `SELECT COUNT(*)::int AS c FROM (
            SELECT tenant_id, leg_code
              FROM trip_legs
             GROUP BY tenant_id, leg_code
            HAVING COUNT(*) > 1
          ) dupes`,
    expectZero: true,
  },
  {
    name: 'legs with a status outside the Phase 2 list',
    sql: `SELECT COUNT(*)::int AS c FROM trip_legs
           WHERE status NOT IN ('scheduled','assigned','en_route','at_pickup','picked_up','delayed','completed','cancelled')`,
    expectZero: true,
  },
  {
    name: 'trips without a company_settings trip row',
    sql: `SELECT COUNT(*)::int AS c FROM tenants t
           WHERE NOT EXISTS (
             SELECT 1 FROM company_settings cs
              WHERE cs.tenant_id = t.id AND cs.setting_key = 'trip'
           )`,
    expectZero: true,
  },
];

async function run() {
  let failures = 0;
  console.log('Phase 2.0 foundation verification');
  console.log('--------------------------------');

  for (const check of checks) {
    const rows = await pool.query<{ c: number }>(check.sql);
    const count = rows.rows[0]?.c ?? 0;
    const ok = check.expectZero ? count === 0 : count > 0;
    if (!ok) failures += 1;
    console.log(`${ok ? 'PASS' : 'FAIL'}  ${check.name}: ${count}`);
  }

  const counts = await pool.query<{
    trips: number;
    legs: number;
    assignments: number;
    locations: number;
    rate_cards: number;
    settings: number;
    payments: number;
    credit_notes: number;
    allowance_rules: number;
  }>(`
    SELECT
      (SELECT COUNT(*)::int FROM trips) AS trips,
      (SELECT COUNT(*)::int FROM trip_legs) AS legs,
      (SELECT COUNT(*)::int FROM trip_leg_assignments) AS assignments,
      (SELECT COUNT(*)::int FROM locations) AS locations,
      (SELECT COUNT(*)::int FROM rate_cards) AS rate_cards,
      (SELECT COUNT(*)::int FROM company_settings) AS settings,
      (SELECT COUNT(*)::int FROM payments) AS payments,
      (SELECT COUNT(*)::int FROM credit_notes) AS credit_notes,
      (SELECT COUNT(*)::int FROM allowance_rules) AS allowance_rules
  `);

  const c = counts.rows[0];
  console.log('--------------------------------');
  console.log('Row counts:');
  console.log(`  trips:            ${c.trips}`);
  console.log(`  legs:             ${c.legs}`);
  console.log(`  assignments:      ${c.assignments}`);
  console.log(`  locations:        ${c.locations}`);
  console.log(`  rate cards:       ${c.rate_cards}`);
  console.log(`  settings:         ${c.settings}`);
  console.log(`  payments:         ${c.payments}`);
  console.log(`  credit notes:     ${c.credit_notes}`);
  console.log(`  allowance rules:  ${c.allowance_rules}`);

  if (failures > 0) {
    console.error(`\n${failures} check(s) failed.`);
    process.exitCode = 1;
  } else {
    console.log('\nAll checks passed.');
  }
}

run()
  .catch((err) => {
    console.error(err);
    process.exitCode = 1;
  })
  .finally(async () => {
    await pool.end();
  });
