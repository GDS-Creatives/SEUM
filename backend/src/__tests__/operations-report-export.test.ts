/** D10 — full operations report Excel/PDF export. */

jest.mock('../db', () => ({ query: jest.fn(), queryOne: jest.fn() }));
jest.mock('../services/tripProfitabilityService', () => ({ listTripProfitability: jest.fn() }));

import { exportOperationsReportXLSX, exportOperationsReportPDF } from '../services/reportService';

const XLSX = require('xlsx');

const sample: any = {
  summary: {
    total_legs: 3, total_trips: 3, completed: 2, delayed: 1, cancelled: 0,
    completion_rate: 66.7, on_time_rate: 50,
  },
  drivers: [
    { driverName: 'Salem', totalTrips: 3, completedTrips: 2, delayedTrips: 1, cancelledTrips: 0, onTimePct: 50, totalDelayMinutes: 15, avgDelayMinutes: 15, avgLateStartMinutes: 0 },
  ],
  routes: [
    { routeName: 'Airport → Makkah', origin: 'Jeddah', destination: 'Makkah', distanceKm: 85, totalTrips: 3, completedTrips: 2, delayedTrips: 1, delayFrequencyPct: 33.3, avgDelayMinutes: 15, maxDelayMinutes: 15 },
  ],
  buses: [
    { plateNumber: 'ABC 123', make: 'Toyota', model: 'Coaster', year: 2024, totalTrips: 3, completedTrips: 2, delayedTrips: 1, cancelledTrips: 0, avgDelayMinutes: 15, totalDelayMinutes: 15 },
  ],
  delaysByReason: [
    { reason: 'Traffic', delayedLegs: 1, totalDelayMinutes: 15, avgDelayMinutes: 15 },
  ],
  emptyKm: {
    estimated: true,
    totalEmptyKm: 85,
    totalEmptyLegs: 1,
    unestimatedLegs: 0,
    rows: [{ plateNumber: 'ABC 123', emptyLegs: 1, emptyKm: 85, unestimatedLegs: 0 }],
  },
  profit: {
    totals: { tripCount: 3, revenue: 9000, expenses: 4500, profit: 4500, marginPercent: 50 },
    agents: [
      { agentName: 'Agent One', tripCount: 3, revenue: 9000, expenses: 4500, profit: 4500, marginPercent: 50 },
    ],
    trips: [
      { tripId: 't1', tripNumber: 'TR-1', tripTitle: 'Umrah group', scheduledDate: '2026-12-01', routeName: 'Airport → Makkah', agentName: 'Agent One', revenue: 5000, expenses: 2500, profit: 2500, marginPercent: 50 },
    ],
  },
};

describe('operations report full export', () => {
  it('creates a readable Excel workbook with every report section', async () => {
    const buffer = await exportOperationsReportXLSX(sample);
    expect(buffer.length).toBeGreaterThan(1000);

    const workbook = XLSX.read(buffer, { type: 'buffer' });
    expect(workbook.SheetNames).toEqual([
      'Summary', 'Drivers', 'Routes', 'Buses', 'Empty KM', 'Delay Reasons', 'Profit by Agent', 'Profit by Trip',
    ]);

    const summary = XLSX.utils.sheet_to_json(workbook.Sheets.Summary, { header: 1 });
    expect(summary).toContainEqual(['Estimated empty km', 85]);
    expect(summary).toContainEqual(['Profit (SAR)', 4500]);

    const agents = XLSX.utils.sheet_to_json(workbook.Sheets['Profit by Agent'], { header: 1 });
    expect(agents[1]).toEqual(['Agent One', 3, 9000, 4500, 4500, 50]);
  });

  it('creates a non-empty PDF document', async () => {
    const buffer = await exportOperationsReportPDF(sample, '2026-12-01', '2026-12-16');
    expect(buffer.subarray(0, 4).toString()).toBe('%PDF');
    expect(buffer.length).toBeGreaterThan(1000);
  });
});
