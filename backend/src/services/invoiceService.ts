import { query, queryOne, transaction } from '../db';
import { NotFoundError, ConflictError, CodedError } from '../utils/errors';
import PDFDocument from 'pdfkit';
import { splitVat } from '@seum/shared';
import { getTripSettings } from './companySettingsService';
import { buildZatcaTlvBase64, generateZatcaQrDataUrl, buildInvoiceXml } from './zatcaService';
import { createHash } from 'crypto';

interface InvoiceRow {
  id: string; tenant_id: string; invoice_number: string;
  customer_name: string; customer_contact: string | null;
  invoice_date: string; due_date: string;
  subtotal: string; tax_amount: string; total: string;
  status: string; reference_trip_ids: string[] | null; notes: string | null;
  paid_amount: string; paid_at: string | null;
  payment_method: string | null; payment_reference: string | null;
  /** C4: null = follow the company setting, true/false = explicit per invoice. */
  price_includes_vat?: boolean | null;
  created_by: string | null;
  created_at: string; updated_at: string; deleted_at: string | null;
}

interface LineItemRow {
  id: string; invoice_id: string; description: string;
  quantity: string; unit_price: string; total: string;
  account_id: string | null; trip_id: string | null;
  vat_rate: string | null; vat_amount: string | null; vat_reason: string | null;
}

function mapInvoice(r: InvoiceRow) {
  return {
    id: r.id, tenantId: r.tenant_id, invoiceNumber: r.invoice_number,
    customerName: r.customer_name, customerContact: r.customer_contact,
    invoiceDate: r.invoice_date, dueDate: r.due_date,
    subtotal: parseFloat(r.subtotal), taxAmount: parseFloat(r.tax_amount),
    total: parseFloat(r.total),
    status: r.status,
    referenceTripIds: r.reference_trip_ids || [],
    notes: r.notes,
    /** C4: null means "follow the company setting". */
    priceIncludesVat: r.price_includes_vat ?? null,
    paidAmount: parseFloat(r.paid_amount || '0'),
    paidAt: r.paid_at, paymentMethod: r.payment_method,
    paymentReference: r.payment_reference,
    createdBy: r.created_by, createdAt: r.created_at, updatedAt: r.updated_at,
  };
}

function mapLineItem(r: LineItemRow) {
  return {
    id: r.id, invoiceId: r.invoice_id, description: r.description,
    quantity: parseFloat(r.quantity), unitPrice: parseFloat(r.unit_price),
    total: parseFloat(r.total),
    vatRate: r.vat_rate != null ? parseFloat(r.vat_rate) : null,
    vatAmount: r.vat_amount != null ? parseFloat(r.vat_amount) : null,
    vatReason: r.vat_reason || null,
    accountId: r.account_id, tripId: r.trip_id,
  };
}

async function nextInvoiceNumber(tenantId: string): Promise<string> {
  const prefix = 'INV';
  const year = new Date().getFullYear();
  const last = await queryOne<{ invoice_number: string }>(
    `SELECT invoice_number FROM invoices WHERE tenant_id = $1 AND invoice_number LIKE $2 ORDER BY invoice_number DESC LIMIT 1`,
    [tenantId, `${prefix}-${year}-%`]
  );
  let seq = 1;
  if (last) {
    const parts = last.invoice_number.split('-');
    seq = parseInt(parts[parts.length - 1], 10) + 1;
  }
  return `${prefix}-${year}-${String(seq).padStart(4, '0')}`;
}

async function nextQuotationNumber(tenantId: string): Promise<string> {
  const prefix = 'QUO';
  const year = new Date().getFullYear();
  const last = await queryOne<{ invoice_number: string }>(
    `SELECT invoice_number FROM invoices WHERE tenant_id = $1 AND invoice_number LIKE $2 ORDER BY invoice_number DESC LIMIT 1`,
    [tenantId, `${prefix}-${year}-%`]
  );
  let seq = 1;
  if (last) {
    const parts = last.invoice_number.split('-');
    seq = parseInt(parts[parts.length - 1], 10) + 1;
  }
  return `${prefix}-${year}-${String(seq).padStart(4, '0')}`;
}

interface InvoiceLineInput {
  description: string; quantity: number; unit_price: number;
  account_id?: string; trip_id?: string;
  vat_rate?: number; vat_reason?: string;
}

