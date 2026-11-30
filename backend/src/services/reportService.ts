import { query, queryOne } from '../db';

// ─── Delay helpers ───
//
// Every performance figure is computed from legs, because that is where
// dispatch, status and assignment now live. Trips are only used to scope the
// tenant, the soft-delete flag and the route. `delay_minutes` is the gap
// between the promised pickup and the delayed ETA; a leg keeps its delay
// history after it is completed, so reports do not forget late legs.

const DELAY_MINUTES_SQL = `
  CASE WHEN tl.delay_reason IS NOT NULL
        AND tl.estimated_at IS NOT NULL
        AND tl.pickup_at IS NOT NULL
       THEN GREATEST(0, EXTRACT(EPOCH FROM (tl.estimated_at - tl.pickup_at)) / 60)
       ELSE 0 END`;

const LATE_START_MINUTES_SQL = `
  CASE WHEN tl.started_at IS NOT NULL AND tl.pickup_at IS NOT NULL
       THEN GREATEST(0, EXTRACT(EPOCH FROM (tl.started_at - tl.pickup_at)) / 60)
       ELSE 0 END`;

// ─── Daily Trip Summary ───

export async function getTripSummary(tenantId: string, startDate: string, endDate: string) {
  const row = await queryOne<any>(
    `SELECT
       COUNT(*)::int AS total_trips,
       COUNT(*) FILTER (WHERE tl.status IN ('scheduled', 'assigned'))::int AS scheduled,
       COUNT(*) FILTER (WHERE tl.status IN ('en_route', 'at_pickup', 'picked_up', 'delayed'))::int AS en_route,
       COUNT(*) FILTER (WHERE tl.status = 'completed')::int AS completed,
       COUNT(*) FILTER (WHERE tl.delay_reason IS NOT NULL)::int AS delayed,
       COUNT(*) FILTER (WHERE tl.status = 'cancelled')::int AS cancelled,
       ROUND(
         CASE WHEN COUNT(*) FILTER (WHERE tl.status <> 'cancelled') > 0
           THEN COUNT(*) FILTER (WHERE tl.status = 'completed') * 100.0
                / COUNT(*) FILTER (WHERE tl.status <> 'cancelled')
           ELSE 0 END, 1
       )::float AS completion_rate,
       ROUND(
         CASE WHEN COUNT(*) FILTER (WHERE tl.status <> 'cancelled') > 0
           THEN COUNT(*) FILTER (WHERE tl.delay_reason IS NOT NULL) * 100.0
                / COUNT(*) FILTER (WHERE tl.status <> 'cancelled')
           ELSE 0 END, 1
       )::float AS delay_rate,
       ROUND(
         CASE WHEN COUNT(*) FILTER (WHERE tl.status = 'completed') > 0
           THEN COUNT(*) FILTER (WHERE tl.status = 'completed' AND tl.delay_reason IS NULL) * 100.0
                / COUNT(*) FILTER (WHERE tl.status = 'completed')
           ELSE 0 END, 1
       )::float AS on_time_rate
     FROM trip_legs tl
     JOIN trips t ON t.id = tl.trip_id AND t.deleted_at IS NULL
     WHERE tl.tenant_id = $1
       AND tl.leg_date >= $2 AND tl.leg_date <= $3`,
    [tenantId, startDate, endDate]
  );

  const summary = row || {
    total_trips: 0,
    scheduled: 0,
    en_route: 0,
    completed: 0,
    delayed: 0,
    cancelled: 0,
    completion_rate: 0,
    delay_rate: 0,
    on_time_rate: 0,
  };

  // `total_legs` is the honest name; `total_trips` stays for the existing page.
  return { ...summary, total_legs: summary.total_trips };
}

// ─── Driver Performance ───

