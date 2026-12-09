import { query, queryOne } from '../db';
import { createJournalEntry, postJournalEntry } from '../services/journalEntryService';
import { postPaymentReceived, backfillInvoiceAndPaymentJournals } from '../services/accountingPostingService';

jest.mock('../db', () => ({ query: jest.fn(), queryOne: jest.fn() }));
jest.mock('../services/journalEntryService', () => ({
  createJournalEntry: jest.fn(),
  postJournalEntry: jest.fn(),
}));

const mockQ = query as jest.Mock;
const mockQ1 = queryOne as jest.Mock;
const mockCreate = createJournalEntry as jest.Mock;
const TID = 'tenant-1';
const invoice = { id: 'inv-1', invoice_number: 'INV-2026-0012' };

beforeEach(() => {
  jest.resetAllMocks();
  mockQ.mockResolvedValue(undefined);
  mockCreate.mockResolvedValue({ id: 'je-1' });
  (postJournalEntry as jest.Mock).mockResolvedValue({ id: 'je-1' });
});

describe('postPaymentReceived', () => {
  it('records a payment and posts a balanced Cash/AR journal', async () => {
    mockQ1
      .mockResolvedValueOnce(invoice) // invoice
      .mockResolvedValueOnce({ id: 'pay-1' }) // insert payment
      .mockResolvedValueOnce(null) // no existing journal
      .mockResolvedValueOnce({ id: 'pay-1', invoice_id: 'inv-1', amount: '1015', received_at: '2026-12-08', reference: 'PAY-1', invoice_number: invoice.invoice_number })
      .mockResolvedValueOnce({ id: 'cash-1' }) // cash account
      .mockResolvedValueOnce({ id: 'ar-1' }); // AR account

    const result = await postPaymentReceived(TID, 'inv-1', {
      amount: 1015, method: 'bank_transfer', reference: 'PAY-1', date: '2026-12-08',
    }, 'user-1');

    expect(result).toBe('je-1');
    expect(mockCreate).toHaveBeenCalledWith(TID, expect.objectContaining({
      referenceType: 'invoice_payment',
      referenceId: 'pay-1',
      lines: [
        { accountId: 'cash-1', debitAmount: 1015, creditAmount: 0, description: expect.any(String) },
        { accountId: 'ar-1', debitAmount: 0, creditAmount: 1015, description: expect.any(String) },
      ],
    }), 'user-1');
    expect(postJournalEntry).toHaveBeenCalledWith(TID, 'je-1');
  });

  it('reuses an existing payment and does not post twice', async () => {
    mockQ1
      .mockResolvedValueOnce(invoice)
      .mockResolvedValueOnce({ id: 'pay-1' }) // existing payment by reference
      .mockResolvedValueOnce({ id: 'je-existing' }); // already posted

    const result = await postPaymentReceived(TID, 'inv-1', {
      amount: 1015, method: 'bank_transfer', reference: 'PAY-1',
    });

    expect(result).toBe('je-existing');
    expect(mockCreate).not.toHaveBeenCalled();
  });

  it('returns null when required account mappings are unavailable', async () => {
    mockQ1
      .mockResolvedValueOnce(invoice)
      .mockResolvedValueOnce({ id: 'pay-1' })
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce({ id: 'pay-1', invoice_id: 'inv-1', amount: '100', received_at: '2026-12-08', reference: null, invoice_number: invoice.invoice_number })
      .mockResolvedValueOnce(null) // cash account missing
      .mockResolvedValueOnce(null); // AR account missing

    const result = await postPaymentReceived(TID, 'inv-1', { amount: 100, method: 'cash' });
    expect(result).toBeNull();
    expect(mockCreate).not.toHaveBeenCalled();
  });

  it('does nothing for a zero payment', async () => {
    const result = await postPaymentReceived(TID, 'inv-1', { amount: 0, method: 'cash' });
    expect(result).toBeNull();
    expect(mockQ1).not.toHaveBeenCalled();
  });

  it('backfills nothing when there are no issued/paid invoices', async () => {
    mockQ.mockResolvedValueOnce([]);
    const result = await backfillInvoiceAndPaymentJournals(TID);
    expect(result).toEqual({ invoiceEntries: 0, paymentEntries: 0, skipped: 0 });
  });
});
