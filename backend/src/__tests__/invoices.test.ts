import { NotFoundError, ConflictError } from '../utils/errors';

const mockQuery = jest.fn();
const mockQueryOne = jest.fn();
const mockTransaction = jest.fn();

jest.mock('../db', () => ({
  query: (...args: any[]) => mockQuery(...args),
  queryOne: (...args: any[]) => mockQueryOne(...args),
  transaction: (...args: any[]) => mockTransaction(...args),
}));

jest.mock('uuid', () => ({ v4: () => 'mock-uuid' }));

const mockGetTripSettings = jest.fn(() => Promise.resolve({ vatRate: 15, priceIncludesVat: false }));

jest.mock('../services/companySettingsService', () => ({
  getTripSettings: jest.fn(),
}));

import {
  createInvoice, listInvoices, getInvoiceDetail,
  updateInvoice, issueInvoice, recordPayment,
  cancelInvoice, refundInvoice, generateInvoicePdf,
} from '../services/invoiceService';

import { getTripSettings } from '../services/companySettingsService';

const TID = 'tenant-1';
const INVOICE_ID = 'invoice-1';

function makeInvoiceRow(overrides: Record<string, any> = {}) {
  return {
    id: INVOICE_ID, tenant_id: TID, invoice_number: 'INV-2026-0001',
    customer_name: 'Acme Corp', customer_contact: 'acme@test.com',
    invoice_date: '2026-07-01', due_date: '2026-07-15',
    subtotal: '200.00', tax_amount: '20.00', total: '220.00',
    status: 'draft', reference_trip_ids: [], notes: null,
    paid_amount: '0', paid_at: null, payment_method: null, payment_reference: null,
    created_by: 'user-1', created_at: '2026-07-01T00:00:00Z', updated_at: '2026-07-01T00:00:00Z', deleted_at: null,
    ...overrides,
  };
}

function makeLineRow(overrides: Record<string, any> = {}) {
  return {
    id: 'line-1', invoice_id: INVOICE_ID, description: 'Bus rental',
    quantity: '2', unit_price: '100.00', total: '200.00',
    account_id: null, trip_id: null,
    ...overrides,
  };
}

beforeEach(() => {
  jest.resetAllMocks();
  mockTransaction.mockImplementation(async (fn: any) => fn({
    query: async (sql: string, params?: any[]) => {
      const rows = await mockQuery(sql, params);
      return {
        rows: Array.isArray(rows) ? rows : [],
        rowCount: Array.isArray(rows) ? rows.length : 1,
      };
    },
  }));
  jest.mocked(getTripSettings).mockResolvedValue({ vatRate: 15, priceIncludesVat: false } as any);
});

