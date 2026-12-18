import { query, queryOne } from '../db';
import { getTripSettings } from '../services/companySettingsService';
import { LEG_TYPES, pricingLegType, resolvePlaceCity } from '@seum/shared';
import { TRIP_LEG_ROUTE_TYPES } from '../validators/operations';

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

const {
  calculateTripPrice,
  setTripPrice,
  refreshDraftInvoiceForTrip,
  syncDraftInvoiceForTrip,
  previewTripPrice,
} = require('../services/tripService');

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
    // B19: selling_price stays on the entered (VAT-exclusive) basis, so the
    // draft invoice adds VAT once instead of twice.
    const updateCall = mockQ.mock.calls.find(([sql]) => String(sql).includes('UPDATE trips SET selling_price'));
    expect(updateCall?.[1][0]).toBe(1700);
  });

  it('uses the shared VAT split when selling prices include VAT (B19)', async () => {
    jest.mocked(getTripSettings).mockResolvedValue({ vatRate: 15, priceIncludesVat: true } as any);
    mockQ1.mockResolvedValueOnce(tripRow());
    mockQ.mockResolvedValueOnce([
      { id: 'leg-1', trip_id: TRIP_ID, leg_no: 1, leg_code: 'TR-1-L1', route_type: 'arrival', origin: 'Jeddah', destination: 'Makkah', pax_planned: 45, required_vehicle_count: 1, vehicle_type: 'Bus' },
    ]);
    mockQ1.mockResolvedValueOnce({
      id: 'rc-1', tenant_id: TID, leg_type: 'arrival', from_city: 'Jeddah', to_city: 'Makkah',
      vehicle_type: 'Bus', season_id: null, agent_id: null, price_per_vehicle: '1150.00',
      currency: 'SAR', is_active: true, created_at: '2026-11-27', updated_at: '2026-11-27',
    });

    const result = await calculateTripPrice(TID, TRIP_ID);

    expect(result.suggestedPrice).toBe(1150);
    expect(result.subtotal).toBe(1000);
    expect(result.vatAmount).toBe(150);
    expect(result.total).toBe(1150);
    expect(result.priceIncludesVat).toBe(true);
    const updateCall = mockQ.mock.calls.find(([sql]) => String(sql).includes('UPDATE trips SET selling_price'));
    expect(updateCall?.[1][0]).toBe(1150);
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

  it('resolves hotel names and prices a transfer leg with the intercity card', async () => {
    mockQ1.mockResolvedValueOnce(tripRow({
      hotels: JSON.stringify([
        { hotel: 'TEST3 Makkah Hotel', city: 'Makkah' },
        { hotel: 'TEST4 Madinah Hotel', city: 'Madinah' },
      ]),
    }));
    mockQ.mockResolvedValueOnce([
      {
        id: 'leg-1', leg_no: 3, leg_code: 'TR-2026-0035-S3', route_type: 'transfer',
        origin: 'TEST3 Makkah Hotel', destination: 'TEST4 Madinah Hotel',
        required_vehicle_count: 2, vehicle_type: 'Bus',
      },
    ]);
    mockQ1.mockResolvedValueOnce({
      id: 'rc-1', tenant_id: TID, leg_type: 'intercity', from_city: 'Makkah', to_city: 'Madinah',
      vehicle_type: 'Bus', season_id: null, agent_id: null, price_per_vehicle: '2200.00',
      currency: 'SAR', is_active: true, created_at: '2026-11-27', updated_at: '2026-11-27',
    });

    const result = await calculateTripPrice(TID, TRIP_ID);

    expect(result.unpriced).toBe(false);
    expect(result.subtotal).toBe(4400);
    expect(result.legs[0]).toMatchObject({
      fromCity: 'Makkah', toCity: 'Madinah', legType: 'intercity', priced: true,
    });
    const rateCall = mockQ1.mock.calls.find(([sql]) => String(sql).includes('FROM rate_cards'));
    expect(rateCall?.[1]).toEqual([TID, 'intercity', 'Makkah', 'Madinah', 'Bus']);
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
    // 3b. no issued invoice either (credit-note warning path)
    mockQ1.mockResolvedValueOnce(null);
    // 4. getTripById: updated trip
    mockQ1.mockResolvedValueOnce({ id: TRIP_ID, tenant_id: TID, selling_price: 5000, program_status: 'quoted', trip_number: 'TR-2026-0033', unpriced: false });

    const result = await setTripPrice(TID, TRIP_ID, {
      sellingPrice: 5000,
      reason: 'Rate card applied',
    }, { userId: 'finance-1', roles: ['finance_accountant'] });

    expect(result.sellingPrice).toBe(5000);
    expect(result.unpriced).toBe(false);
    // B2: the response tells the UI a draft invoice was created for the price.
    expect(result.invoiceSync).toEqual(expect.objectContaining({ status: 'created', invoiceNumber: 'INV-1' }));
    expect(mockCreateInvoice).toHaveBeenCalledWith(TID, expect.objectContaining({
      reference_trip_ids: [TRIP_ID],
      line_items: [expect.objectContaining({ unit_price: 5000, vat_rate: 15, trip_id: TRIP_ID })],
    }));
    // Auto-created trip drafts omit an override so they keep following company settings.
    expect(mockCreateInvoice.mock.calls[0][1]).not.toHaveProperty('price_includes_vat');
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

describe('refreshDraftInvoiceForTrip (B2)', () => {
  const pricedTrip = {
    id: TRIP_ID, tenant_id: TID, selling_price: 4600, vehicle_count: 1,
    no_of_pax: 45, trip_number: 'TR-2026-0034', trip_title: 'Umrah group',
    trip_type: 'regular', scheduled_date: '2026-12-20', scheduled_start_time: '08:00',
    vehicle_type: 'Bus', agent: 'Al Noor', group_leader: null,
  };

  it('updates a manual draft (notes null) instead of skipping it', async () => {
    mockQ1
      .mockResolvedValueOnce(pricedTrip)                         // refresh: trip
      .mockResolvedValueOnce({ id: 'inv-20', notes: null, invoice_number: 'INV-2026-0020' }) // refresh: draft invoice
      .mockResolvedValueOnce(pricedTrip)                         // sync: trip
      .mockResolvedValueOnce({ id: 'inv-20', status: 'draft' })  // sync: invoice
      .mockResolvedValueOnce({ net: '4600.00', vat: '690.00' }); // recompute totals

    mockQ.mockImplementation((sql: string) => {
      if (String(sql).includes('FROM invoice_line_items')) {
        return Promise.resolve([{ id: 'line-1', quantity: '1' }]);
      }
      return Promise.resolve(undefined);
    });

    const sync = await refreshDraftInvoiceForTrip(TID, TRIP_ID);

    // B2: the draft refresh reports which invoice was updated.
    expect(sync).toEqual({ status: 'updated', invoiceId: 'inv-20', invoiceNumber: 'INV-2026-0020' });
    // B2 regression: trip_id is uuid, so it must be compared as uuid (the
    // reference_trip_ids text cast previously made PostgreSQL infer $2 as text
    // and the whole refresh failed with "operator does not exist: uuid = text").
    const draftLookup = mockQ1.mock.calls.find(([sql]) => String(sql).includes("status = 'draft'") && String(sql).includes('FROM invoices'));
    expect(String(draftLookup?.[0])).toContain('li.trip_id = $2::uuid');
    expect(mockCreateInvoice).not.toHaveBeenCalled();
    expect(mockQ).toHaveBeenCalledWith(
      expect.stringContaining('UPDATE invoice_line_items'),
      [4600, 4600, 15, 690, 'line-1'],
    );
    expect(mockQ).toHaveBeenCalledWith(
      expect.stringContaining('UPDATE invoices'),
      [4600, 690, 5290, 'inv-20'],
    );
  });

  it('applies price-inclusive VAT without inflating the invoice total', async () => {
    mockQ1
      .mockResolvedValueOnce(pricedTrip)
      .mockResolvedValueOnce({ id: 'inv-20', notes: 'Manual draft created by finance' })
      .mockResolvedValueOnce(pricedTrip)
      .mockResolvedValueOnce({ id: 'inv-20', status: 'draft' })
      .mockResolvedValueOnce({ net: '4000.00', vat: '600.00' });
    jest.mocked(getTripSettings).mockResolvedValue({ vatRate: 15, priceIncludesVat: true } as any);

    mockQ.mockImplementation((sql: string) => {
      if (String(sql).includes('FROM invoice_line_items')) {
        return Promise.resolve([{ id: 'line-1', quantity: '2' }]);
      }
      return Promise.resolve(undefined);
    });

    await refreshDraftInvoiceForTrip(TID, TRIP_ID);

    expect(mockQ).toHaveBeenCalledWith(
      expect.stringContaining('UPDATE invoice_line_items'),
      [2300, 4000, 15, 600, 'line-1'],
    );
    expect(mockQ).toHaveBeenCalledWith(
      expect.stringContaining('UPDATE invoices'),
      [4000, 600, 4600, 'inv-20'],
    );
  });

  it('never rewrites an issued invoice and does not create a duplicate draft', async () => {
    mockQ1
      .mockResolvedValueOnce(pricedTrip)  // refresh: trip
      .mockResolvedValueOnce(null)        // refresh: no draft
      .mockResolvedValueOnce({ invoice_number: 'INV-2026-0020' }); // issued invoice

    const sync = await refreshDraftInvoiceForTrip(TID, TRIP_ID);

    // B2: an issued invoice is never rewritten; the user must issue a credit note.
    expect(sync).toEqual({ status: 'credit_note_required', invoiceNumber: 'INV-2026-0020' });
    const issuedLookup = mockQ1.mock.calls.find(([sql]) => String(sql).includes("status IN ('issued', 'paid', 'overdue')"));
    expect(String(issuedLookup?.[0])).toContain('li.trip_id = $2::uuid');
    expect(mockCreateInvoice).not.toHaveBeenCalled();
    expect(mockQ).not.toHaveBeenCalledWith(
      expect.stringContaining('UPDATE invoice_line_items'),
      expect.anything(),
    );
  });

  it('syncs every draft line linked to the trip and recomputes from all lines', async () => {
    mockQ1
      .mockResolvedValueOnce(pricedTrip)
      .mockResolvedValueOnce({ id: 'inv-20', status: 'draft' })
      .mockResolvedValueOnce({ net: '5100.00', vat: '765.00' });

    mockQ.mockImplementation((sql: string) => {
      if (String(sql).includes('FROM invoice_line_items')) {
        return Promise.resolve([{ id: 'line-1', quantity: '2' }]);
      }
      return Promise.resolve(undefined);
    });

    const updated = await syncDraftInvoiceForTrip(TID, 'inv-20', TRIP_ID);

    expect(updated).toBe(true);
    expect(mockQ).toHaveBeenCalledWith(
      expect.stringContaining('UPDATE invoice_line_items'),
      [2300, 4600, 15, 690, 'line-1'],
    );
    expect(mockQ).toHaveBeenCalledWith(
      expect.stringContaining('UPDATE invoices'),
      [5100, 765, 5865, 'inv-20'],
    );
  });
});

describe('previewTripPrice (B6)', () => {
  it('prices draft legs with the date-resolved season and vehicle count', async () => {
    // season lookup by leg date
    mockQ1.mockResolvedValueOnce({
      id: 's-ramadan', tenant_id: TID, name_en: 'Ramadan', name_ar: 'رمضان',
      start_date: '2027-02-15', end_date: '2027-03-15', priority: 10,
      is_active: true, created_at: '2026-12-01', updated_at: '2026-12-01',
    });
    // season rate card
    mockQ1.mockResolvedValueOnce({
      id: 'rc-ramadan', tenant_id: TID, leg_type: 'arrival', from_city: 'Jeddah',
      to_city: 'Makkah', vehicle_type: 'Bus', season_id: 's-ramadan', agent_id: null,
      price_per_vehicle: '1200.00', currency: 'SAR', is_active: true,
      created_at: '2026-11-27', updated_at: '2026-11-27',
    });

    const result = await previewTripPrice(TID, {
      legs: [{
        origin: 'Jeddah', destination: 'Makkah', legDate: '2027-02-20',
        routeType: 'arrival', vehicleType: 'Bus', requiredVehicleCount: 2,
      }],
      agentId: null,
    });

    expect(result.subtotal).toBe(2400);
    expect(result.vatAmount).toBe(360);
    expect(result.total).toBe(2760);
    expect(result.suggestedPrice).toBe(2400);
    expect(result.priceIncludesVat).toBe(false);
    expect(result.vatRate).toBe(15);
    expect(result.unpriced).toBe(false);
    expect(result.legs[0]).toMatchObject({ pricePerVehicle: 1200, vehicleCount: 2, seasonId: 's-ramadan' });
  });

  it('backs VAT out of rate-card prices when selling prices include VAT (B19)', async () => {
    jest.mocked(getTripSettings).mockResolvedValue({ vatRate: 15, priceIncludesVat: true } as any);
    mockQ1.mockResolvedValueOnce(null); // no season for the date
    mockQ1.mockResolvedValueOnce({
      id: 'rc-inclusive', tenant_id: TID, leg_type: 'arrival', from_city: 'Jeddah',
      to_city: 'Makkah', vehicle_type: 'Bus', season_id: null, agent_id: null,
      price_per_vehicle: '1380.00', currency: 'SAR', is_active: true,
      created_at: '2026-11-27', updated_at: '2026-11-27',
    });

    const result = await previewTripPrice(TID, {
      legs: [{
        origin: 'Jeddah', destination: 'Makkah', legDate: '2027-06-01',
        routeType: 'arrival', vehicleType: 'Bus', requiredVehicleCount: 2,
      }],
    });

    expect(result.suggestedPrice).toBe(2760);
    expect(result.subtotal).toBe(2400);
    expect(result.vatAmount).toBe(360);
    expect(result.total).toBe(2760);
    expect(result.priceIncludesVat).toBe(true);
  });

  it('infers the route type and marks legs without a rate card as unpriced', async () => {
    mockQ1.mockResolvedValueOnce(null); // no season for the date
    mockQ1.mockResolvedValueOnce(null); // no rate card

    const result = await previewTripPrice(TID, {
      legs: [{ origin: 'Jeddah Airport', destination: 'Makkah', legDate: '2027-06-01', vehicleType: 'Bus', paxPlanned: 50 }],
    });

    expect(result.unpriced).toBe(true);
    expect(result.total).toBe(0);
    expect(result.legs[0].legType).toBe('arrival');
    expect(result.legs[0].vehicleCount).toBe(2); // 50 pax ÷ 45 seats
    expect(result.legs[0].message).toContain('No active rate card for arrival Jeddah → Makkah (Bus)');
  });

  it('accepts transfer legs, resolves hotel names to cities and lists unpriced legs', async () => {
    // Leg 1: season lookup → none, intercity card found.
    mockQ1.mockResolvedValueOnce(null);
    mockQ1.mockResolvedValueOnce({
      id: 'rc-intercity', tenant_id: TID, leg_type: 'intercity', from_city: 'Makkah',
      to_city: 'Madinah', vehicle_type: 'Bus', season_id: null, agent_id: null,
      price_per_vehicle: '2200.00', currency: 'SAR', is_active: true,
      created_at: '2026-11-27', updated_at: '2026-11-27',
    });
    // Leg 2: season lookup → none, no rate card.
    mockQ1.mockResolvedValueOnce(null);
    mockQ1.mockResolvedValueOnce(null);

    const result = await previewTripPrice(TID, {
      legs: [
        {
          origin: 'TEST3 Makkah Hotel', destination: 'TEST4 Madinah Hotel', legDate: '2026-12-20',
          routeType: 'transfer', vehicleType: 'Bus', requiredVehicleCount: 2,
        },
        {
          origin: 'TEST4 Madinah Hotel', destination: 'Unknown Hotel', legDate: '2026-12-20',
          routeType: 'transfer', vehicleType: 'Bus', requiredVehicleCount: 1,
        },
      ],
      hotels: [
        { hotel: 'TEST3 Makkah Hotel', city: 'Makkah' },
        { hotel: 'TEST4 Madinah Hotel', city: 'Madinah' },
      ],
    });

    expect(result.legs[0]).toMatchObject({
      fromCity: 'Makkah', toCity: 'Madinah', legType: 'intercity', routeType: 'transfer',
      priced: true, pricePerVehicle: 2200, lineTotal: 4400, message: null,
    });
    expect(result.legs[1]).toMatchObject({
      fromCity: 'Madinah', toCity: 'Unknown Hotel', priced: false, lineTotal: null,
    });
    expect(result.legs[1].message).toContain('No active rate card for intercity Madinah → Unknown Hotel (Bus)');
    expect(result.pricedLegCount).toBe(1);
    expect(result.legCount).toBe(2);
    expect(result.subtotal).toBe(4400);
    expect(result.vatAmount).toBe(660);
    expect(result.total).toBe(5060);
    expect(result.unpriced).toBe(true);

    const rateCall = mockQ1.mock.calls.find(([sql, params]) =>
      String(sql).includes('FROM rate_cards') && Array.isArray(params) && params[2] === 'Makkah',
    );
    expect(rateCall?.[1]).toEqual([TID, 'intercity', 'Makkah', 'Madinah', 'Bus']);
  });
});

describe('one leg vocabulary + place resolution (B6)', () => {
  it('accepts transfer in the shared list used by validators, rate cards and allowances', () => {
    expect(LEG_TYPES).toContain('transfer');
    expect(TRIP_LEG_ROUTE_TYPES).toEqual(LEG_TYPES);
    expect(pricingLegType('transfer')).toBe('intercity');
    expect(pricingLegType('Arrival')).toBe('arrival');
  });

  it('resolves hotel names (including ZIYARAH labels) to their city', () => {
    const hotels = [
      { hotel: 'TEST3 Makkah Hotel', city: 'Makkah' },
      { hotel: 'TEST4 Madinah Hotel', city: 'Madinah' },
    ];
    expect(resolvePlaceCity('TEST3 Makkah Hotel', hotels)).toBe('Makkah');
    expect(resolvePlaceCity('TEST4 Madinah Hotel ZIYARAH', hotels)).toBe('Madinah');
    expect(resolvePlaceCity('Jeddah Airport', [])).toBe('Jeddah');
    expect(resolvePlaceCity('Makkah', [])).toBe('Makkah');
  });
});
