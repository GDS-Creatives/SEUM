const mockQuery = jest.fn();
const mockQueryOne = jest.fn();

jest.mock('../db', () => ({
  query: (...args: any[]) => mockQuery(...args),
  queryOne: (...args: any[]) => mockQueryOne(...args),
}));

jest.mock('../services/companySettingsService', () => ({
  getTripSettings: jest.fn(),
}));

import { getTripSettings } from '../services/companySettingsService';
import {
  listTripProfitability,
  getProfitAnalytics,
  getTripFinancials,
  createProfitJournalEntry,
} from '../services/tripProfitabilityService';

const TID = 'tenant-1';

function makeTripRow(overrides: Record<string, any> = {}) {
  return {
    id: 'trip-1', tenant_id: TID, route_id: 'r1', bus_id: 'b1',
    scheduled_date: '2026-07-20', status: 'completed', estimated_revenue: '500.00',
    route_name: 'Makkah-Madinah', plate_number: 'ABC 123', driver_name: 'Ahmed',
    fuel_cost: '100.00', maintenance_cost: '50.00', toll_cost: '25.00',
    total_expenses: '175.00', passenger_count: 15,
    ...overrides,
  };
}

beforeEach(() => {
  jest.resetAllMocks();
  jest.mocked(getTripSettings).mockResolvedValue({ vatRate: 15, priceIncludesVat: false } as any);
});

describe('listTripProfitability', () => {
  it('returns paginated trip profit data', async () => {
    mockQueryOne.mockResolvedValueOnce({ count: 1 });
    mockQuery.mockResolvedValueOnce([makeTripRow()]);

    const result = await listTripProfitability(TID, { page: 1, pageSize: 20 });
    expect(result.data).toHaveLength(1);
    expect(result.meta.total).toBe(1);
    expect(result.data[0].estimatedRevenue).toBe(500);
    expect(result.data[0].fuelCost).toBe(100);
    expect(result.data[0].totalExpenses).toBe(175);
    expect(result.data[0].profit).toBe(325);
    expect(result.data[0].marginPercent).toBe(65);
  });

  it('filters by status and date range', async () => {
    mockQueryOne.mockResolvedValueOnce({ count: 0 });
    mockQuery.mockResolvedValueOnce([]);

    const result = await listTripProfitability(TID, {
      page: 1, pageSize: 20, status: 'completed', startDate: '2026-07-01', endDate: '2026-07-31',
    });
    expect(result.data).toEqual([]);
  });

  it('returns empty array when no trips', async () => {
    mockQueryOne.mockResolvedValueOnce({ count: 0 });
    mockQuery.mockResolvedValueOnce([]);

    const result = await listTripProfitability(TID, { page: 1, pageSize: 20 });
    expect(result.data).toEqual([]);
  });

  it('handles zero revenue trips', async () => {
    mockQueryOne.mockResolvedValueOnce({ count: 1 });
    mockQuery.mockResolvedValueOnce([makeTripRow({ estimated_revenue: '0' })]);

    const result = await listTripProfitability(TID, { page: 1, pageSize: 20 });
    expect(result.data[0].estimatedRevenue).toBe(0);
    expect(result.data[0].profit).toBe(-175);
    expect(result.data[0].marginPercent).toBe(0);
  });

  it('uses selling/estimated revenue when there are no posted invoices', async () => {
    mockQueryOne.mockResolvedValueOnce({ count: 1 });
    mockQuery.mockResolvedValueOnce([
      makeTripRow({
        estimated_revenue: '4500', posted_revenue: '0', posted_expenses: '0',
        total_expenses: '0', invoice_count: 0, agent_name: 'SEUM DEMO',
      }),
    ]);

    const result = await listTripProfitability(TID, { page: 1, pageSize: 20 });
    expect(result.data[0].postedRevenue).toBe(4500);
    expect(result.data[0].profit).toBe(4500);
    expect(result.data[0].marginPercent).toBe(100);
    expect(result.data[0].agentName).toBe('SEUM DEMO');
    expect(mockQuery.mock.calls[0][0]).toContain('driver_allowances');
    expect(mockQuery.mock.calls[0][0]).toContain('c.name AS agent_name');
    expect(mockQuery.mock.calls[0][0]).toContain('partner_leg.trip_id = t.id');
  });

  it('includes partner cost per leg in posted expenses and profit (D8)', async () => {
    mockQueryOne.mockResolvedValueOnce({ count: 1 });
    mockQuery.mockResolvedValueOnce([
      makeTripRow({
        estimated_revenue: '2000', posted_revenue: '0', invoice_count: 0,
        posted_expenses: '850', total_expenses: '850', partner_cost: '850',
      }),
    ]);

    const result = await listTripProfitability(TID, { page: 1, pageSize: 20 });
    expect(result.data[0].partnerCost).toBe(850);
    expect(result.data[0].postedExpenses).toBe(850);
    expect(result.data[0].profit).toBe(1150);
  });

  it('prefers posted invoice revenue when an invoice exists', async () => {
    mockQueryOne.mockResolvedValueOnce({ count: 1 });
    mockQuery.mockResolvedValueOnce([
      makeTripRow({ estimated_revenue: '4500', posted_revenue: '4000', invoice_count: 1 }),
    ]);

    const result = await listTripProfitability(TID, { page: 1, pageSize: 20 });
    expect(result.data[0].postedRevenue).toBe(4000);
    expect(result.data[0].profit).toBe(3825);
  });
});