function round2(value: number): number {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

/**
 * Manual invoices carry a VAT rate per line, not a typed tax amount.
 * `unit_price` is gross when the company prices include VAT, otherwise net.
 * Historical lines keep their stored values; this only applies to new writes.
 */
function computeInvoiceAmounts(
  lines: InvoiceLineInput[],
  defaultVatRate: number,
  priceIncludesVat: boolean,
) {
  let subtotal = 0;
  let taxAmount = 0;
  const computed = lines.map((line) => {
    const vatRate = line.vat_rate ?? defaultVatRate;
    const entered = line.quantity * line.unit_price;
    // B19: same VAT split as the trip estimate, finance card and quotation PDF.
    const split = splitVat(entered, vatRate, priceIncludesVat);
    const net = split.net;
    const vat = split.vat;
    subtotal = round2(subtotal + net);
    taxAmount = round2(taxAmount + vat);
    return { ...line, vatRate, net, vat };
  });
  return { lines: computed, subtotal, taxAmount, total: round2(subtotal + taxAmount) };
}

type ComputedInvoiceLine = ReturnType<typeof computeInvoiceAmounts>['lines'][number];

async function replaceInvoiceLines(client: any, invoiceId: string, lines: ComputedInvoiceLine[]): Promise<void> {
  await client.query('DELETE FROM invoice_line_items WHERE invoice_id = $1', [invoiceId]);
  for (const line of lines) {
    await client.query(
      `INSERT INTO invoice_line_items
         (invoice_id, description, quantity, unit_price, total, account_id, trip_id, vat_rate, vat_amount, vat_reason)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
      [invoiceId, line.description, line.quantity, line.unit_price, line.net,
       line.account_id || null, line.trip_id || null, line.vatRate, line.vat, line.vat_reason || null],
    );
  }
}

const VALID_TRANSITIONS: Record<string, string[]> = {
  draft: ['issued', 'cancelled'],
  issued: ['paid', 'overdue', 'cancelled'],
  paid: ['refunded'],
  overdue: ['paid', 'cancelled'],
  cancelled: [],
  refunded: [],
};

function checkTransition(current: string, target: string) {
  const allowed = VALID_TRANSITIONS[current];
  if (!allowed || !allowed.includes(target)) {
    throw new ConflictError(`Cannot transition invoice from ${current} to ${target}`);
  }
}

export async function createInvoice(
  tenantId: string,
  input: {
    customer_name: string; customer_contact?: string;
    invoice_date: string; due_date: string;
    tax_amount?: number; reference_trip_ids?: string[]; notes?: string;
    /** C4: per-invoice VAT basis; omitted → company setting. */
    price_includes_vat?: boolean;
    line_items: InvoiceLineInput[];
  },
  createdBy?: string,
) {
  const invoiceNumber = await nextInvoiceNumber(tenantId);
  const settings = await getTripSettings(tenantId);
  const vatRate = settings.vatRate ?? 15;
  const priceIncludesVat = input.price_includes_vat ?? settings.priceIncludesVat ?? false;

  // VAT is derived per line; the legacy invoice-level tax_amount is ignored.
  const amounts = computeInvoiceAmounts(input.line_items, vatRate, priceIncludesVat);

  const invoice = await queryOne<InvoiceRow>(
    `INSERT INTO invoices (tenant_id, invoice_number, customer_name, customer_contact, invoice_date, due_date, subtotal, tax_amount, total, reference_trip_ids, notes, created_by, price_includes_vat)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13) RETURNING *`,
    [tenantId, invoiceNumber, input.customer_name, input.customer_contact || null,
     input.invoice_date, input.due_date, amounts.subtotal, amounts.taxAmount, amounts.total,
     input.reference_trip_ids ? `{${input.reference_trip_ids.join(',')}}` : null,
     input.notes || null, createdBy || null, input.price_includes_vat ?? null],
  );

  for (const line of amounts.lines) {
    await query(
      `INSERT INTO invoice_line_items
         (invoice_id, description, quantity, unit_price, total, account_id, trip_id, vat_rate, vat_amount, vat_reason)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
      [invoice!.id, line.description, line.quantity, line.unit_price, line.net,
       line.account_id || null, line.trip_id || null, line.vatRate, line.vat, line.vat_reason || null],
    );
  }

  return getInvoiceDetail(tenantId, invoice!.id);
}

export async function listInvoices(
  tenantId: string,
  params: { status?: string; customer_name?: string; trip_id?: string; startDate?: string; endDate?: string; page: number; pageSize: number },
) {
  const conditions: string[] = ['i.deleted_at IS NULL'];
  const values: any[] = [];
  let idx = 1;

  conditions.push(`i.tenant_id = $${idx}`); values.push(tenantId); idx++;
  if (params.status) { conditions.push(`i.status = $${idx}`); values.push(params.status); idx++; }
  if (params.customer_name) { conditions.push(`i.customer_name ILIKE $${idx}`); values.push(`%${params.customer_name}%`); idx++; }
  if (params.trip_id) {
    conditions.push(`($${idx} = ANY(i.reference_trip_ids) OR EXISTS (
      SELECT 1 FROM invoice_line_items li WHERE li.invoice_id = i.id AND li.trip_id = $${idx}
    ))`);
    values.push(params.trip_id); idx++;
  }
  if (params.startDate) { conditions.push(`i.invoice_date >= $${idx}`); values.push(params.startDate); idx++; }
  if (params.endDate) { conditions.push(`i.invoice_date <= $${idx}`); values.push(params.endDate); idx++; }

  const where = conditions.join(' AND ');
  const offset = (params.page - 1) * params.pageSize;

  const countResult = await queryOne<{ count: string }>(
    `SELECT COUNT(*) FROM invoices i WHERE ${where}`, values,
  );
  const total = parseInt(countResult?.count || '0', 10);

  const rows = await query<any>(
    `SELECT i.*, u.name AS created_by_name,
            COALESCE(lines.line_count, 0)::int AS line_count
     FROM invoices i
     LEFT JOIN users u ON u.id = i.created_by
     LEFT JOIN LATERAL (SELECT COUNT(*) AS line_count FROM invoice_line_items WHERE invoice_id = i.id) lines ON true
     WHERE ${where}
     ORDER BY i.created_at DESC
     LIMIT $${idx} OFFSET $${idx + 1}`,
    [...values, params.pageSize, offset],
  );

  return {
    data: rows.map((r: any) => ({ ...mapInvoice(r), createdByName: r.created_by_name, lineCount: r.line_count })),
    meta: { total, page: params.page, pageSize: params.pageSize },
  };
}

export async function getInvoiceDetail(tenantId: string, id: string) {
  const invoice = await queryOne<any>(
    `SELECT i.*, u.name AS created_by_name
     FROM invoices i LEFT JOIN users u ON u.id = i.created_by
     WHERE i.id = $1 AND i.tenant_id = $2 AND i.deleted_at IS NULL`,
    [id, tenantId],
  );
  if (!invoice) throw new NotFoundError('Invoice not found');

  const lines = await query<any>(
    `SELECT li.*, a.name AS account_name FROM invoice_line_items li
     LEFT JOIN accounts a ON a.id = li.account_id
     WHERE li.invoice_id = $1 ORDER BY li.created_at`,
    [id],
  );

  return {
    ...mapInvoice(invoice),
    createdByName: invoice.created_by_name,
    lineItems: lines.map((l: any) => ({ ...mapLineItem(l), accountName: l.account_name })),
  };
}