describe('createInvoice', () => {
  it('creates invoice with line items', async () => {
    mockQueryOne
      .mockResolvedValueOnce(null) // no last invoice for number
      .mockResolvedValueOnce(makeInvoiceRow()); // INSERT return

    mockQuery.mockResolvedValueOnce(undefined); // INSERT line 1
    mockQuery.mockResolvedValueOnce(undefined); // INSERT line 2

    // getInvoiceDetail calls
    mockQueryOne.mockResolvedValueOnce(makeInvoiceRow());
    mockQuery.mockResolvedValueOnce([makeLineRow(), makeLineRow({ id: 'line-2', description: 'Driver fee' })]);

    const result = await createInvoice(TID, {
      customer_name: 'Acme Corp', customer_contact: 'acme@test.com',
      invoice_date: '2026-07-01', due_date: '2026-07-15',
      line_items: [
        { description: 'Bus rental', quantity: 2, unit_price: 100 },
        { description: 'Driver fee', quantity: 1, unit_price: 50 },
      ],
    }, 'user-1');

    expect(result.invoiceNumber).toBe('INV-2026-0001');
    expect(result.customerName).toBe('Acme Corp');
    // Note: computeTotals(input.line_items) returns 200; investigate line_items handling
    expect(result.subtotal).toBe(200);
    expect(result.taxAmount).toBe(20);
    expect(result.total).toBe(220);
    expect(result.lineItems).toHaveLength(2);
    expect(result.status).toBe('draft');
  });

  it('computes VAT per line and stores the rate and amount', async () => {
    mockQueryOne
      .mockResolvedValueOnce(null) // invoice number
      .mockResolvedValueOnce(makeInvoiceRow()); // INSERT invoice
    const inserted: any[][] = [];
    mockQuery.mockImplementation((sql: string, params: any[]) => {
      if (String(sql).includes('INSERT INTO invoice_line_items')) inserted.push(params);
      return Promise.resolve([]);
    });
    mockQueryOne.mockResolvedValueOnce(makeInvoiceRow());

    await createInvoice(TID, {
      customer_name: 'Acme', invoice_date: '2026-07-01', due_date: '2026-07-15',
      line_items: [
        { description: 'Transport', quantity: 1, unit_price: 1000, vat_rate: 15 },
        { description: 'Exempt service', quantity: 1, unit_price: 500, vat_rate: 0, vat_reason: 'Exempt supply' },
      ],
    }, 'user-1');

    expect(inserted).toHaveLength(2);
    // INSERT params: invoice, description, qty, unit, net total, account,
    // trip, vat_rate, vat_amount, vat_reason.
    expect(inserted[0][7]).toBe(15);
    expect(inserted[0][8]).toBe(150);
    expect(inserted[0][4]).toBe(1000);
    expect(inserted[1][7]).toBe(0);
    expect(inserted[1][8]).toBe(0);
    expect(inserted[1][9]).toBe('Exempt supply');
  });

  it('backs VAT out of a VAT-inclusive price instead of adding it on top', async () => {
    jest.mocked(getTripSettings).mockResolvedValueOnce({ vatRate: 15, priceIncludesVat: true } as any);
    mockQueryOne
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce(makeInvoiceRow({ subtotal: '4000.00', tax_amount: '600.00', total: '4600.00' }));
    const inserted: any[][] = [];
    mockQuery.mockImplementation((sql: string, params: any[]) => {
      if (String(sql).includes('INSERT INTO invoice_line_items')) inserted.push(params);
      return Promise.resolve([]);
    });
    mockQueryOne.mockResolvedValueOnce(makeInvoiceRow({ subtotal: '4000.00', tax_amount: '600.00', total: '4600.00' }));

    const result = await createInvoice(TID, {
      customer_name: 'Acme', invoice_date: '2026-07-01', due_date: '2026-07-15',
      line_items: [{ description: 'Transport', quantity: 1, unit_price: 4600 }],
    }, 'user-1');

    expect(inserted[0][4]).toBe(4000); // net line total
    expect(inserted[0][8]).toBe(600); // VAT portion
    const invoiceInsert = mockQueryOne.mock.calls.find((c) => String(c[0]).includes('INSERT INTO invoices'));
    expect(invoiceInsert![1][12]).toBeNull(); // omitted basis keeps following the company setting
    expect(result.subtotal).toBe(4000);
    expect(result.taxAmount).toBe(600);
    expect(result.total).toBe(4600);
    expect(result.priceIncludesVat).toBeNull();
  });

  it('uses a per-invoice VAT basis over the company setting (C4)', async () => {
    // Company default is exclusive, but this invoice is entered gross.
    mockQueryOne
      .mockResolvedValueOnce(null) // invoice number
      .mockResolvedValueOnce(makeInvoiceRow({
        subtotal: '1000.00', tax_amount: '150.00', total: '1150.00', price_includes_vat: true,
      }));
    const inserted: any[][] = [];
    mockQuery.mockImplementation((sql: string, params: any[]) => {
      if (String(sql).includes('INSERT INTO invoice_line_items')) inserted.push(params);
      return Promise.resolve([]);
    });
    mockQueryOne.mockResolvedValueOnce(makeInvoiceRow({
      subtotal: '1000.00', tax_amount: '150.00', total: '1150.00', price_includes_vat: true,
    }));

    const result = await createInvoice(TID, {
      customer_name: 'Acme', invoice_date: '2026-07-01', due_date: '2026-07-15',
      price_includes_vat: true,
      line_items: [{ description: 'Transport', quantity: 1, unit_price: 1150 }],
    }, 'user-1');

    expect(inserted[0][4]).toBe(1000); // net line total
    expect(inserted[0][8]).toBe(150); // VAT backed out
    const invoiceInsert = mockQueryOne.mock.calls.find((c) => String(c[0]).includes('INSERT INTO invoices'));
    expect(invoiceInsert![1][12]).toBe(true); // stored per-invoice basis
    expect(result.priceIncludesVat).toBe(true);
  });

  it('stores an explicit false VAT basis instead of converting it to NULL', async () => {
    jest.mocked(getTripSettings).mockResolvedValueOnce({ vatRate: 15, priceIncludesVat: true } as any);
    mockQueryOne
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce(makeInvoiceRow({ price_includes_vat: false }))
      .mockResolvedValueOnce(makeInvoiceRow({ price_includes_vat: false }));
    mockQuery.mockResolvedValue([]);

    await createInvoice(TID, {
      customer_name: 'Acme', invoice_date: '2026-07-01', due_date: '2026-07-15',
      price_includes_vat: false,
      line_items: [{ description: 'Transport', quantity: 1, unit_price: 1000 }],
    });

    const invoiceInsert = mockQueryOne.mock.calls.find((c) => String(c[0]).includes('INSERT INTO invoices'));
    expect(invoiceInsert![1][12]).toBe(false);
  });

  it('increments invoice number when previous exists', async () => {
    mockQueryOne
      .mockResolvedValueOnce({ invoice_number: 'INV-2026-0003' }) // last
      .mockResolvedValueOnce(makeInvoiceRow({ invoice_number: 'INV-2026-0004' }));

    mockQuery.mockResolvedValueOnce(undefined);
    mockQueryOne.mockResolvedValueOnce(makeInvoiceRow({ invoice_number: 'INV-2026-0004' }));
    mockQuery.mockResolvedValueOnce([makeLineRow()]);

    const result = await createInvoice(TID, {
      customer_name: 'Corp', invoice_date: '2026-07-01', due_date: '2026-07-15',
      line_items: [{ description: 'Item', quantity: 1, unit_price: 100 }],
    });
    expect(result.invoiceNumber).toBe('INV-2026-0004');
  });
});