describe('getTripFinancials (B3)', () => {
  const tripRow = (over: Record<string, any> = {}) => ({
    id: 'trip-1', trip_number: 'TR-2026-0034', trip_title: 'Umrah group',
    scheduled_date: '2026-12-20', status: 'scheduled', no_of_pax: 45,
    selling_price: '4500.00', estimated_revenue: null,
    route_name: 'Jeddah → Makkah', plate_number: 'ABC 123', driver_name: 'Ahmed',
    ...over,
  });

  it('uses the selling price as expected revenue while only a draft invoice exists', async () => {
    mockQueryOne.mockResolvedValueOnce(tripRow());
    mockQuery
      .mockResolvedValueOnce([{
        id: 'inv-20', invoice_number: 'INV-2026-0020', customer_name: 'Al Noor',
        invoice_date: '2026-12-01', due_date: '2026-12-16', status: 'draft',
        subtotal: '4500.00', tax_amount: '675.00', total: '5175.00', paid_amount: '0',
        trip_revenue: '4500.00',
      }])
      .mockResolvedValueOnce([])   // expenses
      .mockResolvedValueOnce([]);  // allowances

    const result = await getTripFinancials(TID, 'trip-1');

    expect(result.summary.postedRevenue).toBe(0);
    expect(result.summary.expectedRevenue).toBe(4500);
    expect(result.summary.revenueBasis).toBe('expected');
    // Same number the profitability list shows for this trip.
    expect(result.summary.profit).toBe(4500);
    expect(result.summary.balanceDue).toBe(5175);
    // B15: the draft invoice's VAT is shown, not SAR 0.00.
    expect(result.summary.vatTotal).toBe(675);
    expect(result.summary.expectedRevenue + result.summary.vatTotal).toBe(result.summary.balanceDue);
  });

  it('shows the expected VAT from the selling price when no invoice exists (B15)', async () => {
    mockQueryOne.mockResolvedValueOnce(tripRow());
    mockQuery
      .mockResolvedValueOnce([])   // invoices
      .mockResolvedValueOnce([])   // expenses
      .mockResolvedValueOnce([]);  // allowances

    const result = await getTripFinancials(TID, 'trip-1');

    expect(result.summary.expectedRevenue).toBe(4500);
    expect(result.summary.expectedVat).toBe(675);
    expect(result.summary.vatTotal).toBe(675);
    expect(result.summary.vatRate).toBe(15);
    expect(result.summary.priceIncludesVat).toBe(false);
  });

  it('backs VAT out of the selling price when company prices include VAT (B19)', async () => {
    jest.mocked(getTripSettings).mockResolvedValue({ vatRate: 15, priceIncludesVat: true } as any);
    mockQueryOne.mockResolvedValueOnce(tripRow());
    mockQuery
      .mockResolvedValueOnce([{
        id: 'inv-20', invoice_number: 'INV-2026-0020', customer_name: 'Al Noor',
        invoice_date: '2026-12-01', due_date: '2026-12-16', status: 'draft',
        subtotal: '3913.04', tax_amount: '586.96', total: '4500.00', paid_amount: '0',
        trip_revenue: '3913.04',
      }])
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([]);

    const result = await getTripFinancials(TID, 'trip-1');

    expect(result.summary.expectedRevenue).toBe(3913.04);
    expect(result.summary.expectedVat).toBe(586.96);
    expect(result.summary.vatTotal).toBe(586.96);
    expect(result.summary.balanceDue).toBe(4500);
    expect(result.summary.expectedRevenue + result.summary.vatTotal).toBe(result.summary.balanceDue);
    expect(result.summary.priceIncludesVat).toBe(true);
  });

  it('switches to posted revenue and deducts expenses/allowances once issued', async () => {
    mockQueryOne.mockResolvedValueOnce(tripRow({ selling_price: '4600.00' }));
    mockQuery
      .mockResolvedValueOnce([{
        id: 'inv-20', invoice_number: 'INV-2026-0020', customer_name: 'Al Noor',
        invoice_date: '2026-12-01', due_date: '2026-12-16', status: 'issued',
        subtotal: '4000.00', tax_amount: '600.00', total: '4600.00', paid_amount: '1000.00',
        trip_revenue: '4000.00',
      }])
      .mockResolvedValueOnce([{
        id: 'exp-1', expense_category: 'fuel', amount: '500.00', description: 'Diesel',
        date: '2026-12-20', status: 'approved', billable: false,
      }])
      .mockResolvedValueOnce([{
        id: 'al-1', driver_name: 'Ahmed', leg_code: 'TR-2026-0034-S1',
        amount: '100.00', status: 'paid',
      }]);

    const result = await getTripFinancials(TID, 'trip-1');

    expect(result.summary.revenueBasis).toBe('posted');
    expect(result.summary.postedRevenue).toBe(4000);
    expect(result.summary.expectedRevenue).toBe(4600);
    expect(result.summary.vatTotal).toBe(600); // posted invoice VAT only
    expect(result.summary.profit).toBe(3400); // 4000 - 500 - 100
    expect(result.summary.marginPercent).toBe(85);
  });

  it('exposes each invoice VAT basis and preserves NULL company defaults (C4)', async () => {
    mockQueryOne.mockResolvedValueOnce(tripRow());
    const invoice = (id: string, basis: boolean | null) => ({
      id, invoice_number: `INV-${id}`, customer_name: 'Al Noor',
      invoice_date: '2026-12-01', due_date: '2026-12-16', status: 'draft',
      subtotal: '4000.00', tax_amount: '600.00', total: '4600.00', paid_amount: '0',
      trip_revenue: '4000.00', price_includes_vat: basis,
    });
    mockQuery
      .mockResolvedValueOnce([invoice('inclusive', true), invoice('exclusive', false), invoice('default', null)])
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([]);

    const result = await getTripFinancials(TID, 'trip-1');

    expect(result.invoices.map((inv) => inv.priceIncludesVat)).toEqual([true, false, null]);
    expect(mockQuery.mock.calls[0][0]).toContain('i.price_includes_vat');
  });

  it('deducts partner (rented) vehicle cost per leg from trip profit (D8)', async () => {
    mockQueryOne.mockResolvedValueOnce(tripRow({ selling_price: '4500.00' }));
    mockQuery
      .mockResolvedValueOnce([{
        id: 'inv-20', invoice_number: 'INV-2026-0020', customer_name: 'Al Noor',
        invoice_date: '2026-12-01', due_date: '2026-12-16', status: 'issued',
        subtotal: '4000.00', tax_amount: '600.00', total: '4600.00', paid_amount: '0',
        trip_revenue: '4000.00',
      }])
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([{
        id: 'pa-1', leg_code: 'TR-2026-0034-S1', partner_company_name: 'Al Safar Rentals',
        plate_number: 'PARTNER-1', partner_driver_name: 'Partner Driver',
        partner_cost: '850.00', partner_currency: 'SAR', notes: null,
      }]);

    const result = await getTripFinancials(TID, 'trip-1');

    expect(result.summary.partnerCosts).toBe(850);
    expect(result.summary.profit).toBe(3150); // 4000 - 0 - 0 - 850
    expect(result.partnerAssignments).toEqual([expect.objectContaining({
      legCode: 'TR-2026-0034-S1',
      partnerCompanyName: 'Al Safar Rentals',
      plateNumber: 'PARTNER-1',
      cost: 850,
      currency: 'SAR',
    })]);
    expect(mockQuery.mock.calls[3][0]).toContain('partner_vehicle_id IS NOT NULL');
  });
});

