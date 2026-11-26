import { pool } from '../db';
import type { PoolClient } from 'pg';

/**
 * Phase 2.0 WP 2.0.2 — seed global locations and map existing free-text legs.
 *
 * Safe to re-run. Seeds only missing rows, maps only legs whose location is
 * still NULL, and never guesses an unknown value: unmapped values are reported.
 */
type LocationSeed = {
  code?: string;
  name_en: string;
  name_ar?: string;
  type: 'airport' | 'terminal' | 'hotel' | 'station' | 'ziyarah' | 'other';
  city: string;
  lat?: number;
  lng?: number;
  pickup_point?: string;
  exit_buffer_min?: number;
};

const LOCATIONS: LocationSeed[] = [
  // Airports — the buffer is the airport exit time after landing.
  {
    code: 'JED',
    name_en: 'King Abdulaziz International Airport',
    name_ar: 'مطار الملك عبدالعزيز الدولي',
    type: 'airport',
    city: 'Jeddah',
    lat: 21.6796,
    lng: 39.1565,
    pickup_point: 'Arrivals hall',
    exit_buffer_min: 90,
  },
  {
    code: 'MED',
    name_en: 'Prince Mohammad bin Abdulaziz International Airport',
    name_ar: 'مطار الأمير محمد بن عبدالعزيز الدولي',
    type: 'airport',
    city: 'Madinah',
    lat: 24.5534,
    lng: 39.7051,
    pickup_point: 'Arrivals hall',
    exit_buffer_min: 60,
  },
  {
    code: 'RUH',
    name_en: 'King Khalid International Airport',
    name_ar: 'مطار الملك خالد الدولي',
    type: 'airport',
    city: 'Riyadh',
    lat: 24.9576,
    lng: 46.6988,
    pickup_point: 'Arrivals hall',
    exit_buffer_min: 60,
  },
  {
    code: 'DMM',
    name_en: 'King Fahd International Airport',
    name_ar: 'مطار الملك فهد الدولي',
    type: 'airport',
    city: 'Dammam',
    lat: 26.4711,
    lng: 49.7979,
    pickup_point: 'Arrivals hall',
    exit_buffer_min: 60,
  },

  // Cities
  { name_en: 'Jeddah', name_ar: 'جدة', type: 'other', city: 'Jeddah' },
  { name_en: 'Makkah', name_ar: 'مكة المكرمة', type: 'other', city: 'Makkah' },
  { name_en: 'Madinah', name_ar: 'المدينة المنورة', type: 'other', city: 'Madinah' },
  { name_en: 'Riyadh', name_ar: 'الرياض', type: 'other', city: 'Riyadh' },
  { name_en: 'Dammam', name_ar: 'الدمام', type: 'other', city: 'Dammam' },
  { name_en: 'Umluj', name_ar: 'أملج', type: 'other', city: 'Umluj' },

  // Ziyarah areas
  { name_en: 'Makkah Ziyarah', name_ar: 'زيارة مكة', type: 'ziyarah', city: 'Makkah' },
  { name_en: 'Madinah Ziyarah', name_ar: 'زيارة المدينة', type: 'ziyarah', city: 'Madinah' },

  // Hotel present in existing leg data.
  { name_en: 'ABC Hotel', type: 'hotel', city: 'Madinah' },
];

/**
 * Free text -> seeded location. Keys are normalized (lower, trimmed,
 * collapsed spaces). Order does not matter because keys are unique.
 */
const ALIASES: Record<string, string> = {
  jed: 'JED',
  'king abdulaziz international airport': 'JED',
  med: 'MED',
  'prince mohammad bin abdulaziz international airport': 'MED',
  ruh: 'RUH',
  'king khalid international airport': 'RUH',
  dmm: 'DMM',
  'king fahd international airport': 'DMM',

  jeddah: 'Jeddah',
  makkah: 'Makkah',
  mecca: 'Makkah',
  madinah: 'Madinah',
  medinah: 'Madinah',
  medina: 'Madinah',
  riyadh: 'Riyadh',
  dammam: 'Dammam',
  'umluj test': 'Umluj',
  umluj: 'Umluj',

  'makkah ziyarah': 'Makkah Ziyarah',
  'madinah ziyarah': 'Madinah Ziyarah',
  'medinah ziyarah': 'Madinah Ziyarah',

  'abc hotel': 'ABC Hotel',
};

function normalize(value: string): string {
  return value.trim().toLowerCase().replace(/\s+/g, ' ');
}

async function seedLocations(client: PoolClient) {
  let inserted = 0;
  let existing = 0;

  for (const loc of LOCATIONS) {
    const found = await client.query<{ id: string }>(
      `SELECT id FROM locations
        WHERE tenant_id IS NULL
          AND LOWER(name_en) = LOWER($1)
          AND type = $2
        LIMIT 1`,
      [loc.name_en, loc.type]
    );

    if (found.rows.length > 0) {
      existing += 1;
      if (loc.code) {
        await client.query(
          `UPDATE locations SET code = COALESCE(code, $2) WHERE id = $1`,
          [found.rows[0].id, loc.code]
        );
      }
      continue;
    }

    await client.query(
      `INSERT INTO locations
         (tenant_id, code, name_en, name_ar, type, city, lat, lng, pickup_point, exit_buffer_min)
       VALUES (NULL, $1, $2, $3, $4, $5, $6, $7, $8, $9)`,
      [
        loc.code ?? null,
        loc.name_en,
        loc.name_ar ?? null,
        loc.type,
        loc.city,
        loc.lat ?? null,
        loc.lng ?? null,
        loc.pickup_point ?? null,
        loc.exit_buffer_min ?? null,
      ]
    );
    inserted += 1;
  }

  console.log(`Locations: ${inserted} inserted, ${existing} already present.`);
}