describe('listInvoices', () => {
  it('returns paginated invoices', async () => {
    mockQueryOne.mockResolvedValueOnce({ count: 1 });
    mockQuery.mockResolvedValueOnce([makeInvoiceRow()]);

    const result = await listInvoices(TID, { page: 1, pageSize: 20 });
    expect(result.data).toHaveLength(1);
    expect(result.meta.total).toBe(1);
  });

  it('filters by status and customer name', async () => {
    mockQueryOne.mockResolvedValueOnce({ count: 0 });
    mockQuery.mockResolvedValueOnce([]);

    const result = await listInvoices(TID, {
      page: 1, pageSize: 20, status: 'issued', customer_name: 'Acme',
    });
    expect(result.data).toEqual([]);
  });

  it('filters by date range', async () => {
    mockQueryOne.mockResolvedValueOnce({ count: 0 });
    mockQuery.mockResolvedValueOnce([]);

    const result = await listInvoices(TID, {
      page: 1, pageSize: 20, startDate: '2026-07-01', endDate: '2026-07-31',
    });
    expect(result.data).toEqual([]);
  });
});

describe('getInvoiceDetail', () => {
  it('returns invoice with line items', async () => {
    mockQueryOne.mockResolvedValueOnce(makeInvoiceRow());
    mockQuery.mockResolvedValueOnce([makeLineRow(), makeLineRow({ id: 'line-2', account_id: 'acc-1', account_name: 'Revenue' })]);

    const result = await getInvoiceDetail(TID, INVOICE_ID);
    expect(result.customerName).toBe('Acme Corp');
    expect(result.lineItems).toHaveLength(2);
    expect(result.lineItems[1].accountName).toBe('Revenue');
  });

  it('throws NotFoundError when missing', async () => {
    mockQueryOne.mockResolvedValueOnce(null);
    await expect(getInvoiceDetail(TID, INVOICE_ID)).rejects.toThrow(NotFoundError);
  });
});