export async function updateInvoice(tenantId: string, id: string, input: {
  customer_name?: string; customer_contact?: string;
  invoice_date?: string; due_date?: string;
  tax_amount?: number; reference_trip_ids?: string[]; notes?: string;
  /** C4: toggle the VAT basis on this draft; omitted → keep the stored value. */
  price_includes_vat?: boolean;
  line_items?: InvoiceLineInput[];
}) {
  await transaction(async (client) => {
    // Serialize with issue/status changes and recheck after acquiring the lock.
    const locked = await client.query(
      `SELECT id, status, price_includes_vat FROM invoices
       WHERE id = $1 AND tenant_id = $2 AND deleted_at IS NULL
       FOR UPDATE`,
      [id, tenantId],
    );
    const existing = locked.rows[0] as InvoiceRow | undefined;
    if (!existing) throw new NotFoundError('Invoice not found');
    if (existing.status !== 'draft') throw new ConflictError('Only draft invoices can be updated');

    const fields: string[] = [];
    const values: any[] = [];
    let idx = 1;

    if (input.customer_name !== undefined) { fields.push(`customer_name = $${idx}`); values.push(input.customer_name); idx++; }
    if (input.customer_contact !== undefined) { fields.push(`customer_contact = $${idx}`); values.push(input.customer_contact); idx++; }
    if (input.invoice_date !== undefined) { fields.push(`invoice_date = $${idx}`); values.push(input.invoice_date); idx++; }
    if (input.due_date !== undefined) { fields.push(`due_date = $${idx}`); values.push(input.due_date); idx++; }
    if (input.notes !== undefined) { fields.push(`notes = $${idx}`); values.push(input.notes); idx++; }
    if (input.reference_trip_ids !== undefined) {
      fields.push(`reference_trip_ids = $${idx}`);
      values.push(`{${input.reference_trip_ids.join(',')}}`);
      idx++;
    }

    const settings = await getTripSettings(tenantId);
    const vatRate = settings.vatRate ?? 15;
    // Explicit per-invoice choice → stored choice → company default.
    const priceIncludesVat = input.price_includes_vat
      ?? existing.price_includes_vat
      ?? settings.priceIncludesVat
      ?? false;

    if (input.price_includes_vat !== undefined) {
      fields.push(`price_includes_vat = $${idx}`);
      values.push(input.price_includes_vat);
      idx++;
    }

    let lineTotals: ReturnType<typeof computeInvoiceAmounts> | null = null;

    if (input.line_items) {
      lineTotals = computeInvoiceAmounts(input.line_items, vatRate, priceIncludesVat);
      await replaceInvoiceLines(client, id, lineTotals.lines);
    } else if (
      input.price_includes_vat !== undefined
      && existing.price_includes_vat !== input.price_includes_vat
    ) {
      // Toggling the basis reinterprets the prices already entered on the draft,
      // so the net/VAT split is recalculated from the stored unit prices.
      const lineResult = await client.query(
        'SELECT * FROM invoice_line_items WHERE invoice_id = $1 ORDER BY created_at',
        [id],
      );
      const rows = lineResult.rows;
      if (rows.length > 0) {
        const asInput: InvoiceLineInput[] = rows.map((row: any) => ({
          description: row.description,
          quantity: Number(row.quantity),
          unit_price: Number(row.unit_price),
          account_id: row.account_id || undefined,
          trip_id: row.trip_id || undefined,
          vat_rate: row.vat_rate != null ? Number(row.vat_rate) : undefined,
          vat_reason: row.vat_reason || undefined,
        }));
        lineTotals = computeInvoiceAmounts(asInput, vatRate, priceIncludesVat);
        await replaceInvoiceLines(client, id, lineTotals.lines);
      }
    }

    if (lineTotals) {
      fields.push(`subtotal = $${idx}`); values.push(lineTotals.subtotal); idx++;
      fields.push(`tax_amount = $${idx}`); values.push(lineTotals.taxAmount); idx++;
      fields.push(`total = $${idx}`); values.push(lineTotals.total); idx++;
    }

    if (fields.length > 0) {
      fields.push('updated_at = NOW()');
      values.push(id, tenantId);
      const updated = await client.query(
        `UPDATE invoices SET ${fields.join(', ')}
         WHERE id = $${idx} AND tenant_id = $${idx + 1}
           AND status = 'draft' AND deleted_at IS NULL`,
        values,
      );
      if (updated.rowCount === 0) throw new ConflictError('Only draft invoices can be updated');
    }
  });

  return getInvoiceDetail(tenantId, id);
}

export async function issueInvoice(tenantId: string, id: string) {
  const invoice = await queryOne<InvoiceRow>(
    'SELECT id, status, total FROM invoices WHERE id = $1 AND tenant_id = $2 AND deleted_at IS NULL',
    [id, tenantId],
  );
  if (!invoice) throw new NotFoundError('Invoice not found');
  checkTransition(invoice.status, 'issued');

  // Issue rules: no SAR 0 invoice
  const total = parseFloat(invoice.total || '0');
  if (total <= 0) {
    throw new ConflictError('Cannot issue invoice with SAR 0 total. Please set a price first.');
  }

  const result = await queryOne<InvoiceRow>(
    `UPDATE invoices SET status = 'issued', updated_at = NOW() WHERE id = $1 RETURNING *`,
    [id],
  );
  return getInvoiceDetail(tenantId, result!.id);
}

