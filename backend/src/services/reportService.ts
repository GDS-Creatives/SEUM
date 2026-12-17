import { query, queryOne } from '../db';
import { listTripProfitability } from './tripProfitabilityService';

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

// ─── Delays by reason ───

export async function getDelayReasons(tenantId: string, startDate: string, endDate: string) {
  const rows = await query<any>(
    `SELECT COALESCE(NULLIF(TRIM(tl.delay_reason), ''), 'Unspecified') AS reason,
            COUNT(*)::int AS delayed_legs,
            COALESCE(SUM(${DELAY_MINUTES_SQL}), 0)::int AS total_delay_minutes,
            COALESCE(ROUND((AVG(${DELAY_MINUTES_SQL}))::numeric, 1), 0)::float AS avg_delay_minutes
       FROM trip_legs tl
       JOIN trips t ON t.id = tl.trip_id AND t.deleted_at IS NULL
      WHERE tl.tenant_id = $1 AND tl.delay_reason IS NOT NULL
        AND tl.leg_date >= $2 AND tl.leg_date <= $3
      GROUP BY COALESCE(NULLIF(TRIM(tl.delay_reason), ''), 'Unspecified')
      ORDER BY delayed_legs DESC, total_delay_minutes DESC`,
    [tenantId, startDate, endDate]
  );
  return rows.map((r: any) => ({
    reason: r.reason,
    delayedLegs: r.delayed_legs,
    totalDelayMinutes: r.total_delay_minutes,
    avgDelayMinutes: r.avg_delay_minutes,
  }));
}

// ─── Empty kilometres (estimated deadhead between consecutive bus legs) ───
//
// When a bus finishes at A and its next leg starts at B, the A → B movement is
// empty. Route distance is the only distance source in the current data model,
// so the figure is an estimate and legs without a matching route are reported
// separately instead of being silently treated as zero.
export async function getEmptyKilometres(tenantId: string, startDate: string, endDate: string) {
  const rows = await query<any>(
    `WITH assigned_legs AS (
       SELECT a.bus_id, tl.id AS leg_id, tl.origin, tl.destination,
              tl.leg_date, tl.departure_time,
              LAG(tl.destination) OVER (
                PARTITION BY a.bus_id
                ORDER BY tl.leg_date, tl.departure_time NULLS LAST, tl.id
              ) AS previous_destination
         FROM trip_leg_assignments a
         JOIN trip_legs tl ON tl.id = a.trip_leg_id
         JOIN trips t ON t.id = tl.trip_id AND t.deleted_at IS NULL
        WHERE a.tenant_id = $1 AND tl.tenant_id = $1
          AND a.bus_id IS NOT NULL
          AND tl.status <> 'cancelled'
          AND tl.leg_date >= $2 AND tl.leg_date <= $3
     ), deadhead AS (
       SELECT al.bus_id, al.leg_id,
              (SELECT MIN(er.distance_km)
                 FROM routes er
                WHERE er.tenant_id = $1 AND er.deleted_at IS NULL
                  AND er.distance_km IS NOT NULL
                  AND LOWER(er.origin) = LOWER(al.previous_destination)
                  AND LOWER(er.destination) = LOWER(al.origin)
              ) AS empty_km
         FROM assigned_legs al
        WHERE al.previous_destination IS NOT NULL
          AND LOWER(al.previous_destination) <> LOWER(al.origin)
     )
     SELECT b.id AS bus_id, b.plate_number,
            COUNT(d.leg_id)::int AS empty_legs,
            COALESCE(SUM(d.empty_km), 0)::float AS empty_km,
            COUNT(d.leg_id) FILTER (WHERE d.empty_km IS NULL)::int AS unestimated_legs
       FROM deadhead d
       JOIN buses b ON b.id = d.bus_id
      GROUP BY b.id, b.plate_number
      ORDER BY empty_km DESC, b.plate_number`,
    [tenantId, startDate, endDate]
  );

  const mapped = rows.map((r: any) => ({
    busId: r.bus_id,
    plateNumber: r.plate_number,
    emptyLegs: Number(r.empty_legs || 0),
    emptyKm: Math.round(Number(r.empty_km || 0) * 100) / 100,
    unestimatedLegs: Number(r.unestimated_legs || 0),
  }));
  return {
    estimated: true,
    rows: mapped,
    totalEmptyLegs: mapped.reduce((sum, r) => sum + r.emptyLegs, 0),
    totalEmptyKm: Math.round(mapped.reduce((sum, r) => sum + r.emptyKm, 0) * 100) / 100,
    unestimatedLegs: mapped.reduce((sum, r) => sum + r.unestimatedLegs, 0),
  };
}