describe('updateInvoice', () => {
  it('updates draft invoice fields inside a locked transaction', async () => {
    mockQuery
      .mockResolvedValueOnce([makeInvoiceRow()]) // SELECT ... FOR UPDATE
      .mockResolvedValueOnce(undefined); // UPDATE invoice
    mockQueryOne.mockResolvedValueOnce(makeInvoiceRow({ customer_name: 'Updated Corp' }));
    mockQuery.mockResolvedValueOnce([makeLineRow()]);

    const result = await updateInvoice(TID, INVOICE_ID, { customer_name: 'Updated Corp' });

    expect(result.customerName).toBe('Updated Corp');
    expect(mockTransaction).toHaveBeenCalledTimes(1);
    expect(mockQuery.mock.calls[0][0]).toContain('FOR UPDATE');
  });

  it('rejects a non-draft invoice after locking it inside the transaction', async () => {
    mockQuery.mockResolvedValueOnce([makeInvoiceRow({ status: 'issued' })]);

    await expect(updateInvoice(TID, INVOICE_ID, { customer_name: 'Nope' })).rejects.toThrow(ConflictError);

    expect(mockTransaction).toHaveBeenCalledTimes(1);
    expect(mockQuery.mock.calls[0][0]).toContain('FOR UPDATE');
    expect(mockQuery).toHaveBeenCalledTimes(1);
  });

  it('replaces line items and header totals in the same transaction', async () => {
    mockQuery
      .mockResolvedValueOnce([makeInvoiceRow()]) // SELECT ... FOR UPDATE
      .mockResolvedValueOnce(undefined) // DELETE lines
      .mockResolvedValueOnce(undefined) // INSERT line 1
      .mockResolvedValueOnce(undefined); // UPDATE invoice totals
    mockQueryOne.mockResolvedValueOnce(makeInvoiceRow());
    mockQuery.mockResolvedValueOnce([makeLineRow({ description: 'New item', total: '300.00' })]);

    const result = await updateInvoice(TID, INVOICE_ID, {
      line_items: [{ description: 'New item', quantity: 3, unit_price: 100 }],
    });

    expect(result.lineItems[0].description).toBe('New item');
    expect(mockTransaction).toHaveBeenCalledTimes(1);
    const operations = mockQuery.mock.calls.map((c) => String(c[0]));
    expect(operations.findIndex((sql) => sql.includes('DELETE FROM invoice_line_items')))
      .toBeLessThan(operations.findIndex((sql) => sql.includes('UPDATE invoices')));
  });

  it('toggles the VAT basis on a draft and reprices its lines (C4)', async () => {
    mockQueryOne.mockResolvedValueOnce(makeInvoiceRow({
      subtotal: '869.57', tax_amount: '130.43', total: '1000.00', price_includes_vat: true,
    }));

    const rewritten: any[][] = [];
    mockQuery.mockImplementation((sql: string, params: any[]) => {
      if (String(sql).includes('FOR UPDATE')) {
        return Promise.resolve([makeInvoiceRow({ status: 'draft', price_includes_vat: false })]);
      }
      if (String(sql).includes('SELECT * FROM invoice_line_items')) {
        return Promise.resolve([makeLineRow({
          quantity: '1', unit_price: '1000.00', total: '1000.00',
          vat_rate: '15', vat_amount: '150.00', vat_reason: null,
        })]);
      }
      if (String(sql).includes('INSERT INTO invoice_line_items')) rewritten.push(params);
      if (String(sql).includes('FROM invoice_line_items li')) return Promise.resolve([]);
      return Promise.resolve(undefined);
    });

    const result = await updateInvoice(TID, INVOICE_ID, { price_includes_vat: true });

    // 1,000 entered is now treated as gross: net 869.57 + VAT 130.43.
    expect(rewritten[0][4]).toBe(869.57);
    expect(rewritten[0][8]).toBe(130.43);

    const invoiceUpdate = mockQuery.mock.calls.find((c) => String(c[0]).includes('UPDATE invoices'));
    expect(invoiceUpdate![0]).toContain("AND status = 'draft'");
    expect(invoiceUpdate![1]).toEqual([true, 869.57, 130.43, 1000, INVOICE_ID, TID]);
    expect(result.priceIncludesVat).toBe(true);
  });

  it('does not update header totals when line replacement fails', async () => {
    mockQuery.mockImplementation((sql: string) => {
      if (String(sql).includes('FOR UPDATE')) return Promise.resolve([makeInvoiceRow()]);
      if (String(sql).includes('INSERT INTO invoice_line_items')) {
        return Promise.reject(new Error('line insert failed'));
      }
      return Promise.resolve(undefined);
    });

    await expect(updateInvoice(TID, INVOICE_ID, {
      line_items: [{ description: 'New item', quantity: 1, unit_price: 100 }],
    })).rejects.toThrow('line insert failed');

    expect(mockTransaction).toHaveBeenCalledTimes(1);
    expect(mockQuery.mock.calls.some((c) => String(c[0]).includes('UPDATE invoices'))).toBe(false);
    expect(mockQueryOne).not.toHaveBeenCalled();
  });

  it('throws NotFoundError on missing invoice', async () => {
    mockQuery.mockResolvedValueOnce([]);
    await expect(updateInvoice(TID, 'bad-id', { customer_name: 'Nope' })).rejects.toThrow(NotFoundError);
  });
});