export async function recordPayment(
  tenantId: string, id: string,
  input: { amount: number; method: string; date: string; reference?: string },
) {
  const invoice = await queryOne<InvoiceRow>(
    'SELECT id, status, total, paid_amount FROM invoices WHERE id = $1 AND tenant_id = $2 AND deleted_at IS NULL',
    [id, tenantId],
  );
  if (!invoice) throw new NotFoundError('Invoice not found');
  if (!['issued', 'overdue'].includes(invoice.status)) {
    throw new ConflictError('Only issued or overdue invoices can receive payments');
  }

  const currentPaid = parseFloat(invoice.paid_amount || '0');
  const newPaid = currentPaid + input.amount;
  const total = parseFloat(invoice.total);
  const newStatus = newPaid >= total ? 'paid' : invoice.status;

  const result = await queryOne<InvoiceRow>(
    `UPDATE invoices SET paid_amount = $1, status = $2, payment_method = $3, payment_reference = $4, paid_at = $5, updated_at = NOW()
     WHERE id = $6 RETURNING *`,
    [newPaid, newStatus, input.method, input.reference || null, input.date, id],
  );
  return getInvoiceDetail(tenantId, result!.id);
}

export async function cancelInvoice(tenantId: string, id: string) {
  const invoice = await queryOne<InvoiceRow>(
    'SELECT id, status FROM invoices WHERE id = $1 AND tenant_id = $2 AND deleted_at IS NULL',
    [id, tenantId],
  );
  if (!invoice) throw new NotFoundError('Invoice not found');
  checkTransition(invoice.status, 'cancelled');

  const result = await queryOne<InvoiceRow>(
    `UPDATE invoices SET status = 'cancelled', updated_at = NOW() WHERE id = $1 RETURNING *`,
    [id],
  );
  return getInvoiceDetail(tenantId, result!.id);
}

/**
 * Generate invoice line items from trip legs with rate card pricing.
 * Each leg becomes a separate line item with price from rate cards.
 * VAT is 15% and calculated at the invoice level.
 */
export async function generateInvoiceLinesFromTripLegs(
  tenantId: string,
  tripId: string,
  legs: Array<{
    legId: string;
    legCode: string | null;
    origin: string;
    destination: string;
    legDate: string | null;
    departureTime: string | null;
    pax_planned: number | null;
    required_vehicle_count: number | null;
    vehicle_type: string | null;
    route_type: string | null;
    pricePerVehicle: number | null;
    lineTotal: number | null;
    priced: boolean;
  }>
) {
  const lineItems: Array<{
    description: string;
    quantity: number;
    unit_price: number;
    total: number;
    trip_id: string;
  }> = [];

  for (const leg of legs) {
    if (!leg.priced || !leg.pricePerVehicle || !leg.lineTotal) continue;

    const vehicleCount = leg.required_vehicle_count || 1;
    const description = [
      leg.legCode || `Leg ${leg.legId}`,
      leg.origin,
      '→',
      leg.destination,
      leg.legDate,
      leg.departureTime,
      `Pax: ${leg.pax_planned || 0}`,
      `Vehicle: ${leg.vehicle_type || '—'}`,
    ].filter(Boolean).join(' - ');

    lineItems.push({
      description,
      quantity: vehicleCount,
      unit_price: leg.pricePerVehicle,
      total: leg.lineTotal,
      trip_id: tripId,
    });
  }

  return lineItems;
}

export async function refundInvoice(tenantId: string, id: string) {
  const invoice = await queryOne<InvoiceRow>(
    'SELECT id, status FROM invoices WHERE id = $1 AND tenant_id = $2 AND deleted_at IS NULL',
    [id, tenantId],
  );
  if (!invoice) throw new NotFoundError('Invoice not found');
  checkTransition(invoice.status, 'refunded');

  const result = await queryOne<InvoiceRow>(
    `UPDATE invoices SET status = 'refunded', updated_at = NOW() WHERE id = $1 RETURNING *`,
    [id],
  );
  return getInvoiceDetail(tenantId, result!.id);
}