async function buildResolver(client: PoolClient) {
  const rows = await client.query<{ id: string; name_en: string; code: string | null }>(
    `SELECT id, name_en, code FROM locations WHERE tenant_id IS NULL`
  );

  const byKey = new Map<string, string>();
  for (const row of rows.rows) {
    byKey.set(normalize(row.name_en), row.id);
    if (row.code) byKey.set(normalize(row.code), row.id);
  }
  for (const [alias, target] of Object.entries(ALIASES)) {
    const id = byKey.get(normalize(target));
    if (!id) throw new Error(`Alias "${alias}" points to missing location "${target}"`);
    byKey.set(alias, id);
  }

  return (value: string | null): string | null => {
    if (!value) return null;
    return byKey.get(normalize(value)) ?? null;
  };
}

async function mapLegs(client: PoolClient) {
  const resolve = await buildResolver(client);

  const values = await client.query<{
    value: string;
    origin_count: number;
    destination_count: number;
  }>(`
    SELECT value, SUM(origin_count)::int AS origin_count, SUM(destination_count)::int AS destination_count
      FROM (
        SELECT origin AS value, COUNT(*)::int AS origin_count, 0 AS destination_count
          FROM trip_legs
         WHERE origin IS NOT NULL AND origin_location_id IS NULL
         GROUP BY origin
        UNION ALL
        SELECT destination AS value, 0 AS origin_count, COUNT(*)::int AS destination_count
          FROM trip_legs
         WHERE destination IS NOT NULL AND destination_location_id IS NULL
         GROUP BY destination
      ) v
     GROUP BY value
     ORDER BY value
  `);

  let mapped = 0;
  const unmapped: Array<{ value: string; count: number }> = [];

  for (const row of values.rows) {
    const id = resolve(row.value);
    if (!id) {
      unmapped.push({ value: row.value, count: row.origin_count + row.destination_count });
      continue;
    }

    const origin = await client.query(
      `UPDATE trip_legs SET origin_location_id = $1
        WHERE origin = $2 AND origin_location_id IS NULL`,
      [id, row.value]
    );
    const destination = await client.query(
      `UPDATE trip_legs SET destination_location_id = $1
        WHERE destination = $2 AND destination_location_id IS NULL`,
      [id, row.value]
    );
    mapped += (origin.rowCount ?? 0) + (destination.rowCount ?? 0);
  }

  console.log(`Legs mapped: ${mapped}.`);

  if (unmapped.length > 0) {
    console.log('\nUNMAPPED FREE TEXT (review before removing the text columns):');
    for (const row of unmapped) console.log(`  ${row.count.toString().padStart(3)} | ${row.value}`);
  } else {
    console.log('Unmapped free text: none.');
  }
}

async function seedTravelTimes(client: PoolClient) {
  const rows = await client.query<{ id: string; name_en: string }>(
    `SELECT id, name_en FROM locations WHERE tenant_id IS NULL`
  );
  const byName = new Map(rows.rows.map((r) => [r.name_en, r.id]));

  // (from, to, minutes) — symmetric pairs are seeded both directions.
  const TRAVEL_TIMES: Array<[string, string, number]> = [
    // Airport ↔ city
    ['King Abdulaziz International Airport', 'Jeddah', 45],
    ['Prince Mohammad bin Abdulaziz International Airport', 'Madinah', 25],
    ['King Khalid International Airport', 'Riyadh', 45],
    ['King Fahd International Airport', 'Dammam', 45],
    // Airport ↔ Haram / ziyarah
    ['King Abdulaziz International Airport', 'Makkah', 90],
    ['King Abdulaziz International Airport', 'Makkah Ziyarah', 100],
    ['Prince Mohammad bin Abdulaziz International Airport', 'Madinah Ziyarah', 30],
    // City ↔ ziyarah
    ['Makkah', 'Makkah Ziyarah', 20],
    ['Madinah', 'Madinah Ziyarah', 15],
    // Intercity (rough road times)
    ['Jeddah', 'Makkah', 90],
    ['Makkah', 'Madinah', 270],
    ['Riyadh', 'Dammam', 360],
  ];

  let inserted = 0;
  for (const [fromName, toName, minutes] of TRAVEL_TIMES) {
    const fromId = byName.get(fromName);
    const toId = byName.get(toName);
    if (!fromId || !toId) continue;

    // Insert both directions.
    for (const [a, b] of [[fromId, toId], [toId, fromId]]) {
      const exists = await client.query<{ id: string }>(
        `SELECT id FROM location_travel_times WHERE tenant_id IS NULL AND from_location_id = $1 AND to_location_id = $2`,
        [a[0], a[1]]
      );
      if (exists.rows.length > 0) continue;

      await client.query(
        `INSERT INTO location_travel_times (tenant_id, from_location_id, to_location_id, minutes)
         VALUES (NULL, $1, $2, $3)`,
        [a[0], a[1], minutes]
      );
      inserted += 1;
    }
  }

  console.log(`Travel times: ${inserted} inserted.`);
}

async function run() {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await seedLocations(client);
    await seedTravelTimes(client);
    await mapLegs(client);
    await client.query('COMMIT');
    console.log('\nLocation seed and mapping completed.');
  } catch (err) {
    await client.query('ROLLBACK');
    console.error('Location seed failed:', err);
    process.exitCode = 1;
  } finally {
    client.release();
    await pool.end();
  }
}

run();
