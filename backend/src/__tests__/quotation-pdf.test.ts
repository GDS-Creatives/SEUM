import { query, queryOne } from '../db';

jest.mock('../db', () => ({
  query: jest.fn(),
  queryOne: jest.fn(),
}));

const mockQ = query as jest.Mock;
const mockQ1 = queryOne as jest.Mock;
const TID = 'tenant-1';
const TRIP_ID = 'trip-1';

const { generateQuotationPdf } = require('../services/invoiceService');

const tripRow = (over: Record<string, any> = {}) => ({
  id: TRIP_ID,
  tenant_id: TID,
  trip_number: 'TR-2026-0033',
  trip_title: 'Umrah Group Trip',
  scheduled_date: '2026-12-01',
  scheduled_start_time: '08:00',
  route_name: 'Jeddah - Makkah',
  route_origin: 'Jeddah',
  route_destination: 'Makkah',
  agent_name: 'ABC Travel',
  agent_company_name: 'ABC Travel Agency',
  agent_phone: '+966500000001',
  no_of_pax: 45,
  vehicle_type: 'Bus',
  vehicle_count: 2,
  selling_price: 11500, // includes 15% VAT
  ...over,
});

const legRow = (over: Record<string, any> = {}) => ({
  id: 'leg-1',
  trip_id: TRIP_ID,
  leg_no: 1,
  leg_code: 'TR-2026-0033-S1',
  leg_date: '2026-12-01',
  departure_time: '08:00',
  arrival_time: '10:00',
  origin: 'Jeddah',
  destination: 'Makkah',
  overnight_flag: false,
  route_type: 'arrival',
  notes: null,
  status: 'scheduled',
  required_vehicle_count: 2,
  vehicle_type: 'Bus',
  source: 'manual',
  src_id: null,
  auto_key: null,
  auto_sig: null,
  started_at: null,
  completed_at: null,
  pax_planned: 45,
  ...over,
});

beforeEach(() => {
  jest.resetAllMocks();
  mockQ.mockResolvedValue([]);
  mockQ1.mockResolvedValue(null);
});

describe('generateQuotationPdf', () => {
  it('generates a PDF buffer for a trip with legs', async () => {
    // trip query
    mockQ1.mockResolvedValueOnce(tripRow());
    // legs query
    mockQ.mockResolvedValueOnce([
      legRow(),
      legRow({ leg_code: 'TR-2026-0033-S2', leg_date: '2026-12-02', origin: 'Makkah', destination: 'Madinah', pax_planned: 45 }),
    ]);

    const pdf = await generateQuotationPdf(TID, TRIP_ID, 'SEUM Transport');

    expect(pdf).toBeInstanceOf(Buffer);
    expect(pdf.length).toBeGreaterThan(1000); // PDF should have meaningful content
    // PDF header check
    expect(pdf.slice(0, 5).toString()).toBe('%PDF-');
  });

  it('generates a PDF for a trip with no legs', async () => {
    mockQ1.mockResolvedValueOnce(tripRow());
    mockQ.mockResolvedValueOnce([]);

    const pdf = await generateQuotationPdf(TID, TRIP_ID);

    expect(pdf).toBeInstanceOf(Buffer);
    expect(pdf.length).toBeGreaterThan(1000);
    expect(pdf.slice(0, 5).toString()).toBe('%PDF-');
  });

  it('generates a PDF with selling_price of 0 (unpriced)', async () => {
    mockQ1.mockResolvedValueOnce(tripRow({ selling_price: 0 }));
    mockQ.mockResolvedValueOnce([legRow()]);

    const pdf = await generateQuotationPdf(TID, TRIP_ID);

    expect(pdf).toBeInstanceOf(Buffer);
    expect(pdf.length).toBeGreaterThan(1000);
  });

  it('returns 404 when trip not found', async () => {
    mockQ1.mockResolvedValueOnce(null);

    await expect(generateQuotationPdf(TID, 'trip-missing')).rejects.toMatchObject({ statusCode: 404 });
  });
});