export async function generateInvoicePdf(tenantId: string, id: string, companyName?: string): Promise<Buffer> {
  const invoice = await getInvoiceDetail(tenantId, id);
  const settings = await getTripSettings(tenantId);
  const sellerConfigured = Boolean(settings.sellerLegalName && settings.sellerVatNumber);
  const qrDataUrl = sellerConfigured ? await generateQRCode(tenantId, id) : null;

  return new Promise((resolve, reject) => {
    try {
      const doc = new PDFDocument({ margin: 50, size: 'A4' });
      const buffers: Buffer[] = [];
      doc.on('data', (chunk: Buffer) => buffers.push(chunk));
      doc.on('end', () => resolve(Buffer.concat(buffers)));

      const leftX = 50;
      let topY = 50;

      doc.fontSize(22).font('Helvetica-Bold').text('INVOICE', leftX, topY, { align: 'right' });
      topY += 40;

      doc.fontSize(8).font('Helvetica').fillColor('#666');
      doc.text(`Invoice #: ${invoice.invoiceNumber}`, { align: 'right' });
      doc.text(`Date: ${invoice.invoiceDate}`, { align: 'right' });
      doc.text(`Due Date: ${invoice.dueDate}`, { align: 'right' });
      doc.text(`Status: ${invoice.status.toUpperCase()}`, { align: 'right' });
      const pdfIncludesVat = invoice.priceIncludesVat ?? settings.priceIncludesVat ?? false;
      doc.text(`VAT: ${pdfIncludesVat ? 'included in prices' : 'added on top'}`, { align: 'right' });
      topY += 50;

      doc.fillColor('#000').fontSize(10).font('Helvetica-Bold');
      doc.text('Bill To:', leftX, topY);
      topY += 14;
      doc.font('Helvetica').fontSize(10);
      doc.text(invoice.customerName, leftX, topY);
      topY += 12;
      if (invoice.customerContact) {
        doc.text(invoice.customerContact);
        topY += 12;
      }
      topY += 20;

      const sellerName = settings.sellerLegalName || companyName;
      if (sellerName) {
        doc.fontSize(8).fillColor('#666').font('Helvetica');
        doc.text(`Seller: ${sellerName}`, doc.page.width - 200, 50, { width: 150, align: 'right' });
        if (settings.sellerVatNumber) {
          doc.text(`VAT: ${settings.sellerVatNumber}`, doc.page.width - 200, 62, { width: 150, align: 'right' });
        }
        if (settings.sellerAddress) {
          doc.text(settings.sellerAddress, doc.page.width - 200, 74, { width: 150, align: 'right' });
        }
      }

      doc.fillColor('#000');

      // Table header
      const tableTop = topY;
      const colX = [leftX, 250, 350, 420, 500];
      const colWidths = [200, 100, 70, 80, 70];
      doc.fontSize(9).font('Helvetica-Bold');
      doc.rect(leftX, tableTop, 500, 18).fill('#f3f4f6');
      doc.fillColor('#000');
      doc.text('Description', colX[0] + 4, tableTop + 4);
      doc.text('Qty', colX[1] + 4, tableTop + 4, { width: colWidths[1] - 8, align: 'right' });
      doc.text('Unit Price', colX[2] + 4, tableTop + 4, { width: colWidths[2] - 8, align: 'right' });
      doc.text('Total', colX[4] + 4, tableTop + 4, { width: colWidths[4] - 8, align: 'right' });

      let yPos = tableTop + 22;
      doc.font('Helvetica').fontSize(9);

      for (const line of invoice.lineItems) {
        doc.text(line.description, colX[0] + 4, yPos, { width: colWidths[0] - 8 });
        doc.text(String(line.quantity), colX[1] + 4, yPos, { width: colWidths[1] - 8, align: 'right' });
        doc.text(line.unitPrice.toFixed(2), colX[2] + 4, yPos, { width: colWidths[2] - 8, align: 'right' });
        doc.text(line.total.toFixed(2), colX[4] + 4, yPos, { width: colWidths[4] - 8, align: 'right' });
        yPos += 18;
      }

      // Totals
      yPos += 8;
      doc.font('Helvetica').fontSize(10);
      doc.text('Subtotal:', 380, yPos, { width: 80, align: 'right' });
      doc.text(invoice.subtotal.toFixed(2), 470, yPos, { width: 80, align: 'right' });
      yPos += 16;
      doc.text('Tax:', 380, yPos, { width: 80, align: 'right' });
      doc.text(invoice.taxAmount.toFixed(2), 470, yPos, { width: 80, align: 'right' });
      yPos += 16;
      doc.font('Helvetica-Bold').fontSize(12);
      doc.text('Total:', 380, yPos, { width: 80, align: 'right' });
      doc.text(invoice.total.toFixed(2), 470, yPos, { width: 80, align: 'right' });

      if (invoice.notes) {
        yPos += 30;
        doc.font('Helvetica').fontSize(9).fillColor('#666');
        doc.text(`Notes: ${invoice.notes}`, leftX, yPos);
      }

      if (qrDataUrl) {
        doc.image(qrDataUrl, leftX, Math.min(yPos + 20, doc.page.height - 140), { width: 90, height: 90 });
      }

      // ZATCA-compatible footer
      yPos = Math.max(yPos + 30, doc.page.height - 80);
      doc.fontSize(7).fillColor('#999').font('Helvetica');
      doc.text('Invoice generated by SEUM — Simplified Tax Invoice', leftX, yPos, { align: 'center' });
      doc.text(`Invoice #${invoice.invoiceNumber} | ${invoice.invoiceDate}`, leftX, yPos + 10, { align: 'center' });

      doc.end();
    } catch (err) {
      reject(err);
    }
  });
}

// Placeholder for sending — returns true to indicate "queued"
export async function sendInvoice(tenantId: string, id: string, channel: 'email' | 'whatsapp') {
  const invoice = await queryOne<InvoiceRow>(
    'SELECT id, status FROM invoices WHERE id = $1 AND tenant_id = $2 AND deleted_at IS NULL',
    [id, tenantId],
  );
  if (!invoice) throw new NotFoundError('Invoice not found');
  // In production, queue email/WhatsApp via notification service
  return { sent: true, channel, invoiceId: id };
}

/**
 * Generate a bilingual (English + Arabic) quotation PDF from trip data.
 * The quotation includes trip details, leg-by-leg breakdown, and VAT-inclusive pricing.
 */
