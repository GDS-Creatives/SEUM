import { query, queryOne } from '../db';

jest.mock('../db', () => ({ query: jest.fn(), queryOne: jest.fn() }));

const mockListProfitability = jest.fn();
jest.mock('../services/tripProfitabilityService', () => ({
  listTripProfitability: (...args: any[]) => mockListProfitability(...args),
}));

const mockQ = query as jest.Mock;
const mockQ1 = queryOne as jest.Mock;
const TID = 't1';

beforeEach(() => {
  jest.resetAllMocks();
});

/** The SQL of the first query made through a mock. */
function sqlOf(mock: jest.Mock): string {
  return String(mock.mock.calls[0]?.[0] ?? '');
}

describe('getTripSummary', () => {
  it('returns leg-based summary stats and a total_legs alias', async () => {
    mockQ1.mockResolvedValue({
      total_trips: 10,
      scheduled: 2,
      en_route: 1,
      completed: 6,
      delayed: 1,
      cancelled: 1,
      completion_rate: 66.7,
      delay_rate: 10,
      on_time_rate: 83.3,
    });
    const { getTripSummary } = require('../services/reportService');
    const r = await getTripSummary(TID, '2025-01-01', '2025-01-31');
    expect(r.total_trips).toBe(10);
    expect(r.total_legs).toBe(10);
    expect(r.on_time_rate).toBe(83.3);
  });

  it('returns zeroed stats for an empty range', async () => {
    mockQ1.mockResolvedValue(null);
    const { getTripSummary } = require('../services/reportService');
    const r = await getTripSummary(TID, '1999-01-01', '1999-01-02');
    expect(r).toEqual({
      total_trips: 0,
      scheduled: 0,
      en_route: 0,
      completed: 0,
      delayed: 0,
      cancelled: 0,
      completion_rate: 0,
      delay_rate: 0,
      on_time_rate: 0,
      total_legs: 0,
    });
  });

  it('counts legs, not trips, and filters on leg_date', async () => {
    mockQ1.mockResolvedValue(null);
    const { getTripSummary } = require('../services/reportService');
    await getTripSummary(TID, '2025-01-01', '2025-01-31');
    const sql = sqlOf(mockQ1);
    expect(sql).toContain('FROM trip_legs');
    expect(sql).toContain('tl.leg_date');
    expect(sql).not.toContain('scheduled_date');
    expect(sql).toContain("tl.status <> 'cancelled'");
  });
});

describe('getDriverPerformance', () => {
  it('maps leg-based driver rows', async () => {
    mockQ.mockResolvedValue([
      {
        driver_id: 'd1',
        driver_name: 'John',
        total_trips: 15,
        completed_trips: 14,
        delayed_trips: 2,
        cancelled_trips: 1,
        on_time_pct: 85.7,
        total_delay_minutes: 40,
        avg_delay_minutes: 20,
        avg_late_start_minutes: 4.5,
      },
    ]);
    const { getDriverPerformance } = require('../services/reportService');
    const r = await getDriverPerformance(TID, '2025-01-01', '2025-01-31');
    expect(r).toHaveLength(1);
    expect(r[0]).toMatchObject({
      driverId: 'd1',
      driverName: 'John',
      totalTrips: 15,
      completedTrips: 14,
      onTimePct: 85.7,
      totalDelayMinutes: 40,
      avgLateStartMinutes: 4.5,
    });
  });

  it('aggregates assignments per leg and never reads trips.delay_minutes', async () => {
    mockQ.mockResolvedValue([]);
    const { getDriverPerformance } = require('../services/reportService');
    await getDriverPerformance(TID, '2025-01-01', '2025-01-31');
    const sql = sqlOf(mockQ);
    expect(sql).toContain('FROM trip_leg_assignments a');
    expect(sql).toContain('tl.leg_date');
    expect(sql).toContain('tl.delay_reason');
    expect(sql).not.toContain('t.delay_minutes');
    expect(sql).not.toContain('scheduled_date');
  });
});

