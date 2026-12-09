import { query, queryOne } from '../db';
import { createJournalEntry, postJournalEntry } from './journalEntryService';
import { logger } from '../utils/logger';

/**
 * Accounting posting bridge for trip-related documents.
 *
 * Posting lives at the controller layer so the heavily-mocked document
 * services keep their existing DB-call order. Every function is idempotent:
 * a posted journal already linked to the document is never posted twice.
 */

const EXPENSE_ACCOUNT_BY_CATEGORY: Record<string, { code: string; name: string }> = {
  fuel: { code: '5100', name: 'Fuel Expense' },
  salary: { code: '5200', name: 'Salary Expense' },
  maintenance: { code: '5300', name: 'Maintenance Expense' },
  insurance: { code: '5400', name: 'Insurance Expense' },
  tolls: { code: '5500', name: 'Tolls & Permits' },
  parking: { code: '5500', name: 'Tolls & Permits' },
  permits: { code: '5500', name: 'Tolls & Permits' },
  utilities: { code: '5900', name: 'Other Operating Expenses' },
  office: { code: '5900', name: 'Other Operating Expenses' },
  other: { code: '5900', name: 'Other Operating Expenses' },
};

async function getAccountId(
  tenantId: string,
  code: string,
  name: string,
  type: 'asset' | 'liability' | 'equity' | 'revenue' | 'expense',
): Promise<string | null> {
  const existing = await queryOne<{ id: string }>(
    `SELECT id FROM accounts WHERE tenant_id = $1 AND code = $2 AND deleted_at IS NULL`,
    [tenantId, code],
  );
  if (existing) return existing.id;

  const created = await queryOne<{ id: string }>(
    `INSERT INTO accounts (tenant_id, code, name, type)
     VALUES ($1, $2, $3, $4)
     ON CONFLICT (tenant_id, code) DO UPDATE SET name = EXCLUDED.name
     RETURNING id`,
    [tenantId, code, name, type],
  );
  return created?.id || null;
}

async function findPostedEntry(tenantId: string, referenceType: string, referenceId: string) {
  return queryOne<{ id: string }>(
    `SELECT id FROM journal_entries
      WHERE tenant_id = $1 AND reference_type = $2 AND reference_id = $3
        AND status = 'posted' AND deleted_at IS NULL
      LIMIT 1`,
    [tenantId, referenceType, referenceId],
  );
}

async function postEntry(
  tenantId: string,
  input: {
    date: string;
    description: string;
    referenceType: string;
    referenceId: string;
    lines: { accountId: string; debitAmount: number; creditAmount: number; description?: string }[];
  },
  userId?: string,
) {
  const totalDebit = input.lines.reduce((s, l) => s + l.debitAmount, 0);
  const totalCredit = input.lines.reduce((s, l) => s + l.creditAmount, 0);
  if (Math.abs(totalDebit - totalCredit) > 0.01) {
    throw new Error(`Refusing to post unbalanced journal for ${input.referenceType} ${input.referenceId}`);
  }
  if (totalDebit <= 0) return null;

  const entry = await createJournalEntry(tenantId, input, userId);
  await postJournalEntry(tenantId, entry.id);
  return entry.id;
}