describe('getProfitAnalytics', () => {
  it('returns KPIs and breakdown by route', async () => {
    mockQueryOne.mockResolvedValueOnce({ trip_count: 10, avg_revenue: '500.00', avg_profit: '300.00' });
    mockQuery.mockResolvedValueOnce([
      { label: 'Route A', trip_count: 5, total_revenue: '2500.00', total_profit: '1500.00' },
      { label: 'Route B', trip_count: 5, total_revenue: '2500.00', total_profit: '1500.00' },
    ]);

    const result = await getProfitAnalytics(TID, { groupBy: 'route' });
    expect(result.kpis.tripCount).toBe(10);
    expect(result.kpis.avgRevenue).toBe(500);
    expect(result.kpis.avgProfit).toBe(300);
    expect(result.kpis.avgMargin).toBe(60);
    expect(result.breakdown).toHaveLength(2);
  });

  it('returns breakdown by bus', async () => {
    mockQueryOne.mockResolvedValueOnce({ trip_count: 3, avg_revenue: '400.00', avg_profit: '200.00' });
    mockQuery.mockResolvedValueOnce([
      { label: 'BUS-001', trip_count: 3, total_revenue: '1200.00', total_profit: '600.00' },
    ]);

    const result = await getProfitAnalytics(TID, { groupBy: 'bus' });
    expect(result.kpis.tripCount).toBe(3);
    expect(result.breakdown[0].label).toBe('BUS-001');
    expect(result.breakdown[0].marginPercent).toBe(50);
  });

  it('returns empty breakdown when no data', async () => {
    mockQueryOne.mockResolvedValueOnce({ trip_count: 0, avg_revenue: '0', avg_profit: '0' });
    mockQuery.mockResolvedValueOnce([]);

    const result = await getProfitAnalytics(TID, {});
    expect(result.kpis.tripCount).toBe(0);
    expect(result.breakdown).toEqual([]);
  });
});