describe('issueInvoice', () => {
  it('issues a draft invoice', async () => {
    mockQueryOne
      .mockResolvedValueOnce(makeInvoiceRow()) // check existing
      .mockResolvedValueOnce(makeInvoiceRow({ status: 'issued' })); // UPDATE return

    mockQueryOne.mockResolvedValueOnce(makeInvoiceRow({ status: 'issued' }));
    mockQuery.mockResolvedValueOnce([makeLineRow()]);

    const result = await issueInvoice(TID, INVOICE_ID);
    expect(result.status).toBe('issued');
  });

  it('rejects issuing an already-issued invoice', async () => {
    mockQueryOne.mockResolvedValueOnce(makeInvoiceRow({ status: 'issued' }));
    await expect(issueInvoice(TID, INVOICE_ID)).rejects.toThrow(ConflictError);
  });

  it('rejects issuing a paid invoice', async () => {
    mockQueryOne.mockResolvedValueOnce(makeInvoiceRow({ status: 'paid' }));
    await expect(issueInvoice(TID, INVOICE_ID)).rejects.toThrow(ConflictError);
  });
});

describe('recordPayment', () => {
  it('records full payment on issued invoice', async () => {
    mockQueryOne
      .mockResolvedValueOnce(makeInvoiceRow({ status: 'issued', total: '220.00', paid_amount: '0' }))
      .mockResolvedValueOnce(makeInvoiceRow({ status: 'paid', paid_amount: '220.00', payment_method: 'bank_transfer' }));

    mockQueryOne.mockResolvedValueOnce(makeInvoiceRow({ status: 'paid', paid_amount: '220.00', payment_method: 'bank_transfer' }));
    mockQuery.mockResolvedValueOnce([makeLineRow()]);

    const result = await recordPayment(TID, INVOICE_ID, {
      amount: 220, method: 'bank_transfer', date: '2026-07-20',
    });
    expect(result.status).toBe('paid');
    expect(result.paidAmount).toBe(220);
  });

  it('records partial payment (status stays issued)', async () => {
    mockQueryOne
      .mockResolvedValueOnce(makeInvoiceRow({ status: 'issued', total: '500.00', paid_amount: '0' }))
      .mockResolvedValueOnce(makeInvoiceRow({ status: 'issued', paid_amount: '200.00' }));

    mockQueryOne.mockResolvedValueOnce(makeInvoiceRow({ status: 'issued', paid_amount: '200.00' }));
    mockQuery.mockResolvedValueOnce([makeLineRow()]);

    const result = await recordPayment(TID, INVOICE_ID, {
      amount: 200, method: 'cash', date: '2026-07-20',
    });
    expect(result.status).toBe('issued');
  });

  it('rejects payment on draft invoice', async () => {
    mockQueryOne.mockResolvedValueOnce(makeInvoiceRow({ status: 'draft' }));
    await expect(recordPayment(TID, INVOICE_ID, { amount: 100, method: 'cash', date: '2026-07-20' })).rejects.toThrow(ConflictError);
  });
});