export async function getDriverPerformance(tenantId: string, startDate: string, endDate: string) {
  const rows = await query<any>(
    `SELECT
       u.id AS driver_id,
       u.name AS driver_name,
       COUNT(*)::int AS total_trips,
       COUNT(*) FILTER (WHERE l.status = 'completed')::int AS completed_trips,
       COUNT(*) FILTER (WHERE l.delay_minutes > 0)::int AS delayed_trips,
       COUNT(*) FILTER (WHERE l.status = 'cancelled')::int AS cancelled_trips,
       ROUND(
         CASE WHEN COUNT(*) FILTER (WHERE l.status = 'completed') > 0
           THEN COUNT(*) FILTER (WHERE l.status = 'completed' AND l.delay_minutes = 0) * 100.0
                / COUNT(*) FILTER (WHERE l.status = 'completed')
           ELSE 0 END, 1
       )::float AS on_time_pct,
       COALESCE(SUM(l.delay_minutes), 0)::int AS total_delay_minutes,
       COALESCE(ROUND((AVG(l.delay_minutes) FILTER (WHERE l.delay_minutes > 0))::numeric, 1), 0)::float
         AS avg_delay_minutes,
       COALESCE(ROUND((AVG(l.late_start_minutes) FILTER (WHERE l.late_start_minutes > 0))::numeric, 1), 0)::float
         AS avg_late_start_minutes
     FROM (
       SELECT a.driver_id, tl.status, tl.leg_date,
              ${DELAY_MINUTES_SQL} AS delay_minutes,
              ${LATE_START_MINUTES_SQL} AS late_start_minutes
         FROM trip_leg_assignments a
         JOIN trip_legs tl ON tl.id = a.trip_leg_id
         JOIN trips t ON t.id = tl.trip_id AND t.deleted_at IS NULL
        WHERE a.tenant_id = $1 AND tl.tenant_id = $1
          AND a.driver_id IS NOT NULL
          AND tl.leg_date >= $2 AND tl.leg_date <= $3
     ) l
     JOIN users u ON u.id = l.driver_id
     GROUP BY u.id, u.name
     ORDER BY on_time_pct DESC, total_trips DESC`,
    [tenantId, startDate, endDate]
  );

  return rows.map((r: any) => ({
    driverId: r.driver_id,
    driverName: r.driver_name,
    totalTrips: r.total_trips,
    completedTrips: r.completed_trips,
    delayedTrips: r.delayed_trips,
    cancelledTrips: r.cancelled_trips,
    onTimePct: r.on_time_pct,
    totalDelayMinutes: r.total_delay_minutes,
    avgDelayMinutes: r.avg_delay_minutes,
    avgLateStartMinutes: r.avg_late_start_minutes,
  }));
}

// ─── Route Performance ───

export async function getRoutePerformance(tenantId: string, startDate: string, endDate: string) {
  const rows = await query<any>(
    `SELECT
       r.id AS route_id,
       r.name AS route_name,
       r.origin,
       r.destination,
       r.distance_km,
       r.estimated_duration_minutes,
       COUNT(*)::int AS total_trips,
       COUNT(*) FILTER (WHERE l.status = 'completed')::int AS completed_trips,
       COUNT(*) FILTER (WHERE l.delay_minutes > 0)::int AS delayed_trips,
       ROUND(
         CASE WHEN COUNT(*) > 0
           THEN COUNT(*) FILTER (WHERE l.delay_minutes > 0) * 100.0 / COUNT(*)
           ELSE 0 END, 1
       )::float AS delay_frequency_pct,
       COALESCE(ROUND((AVG(l.delay_minutes) FILTER (WHERE l.delay_minutes > 0))::numeric, 1), 0)::float
         AS avg_delay_minutes,
       COALESCE(MAX(l.delay_minutes), 0)::int AS max_delay_minutes,
       COALESCE(ROUND((AVG(l.late_start_minutes) FILTER (WHERE l.late_start_minutes > 0))::numeric, 1), 0)::float
         AS avg_start_deviation_minutes
     FROM (
       SELECT t.route_id, tl.status,
              ${DELAY_MINUTES_SQL} AS delay_minutes,
              ${LATE_START_MINUTES_SQL} AS late_start_minutes
         FROM trip_legs tl
         JOIN trips t ON t.id = tl.trip_id AND t.deleted_at IS NULL
        WHERE tl.tenant_id = $1
          AND t.route_id IS NOT NULL
          AND tl.leg_date >= $2 AND tl.leg_date <= $3
     ) l
     JOIN routes r ON r.id = l.route_id
     GROUP BY r.id, r.name, r.origin, r.destination, r.distance_km, r.estimated_duration_minutes
     ORDER BY delay_frequency_pct DESC, total_trips DESC`,
    [tenantId, startDate, endDate]
  );

  return rows.map((r: any) => ({
    routeId: r.route_id,
    routeName: r.route_name,
    origin: r.origin,
    destination: r.destination,
    distanceKm: r.distance_km ? parseFloat(r.distance_km) : null,
    estimatedDurationMinutes: r.estimated_duration_minutes,
    totalTrips: r.total_trips,
    completedTrips: r.completed_trips,
    delayedTrips: r.delayed_trips,
    delayFrequencyPct: r.delay_frequency_pct,
    avgDelayMinutes: r.avg_delay_minutes,
    maxDelayMinutes: r.max_delay_minutes,
    avgStartDeviationMinutes: r.avg_start_deviation_minutes,
  }));
}