export async function generateQuotationPdf(
  tenantId: string,
  tripId: string,
  companyName?: string
): Promise<Buffer> {
  // Fetch trip data directly (avoid circular import with tripService)
  const trip = await queryOne<any>(
    `SELECT t.*, r.name AS route_name, r.origin AS route_origin, r.destination AS route_destination,
            c.id AS agent_id, c.name AS agent_name, c.company_name AS agent_company_name,
            c.phone AS agent_phone, c.email AS agent_email
       FROM trips t
       LEFT JOIN routes r ON r.id = t.route_id
       LEFT JOIN customers c ON c.id = t.agent_id AND c.deleted_at IS NULL
      WHERE t.id = $1 AND t.tenant_id = $2 AND t.deleted_at IS NULL`,
    [tripId, tenantId]
  );
  if (!trip) throw new NotFoundError('Trip not found');

  // Fetch legs for the trip
  const legs = await query<any>(
    `SELECT tl.* FROM trip_legs tl WHERE tl.trip_id = $1 ORDER BY tl.leg_no`,
    [tripId]
  );

  // Generate quotation number
  const quotationNumber = await nextQuotationNumber(tenantId);
  const today = new Date().toISOString().slice(0, 10);
  const validUntil = new Date(Date.now() + 30 * 864e5).toISOString().slice(0, 10);

  // B19: use the same VAT basis as the invoice and trip finance card. The
  // selling price is gross when the company prices include VAT, otherwise net.
  const settings = await getTripSettings(tenantId);
  const vatRate = settings.vatRate ?? 15;
  const priceIncludesVat = settings.priceIncludesVat ?? false;
  const sellingPrice = Number(trip.selling_price || 0);
  const split = splitVat(sellingPrice, vatRate, priceIncludesVat);
  const subtotal = split.net;
  const vatAmount = split.vat;
  const total = split.total;
  const legsList = legs || [];
  const perLegPrice = subtotal > 0 && legsList.length > 0 ? subtotal / legsList.length : 0;

  return new Promise((resolve, reject) => {
    try {
      const doc = new PDFDocument({ margin: 50, size: 'A4' });
      const buffers: Buffer[] = [];
      doc.on('data', (chunk: Buffer) => buffers.push(chunk));
      doc.on('end', () => resolve(Buffer.concat(buffers)));

      const leftX = 50;
      let topY = 50;

      // ============================================================
      // ENGLISH SECTION
      // ============================================================
      doc.fontSize(20).font('Helvetica-Bold').text('QUOTATION', leftX, topY);
      doc.fontSize(10).font('Helvetica').fillColor('#666');
      doc.text(`Quotation #: ${quotationNumber}`, leftX, topY + 25);
      doc.text(`Date: ${today}`, leftX, topY + 38);
      doc.text(`Valid Until: ${validUntil}`, leftX, topY + 51);
      doc.text(`Trip #: ${trip.trip_number || trip.id.slice(0, 8)}`, leftX, topY + 64);
      topY += 90;

      // Customer info
      doc.fontSize(10).font('Helvetica-Bold').fillColor('#000');
      doc.text('Bill To:', leftX, topY);
      topY += 14;
      doc.font('Helvetica').fontSize(10);
      doc.text(trip.agent_company_name || trip.agent_name || 'Customer', leftX, topY);
      topY += 12;
      if (trip.agent_phone) {
        doc.text(trip.agent_phone);
        topY += 12;
      }
      topY += 20;

      // Trip details
      doc.font('Helvetica-Bold').fontSize(10);
      doc.text('Trip Details:', leftX, topY);
      topY += 14;
      doc.font('Helvetica').fontSize(10);
      doc.text(`Route: ${trip.route_name || trip.route_origin || ''} → ${trip.route_destination || ''}`, leftX, topY);
      topY += 12;
      doc.text(`Date: ${trip.scheduled_date}`, leftX, topY);
      topY += 12;
      doc.text(`Time: ${trip.scheduled_start_time || ''}`, leftX, topY);
      topY += 12;
      doc.text(`Passengers: ${trip.no_of_pax || 0}`, leftX, topY);
      topY += 12;
      doc.text(`Vehicle Type: ${trip.vehicle_type || '—'}`, leftX, topY);
      topY += 12;
      doc.text(`Vehicle Count: ${trip.vehicle_count || 1}`, leftX, topY);
      topY += 20;

      // Leg breakdown table
      doc.font('Helvetica-Bold').fontSize(10);
      doc.text('Leg Breakdown:', leftX, topY);
      topY += 14;

      const tableTop = topY;
      const colX = [leftX, 150, 220, 290, 360, 430];
      doc.fontSize(8).font('Helvetica-Bold');
      doc.rect(leftX, tableTop, 500, 18).fill('#f3f4f6');
      doc.fillColor('#000');
      doc.text('Leg', colX[0] + 4, tableTop + 4, { width: 70 });
      doc.text('Date', colX[1] + 4, tableTop + 4, { width: 70 });
      doc.text('Origin', colX[2] + 4, tableTop + 4, { width: 70 });
      doc.text('Destination', colX[3] + 4, tableTop + 4, { width: 70 });
      doc.text('Pax', colX[4] + 4, tableTop + 4, { width: 70, align: 'right' });
      doc.text('Price (SAR)', colX[5] + 4, tableTop + 4, { width: 70, align: 'right' });

      let yPos = tableTop + 22;
      doc.font('Helvetica').fontSize(8);
      for (const leg of legsList) {
        doc.text(leg.leg_code || `L${leg.leg_no}`, colX[0] + 4, yPos, { width: 70 });
        doc.text(leg.leg_date || '', colX[1] + 4, yPos, { width: 70 });
        doc.text(leg.origin || '', colX[2] + 4, yPos, { width: 70 });
        doc.text(leg.destination || '', colX[3] + 4, yPos, { width: 70 });
        doc.text(String(leg.pax_planned || 0), colX[4] + 4, yPos, { width: 70, align: 'right' });
        doc.text(perLegPrice.toFixed(2), colX[5] + 4, yPos, { width: 70, align: 'right' });
        yPos += 16;
      }

      // Totals
      yPos += 10;
      doc.font('Helvetica-Bold').fontSize(10);
      doc.text('Subtotal:', 380, yPos, { width: 80, align: 'right' });
      doc.text(subtotal.toFixed(2), 470, yPos, { width: 80, align: 'right' });
      yPos += 16;
      doc.text(`VAT (${vatRate}%):`, 380, yPos, { width: 80, align: 'right' });
      doc.text(vatAmount.toFixed(2), 470, yPos, { width: 80, align: 'right' });
      yPos += 16;
      doc.text('Total:', 380, yPos, { width: 80, align: 'right' });
      doc.text(total.toFixed(2), 470, yPos, { width: 80, align: 'right' });

      // ============================================================
      // ARABIC SECTION (new page)
      // ============================================================
      doc.addPage();
      topY = 50;

      doc.fontSize(20).font('Helvetica-Bold').text('عرض سعر', leftX, topY);
      doc.fontSize(10).font('Helvetica').fillColor('#666');
      doc.text(`رقم عرض السعر: ${quotationNumber}`, leftX, topY + 25);
      doc.text(`التاريخ: ${today}`, leftX, topY + 38);
      doc.text(`ساري حتى: ${validUntil}`, leftX, topY + 51);
      doc.text(`رقم الرحلة: ${trip.trip_number || trip.id.slice(0, 8)}`, leftX, topY + 64);
      topY += 90;

      // Customer info in Arabic
      doc.fontSize(10).font('Helvetica-Bold').fillColor('#000');
      doc.text('الفاتورة إلى:', leftX, topY);
      topY += 14;
      doc.font('Helvetica').fontSize(10);
      doc.text(trip.agent_company_name || trip.agent_name || 'العميل', leftX, topY);
      topY += 12;
      if (trip.agent_phone) {
        doc.text(trip.agent_phone);
        topY += 12;
      }
      topY += 20;

      // Trip details in Arabic
      doc.font('Helvetica-Bold').fontSize(10);
      doc.text('تفاصيل الرحلة:', leftX, topY);
      topY += 14;
      doc.font('Helvetica').fontSize(10);
      doc.text(`المسار: ${trip.route_name || ''} → ${trip.route_destination || ''}`, leftX, topY);
      topY += 12;
      doc.text(`التاريخ: ${trip.scheduled_date}`, leftX, topY);
      topY += 12;
      doc.text(`الوقت: ${trip.scheduled_start_time || ''}`, leftX, topY);
      topY += 12;
      doc.text(`عدد الركاب: ${trip.no_of_pax || 0}`, leftX, topY);
      topY += 12;
      doc.text(`نوع المركبة: ${trip.vehicle_type || '—'}`, leftX, topY);
      topY += 12;
      doc.text(`عدد المركبات: ${trip.vehicle_count || 1}`, leftX, topY);
      topY += 20;

      // Leg breakdown table in Arabic
      doc.font('Helvetica-Bold').fontSize(10);
      doc.text('تفصيل المراحل:', leftX, topY);
      topY += 14;

      const arTableTop = topY;
      doc.fontSize(8).font('Helvetica-Bold');
      doc.rect(leftX, arTableTop, 500, 18).fill('#f3f4f6');
      doc.fillColor('#000');
      doc.text('المرحلة', colX[0] + 4, arTableTop + 4, { width: 70 });
      doc.text('التاريخ', colX[1] + 4, arTableTop + 4, { width: 70 });
      doc.text('من', colX[2] + 4, arTableTop + 4, { width: 70 });
      doc.text('إلى', colX[3] + 4, arTableTop + 4, { width: 70 });
      doc.text('الركاب', colX[4] + 4, arTableTop + 4, { width: 70, align: 'right' });
      doc.text('السعر (ريال)', colX[5] + 4, arTableTop + 4, { width: 70, align: 'right' });

      let arYPos = arTableTop + 22;
      doc.font('Helvetica').fontSize(8);
      for (const leg of legsList) {
        doc.text(leg.leg_code || `L${leg.leg_no}`, colX[0] + 4, arYPos, { width: 70 });
        doc.text(leg.leg_date || '', colX[1] + 4, arYPos, { width: 70 });
        doc.text(leg.origin || '', colX[2] + 4, arYPos, { width: 70 });
        doc.text(leg.destination || '', colX[3] + 4, arYPos, { width: 70 });
        doc.text(String(leg.pax_planned || 0), colX[4] + 4, arYPos, { width: 70, align: 'right' });
        doc.text(perLegPrice.toFixed(2), colX[5] + 4, arYPos, { width: 70, align: 'right' });
        arYPos += 16;
      }

      // Arabic totals
      arYPos += 10;
      doc.font('Helvetica-Bold').fontSize(10);
      doc.text('المجموع الفرعي:', 380, arYPos, { width: 80, align: 'right' });
      doc.text(subtotal.toFixed(2), 470, arYPos, { width: 80, align: 'right' });
      arYPos += 16;
      doc.text(`ضريبة القيمة المضافة (${vatRate}%):`, 380, arYPos, { width: 80, align: 'right' });
      doc.text(vatAmount.toFixed(2), 470, arYPos, { width: 80, align: 'right' });
      arYPos += 16;
      doc.text('المجموع:', 380, arYPos, { width: 80, align: 'right' });
      doc.text(total.toFixed(2), 470, arYPos, { width: 80, align: 'right' });

      // Footer
      const footerY = doc.page.height - 60;
      doc.fontSize(7).fillColor('#999').font('Helvetica');
      doc.text('Quotation generated by SEUM — بilingual English / Arabic', leftX, footerY, { align: 'center' });
      doc.text(`Quotation #${quotationNumber} | ${today}`, leftX, footerY + 10, { align: 'center' });

      doc.end();
    } catch (err) {
      reject(err);
    }
  });
}

  /** Generate and persist a ZATCA TLV QR code for an invoice. */
  export async function generateQRCode(tenantId: string, invoiceId: string): Promise<string> {
    const invoice = await queryOne<any>(
      'SELECT id, invoice_number, invoice_date, total, tax_amount, customer_name FROM invoices WHERE id = $1 AND tenant_id = $2 AND deleted_at IS NULL',
      [invoiceId, tenantId]
    );
    if (!invoice) throw new NotFoundError('Invoice not found');

    const settings = await getTripSettings(tenantId);
    if (!settings.sellerLegalName || !settings.sellerVatNumber) {
      throw new CodedError(
        'ZATCA_SELLER_CONFIG_REQUIRED',
        422,
        'Seller legal name and VAT number must be configured by SEUM Super Admin before generating a ZATCA QR code.',
      );
    }

    const qrInput = {
      sellerName: settings.sellerLegalName,
      sellerVatNumber: settings.sellerVatNumber,
      timestamp: new Date().toISOString(),
      invoiceTotal: Number(invoice.total),
      vatTotal: Number(invoice.tax_amount),
    };
    const [dataUrl, payload] = await Promise.all([
      generateZatcaQrDataUrl(qrInput),
      Promise.resolve(buildZatcaTlvBase64(qrInput)),
    ]);

    await query(
      `UPDATE invoices SET qr_code = $1, zatca_status = 'qr_generated', updated_at = NOW() WHERE id = $2 AND tenant_id = $3`,
      [payload, invoiceId, tenantId]
    );
    return dataUrl;
  }

  /** Generate and persist UBL-style XML for the next Fatoora integration step. */
  export async function generateInvoiceXML(tenantId: string, invoiceId: string): Promise<string> {
    const invoice = await queryOne<any>(
      'SELECT id, invoice_number, invoice_date, total, tax_amount, customer_name FROM invoices WHERE id = $1 AND tenant_id = $2 AND deleted_at IS NULL',
      [invoiceId, tenantId]
    );
    if (!invoice) throw new NotFoundError('Invoice not found');

    const settings = await getTripSettings(tenantId);
    if (!settings.sellerLegalName || !settings.sellerVatNumber) {
      throw new CodedError(
        'ZATCA_SELLER_CONFIG_REQUIRED',
        422,
        'Seller legal name and VAT number must be configured by SEUM Super Admin before generating ZATCA XML.',
      );
    }

    const xml = buildInvoiceXml({
      invoiceNumber: invoice.invoice_number,
      issueDate: invoice.invoice_date,
      sellerName: settings.sellerLegalName,
      sellerVatNumber: settings.sellerVatNumber,
      sellerAddress: settings.sellerAddress,
      customerName: invoice.customer_name,
      timestamp: new Date().toISOString(),
      invoiceTotal: Number(invoice.total),
      vatTotal: Number(invoice.tax_amount),
      currency: 'SAR',
    });

    await query(
      `UPDATE invoices SET xml_payload = $1, zatca_status = 'xml_generated', updated_at = NOW() WHERE id = $2 AND tenant_id = $3`,
      [xml, invoiceId, tenantId]
    );
    return xml;
  }

  /** Submit the generated invoice XML to the configured Fatoora clearance endpoint. */
  export async function submitInvoiceForClearance(tenantId: string, invoiceId: string): Promise<any> {
    const settings = await getTripSettings(tenantId);
    if (!settings.fatooraApiUrl || !settings.fatooraClientId || !settings.fatooraClientSecret) {
      throw new CodedError(
        'FATOORA_CONFIG_REQUIRED',
        422,
        'Fatoora API URL, client ID, and client secret must be configured in Trip Settings before clearance submission.',
      );
    }

    const xml = await generateInvoiceXML(tenantId, invoiceId);
    const invoiceBase64 = Buffer.from(xml, 'utf8').toString('base64');
    const invoiceHash = createHash('sha256').update(xml, 'utf8').digest('base64');
    const basicAuth = Buffer.from(`${settings.fatooraClientId}:${settings.fatooraClientSecret}`, 'utf8').toString('base64');
    const endpoint = `${settings.fatooraApiUrl.replace(/\/$/, '')}/invoices/clearance`;

    const response = await fetch(endpoint, {
      method: 'POST',
      headers: {
        Authorization: `Basic ${basicAuth}`,
        Accept: 'application/json',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ invoiceHash, invoice: invoiceBase64 }),
    });
    const data = await response.json().catch(() => ({}));

    if (!response.ok) {
      await query(
        `UPDATE invoices SET zatca_status = 'clearance_failed', updated_at = NOW() WHERE id = $1 AND tenant_id = $2`,
        [invoiceId, tenantId]
      );
      throw new CodedError(
        'FATOORA_CLEARANCE_FAILED',
        response.status,
        (data as any).message || `Fatoora clearance failed with HTTP ${response.status}`,
      );
    }

    await query(
      `UPDATE invoices SET zatca_status = $1, updated_at = NOW() WHERE id = $2 AND tenant_id = $3`,
      [(data as any).status || 'submitted', invoiceId, tenantId]
    );
    return data;
  }

  /**
   * Get agent statement with ageing buckets.
   * Returns all invoices for an agent categorized by ageing bucket:
   * 0-30, 30-60, 60-90, 90+ days overdue.
   */
  export async function getAgentStatement(
    tenantId: string,
    agentId: string,
    asOfDate?: string
  ) {
    const asOf = asOfDate || new Date().toISOString().slice(0, 10);

    const rows = await query<any>(
      `SELECT i.*, i.invoice_date, i.total, i.paid_amount, i.status, i.due_date,
              c.name as agent_name, c.company_name as agent_company_name
         FROM invoices i
         LEFT JOIN customers c ON c.id = i.customer_id
        WHERE i.tenant_id = $1 AND i.customer_id = $2 AND i.deleted_at IS NULL
        ORDER BY i.invoice_date DESC`,
      [tenantId, agentId]
    );

    const buckets: Record<string, any[]> = {
      '0-30': [],
      '30-60': [],
      '60-90': [],
      '90+': [],
    };

    let totalOutstanding = 0;
    let totalOverdue = 0;

    for (const row of rows) {
      const dueDate = row.due_date ? new Date(row.due_date) : null;
      const asOfDateObj = new Date(asOf);
      const daysOverdue = dueDate ? Math.floor((asOfDateObj.getTime() - dueDate.getTime()) / (1000 * 60 * 60 * 24)) : 0;

      const rowData = {
        invoiceId: row.id,
        invoiceNumber: row.invoice_number,
        invoiceDate: row.invoice_date,
        dueDate: row.due_date,
        total: Number(row.total),
        paidAmount: Number(row.paid_amount || 0),
        outstanding: Number(row.total) - Number(row.paid_amount || 0),
        status: row.status,
        daysOverdue: Math.max(0, daysOverdue),
      };

      totalOutstanding += rowData.outstanding;

      if (daysOverdue <= 0) {
        buckets['0-30'].push(rowData);
      } else if (daysOverdue <= 30) {
        buckets['30-60'].push(rowData);
        totalOverdue += rowData.outstanding;
      } else if (daysOverdue <= 60) {
        buckets['60-90'].push(rowData);
        totalOverdue += rowData.outstanding;
      } else {
        buckets['90+'].push(rowData);
        totalOverdue += rowData.outstanding;
      }
    }

    return {
      agentId,
      asOfDate,
      totalOutstanding,
      totalOverdue,
      buckets,
    };
  }