export async function postInvoiceIssued(tenantId: string, invoiceId: string, userId?: string) {
  try {
    if (await findPostedEntry(tenantId, 'invoice', invoiceId)) return null;

    const invoice = await queryOne<any>(
      `SELECT id, invoice_number, invoice_date, subtotal, tax_amount, total, reference_trip_ids
         FROM invoices WHERE id = $1 AND tenant_id = $2 AND deleted_at IS NULL`,
      [invoiceId, tenantId],
    );
    if (!invoice) return null;

    const subtotal = parseFloat(invoice.subtotal || '0');
    const tax = parseFloat(invoice.tax_amount || '0');
    const total = parseFloat(invoice.total || '0');
    if (total <= 0) return null;

    const arId = await getAccountId(tenantId, '1200', 'Accounts Receivable', 'asset');
    const hasTrip = Array.isArray(invoice.reference_trip_ids) && invoice.reference_trip_ids.length > 0;
    const revenueId = hasTrip
      ? await getAccountId(tenantId, '4100', 'Trip Revenue', 'revenue')
      : await getAccountId(tenantId, '4000', 'Revenue', 'revenue');
    if (!arId || !revenueId) return null;

    const lines = [{ accountId: arId, debitAmount: total, creditAmount: 0, description: `Invoice ${invoice.invoice_number}` }];
    if (subtotal > 0) {
      lines.push({ accountId: revenueId, debitAmount: 0, creditAmount: subtotal, description: `Revenue (excl. VAT) — ${invoice.invoice_number}` });
    }
    if (tax > 0) {
      const vatId = await getAccountId(tenantId, '2200', 'VAT Payable', 'liability');
      if (!vatId) return null;
      lines.push({ accountId: vatId, debitAmount: 0, creditAmount: tax, description: `VAT — ${invoice.invoice_number}` });
    }

    return await postEntry(tenantId, {
      date: invoice.invoice_date,
      description: `Invoice ${invoice.invoice_number} issued`,
      referenceType: 'invoice',
      referenceId: invoiceId,
      lines,
    }, userId);
  } catch (err) {
    logger.warn({ err, invoiceId, tenantId }, 'Failed to post invoice journal entry');
    return null;
  }
}

export async function postPaymentById(tenantId: string, paymentId: string, userId?: string) {
  try {
    const alreadyPosted = await findPostedEntry(tenantId, 'invoice_payment', paymentId);
    if (alreadyPosted) return alreadyPosted.id;

    const payment = await queryOne<any>(
      `SELECT p.id, p.invoice_id, p.amount, p.received_at, p.reference, i.invoice_number
         FROM payments p JOIN invoices i ON i.id = p.invoice_id
        WHERE p.id = $1 AND p.tenant_id = $2 AND i.deleted_at IS NULL`,
      [paymentId, tenantId],
    );
    if (!payment) return null;

    const amount = Number(payment.amount || 0);
    if (amount <= 0) return null;

    const cashId = await getAccountId(tenantId, '1100', 'Cash & Bank', 'asset');
    const arId = await getAccountId(tenantId, '1200', 'Accounts Receivable', 'asset');
    if (!cashId || !arId) return null;

    return await postEntry(tenantId, {
      date: payment.received_at
        ? new Date(payment.received_at).toISOString().slice(0, 10)
        : new Date().toISOString().slice(0, 10),
      description: `Payment received — ${payment.invoice_number}${payment.reference ? ` (${payment.reference})` : ''}`,
      referenceType: 'invoice_payment',
      referenceId: paymentId,
      lines: [
        { accountId: cashId, debitAmount: amount, creditAmount: 0, description: `Payment received — ${payment.invoice_number}` },
        { accountId: arId, debitAmount: 0, creditAmount: amount, description: `Receivable settled — ${payment.invoice_number}` },
      ],
    }, userId);
  } catch (err) {
    logger.warn({ err, paymentId, tenantId }, 'Failed to post payment by ID');
    return null;
  }
}