// ─── Bus Utilization ───

export async function getBusUtilization(tenantId: string, startDate: string, endDate: string) {
  const rows = await query<any>(
    `SELECT
       b.id AS bus_id,
       b.plate_number,
       b.make,
       b.model,
       b.year,
       COUNT(DISTINCT l.leg_id)::int AS total_trips,
       COUNT(DISTINCT l.leg_id) FILTER (WHERE l.status = 'completed')::int AS completed_trips,
       COUNT(DISTINCT l.leg_id) FILTER (WHERE l.delay_minutes > 0)::int AS delayed_trips,
       COUNT(DISTINCT l.leg_id) FILTER (WHERE l.status = 'cancelled')::int AS cancelled_trips,
       COALESCE(ROUND((AVG(l.delay_minutes) FILTER (WHERE l.delay_minutes > 0))::numeric, 1), 0)::float
         AS avg_delay_minutes,
       COALESCE(SUM(l.delay_minutes), 0)::int AS total_delay_minutes
     FROM (
       SELECT a.bus_id, tl.id AS leg_id, tl.status,
              ${DELAY_MINUTES_SQL} AS delay_minutes
         FROM trip_leg_assignments a
         JOIN trip_legs tl ON tl.id = a.trip_leg_id
         JOIN trips t ON t.id = tl.trip_id AND t.deleted_at IS NULL
        WHERE a.tenant_id = $1 AND tl.tenant_id = $1
          AND tl.leg_date >= $2 AND tl.leg_date <= $3
     ) l
     JOIN buses b ON b.id = l.bus_id
     GROUP BY b.id, b.plate_number, b.make, b.model, b.year
     ORDER BY total_trips DESC, b.plate_number`,
    [tenantId, startDate, endDate]
  );

  return rows.map((r: any) => ({
    busId: r.bus_id,
    plateNumber: r.plate_number,
    make: r.make,
    model: r.model,
    year: r.year,
    totalTrips: r.total_trips,
    completedTrips: r.completed_trips,
    delayedTrips: r.delayed_trips,
    cancelledTrips: r.cancelled_trips,
    avgDelayMinutes: r.avg_delay_minutes,
    totalDelayMinutes: r.total_delay_minutes,
  }));
}

// ─── Unbilled Trips ───

