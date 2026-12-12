import { query, queryOne } from '../db';
import { getTripSettings } from '../services/companySettingsService';

jest.mock('../db', () => ({
  query: jest.fn(),
  queryOne: jest.fn(),
}));

const mockCreateInvoice = jest.fn().mockResolvedValue({ id: 'inv-1', invoice_number: 'INV-1' });
jest.mock('../services/invoiceService', () => ({
  createInvoice: (...args: any[]) => mockCreateInvoice(...args),
}));

jest.mock('../services/companySettingsService', () => ({
  getTripSettings: jest.fn(() => Promise.resolve({ vatRate: 15, priceIncludesVat: false })),
}));

const mockQ = query as jest.Mock;
const mockQ1 = queryOne as jest.Mock;
const TID = 'tenant-1';
const TRIP_ID = 'trip-1';

const { calculateTripPrice, setTripPrice } = require('../services/tripService');

const tripRow = (over: Record<string, any> = {}) => ({
  id: TRIP_ID,
  tenant_id: TID,
  selling_price: null,
  unpriced: true,
  no_of_pax: 45,
  vehicle_type: 'Bus',
  vehicles_required: 2,
  ...over,
});

beforeEach(() => {
  jest.resetAllMocks();
  jest.mocked(getTripSettings).mockResolvedValue({ vatRate: 15, priceIncludesVat: false } as any);
  mockCreateInvoice.mockResolvedValue({ id: 'inv-1', invoice_number: 'INV-1' });
  mockQ.mockResolvedValue([]);
  mockQ1.mockResolvedValue(null);
});

describe('calculateTripPrice', () => {
  it('calculates price from legs with rate cards', async () => {
    // trip query
    mockQ1.mockResolvedValueOnce(tripRow());
    // legs query
    mockQ.mockResolvedValueOnce([
      { id: 'leg-1', trip_id: TRIP_ID, leg_no: 1, leg_code: 'TR-1-L1', route_type: 'arrival', origin: 'Jeddah', destination: 'Makkah', pax_planned: 45, required_vehicle_count: 2, vehicle_type: 'Bus' },
      { id: 'leg-2', trip_id: TRIP_ID, leg_no: 2, leg_code: 'TR-1-L2', route_type: 'departure', origin: 'Makkah', destination: 'Jeddah', pax_planned: 45, required_vehicle_count: 2, vehicle_type: 'Bus' },
    ]);
    // rate card for leg 1
    mockQ1.mockResolvedValueOnce({ id: 'rc-1', tenant_id: TID, leg_type: 'arrival', from_city: 'Jeddah', to_city: 'Makkah', vehicle_type: 'Bus', season_id: null, agent_id: null, price_per_vehicle: '450.00', currency: 'SAR', is_active: true, created_at: '2026-11-27', updated_at: '2026-11-27' });
    // rate card for leg 2
    mockQ1.mockResolvedValueOnce({ id: 'rc-2', tenant_id: TID, leg_type: 'departure', from_city: 'Makkah', to_city: 'Jeddah', vehicle_type: 'Bus', season_id: null, agent_id: null, price_per_vehicle: '400.00', currency: 'SAR', is_active: true, created_at: '2026-11-27', updated_at: '2026-11-27' });

    const result = await calculateTripPrice(TID, TRIP_ID);

    expect(result.subtotal).toBe(1700); // 450*2 + 400*2 = 900 + 800 = 1700
    expect(result.vatAmount).toBe(255); // 1700 * 0.15
    expect(result.total).toBe(1955); // 1700 + 255
    expect(result.unpriced).toBe(false);
    expect(result.legs).toHaveLength(2);
  });

  it('marks trip as unpriced when leg has no rate card', async () => {
    mockQ1.mockResolvedValueOnce(tripRow());
    mockQ.mockResolvedValueOnce([
      { id: 'leg-1', trip_id: TRIP_ID, leg_no: 1, leg_code: 'TR-1-L1', route_type: 'arrival', origin: 'Unknown', destination: 'Nowhere', pax_planned: 45, required_vehicle_count: 2, vehicle_type: 'Bus' },
    ]);
    // no rate card found
    mockQ1.mockResolvedValueOnce(null);

    const result = await calculateTripPrice(TID, TRIP_ID);

    expect(result.total).toBe(0);
    expect(result.unpriced).toBe(true);
    expect(result.legs[0].priced).toBe(false);
  });

  it('returns 404 when trip not found', async () => {
    mockQ1.mockResolvedValueOnce(null);

    await expect(calculateTripPrice(TID, 'trip-missing')).rejects.toMatchObject({ statusCode: 404 });
  });
});

describe('setTripPrice', () => {
  it('sets trip price with finance role', async () => {
    // 1. initial trip check
    mockQ1.mockResolvedValueOnce({ id: TRIP_ID, tenant_id: TID, selling_price: null, unpriced: true });
    mockQ.mockResolvedValue(undefined);
    // 2. refreshDraftInvoiceForTrip: trip lookup
    mockQ1.mockResolvedValueOnce({ id: TRIP_ID, tenant_id: TID, selling_price: 5000, vehicle_count: 1, no_of_pax: 45 });
    // 3. refreshDraftInvoiceForTrip: find draft invoice (none)
    mockQ1.mockResolvedValueOnce(null);
    // 4. getTripById: updated trip
    mockQ1.mockResolvedValueOnce({ id: TRIP_ID, tenant_id: TID, selling_price: 5000, program_status: 'quoted', trip_number: 'TR-2026-0033', unpriced: false });

    const result = await setTripPrice(TID, TRIP_ID, {
      sellingPrice: 5000,
      reason: 'Rate card applied',
    }, { userId: 'finance-1', roles: ['finance_accountant'] });

    expect(result.sellingPrice).toBe(5000);
    expect(result.unpriced).toBe(false);
    expect(mockCreateInvoice).toHaveBeenCalledWith(TID, expect.objectContaining({
      reference_trip_ids: [TRIP_ID],
      line_items: [expect.objectContaining({ unit_price: 5000, vat_rate: 15, trip_id: TRIP_ID })],
    }));
  });

  it('rejects non-finance role', async () => {
    mockQ1.mockResolvedValueOnce({ id: TRIP_ID, tenant_id: TID, selling_price: null, unpriced: true });

    await expect(setTripPrice(TID, TRIP_ID, {
      sellingPrice: 5000,
      reason: 'Override',
    }, { userId: 'dispatcher-1', roles: ['operations_manager'] }))
      .rejects.toMatchObject({ statusCode: 403 });
  });

  it('returns 404 when trip not found', async () => {
    mockQ1.mockResolvedValueOnce(null);

    await expect(setTripPrice(TID, 'trip-missing', {
      sellingPrice: 5000,
      reason: 'Override',
    }, { userId: 'finance-1', roles: ['finance_accountant'] }))
      .rejects.toMatchObject({ statusCode: 404 });
  });
});