// ─── Profit per trip and per agent ───

export async function getProfitReport(tenantId: string, startDate: string, endDate: string) {
  const result = await listTripProfitability(tenantId, {
    startDate, endDate, page: 1, pageSize: 10000,
  });

  const trips = result.data.map((r: any) => ({
    tripId: r.id,
    tripNumber: r.tripNumber,
    tripTitle: r.tripTitle,
    scheduledDate: r.scheduledDate,
    routeName: r.routeName,
    agentName: r.agentName || 'Direct / unassigned',
    revenue: Math.round(Number(r.postedRevenue || 0) * 100) / 100,
    expenses: Math.round(Number(r.postedExpenses || 0) * 100) / 100,
    profit: Math.round(Number(r.profit || 0) * 100) / 100,
    marginPercent: Number(r.marginPercent || 0),
  }));

  const agentMap = new Map<string, { agentName: string; tripCount: number; revenue: number; expenses: number; profit: number }>();
  for (const trip of trips) {
    const agent = agentMap.get(trip.agentName) || {
      agentName: trip.agentName, tripCount: 0, revenue: 0, expenses: 0, profit: 0,
    };
    agent.tripCount += 1;
    agent.revenue += trip.revenue;
    agent.expenses += trip.expenses;
    agent.profit += trip.profit;
    agentMap.set(trip.agentName, agent);
  }
  const round = (n: number) => Math.round(n * 100) / 100;
  const agents = Array.from(agentMap.values())
    .map((a) => ({
      ...a,
      revenue: round(a.revenue), expenses: round(a.expenses), profit: round(a.profit),
      marginPercent: a.revenue > 0 ? round((a.profit / a.revenue) * 100) : 0,
    }))
    .sort((a, b) => b.profit - a.profit);

  const totals = trips.reduce(
    (acc, t) => ({ revenue: acc.revenue + t.revenue, expenses: acc.expenses + t.expenses, profit: acc.profit + t.profit }),
    { revenue: 0, expenses: 0, profit: 0 }
  );

  return {
    trips,
    agents,
    totals: {
      tripCount: trips.length,
      revenue: round(totals.revenue),
      expenses: round(totals.expenses),
      profit: round(totals.profit),
      marginPercent: totals.revenue > 0 ? round((totals.profit / totals.revenue) * 100) : 0,
    },
  };
}

// ─── Full operations report (screen + Excel/PDF export) ───

