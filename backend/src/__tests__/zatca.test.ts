import { query, queryOne } from '../db';
import { getTripSettings } from '../services/companySettingsService';
import { generateQRCode, generateInvoiceXML, submitInvoiceForClearance } from '../services/invoiceService';
import { buildZatcaTlvBase64, generateZatcaQrDataUrl, buildInvoiceXml } from '../services/zatcaService';

jest.mock('../db', () => ({ query: jest.fn(), queryOne: jest.fn() }));
jest.mock('../services/companySettingsService', () => ({ getTripSettings: jest.fn() }));

const mockQ = query as jest.Mock;
const mockQ1 = queryOne as jest.Mock;
const mockSettings = getTripSettings as jest.Mock;
const TID = 'tenant-1';
const invoice = {
  id: 'inv-1', invoice_number: 'INV-2026-0020', invoice_date: '2026-12-08',
  total: '5175.00', tax_amount: '675.00', customer_name: 'SEUM DEMO',
};
const seller = {
  sellerLegalName: 'Demo Transport Co', sellerVatNumber: '300123456700003',
  sellerAddress: 'Jeddah, Saudi Arabia', vatRate: 15, priceIncludesVat: false,
};

beforeEach(() => {
  jest.resetAllMocks();
  mockQ.mockResolvedValue(undefined);
});

describe('ZATCA TLV QR payload', () => {
  it('contains seller, VAT number, timestamp, total and VAT in TLV order', () => {
    const base64 = buildZatcaTlvBase64({
      sellerName: 'Demo Transport Co', sellerVatNumber: '300123456700003',
      timestamp: '2026-12-08T10:00:00Z', invoiceTotal: 5175, vatTotal: 675,
    });
    const buffer = Buffer.from(base64, 'base64');
    const fields = new Map<number, string>();
    let offset = 0;
    while (offset < buffer.length) {
      const tag = buffer[offset];
      const length = buffer[offset + 1];
      fields.set(tag, buffer.subarray(offset + 2, offset + 2 + length).toString('utf8'));
      offset += 2 + length;
    }
    expect(fields.get(1)).toBe('Demo Transport Co');
    expect(fields.get(2)).toBe('300123456700003');
    expect(fields.get(3)).toBe('2026-12-08T10:00:00Z');
    expect(fields.get(4)).toBe('5175.00');
    expect(fields.get(5)).toBe('675.00');
  });

  it('creates a PNG data URL for PDF embedding', async () => {
    const result = await generateZatcaQrDataUrl({
      sellerName: 'Demo', sellerVatNumber: '123', timestamp: '2026-12-08T10:00:00Z',
      invoiceTotal: 115, vatTotal: 15,
    });
    expect(result).toMatch(/^data:image\/png;base64,/);
  });
});

describe('invoice QR/XML generation', () => {
  it('generates QR and persists the TLV payload', async () => {
    mockQ1.mockResolvedValueOnce(invoice);
    mockSettings.mockResolvedValue(seller);

    const result = await generateQRCode(TID, 'inv-1');

    expect(result).toMatch(/^data:image\/png;base64,/);
    expect(mockQ).toHaveBeenCalledWith(
      expect.stringContaining("zatca_status = 'qr_generated'"),
      [expect.any(String), 'inv-1', TID]
    );
  });

  it('rejects QR generation when seller details are missing', async () => {
    mockQ1.mockResolvedValueOnce(invoice);
    mockSettings.mockResolvedValue({ vatRate: 15, priceIncludesVat: false });

    await expect(generateQRCode(TID, 'inv-1')).rejects.toMatchObject({
      statusCode: 422,
      code: 'ZATCA_SELLER_CONFIG_REQUIRED',
    });
  });

  it('generates and persists UBL-style XML', async () => {
    mockQ1.mockResolvedValueOnce(invoice);
    mockSettings.mockResolvedValue(seller);

    const xml = await generateInvoiceXML(TID, 'inv-1');

    expect(xml).toContain('<cbc:ID>INV-2026-0020</cbc:ID>');
    expect(xml).toContain('<cbc:Name>Demo Transport Co</cbc:Name>');
    expect(xml).toContain('<cbc:CompanyID>300123456700003</cbc:CompanyID>');
    expect(xml).toContain('<cbc:PayableAmount currencyID="SAR">5175.00</cbc:PayableAmount>');
    expect(mockQ).toHaveBeenCalledWith(
      expect.stringContaining("zatca_status = 'xml_generated'"),
      [xml, 'inv-1', TID]
    );
  });

  it('escapes XML-sensitive values', () => {
    const xml = buildInvoiceXml({
      invoiceNumber: 'A&B', issueDate: '2026-12-08', sellerName: 'A&B',
      sellerVatNumber: '123', customerName: '<Client>', timestamp: '2026-12-08T10:00:00Z',
      invoiceTotal: 115, vatTotal: 15,
    });
    expect(xml).toContain('A&amp;B');
    expect(xml).toContain('&lt;Client&gt;');
  });
});

describe('Fatoora clearance submission', () => {
  const fatooraSettings = {
    ...seller,
    fatooraApiUrl: 'https://fatoora.example.com/api',
    fatooraClientId: 'client-id',
    fatooraClientSecret: 'secret',
  };

  it('submits base64 XML and SHA-256 hash, then stores the returned status', async () => {
    mockQ1.mockResolvedValueOnce(invoice);
    mockSettings.mockResolvedValue(fatooraSettings);
    const fetchMock = jest.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ status: 'cleared' }),
    });
    (global as any).fetch = fetchMock;

    const result = await submitInvoiceForClearance(TID, 'inv-1');

    expect(result.status).toBe('cleared');
    const [url, options] = fetchMock.mock.calls[0];
    expect(url).toBe('https://fatoora.example.com/api/invoices/clearance');
    const body = JSON.parse(options.body);
    expect(body.invoiceHash).toEqual(expect.any(String));
    expect(Buffer.from(body.invoice, 'base64').toString('utf8')).toContain('<Invoice');
    expect(options.headers.Authorization).toMatch(/^Basic /);
    expect(mockQ).toHaveBeenCalledWith(
      expect.stringContaining('zatca_status = $1'),
      ['cleared', 'inv-1', TID]
    );
  });

  it('requires Fatoora credentials before submitting', async () => {
    mockSettings.mockResolvedValue(seller);
    await expect(submitInvoiceForClearance(TID, 'inv-1')).rejects.toMatchObject({
      statusCode: 422,
      code: 'FATOORA_CONFIG_REQUIRED',
    });
  });

  it('marks clearance as failed when Fatoora rejects the invoice', async () => {
    mockQ1.mockResolvedValueOnce(invoice);
    mockSettings.mockResolvedValue(fatooraSettings);
    (global as any).fetch = jest.fn().mockResolvedValue({
      ok: false,
      status: 400,
      json: async () => ({ message: 'Invalid XML' }),
    });

    await expect(submitInvoiceForClearance(TID, 'inv-1')).rejects.toMatchObject({
      code: 'FATOORA_CLEARANCE_FAILED',
    });
    expect(mockQ).toHaveBeenCalledWith(
      expect.stringContaining("zatca_status = 'clearance_failed'"),
      ['inv-1', TID]
    );
  });
});