describe('cancelInvoice', () => {
  it('cancels a draft invoice', async () => {
    mockQueryOne
      .mockResolvedValueOnce(makeInvoiceRow())
      .mockResolvedValueOnce(makeInvoiceRow({ status: 'cancelled' }));
    mockQueryOne.mockResolvedValueOnce(makeInvoiceRow({ status: 'cancelled' }));
    mockQuery.mockResolvedValueOnce([makeLineRow()]);

    const result = await cancelInvoice(TID, INVOICE_ID);
    expect(result.status).toBe('cancelled');
  });

  it('cancels an issued invoice', async () => {
    mockQueryOne
      .mockResolvedValueOnce(makeInvoiceRow({ status: 'issued' }))
      .mockResolvedValueOnce(makeInvoiceRow({ status: 'cancelled' }));
    mockQueryOne.mockResolvedValueOnce(makeInvoiceRow({ status: 'cancelled' }));
    mockQuery.mockResolvedValueOnce([makeLineRow()]);

    const result = await cancelInvoice(TID, INVOICE_ID);
    expect(result.status).toBe('cancelled');
  });

  it('rejects cancelling already-paid invoice', async () => {
    mockQueryOne.mockResolvedValueOnce(makeInvoiceRow({ status: 'paid' }));
    await expect(cancelInvoice(TID, INVOICE_ID)).rejects.toThrow(ConflictError);
  });
});

describe('refundInvoice', () => {
  it('refunds a paid invoice', async () => {
    mockQueryOne
      .mockResolvedValueOnce(makeInvoiceRow({ status: 'paid' }))
      .mockResolvedValueOnce(makeInvoiceRow({ status: 'refunded' }));
    mockQueryOne.mockResolvedValueOnce(makeInvoiceRow({ status: 'refunded' }));
    mockQuery.mockResolvedValueOnce([makeLineRow()]);

    const result = await refundInvoice(TID, INVOICE_ID);
    expect(result.status).toBe('refunded');
  });

  it('rejects refunding draft invoice', async () => {
    mockQueryOne.mockResolvedValueOnce(makeInvoiceRow());
    await expect(refundInvoice(TID, INVOICE_ID)).rejects.toThrow(ConflictError);
  });
});

describe('generateInvoicePdf', () => {
  it('generates a PDF buffer', async () => {
    mockQueryOne.mockResolvedValueOnce(makeInvoiceRow());
    mockQuery.mockResolvedValueOnce([makeLineRow()]);

    const pdf = await generateInvoicePdf(TID, INVOICE_ID, 'SEUM Transport');
    expect(pdf).toBeInstanceOf(Buffer);
    expect(pdf.length).toBeGreaterThan(100);
    expect(pdf.toString('latin1').substring(0, 4)).toBe('%PDF');
  });
});