export async function postPaymentReceived(
  tenantId: string,
  invoiceId: string,
  input: { amount: number; method?: string; reference?: string; date?: string; notes?: string },
  userId?: string,
) {
  try {
    const amount = Number(input.amount || 0);
    if (amount <= 0) return null;

    const invoice = await queryOne<{ id: string; invoice_number: string }>(
      'SELECT id, invoice_number FROM invoices WHERE id = $1 AND tenant_id = $2 AND deleted_at IS NULL',
      [invoiceId, tenantId],
    );
    if (!invoice) return null;

    // Record the payment itself. A matching reference is reused so retries do not
    // create duplicate payment rows or journals.
    let payment = input.reference
      ? await queryOne<{ id: string }>(
          `SELECT id FROM payments
            WHERE tenant_id = $1 AND invoice_id = $2 AND reference = $3 AND amount = $4
            LIMIT 1`,
          [tenantId, invoiceId, input.reference, amount],
        )
      : null;
    if (!payment) {
      payment = await queryOne<{ id: string }>(
        `INSERT INTO payments (tenant_id, invoice_id, amount, method, reference, received_at, notes, created_by)
         VALUES ($1, $2, $3, $4, $5, COALESCE($6::timestamptz, NOW()), $7, $8)
         RETURNING id`,
        [tenantId, invoiceId, amount, input.method || 'other', input.reference || null,
         input.date || null, input.notes || null, userId || null],
      );
    }
    if (!payment) return null;

    return postPaymentById(tenantId, payment.id, userId);
  } catch (err) {
    logger.warn({ err, invoiceId, tenantId }, 'Failed to post invoice payment journal entry');
    return null;
  }
}

export async function backfillInvoiceAndPaymentJournals(tenantId: string, userId?: string) {
  const invoices = await query<any>(
    `SELECT id, invoice_number, paid_amount, payment_method, payment_reference, paid_at
       FROM invoices
      WHERE tenant_id = $1 AND deleted_at IS NULL
        AND status IN ('issued', 'paid', 'overdue')
      ORDER BY invoice_date, created_at`,
    [tenantId],
  );

  let invoiceEntries = 0;
  let paymentEntries = 0;
  let skipped = 0;

  for (const invoice of invoices) {
    const issuedEntry = await postInvoiceIssued(tenantId, invoice.id, userId);
    if (issuedEntry) invoiceEntries++;

    const paidAmount = Number(invoice.paid_amount || 0);
    if (paidAmount <= 0) {
      skipped++;
      continue;
    }

    const payments = await query<{ id: string }>(
      'SELECT id FROM payments WHERE tenant_id = $1 AND invoice_id = $2 ORDER BY received_at',
      [tenantId, invoice.id],
    );

    if (payments.length === 0) {
      const paymentEntry = await postPaymentReceived(tenantId, invoice.id, {
        amount: paidAmount,
        method: invoice.payment_method || 'other',
        reference: invoice.payment_reference || undefined,
        date: invoice.paid_at ? new Date(invoice.paid_at).toISOString().slice(0, 10) : undefined,
      }, userId);
      if (paymentEntry) paymentEntries++;
    } else {
      for (const payment of payments) {
        const paymentEntry = await postPaymentById(tenantId, payment.id, userId);
        if (paymentEntry) paymentEntries++;
      }
    }
  }

  return { invoiceEntries, paymentEntries, skipped };
}

export async function postExpenseApproved(tenantId: string, expenseId: string, userId?: string) {
  try {
    if (await findPostedEntry(tenantId, 'expense', expenseId)) return null;

    const expense = await queryOne<any>(
      `SELECT id, expense_category, amount, description, date, trip_id
         FROM expenses WHERE id = $1 AND tenant_id = $2 AND deleted_at IS NULL`,
      [expenseId, tenantId],
    );
    if (!expense) return null;

    const amount = parseFloat(expense.amount || '0');
    if (amount <= 0) return null;

    const mapping = EXPENSE_ACCOUNT_BY_CATEGORY[expense.expense_category]
      || { code: '5900', name: 'Other Operating Expenses' };
    const expenseAccountId = await getAccountId(tenantId, mapping.code, mapping.name, 'expense');
    const apId = await getAccountId(tenantId, '2100', 'Accounts Payable', 'liability');
    if (!expenseAccountId || !apId) return null;

    const label = expense.description || expense.expense_category;
    return await postEntry(tenantId, {
      date: expense.date,
      description: `Expense approved — ${label}${expense.trip_id ? ` (trip ${expense.trip_id.slice(0, 8)})` : ''}`,
      referenceType: 'expense',
      referenceId: expenseId,
      lines: [
        { accountId: expenseAccountId, debitAmount: amount, creditAmount: 0, description: label },
        { accountId: apId, debitAmount: 0, creditAmount: amount, description: 'Accounts payable' },
      ],
    }, userId);
  } catch (err) {
    logger.warn({ err, expenseId, tenantId }, 'Failed to post expense journal entry');
    return null;
  }
}