export async function getOperationsReport(tenantId: string, startDate: string, endDate: string) {
  const [summary, drivers, routes, buses, delaysByReason, emptyKm, profit] = await Promise.all([
    getTripSummary(tenantId, startDate, endDate),
    getDriverPerformance(tenantId, startDate, endDate),
    getRoutePerformance(tenantId, startDate, endDate),
    getBusUtilization(tenantId, startDate, endDate),
    getDelayReasons(tenantId, startDate, endDate),
    getEmptyKilometres(tenantId, startDate, endDate),
    getProfitReport(tenantId, startDate, endDate),
  ]);
  return { summary, drivers, routes, buses, delaysByReason, emptyKm, profit };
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

// ─── Full Excel / PDF export ───

type OperationsReportData = Awaited<ReturnType<typeof getOperationsReport>>;
type ReportSheet = { name: string; headers: string[]; rows: any[][] };

function operationsReportSheets(data: OperationsReportData): ReportSheet[] {
  const s = data.summary;
  return [
    {
      name: 'Summary',
      headers: ['Metric', 'Value'],
      rows: [
        ['Total legs', s.total_legs ?? s.total_trips ?? 0],
        ['Completed', s.completed ?? 0],
        ['Delayed', s.delayed ?? 0],
        ['Cancelled', s.cancelled ?? 0],
        ['Completion rate %', s.completion_rate ?? 0],
        ['On-time pickup rate %', s.on_time_rate ?? 0],
        ['Estimated empty km', data.emptyKm.totalEmptyKm],
        ['Empty legs without route distance', data.emptyKm.unestimatedLegs],
        ['Revenue (SAR)', data.profit.totals.revenue],
        ['Expenses (SAR)', data.profit.totals.expenses],
        ['Profit (SAR)', data.profit.totals.profit],
        ['Profit margin %', data.profit.totals.marginPercent],
      ],
    },
    {
      name: 'Drivers',
      headers: ['Driver', 'Legs', 'Completed', 'Delayed', 'Cancelled', 'On-Time %', 'Total Delay Min', 'Avg Delay Min', 'Avg Late Start Min'],
      rows: data.drivers.map((d: any) => [d.driverName, d.totalTrips, d.completedTrips, d.delayedTrips, d.cancelledTrips, d.onTimePct, d.totalDelayMinutes, d.avgDelayMinutes, d.avgLateStartMinutes]),
    },
    {
      name: 'Routes',
      headers: ['Route', 'Origin', 'Destination', 'Distance Km', 'Legs', 'Completed', 'Delayed', 'Delay %', 'Avg Delay', 'Max Delay'],
      rows: data.routes.map((r: any) => [r.routeName, r.origin, r.destination, r.distanceKm ?? '', r.totalTrips, r.completedTrips, r.delayedTrips, r.delayFrequencyPct, r.avgDelayMinutes, r.maxDelayMinutes]),
    },
    {
      name: 'Buses',
      headers: ['Plate', 'Make', 'Model', 'Year', 'Legs', 'Completed', 'Delayed', 'Cancelled', 'Avg Delay', 'Total Delay'],
      rows: data.buses.map((b: any) => [b.plateNumber, b.make, b.model, b.year ?? '', b.totalTrips, b.completedTrips, b.delayedTrips, b.cancelledTrips, b.avgDelayMinutes, b.totalDelayMinutes]),
    },
    {
      name: 'Empty KM',
      headers: ['Plate', 'Empty Legs', 'Estimated Empty Km', 'Legs Without Route Distance'],
      rows: data.emptyKm.rows.map((b) => [b.plateNumber, b.emptyLegs, b.emptyKm, b.unestimatedLegs]),
    },
    {
      name: 'Delay Reasons',
      headers: ['Reason', 'Delayed Legs', 'Total Delay Min', 'Avg Delay Min'],
      rows: data.delaysByReason.map((d) => [d.reason, d.delayedLegs, d.totalDelayMinutes, d.avgDelayMinutes]),
    },
    {
      name: 'Profit by Agent',
      headers: ['Agent', 'Trips', 'Revenue (SAR)', 'Expenses (SAR)', 'Profit (SAR)', 'Margin %'],
      rows: data.profit.agents.map((a) => [a.agentName, a.tripCount, a.revenue, a.expenses, a.profit, a.marginPercent]),
    },
    {
      name: 'Profit by Trip',
      headers: ['Trip', 'Title', 'Date', 'Agent', 'Route', 'Revenue (SAR)', 'Expenses (SAR)', 'Profit (SAR)', 'Margin %'],
      rows: data.profit.trips.map((t) => [t.tripNumber || t.tripId, t.tripTitle || '', String(t.scheduledDate || '').slice(0, 10), t.agentName, t.routeName || '', t.revenue, t.expenses, t.profit, t.marginPercent]),
    },
  ];
}

export async function exportOperationsReportXLSX(data: OperationsReportData): Promise<Buffer> {
  const XLSX = require('xlsx');
  const workbook = XLSX.utils.book_new();
  for (const sheet of operationsReportSheets(data)) {
    const ws = XLSX.utils.aoa_to_sheet([sheet.headers, ...sheet.rows]);
    XLSX.utils.book_append_sheet(workbook, ws, sheet.name);
  }
  return XLSX.write(workbook, { type: 'buffer', bookType: 'xlsx', compression: true }) as Buffer;
}

export async function exportOperationsReportPDF(
  data: OperationsReportData,
  startDate: string,
  endDate: string
): Promise<Buffer> {
  const PDFDocument = require('pdfkit');
  const doc = new PDFDocument({ margin: 40, size: 'A4', layout: 'landscape' });
  const buffers: Buffer[] = [];
  doc.on('data', (chunk: Buffer) => buffers.push(chunk));

  doc.fontSize(18).font('Helvetica-Bold').text('SEUM Operations Report', { align: 'center' });
  doc.fontSize(10).font('Helvetica').text(`${startDate} to ${endDate}`, { align: 'center' });
  doc.moveDown(1);

  for (const sheet of operationsReportSheets(data)) {
    if (doc.y > 700) doc.addPage();
    doc.moveDown(0.5);
    doc.fontSize(12).font('Helvetica-Bold').text(sheet.name);
    doc.moveDown(0.25);
    doc.fontSize(7).font('Helvetica-Bold').text(sheet.headers.join(' | '), { width: 760 });
    doc.moveDown(0.15);
    doc.font('Helvetica');
    if (sheet.rows.length === 0) {
      doc.text('No data', { width: 760 });
    } else {
      for (const row of sheet.rows) {
        if (doc.y > 750) {
          doc.addPage();
          doc.fontSize(7);
        }
        doc.text(row.map((v) => String(v ?? '')).join(' | '), { width: 760 });
      }
    }
  }

  doc.end();
  return new Promise((resolve) => {
    doc.on('end', () => resolve(Buffer.concat(buffers)));
  });
}