describe('getRoutePerformance', () => {
  it('maps leg-based route rows and parses distance', async () => {
    mockQ.mockResolvedValue([
      {
        route_id: 'r1',
        route_name: 'R1',
        origin: 'Jeddah',
        destination: 'Makkah',
        distance_km: '78',
        estimated_duration_minutes: 95,
        total_trips: 20,
        completed_trips: 18,
        delayed_trips: 2,
        delay_frequency_pct: 10,
        avg_delay_minutes: 5,
        max_delay_minutes: 15,
        avg_start_deviation_minutes: 3,
      },
    ]);
    const { getRoutePerformance } = require('../services/reportService');
    const r = await getRoutePerformance(TID, '2025-01-01', '2025-01-31');
    expect(r[0]).toMatchObject({ routeId: 'r1', distanceKm: 78, totalTrips: 20, maxDelayMinutes: 15 });
  });

  it('counts legs through trips.route_id', async () => {
    mockQ.mockResolvedValue([]);
    const { getRoutePerformance } = require('../services/reportService');
    await getRoutePerformance(TID, '2025-01-01', '2025-01-31');
    const sql = sqlOf(mockQ);
    expect(sql).toContain('FROM trip_legs tl');
    expect(sql).toContain('t.route_id');
    expect(sql).toContain('tl.leg_date');
    expect(sql).not.toContain('scheduled_date');
  });
});

describe('getBusUtilization', () => {
  it('maps leg-based bus rows', async () => {
    mockQ.mockResolvedValue([
      {
        bus_id: 'b1',
        plate_number: 'BUS1',
        make: 'Toyota',
        model: 'Coaster',
        year: 2022,
        total_trips: 25,
        completed_trips: 20,
        delayed_trips: 2,
        cancelled_trips: 1,
        avg_delay_minutes: 6,
        total_delay_minutes: 12,
      },
    ]);
    const { getBusUtilization } = require('../services/reportService');
    const r = await getBusUtilization(TID, '2025-01-01', '2025-01-31');
    expect(r[0]).toMatchObject({ busId: 'b1', totalTrips: 25, completedTrips: 20, totalDelayMinutes: 12 });
  });

  it('counts distinct legs per assigned bus', async () => {
    mockQ.mockResolvedValue([]);
    const { getBusUtilization } = require('../services/reportService');
    await getBusUtilization(TID, '2025-01-01', '2025-01-31');
    const sql = sqlOf(mockQ);
    expect(sql).toContain('COUNT(DISTINCT l.leg_id)');
    expect(sql).toContain('FROM trip_leg_assignments a');
    expect(sql).toContain('tl.leg_date');
    expect(sql).not.toContain('t.bus_id');
    expect(sql).not.toContain('scheduled_date');
  });
});

describe('getDelayReasons', () => {
  it('groups delayed legs by their recorded reason', async () => {
    mockQ.mockResolvedValue([
      { reason: 'Traffic', delayed_legs: 4, total_delay_minutes: 50, avg_delay_minutes: 12.5 },
      { reason: 'Late group', delayed_legs: 2, total_delay_minutes: 20, avg_delay_minutes: 10 },
    ]);
    const { getDelayReasons } = require('../services/reportService');
    const rows = await getDelayReasons(TID, '2026-12-01', '2026-12-16');
    expect(rows).toEqual([
      { reason: 'Traffic', delayedLegs: 4, totalDelayMinutes: 50, avgDelayMinutes: 12.5 },
      { reason: 'Late group', delayedLegs: 2, totalDelayMinutes: 20, avgDelayMinutes: 10 },
    ]);
    expect(sqlOf(mockQ)).toContain('tl.delay_reason IS NOT NULL');
  });
});