export async function postExpenseReimbursed(tenantId: string, expenseId: string, userId?: string) {
  try {
    if (await findPostedEntry(tenantId, 'expense_reimbursement', expenseId)) return null;

    const expense = await queryOne<any>(
      `SELECT id, amount, date, description, expense_category
         FROM expenses WHERE id = $1 AND tenant_id = $2 AND deleted_at IS NULL`,
      [expenseId, tenantId],
    );
    if (!expense) return null;

    const amount = parseFloat(expense.amount || '0');
    if (amount <= 0) return null;

    const apId = await getAccountId(tenantId, '2100', 'Accounts Payable', 'liability');
    const cashId = await getAccountId(tenantId, '1100', 'Cash & Bank', 'asset');
    if (!apId || !cashId) return null;

    return await postEntry(tenantId, {
      date: expense.date,
      description: `Expense reimbursed — ${expense.description || expense.expense_category}`,
      referenceType: 'expense_reimbursement',
      referenceId: expenseId,
      lines: [
        { accountId: apId, debitAmount: amount, creditAmount: 0, description: 'Accounts payable' },
        { accountId: cashId, debitAmount: 0, creditAmount: amount, description: 'Cash paid' },
      ],
    }, userId);
  } catch (err) {
    logger.warn({ err, expenseId, tenantId }, 'Failed to post expense reimbursement journal entry');
    return null;
  }
}

async function reverseReference(
  tenantId: string,
  referenceTypes: string[],
  referenceId: string,
  reason: string,
  userId?: string,
) {
  try {
    const entries = await query<any>(
      `SELECT * FROM journal_entries
        WHERE tenant_id = $1 AND reference_type = ANY($2::text[]) AND reference_id = $3
          AND status = 'posted' AND deleted_at IS NULL
        ORDER BY created_at`,
      [tenantId, referenceTypes, referenceId],
    );

    for (const entry of entries) {
      const reversalType = `${entry.reference_type}_reversal`;
      const already = await findPostedEntry(tenantId, reversalType, referenceId);
      if (already) continue;

      const lines = await query<any>(
        `SELECT account_id, debit_amount, credit_amount, description
           FROM journal_entry_lines WHERE journal_entry_id = $1 ORDER BY created_at`,
        [entry.id],
      );
      if (!lines.length) continue;

      await postEntry(tenantId, {
        date: new Date().toISOString().slice(0, 10),
        description: `Reversal of ${entry.entry_number} — ${reason}`,
        referenceType: reversalType,
        referenceId,
        lines: lines.map((l) => ({
          accountId: l.account_id,
          debitAmount: parseFloat(l.credit_amount || '0'),
          creditAmount: parseFloat(l.debit_amount || '0'),
          description: `Reversal — ${l.description || entry.entry_number}`,
        })),
      }, userId);
    }
  } catch (err) {
    logger.warn({ err, referenceTypes, referenceId, tenantId }, 'Failed to post reversing journal entry');
  }
}

export async function reverseInvoiceJournal(tenantId: string, invoiceId: string, reason: string, userId?: string) {
  return reverseReference(tenantId, ['invoice'], invoiceId, reason, userId);
}

export async function reverseExpenseJournal(tenantId: string, expenseId: string, reason: string, userId?: string) {
  return reverseReference(tenantId, ['expense', 'expense_reimbursement'], expenseId, reason, userId);
}
