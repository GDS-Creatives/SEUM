import { v4 as uuid } from 'uuid';
import { query, queryOne, transaction } from './db';
import { computeLegs } from '@seum/shared';

async function run() {
  console.log('Starting leg regeneration migration...');

  const trips = await query<any>(
    'SELECT id, tenant_id, trip_number, trips.flights, trips.hotels FROM trips WHERE deleted_at IS NULL AND (flights IS NOT NULL AND jsonb_array_length(flights) > 0 OR hotels IS NOT NULL AND jsonb_array_length(hotels) > 0)'
  );

  console.log('Found ' + trips.length + ' trips with flight/hotel data');

  let processed = 0;
  let regenerated = 0;
  let skipped = 0;
  let errors = 0;

  for (const trip of trips) {
    try {
      const tenantId = trip.tenant_id;
      const tripId = trip.id;

      // Check if this trip has assignments or started legs — skip if so to preserve dispatch work
      const existingAssignments = await queryOne<{ count: number }>(
        'SELECT COUNT(*)::int AS count FROM trip_leg_assignments a JOIN trip_legs tl ON tl.id = a.trip_leg_id WHERE tl.trip_id = $1 AND tl.tenant_id = $2',
        [tripId, tenantId]
      );
      const startedLegs = await queryOne<{ count: number }>(
        "SELECT COUNT(*)::int AS count FROM trip_legs WHERE trip_id = $1 AND tenant_id = $2 AND status NOT IN ('scheduled', 'cancelled')",
        [tripId, tenantId]
      );

      if ((existingAssignments && existingAssignments.count > 0) || (startedLegs && startedLegs.count > 0)) {
        console.log('Trip ' + (trip.trip_number || tripId) + ': SKIPPED — has assignments or started legs');
        skipped++;
        continue;
      }

      const flights = typeof trip.flights === 'string' ? JSON.parse(trip.flights) : (trip.flights || []);
      const hotels = typeof trip.hotels === 'string' ? JSON.parse(trip.hotels) : (trip.hotels || []);

      if (!flights.length && !hotels.length) {
        continue;
      }

      const cities = new Map<string, { en: string; iata?: string }>();

      // IATA code mapping for common cities
      const CITY_IATA: Record<string, string> = {
        'Jeddah': 'JED', 'JED': 'JED',
        'Madinah': 'MED', 'Medina': 'MED', 'MED': 'MED',
        'Makkah': 'MAK', 'Mecca': 'MAK', 'MAK': 'MAK',
        'Riyadh': 'RUH', 'RUH': 'RUH',
        'Dammam': 'DMM', 'DMM': 'DMM',
        'Taif': 'TIF', 'TIF': 'TIF',
        'Abha': 'AHB', 'AHB': 'AHB',
        'Tabuk': 'TUU', 'TUU': 'TUU',
        'Buraidah': 'ELQ', 'ELQ': 'ELQ',
        'Hail': 'HAS', 'HAS': 'HAS',
        'Jizan': 'GIZ', 'GIZ': 'GIZ',
        'Najran': 'EAM', 'EAM': 'EAM',
      };

      for (const f of flights as any[]) {
        if (f.from) cities.set(f.from, { en: f.from, iata: CITY_IATA[f.from] || CITY_IATA[f.from.trim()] || f.from });
        if (f.to) cities.set(f.to, { en: f.to, iata: CITY_IATA[f.to] || CITY_IATA[f.to.trim()] || f.to });
      }
      for (const h of hotels as any[]) {
        if (h.city) cities.set(h.city, { en: h.city, iata: CITY_IATA[h.city] || CITY_IATA[h.city.trim()] || h.city });
      }

      const citiesArray = Array.from(cities.values());
      const generatedLegs = computeLegs(flights as any[], hotels as any[], citiesArray, {
        arrivalBufferMin: { JED: 90, MED: 60, default: 60 },
        defaultArrivalBufferMin: 60,
      });

      console.log('Trip ' + (trip.trip_number || tripId) + ': Generated ' + generatedLegs.length + ' legs');

      // Build leg code prefix: trip_number already starts with "TR-", so use it as-is
      const tripPrefix = (trip.trip_number || tripId);

      await transaction(async (client) => {
        await client.query('DELETE FROM trip_leg_assignments WHERE trip_leg_id IN (SELECT id FROM trip_legs WHERE trip_id = $1)', [tripId]);
        await client.query('DELETE FROM trip_legs WHERE trip_id = $1', [tripId]);

        let legNo = 1;
        const nowStr = new Date().toISOString();
        for (const leg of generatedLegs) {
          const legId = uuid();
          // leg_code uses pre-incremented legNo so S1 matches leg_no=1
          const legCode = tripPrefix + '-S' + legNo;
          await client.query(
            'INSERT INTO trip_legs (id, tenant_id, trip_id, leg_no, leg_code, origin, destination, leg_date, departure_time, arrival_time, overnight_flag, route_type, notes, status, required_vehicle_count, vehicle_type, source, src_id, auto_key, auto_sig, source_ref, created_at, updated_at) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19, $20, $21, $22, $23)',
            [legId, tenantId, tripId, legNo, legCode, leg.origin, leg.destination, leg.legDate, leg.departureTime, null, leg.overnight || false, leg.routeType || 'intercity', leg.hotel || null, 'scheduled', 1, null, leg.source || 'auto', leg.srcId || null, leg.autoKey || null, leg.autoSig || null, leg.srcId || null, nowStr, new Date().toISOString()]
          );
          legNo++;
        }
      });

      regenerated++;
      processed++;
      if (processed % 10 === 0) {
        console.log('Processed ' + processed + '/' + trips.length + ' trips...');
      }
    } catch (err) {
      console.error('Error processing trip ' + trip.id + ':', err);
      errors++;
    }
  }

  console.log('\nMigration complete:');
  console.log('  Trips processed: ' + processed);
  console.log('  Legs regenerated: ' + regenerated);
  console.log('  Trips skipped (has assignments/started legs): ' + skipped);
  console.log('  Errors: ' + errors);
}

run().catch((err) => {
  console.error('Migration failed:', err);
  process.exit(1);
});
