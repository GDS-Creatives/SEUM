import { query, queryOne } from '../db';
import { NotFoundError } from '../utils/errors';

interface CreditNoteRow {
  id: string;
  tenant_id: string;
  invoice_id: string;
  credit_note_number: string;
  reason: string;
  subtotal: number;
  vat_amount: number;
  total: number;
  status: string;
  issued_at: string | null;
  created_by: string | null;
  created_at: string;
  updated_at: string;
}

function mapCreditNote(row: CreditNoteRow) {
  return {
    id: row.id,
    tenantId: row.tenant_id,
    invoiceId: row.invoice_id,
    creditNoteNumber: row.credit_note_number,
    reason: row.reason,
    subtotal: Number(row.subtotal),
    vatAmount: Number(row.vat_amount),
    total: Number(row.total),
    status: row.status,
    issuedAt: row.issued_at,
    createdBy: row.created_by,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export async function createCreditNote(
  tenantId: string,
  input: {
    invoiceId: string;
    creditNoteNumber: string;
    reason: string;
    subtotal: number;
    vatAmount: number;
    total: number;
    status?: string;
    createdBy?: string;
  }
) {
  const row = await queryOne<CreditNoteRow>(
    `INSERT INTO credit_notes (tenant_id, invoice_id, credit_note_number, reason, subtotal, vat_amount, total, status, created_by)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9) RETURNING *`,
    [
      tenantId,
      input.invoiceId,
      input.creditNoteNumber,
      input.reason,
      input.subtotal,
      input.vatAmount,
      input.total,
      input.status || 'draft',
      input.createdBy || null,
    ]
  );
  return mapCreditNote(row!);
}

export async function listCreditNotes(
  tenantId: string,
  params: { invoiceId?: string; status?: string; page: number; pageSize: number }
) {
  const conditions: string[] = ['tenant_id = $1'];
  const values: any[] = [tenantId];
  let idx = 2;

  if (params.invoiceId) {
    conditions.push(`invoice_id = $${idx++}`);
    values.push(params.invoiceId);
  }
  if (params.status) {
    conditions.push(`status = $${idx++}`);
    values.push(params.status);
  }

  const where = conditions.join(' AND ');
  const offset = (params.page - 1) * params.pageSize;

  const countResult = await queryOne<{ count: string }>(
    `SELECT COUNT(*) FROM credit_notes WHERE ${where}`, values
  );
  const total = parseInt(countResult?.count || '0', 10);

  const rows = await query<CreditNoteRow>(
    `SELECT * FROM credit_notes WHERE ${where}
     ORDER BY created_at DESC
     LIMIT $${idx} OFFSET $${idx + 1}`,
    [...values, params.pageSize, offset]
  );

  return {
    data: rows.map(mapCreditNote),
    meta: { total, page: params.page, pageSize: params.pageSize },
  };
}

export async function getCreditNote(tenantId: string, creditNoteId: string) {
  const row = await queryOne<CreditNoteRow>(
    'SELECT * FROM credit_notes WHERE id = $1 AND tenant_id = $2',
    [creditNoteId, tenantId]
  );
  if (!row) throw new NotFoundError('Credit note not found');
  return mapCreditNote(row);
}

export async function updateCreditNote(
  tenantId: string,
  creditNoteId: string,
  input: {
    creditNoteNumber?: string;
    reason?: string;
    subtotal?: number;
    vatAmount?: number;
    total?: number;
    status?: string;
  }
) {
  const existing = await queryOne<CreditNoteRow>(
    'SELECT id FROM credit_notes WHERE id = $1 AND tenant_id = $2',
    [creditNoteId, tenantId]
  );
  if (!existing) throw new NotFoundError('Credit note not found');

  const fields: string[] = [];
  const values: any[] = [];
  let idx = 1;

  if (input.creditNoteNumber !== undefined) { fields.push(`credit_note_number = $${idx++}`); values.push(input.creditNoteNumber); }
  if (input.reason !== undefined) { fields.push(`reason = $${idx++}`); values.push(input.reason); }
  if (input.subtotal !== undefined) { fields.push(`subtotal = $${idx++}`); values.push(input.subtotal); }
  if (input.vatAmount !== undefined) { fields.push(`vat_amount = $${idx++}`); values.push(input.vatAmount); }
  if (input.total !== undefined) { fields.push(`total = $${idx++}`); values.push(input.total); }
  if (input.status !== undefined) { fields.push(`status = $${idx++}`); values.push(input.status); }

  if (fields.length > 0) {
    fields.push('updated_at = NOW()');
    values.push(creditNoteId, tenantId);
    await query(
      `UPDATE credit_notes SET ${fields.join(', ')} WHERE id = $${idx} AND tenant_id = $${idx + 1}`,
      values
    );
  }

  return getCreditNote(tenantId, creditNoteId);
}

export async function deleteCreditNote(tenantId: string, creditNoteId: string) {
  const existing = await queryOne<{ id: string }>(
    'SELECT id FROM credit_notes WHERE id = $1 AND tenant_id = $2',
    [creditNoteId, tenantId]
  );
  if (!existing) throw new NotFoundError('Credit note not found');

  await query('DELETE FROM credit_notes WHERE id = $1 AND tenant_id = $2', [creditNoteId, tenantId]);
  return { id: creditNoteId };
}