export async function getUnbilledTrips(tenantId: string) {
  const rows = await query<any>(
    `SELECT t.id, t.trip_number, t.trip_title, t.scheduled_date, t.status AS trip_status,
            t.program_status, t.no_of_pax, t.selling_price,
            r.name AS route_name, a.name AS agent_name, a.company_name AS agent_company,
            COUNT(tl.id)::int AS total_legs,
            COUNT(*) FILTER (WHERE tl.status = 'completed')::int AS completed_legs
       FROM trips t
       LEFT JOIN routes r ON r.id = t.route_id
       LEFT JOIN customers a ON a.id = t.agent_id AND a.deleted_at IS NULL
       LEFT JOIN trip_legs tl ON tl.trip_id = t.id AND tl.deleted_at IS NULL
       LEFT JOIN invoice_line_items ili ON ili.trip_id = t.id
       LEFT JOIN invoices i ON i.id = ili.invoice_id AND i.status = 'issued' AND i.deleted_at IS NULL
      WHERE t.tenant_id = $1 AND t.deleted_at IS NULL
        AND t.program_status IN ('confirmed', 'completed')
        AND i.id IS NULL
      GROUP BY t.id, t.trip_number, t.trip_title, t.scheduled_date, t.status, t.program_status,
               t.no_of_pax, t.selling_price, r.name, a.name, a.company_name
      ORDER BY t.scheduled_date ASC`,
    [tenantId],
  );

  return rows.map((r: any) => ({
    id: r.id,
    tripNumber: r.trip_number,
    tripTitle: r.trip_title,
    scheduledDate: r.scheduled_date,
    tripStatus: r.trip_status,
    programStatus: r.program_status,
    noOfPax: r.no_of_pax,
    sellingPrice: Number(r.selling_price || 0),
    routeName: r.route_name,
    agentName: r.agent_name,
    agentCompany: r.agent_company,
    totalLegs: r.total_legs,
    completedLegs: r.completed_legs,
  }));
}

// ─── CSV Export ───

export async function exportTripReportCSV(tenantId: string, startDate: string, endDate: string): Promise<string> {
  const trips = await query<any>(
    `SELECT t.id, t.scheduled_date, t.scheduled_start_time, t.scheduled_end_time,
            t.status, t.delay_minutes, t.delay_reason, t.trip_type,
            r.name AS route_name, r.origin, r.destination,
            b.plate_number,
            u.name AS driver_name
     FROM trips t
     LEFT JOIN routes r ON r.id = t.route_id
     LEFT JOIN buses b ON b.id = t.bus_id
     LEFT JOIN users u ON u.id = t.driver_id
     WHERE t.tenant_id = $1 AND t.deleted_at IS NULL
       AND t.scheduled_date >= $2 AND t.scheduled_date <= $3
     ORDER BY t.scheduled_date, t.scheduled_start_time`,
    [tenantId, startDate, endDate]
  );

  const header = 'Trip ID,Date,Start Time,End Time,Route,Origin,Destination,Bus,Driver,Type,Status,Delay Minutes,Delay Reason';
  const rows = trips.map((t: any) =>
    `"${t.id}","${t.scheduled_date}","${t.scheduled_start_time?.slice(0, 5) || ''}","${t.scheduled_end_time?.slice(0, 5) || ''}","${t.route_name || ''}","${t.origin || ''}","${t.destination || ''}","${t.plate_number || ''}","${t.driver_name || ''}","${t.trip_type}","${t.status}",${t.delay_minutes ?? ''},"${t.delay_reason || ''}"`
  );

  return [header, ...rows].join('\n');
}

export async function exportDriverPerformanceCSV(tenantId: string, startDate: string, endDate: string): Promise<string> {
  const data = await getDriverPerformance(tenantId, startDate, endDate);
  const header = 'Driver ID,Driver Name,Total Legs,Completed,Delayed,Cancelled,On-Time %,Total Delay Min,Avg Delay Min,Avg Late Start Min';
  const rows = data.map((d: any) =>
    `"${d.driverId}","${d.driverName}",${d.totalTrips},${d.completedTrips},${d.delayedTrips},${d.cancelledTrips},${d.onTimePct},${d.totalDelayMinutes},${d.avgDelayMinutes},${d.avgLateStartMinutes}`
  );
  return [header, ...rows].join('\n');
}

export async function exportRoutePerformanceCSV(tenantId: string, startDate: string, endDate: string): Promise<string> {
  const data = await getRoutePerformance(tenantId, startDate, endDate);
  const header = 'Route ID,Route Name,Origin,Destination,Distance Km,Est Duration,Legs,Completed,Delayed,Delay %,Avg Delay,Max Delay';
  const rows = data.map((r: any) =>
    `"${r.routeId}","${r.routeName}","${r.origin}","${r.destination}",${r.distanceKm ?? ''},${r.estimatedDurationMinutes ?? ''},${r.totalTrips},${r.completedTrips},${r.delayedTrips},${r.delayFrequencyPct},${r.avgDelayMinutes},${r.maxDelayMinutes}`
  );
  return [header, ...rows].join('\n');
}