describe('createProfitJournalEntry', () => {
  it('creates journal entries for a trip with revenue', async () => {
    mockQueryOne
      .mockResolvedValueOnce({ id: 'trip-1', estimated_revenue: '500.00', scheduled_date: '2026-07-20', route_name: 'Makkah-Madinah', plate_number: 'ABC 123' })
      .mockResolvedValueOnce({ id: 'rev-acc' })
      .mockResolvedValueOnce({ id: 'ar-acc' })
      .mockResolvedValueOnce({ id: 'je-1' });
    mockQuery.mockResolvedValueOnce(undefined);
    mockQuery.mockResolvedValueOnce(undefined);

    const result = await createProfitJournalEntry(TID, 'trip-1');
    expect(result).toBe('je-1');
  });

  it('returns null when revenue is zero', async () => {
    mockQueryOne.mockResolvedValueOnce({ id: 'trip-1', estimated_revenue: '0', scheduled_date: '2026-07-20', route_name: 'Test', plate_number: 'X' });

    const result = await createProfitJournalEntry(TID, 'trip-1');
    expect(result).toBeNull();
  });

  it('returns null when accounts not found', async () => {
    mockQueryOne
      .mockResolvedValueOnce({ id: 'trip-1', estimated_revenue: '500.00', scheduled_date: '2026-07-20', route_name: 'Test', plate_number: 'X' })
      .mockResolvedValueOnce(null);

    const result = await createProfitJournalEntry(TID, 'trip-1');
    expect(result).toBeNull();
  });
});