describe('getEmptyKilometres', () => {
  it('estimates deadhead km between consecutive legs of the same bus', async () => {
    mockQ.mockResolvedValue([
      { bus_id: 'b1', plate_number: 'ABC 123', empty_legs: 3, empty_km: 156.5, unestimated_legs: 1 },
      { bus_id: 'b2', plate_number: 'XYZ 567', empty_legs: 1, empty_km: 80, unestimated_legs: 0 },
    ]);
    const { getEmptyKilometres } = require('../services/reportService');
    const result = await getEmptyKilometres(TID, '2026-12-01', '2026-12-16');

    expect(result.totalEmptyKm).toBe(236.5);
    expect(result.totalEmptyLegs).toBe(4);
    expect(result.unestimatedLegs).toBe(1);
    expect(result.rows[0]).toMatchObject({ plateNumber: 'ABC 123', emptyKm: 156.5, unestimatedLegs: 1 });
    const sql = sqlOf(mockQ);
    expect(sql).toContain('LAG(tl.destination) OVER');
    expect(sql).toContain('PARTITION BY a.bus_id');
    expect(sql).toContain('er.distance_km IS NOT NULL');
    expect(sql).toContain('LOWER(al.previous_destination) <> LOWER(al.origin)');
  });

  it('returns zero totals when there is no deadhead movement', async () => {
    mockQ.mockResolvedValue([]);
    const { getEmptyKilometres } = require('../services/reportService');
    const result = await getEmptyKilometres(TID, '2026-12-01', '2026-12-16');
    expect(result).toMatchObject({ totalEmptyKm: 0, totalEmptyLegs: 0, unestimatedLegs: 0, rows: [] });
  });
});

describe('getProfitReport', () => {
  it('returns profit per trip and aggregates it per agent', async () => {
    mockListProfitability.mockResolvedValue({
      data: [
        { id: 't1', tripNumber: 'TR-1', tripTitle: 'Group A', scheduledDate: '2026-12-01', routeName: 'JED → MAK', agentName: 'Agent One', postedRevenue: 5000, postedExpenses: 2000, profit: 3000, marginPercent: 60 },
        { id: 't2', tripNumber: 'TR-2', tripTitle: 'Group B', scheduledDate: '2026-12-02', routeName: 'MAK → MED', agentName: 'Agent One', postedRevenue: 3000, postedExpenses: 1000, profit: 2000, marginPercent: 66.67 },
        { id: 't3', tripNumber: 'TR-3', tripTitle: null, scheduledDate: '2026-12-03', routeName: 'JED → MAK', agentName: null, postedRevenue: 1000, postedExpenses: 1500, profit: -500, marginPercent: -50 },
      ],
      meta: { total: 3 },
    });
    const { getProfitReport } = require('../services/reportService');
    const result = await getProfitReport(TID, '2026-12-01', '2026-12-16');

    expect(result.trips).toHaveLength(3);
    expect(result.agents).toEqual([
      { agentName: 'Agent One', tripCount: 2, revenue: 8000, expenses: 3000, profit: 5000, marginPercent: 62.5 },
      { agentName: 'Direct / unassigned', tripCount: 1, revenue: 1000, expenses: 1500, profit: -500, marginPercent: -50 },
    ]);
    expect(result.totals).toEqual({ tripCount: 3, revenue: 9000, expenses: 4500, profit: 4500, marginPercent: 50 });
    expect(mockListProfitability).toHaveBeenCalledWith(TID, {
      startDate: '2026-12-01', endDate: '2026-12-16', page: 1, pageSize: 10000,
    });
  });
});

describe('CSV export', () => {
  it('exports driver performance from the leg-based rows', async () => {
    mockQ.mockResolvedValue([
      {
        driver_id: 'd1',
        driver_name: 'John',
        total_trips: 2,
        completed_trips: 1,
        delayed_trips: 1,
        cancelled_trips: 0,
        on_time_pct: 0,
        total_delay_minutes: 10,
        avg_delay_minutes: 10,
        avg_late_start_minutes: 0,
      },
    ]);
    const { exportDriverPerformanceCSV } = require('../services/reportService');
    const csv = await exportDriverPerformanceCSV(TID, '2025-01-01', '2025-01-31');
    expect(csv.split('\n')[0]).toContain('Total Legs');
    expect(csv).toContain('"John"');
  });
});
