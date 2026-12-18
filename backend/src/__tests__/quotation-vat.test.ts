/**
 * B19: the quotation PDF must use the same company VAT basis as the invoice,
 * trip estimate and trip finance card. pdfkit is mocked so the totals written
 * into the document can be asserted directly.
 */
const mockPdfTexts: string[] = [];

jest.mock('pdfkit', () => {
  class FakePdfDocument {
    page = { height: 842, width: 595 };
    private handlers: Record<string, Array<(...args: any[]) => void>> = {};

    on(event: string, cb: (...args: any[]) => void) {
      (this.handlers[event] ||= []).push(cb);
      return this;
    }
    fontSize() { return this; }
    font() { return this; }
    fillColor() { return this; }
    text(value: unknown) { mockPdfTexts.push(String(value)); return this; }
    rect() { return this; }
    fill() { return this; }
    addPage() { return this; }
    image() { return this; }
    end() {
      (this.handlers.data || []).forEach((cb) => cb(Buffer.from('%PDF-fake')));
      (this.handlers.end || []).forEach((cb) => cb());
    }
  }
  return { __esModule: true, default: FakePdfDocument };
});

jest.mock('../db', () => ({
  query: jest.fn(),
  queryOne: jest.fn(),
}));

jest.mock('../services/companySettingsService', () => ({
  getTripSettings: jest.fn(),
}));

import { query, queryOne } from '../db';
import { getTripSettings } from '../services/companySettingsService';

const mockQ = query as jest.Mock;
const mockQ1 = queryOne as jest.Mock;
const TID = 'tenant-1';
const TRIP_ID = 'trip-1';

const { generateQuotationPdf } = require('../services/invoiceService');

const tripRow = (over: Record<string, any> = {}) => ({
  id: TRIP_ID,
  tenant_id: TID,
  trip_number: 'TR-2026-0034',
  trip_title: 'Umrah group',
  scheduled_date: '2026-12-20',
  scheduled_start_time: '08:00',
  route_name: 'Jeddah - Makkah',
  agent_name: 'Al Noor',
  agent_company_name: 'Al Noor Travel',
  no_of_pax: 45,
  vehicle_type: 'Bus',
  vehicle_count: 1,
  selling_price: 4500,
  ...over,
});

beforeEach(() => {
  mockPdfTexts.length = 0;
  jest.clearAllMocks();
  jest.mocked(getTripSettings).mockResolvedValue({ vatRate: 15, priceIncludesVat: false } as any);
  mockQ.mockResolvedValue([]);
  mockQ1.mockResolvedValue(null);
});

function arrangeTrip(over: Record<string, any> = {}) {
  mockQ1.mockResolvedValueOnce(tripRow(over)); // trip lookup
  mockQ.mockResolvedValueOnce([]); // legs
  // nextQuotationNumber falls through to the default null.
}

describe('generateQuotationPdf VAT basis (B19)', () => {
  it('adds VAT on top when company selling prices exclude VAT', async () => {
    arrangeTrip();

    await generateQuotationPdf(TID, TRIP_ID);

    expect(mockPdfTexts).toContain('Subtotal:');
    expect(mockPdfTexts).toContain('VAT (15%):');
    expect(mockPdfTexts).toContain('4500.00');
    expect(mockPdfTexts).toContain('675.00');
    expect(mockPdfTexts).toContain('5175.00');
    expect(mockPdfTexts).not.toContain('3913.04');
  });

  it('backs VAT out of the selling price when company prices include VAT', async () => {
    jest.mocked(getTripSettings).mockResolvedValue({ vatRate: 15, priceIncludesVat: true } as any);
    arrangeTrip();

    await generateQuotationPdf(TID, TRIP_ID);

    expect(mockPdfTexts).toContain('3913.04');
    expect(mockPdfTexts).toContain('586.96');
    expect(mockPdfTexts).toContain('4500.00');
    expect(mockPdfTexts).not.toContain('5175.00');
  });

  it('uses the configured VAT rate instead of a hardcoded 15%', async () => {
    jest.mocked(getTripSettings).mockResolvedValue({ vatRate: 5, priceIncludesVat: false } as any);
    arrangeTrip({ selling_price: 1000 });

    await generateQuotationPdf(TID, TRIP_ID);

    expect(mockPdfTexts).toContain('VAT (5%):');
    expect(mockPdfTexts).toContain('1000.00');
    expect(mockPdfTexts).toContain('50.00');
    expect(mockPdfTexts).toContain('1050.00');
  });
});
