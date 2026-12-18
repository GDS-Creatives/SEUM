import { query, queryOne } from '../db';
import { NotFoundError } from '../utils/errors';
import { splitVat } from '@seum/shared';
import { getTripSettings } from './companySettingsService';

const POSTED_INVOICE_STATUSES = ['issued', 'paid', 'overdue'];
const POSTED_EXPENSE_STATUSES = ['approved', 'reimbursed'];

interface TripProfitRow {
  id: string; tenant_id: string; route_id: string; bus_id: string;
  route_name: string; plate_number: string; driver_name: string;
  trip_type: string; scheduled_date: string; status: string;
  trip_number?: string | null; trip_title?: string | null; agent_name?: string | null;
  estimated_revenue: string;
  fuel_cost: string; maintenance_cost: string; toll_cost: string;
  total_expenses?: string; posted_revenue?: string; posted_expenses?: string;
  partner_cost?: string;
  invoice_count?: number; expense_count?: number;
}

function money(value: unknown): number {
  const n = parseFloat(String(value ?? '0'));
  return Number.isFinite(n) ? n : 0;
}

function mapProfit(r: TripProfitRow) {
  const estimatedRevenue = money(r.estimated_revenue);
  const invoiceCount = Number(r.invoice_count || 0);
  const postedRevenue = invoiceCount > 0 ? money(r.posted_revenue) : estimatedRevenue;
  const postedExpenses = money(r.posted_expenses ?? r.total_expenses);
  const profit = postedRevenue - postedExpenses;
  const margin = postedRevenue > 0 ? (profit / postedRevenue) * 100 : 0;
  return {
    id: r.id, tenantId: r.tenant_id, routeId: r.route_id, busId: r.bus_id,
    tripNumber: r.trip_number || null, tripTitle: r.trip_title || null, agentName: r.agent_name || null,
    routeName: r.route_name, plateNumber: r.plate_number, driverName: r.driver_name,
    tripType: r.trip_type, scheduledDate: r.scheduled_date, status: r.status,
    estimatedRevenue,
    postedRevenue,
    fuelCost: money(r.fuel_cost),
    maintenanceCost: money(r.maintenance_cost),
    tollCost: money(r.toll_cost),
    partnerCost: money(r.partner_cost),
    totalExpenses: postedExpenses,
    postedExpenses,
    invoiceCount: Number(r.invoice_count || 0),
    expenseCount: Number(r.expense_count || 0),
    profit,
    marginPercent: Math.round(margin * 100) / 100,
  };
}

/**
 * Posted revenue excludes VAT and drafts: only issued/paid/overdue invoices
 * count, and only the line totals (quantity × unit price) are summed.
 * Posted expenses are approved or reimbursed documents; reversed and pending
 * expenses are excluded.
 */
export async function listTripProfitability(
  tenantId: string, params: {
    status?: string; search?: string; startDate?: string; endDate?: string; routeId?: string; busId?: string;
    page: number; pageSize: number;
  },
) {
  const conditions: string[] = ['t.deleted_at IS NULL'];
  const values: any[] = [];
  let idx = 1;

  conditions.push(`t.tenant_id = $${idx}`); values.push(tenantId); idx++;
  if (params.status) { conditions.push(`t.status = $${idx}`); values.push(params.status); idx++; }
  if (params.search) {
    conditions.push(`(t.trip_number ILIKE $${idx} OR t.trip_title ILIKE $${idx})`);
    values.push(`%${params.search}%`);
    idx++;
  }
  if (params.startDate) { conditions.push(`t.scheduled_date >= $${idx}`); values.push(params.startDate); idx++; }
  if (params.endDate) { conditions.push(`t.scheduled_date <= $${idx}`); values.push(params.endDate); idx++; }
  if (params.routeId) { conditions.push(`t.route_id = $${idx}`); values.push(params.routeId); idx++; }
  if (params.busId) { conditions.push(`t.bus_id = $${idx}`); values.push(params.busId); idx++; }

  const where = conditions.join(' AND ');
  const offset = (params.page - 1) * params.pageSize;

  const countResult = await queryOne<{ count: string }>(
    `SELECT COUNT(*) FROM trips t WHERE ${where}`, values,
  );
  const total = parseInt(countResult?.count || '0', 10);

  const rows = await query<any>(
    `SELECT t.id, t.tenant_id, t.route_id, t.bus_id, t.scheduled_date, t.status,
            t.trip_number, t.trip_title, COALESCE(t.selling_price, t.estimated_revenue, 0)::text AS estimated_revenue,
            r.name AS route_name,
            b.plate_number,
            u.name AS driver_name,
            c.name AS agent_name,
            COALESCE(fuel.total, 0)::text AS fuel_cost,
            COALESCE(maintenance.total, 0)::text AS maintenance_cost,
            COALESCE(tolls.total, 0)::text AS toll_cost,
            COALESCE(rev.revenue, 0)::text AS posted_revenue,
            COALESCE(rev.invoice_count, 0)::int AS invoice_count,
            (COALESCE(exp.total, 0) + COALESCE(allowances.total, 0) + COALESCE(partner.total, 0))::text AS posted_expenses,
            COALESCE(partner.total, 0)::text AS partner_cost,
            COALESCE(exp.expense_count, 0)::int AS expense_count,
            COALESCE(pass.count, 0)::int AS passenger_count
     FROM trips t
     LEFT JOIN routes r ON r.id = t.route_id
     LEFT JOIN buses b ON b.id = t.bus_id
     LEFT JOIN users u ON u.id = t.driver_id
     LEFT JOIN customers c ON c.id = t.agent_id AND c.deleted_at IS NULL
     LEFT JOIN LATERAL (
       SELECT COALESCE(SUM(amount), 0) AS total FROM expenses
       WHERE trip_id = t.id AND expense_category = 'fuel'
         AND status IN ('approved', 'reimbursed') AND deleted_at IS NULL
     ) fuel ON true
     LEFT JOIN LATERAL (
       SELECT COALESCE(SUM(amount), 0) AS total FROM expenses
       WHERE trip_id = t.id AND expense_category = 'maintenance'
         AND status IN ('approved', 'reimbursed') AND deleted_at IS NULL
     ) maintenance ON true
     LEFT JOIN LATERAL (
       SELECT COALESCE(SUM(amount), 0) AS total FROM expenses
       WHERE trip_id = t.id AND expense_category = 'tolls'
         AND status IN ('approved', 'reimbursed') AND deleted_at IS NULL
     ) tolls ON true
     LEFT JOIN LATERAL (
       SELECT COALESCE(SUM(li.total), 0) AS revenue,
              COUNT(DISTINCT i.id)::int AS invoice_count
       FROM invoices i
       JOIN invoice_line_items li ON li.invoice_id = i.id
       WHERE i.tenant_id = t.tenant_id AND i.deleted_at IS NULL
         AND i.status IN ('issued', 'paid', 'overdue')
         AND (
           li.trip_id = t.id
           OR (
             li.trip_id IS NULL AND t.id = ANY(i.reference_trip_ids)
             AND NOT EXISTS (
               SELECT 1 FROM invoice_line_items z
               WHERE z.invoice_id = i.id AND z.trip_id = t.id
             )
           )
         )
     ) rev ON true
     LEFT JOIN LATERAL (
       SELECT COALESCE(SUM(e.amount), 0) AS total, COUNT(*)::int AS expense_count
       FROM expenses e
       WHERE e.tenant_id = t.tenant_id AND e.deleted_at IS NULL
         AND e.status IN ('approved', 'reimbursed') AND e.trip_id = t.id
     ) exp ON true
     LEFT JOIN LATERAL (
       SELECT COALESCE(SUM(da.amount), 0) AS total
       FROM driver_allowances da
       JOIN trip_legs allowance_leg ON allowance_leg.id = da.leg_id
       WHERE da.tenant_id = t.tenant_id AND allowance_leg.trip_id = t.id
         AND da.status IN ('pending', 'included', 'paid')
     ) allowances ON true
     LEFT JOIN LATERAL (
       SELECT COALESCE(SUM(pa.partner_cost), 0) AS total
       FROM trip_leg_assignments pa
       JOIN trip_legs partner_leg ON partner_leg.id = pa.trip_leg_id AND partner_leg.tenant_id = pa.tenant_id
       WHERE pa.tenant_id = t.tenant_id AND partner_leg.trip_id = t.id
         AND pa.partner_vehicle_id IS NOT NULL AND pa.partner_cost IS NOT NULL
     ) partner ON true
     LEFT JOIN LATERAL (
       SELECT COUNT(*) FROM trip_passengers WHERE trip_id = t.id
     ) pass ON true
     WHERE ${where}
     ORDER BY t.scheduled_date DESC, t.created_at DESC
     LIMIT $${idx} OFFSET $${idx + 1}`,
    [...values, params.pageSize, offset],
  );

  return {
    data: rows.map((r: any) => ({ ...mapProfit(r), passengerCount: r.passenger_count })),
    meta: { total, page: params.page, pageSize: params.pageSize },
  };
}

export async function getProfitAnalytics(tenantId: string, params: {
  startDate?: string; endDate?: string; groupBy?: 'route' | 'bus';
}) {
  const conditions: string[] = ['t.deleted_at IS NULL', `t.status = 'completed'`];
  const values: any[] = [];
  let idx = 1;

  conditions.push(`t.tenant_id = $${idx}`); values.push(tenantId); idx++;
  if (params.startDate) { conditions.push(`t.scheduled_date >= $${idx}`); values.push(params.startDate); idx++; }
  if (params.endDate) { conditions.push(`t.scheduled_date <= $${idx}`); values.push(params.endDate); idx++; }

  const where = conditions.join(' AND ');

  const revenueJoin = `
    LEFT JOIN LATERAL (
      SELECT COALESCE(SUM(li.total), 0) AS revenue
      FROM invoices i
      JOIN invoice_line_items li ON li.invoice_id = i.id
      WHERE i.tenant_id = t.tenant_id AND i.deleted_at IS NULL
        AND i.status IN ('issued', 'paid', 'overdue')
        AND (
          li.trip_id = t.id
          OR (
            li.trip_id IS NULL AND t.id = ANY(i.reference_trip_ids)
            AND NOT EXISTS (
              SELECT 1 FROM invoice_line_items z
              WHERE z.invoice_id = i.id AND z.trip_id = t.id
            )
          )
        )
    ) rev ON true
    LEFT JOIN LATERAL (
      SELECT COALESCE(SUM(e.amount), 0) AS total
      FROM expenses e
      WHERE e.tenant_id = t.tenant_id AND e.deleted_at IS NULL
        AND e.status IN ('approved', 'reimbursed') AND e.trip_id = t.id
    ) exp ON true
    LEFT JOIN LATERAL (
      SELECT COALESCE(SUM(pa.partner_cost), 0) AS total
      FROM trip_leg_assignments pa
      JOIN trip_legs partner_leg ON partner_leg.id = pa.trip_leg_id AND partner_leg.tenant_id = pa.tenant_id
      WHERE pa.tenant_id = t.tenant_id AND partner_leg.trip_id = t.id
        AND pa.partner_vehicle_id IS NOT NULL AND pa.partner_cost IS NOT NULL
    ) partner ON true`;

  const kpiRow = await queryOne<any>(
    `SELECT COUNT(*)::int AS trip_count,
            COALESCE(AVG(rev.revenue), 0)::text AS avg_revenue,
            COALESCE(AVG(rev.revenue - COALESCE(exp.total, 0) - COALESCE(partner.total, 0)), 0)::text AS avg_profit
     FROM trips t
     ${revenueJoin}
     WHERE ${where}`,
    values,
  );

  const groupField = params.groupBy === 'bus' ? 'b.plate_number' : 'r.name';
  const groupJoin = params.groupBy === 'bus'
    ? 'LEFT JOIN buses b ON b.id = t.bus_id'
    : 'LEFT JOIN routes r ON r.id = t.route_id';

  const groupRows = await query<any>(
    `SELECT ${groupField} AS label,
            COUNT(*)::int AS trip_count,
            COALESCE(SUM(rev.revenue), 0)::text AS total_revenue,
            COALESCE(SUM(rev.revenue - COALESCE(exp.total, 0) - COALESCE(partner.total, 0)), 0)::text AS total_profit
     FROM trips t
     ${groupJoin}
     ${revenueJoin}
     WHERE ${where}
     GROUP BY ${groupField}
     ORDER BY total_profit DESC`,
    values,
  );

  return {
    kpis: {
      tripCount: kpiRow?.trip_count || 0,
      avgRevenue: money(kpiRow?.avg_revenue),
      avgProfit: money(kpiRow?.avg_profit),
      avgMargin: money(kpiRow?.avg_revenue) > 0
        ? Math.round((money(kpiRow?.avg_profit) / money(kpiRow?.avg_revenue)) * 10000) / 100
        : 0,
    },
    breakdown: groupRows.map((r: any) => {
      const rev = money(r.total_revenue);
      const profit = money(r.total_profit);
      return {
        label: r.label,
        tripCount: r.trip_count,
        totalRevenue: rev,
        totalProfit: profit,
        marginPercent: rev > 0 ? Math.round((profit / rev) * 10000) / 100 : 0,
      };
    }),
  };
}

/**
 * Full finance view for the Trip Details screen: the trip serial number plus
 * every invoice and expense linked to the trip, with posted/draft flags.
 */
export async function getTripFinancials(tenantId: string, tripId: string) {
  const trip = await queryOne<any>(
    `SELECT t.id, t.trip_number, t.trip_title, t.scheduled_date, t.status, t.no_of_pax,
            t.selling_price, t.estimated_revenue, r.name AS route_name, b.plate_number, u.name AS driver_name
       FROM trips t
       LEFT JOIN routes r ON r.id = t.route_id
       LEFT JOIN buses b ON b.id = t.bus_id
       LEFT JOIN users u ON u.id = t.driver_id
      WHERE t.id = $1 AND t.tenant_id = $2 AND t.deleted_at IS NULL`,
    [tripId, tenantId],
  );
  if (!trip) throw new NotFoundError('Trip not found');

  // B15/B19: expected revenue and VAT use the same company VAT basis as the
  // invoice, trip estimate and quotation PDF.
  const settings = await getTripSettings(tenantId);
  const vatRate = settings.vatRate ?? 15;
  const priceIncludesVat = settings.priceIncludesVat ?? false;

  const invoiceRows = await query<any>(
    `SELECT i.id, i.invoice_number, i.customer_name, i.invoice_date, i.due_date,
            i.status, i.subtotal, i.tax_amount, i.total, i.paid_amount, i.price_includes_vat,
            COALESCE((
              SELECT SUM(li.total) FROM invoice_line_items li
               WHERE li.invoice_id = i.id
                 AND (
                   li.trip_id = $2
                   OR (
                     li.trip_id IS NULL
                     AND NOT EXISTS (
                       SELECT 1 FROM invoice_line_items z
                        WHERE z.invoice_id = i.id AND z.trip_id = $2
                     )
                   )
                 )
            ), i.subtotal)::text AS trip_revenue
       FROM invoices i
      WHERE i.tenant_id = $1 AND i.deleted_at IS NULL
        AND (
          i.id IN (SELECT invoice_id FROM invoice_line_items WHERE trip_id = $2)
          OR $2 = ANY(i.reference_trip_ids)
        )
      ORDER BY i.invoice_date DESC, i.created_at DESC`,
    [tenantId, tripId],
  );

  const expenseRows = await query<any>(
    `SELECT e.*, b.plate_number AS bus_plate, duser.name AS driver_name
       FROM expenses e
       LEFT JOIN buses b ON b.id = e.bus_id
       LEFT JOIN drivers d ON d.id = e.driver_id
       LEFT JOIN users duser ON duser.id = d.user_id
      WHERE e.tenant_id = $1 AND e.trip_id = $2 AND e.deleted_at IS NULL
      ORDER BY e.date DESC, e.created_at DESC`,
    [tenantId, tripId],
  );

  const allowanceRows = await query<any>(
    `SELECT da.*, u.name AS driver_name, tl.leg_code
       FROM driver_allowances da
       JOIN drivers d ON d.id = da.driver_id
       JOIN users u ON u.id = d.user_id
       JOIN trip_legs tl ON tl.id = da.leg_id
      WHERE da.tenant_id = $1 AND tl.trip_id = $2 AND da.deleted_at IS NULL
      ORDER BY da.created_at DESC`,
    [tenantId, tripId],
  );

  const partnerRows = await query<any>(
    `SELECT a.id, a.partner_cost, a.partner_currency, a.notes,
            tl.leg_code, tl.leg_no,
            pc.name AS partner_company_name, pv.plate_number,
            pd.name AS partner_driver_name
       FROM trip_leg_assignments a
       JOIN trip_legs tl ON tl.id = a.trip_leg_id AND tl.tenant_id = a.tenant_id
       LEFT JOIN partner_companies pc ON pc.id = a.partner_company_id
       LEFT JOIN partner_vehicles pv ON pv.id = a.partner_vehicle_id
       LEFT JOIN partner_drivers pd ON pd.id = a.partner_driver_id
      WHERE a.tenant_id = $1 AND tl.trip_id = $2
        AND a.partner_vehicle_id IS NOT NULL
      ORDER BY tl.leg_no, pv.plate_number`,
    [tenantId, tripId],
  );

  const invoices = invoiceRows.map((r: any) => {
    const posted = POSTED_INVOICE_STATUSES.includes(r.status);
    return {
      id: r.id,
      invoiceNumber: r.invoice_number,
      customerName: r.customer_name,
      invoiceDate: r.invoice_date,
      dueDate: r.due_date,
      status: r.status,
      posted,
      subtotal: money(r.subtotal),
      taxAmount: money(r.tax_amount),
      total: money(r.total),
      paidAmount: money(r.paid_amount),
      priceIncludesVat: r.price_includes_vat ?? null,
      revenueExVat: money(r.trip_revenue),
      tripSerialNumber: trip.trip_number,
    };
  });

  const expenses = expenseRows.map((r: any) => {
    const posted = POSTED_EXPENSE_STATUSES.includes(r.status);
    return {
      id: r.id,
      expenseCategory: r.expense_category,
      amount: money(r.amount),
      description: r.description,
      date: r.date,
      status: r.status,
      posted,
      busId: r.bus_id,
      busPlate: r.bus_plate,
      driverId: r.driver_id,
      driverName: r.driver_name,
      receiptUrl: r.receipt_url,
      tripSerialNumber: trip.trip_number,
    };
  });

  const allowances = allowanceRows.map((r: any) => {
    const posted = r.status === 'paid' || r.status === 'included';
    return {
      id: r.id,
      driverName: r.driver_name,
      legCode: r.leg_code,
      amount: money(r.amount),
      amountRaw: Number(r.amount || 0),
      status: r.status,
      posted,
    };
  });

  const partnerAssignments = (partnerRows || []).map((r: any) => ({
    id: r.id,
    legCode: r.leg_code,
    partnerCompanyName: r.partner_company_name,
    plateNumber: r.plate_number,
    driverName: r.partner_driver_name,
    cost: money(r.partner_cost),
    currency: r.partner_currency || 'SAR',
    notes: r.notes,
  }));

  const postedRevenue = invoices.filter((i) => i.posted).reduce((s, i) => s + i.revenueExVat, 0);
  const draftRevenue = invoices.filter((i) => i.status === 'draft').reduce((s, i) => s + i.revenueExVat, 0);
  const postedExpenses = expenses.filter((e) => e.posted).reduce((s, e) => s + e.amount, 0);
  const pendingExpenses = expenses.filter((e) => e.status === 'pending').reduce((s, e) => s + e.amount, 0);
  const postedVat = invoices.filter((i) => i.posted).reduce((s, i) => s + i.taxAmount, 0);
  const allInvoiceVat = invoices.reduce((s, i) => s + i.taxAmount, 0);
  const totalPaid = invoices.reduce((s, i) => s + Number(i.paidAmount || 0), 0);
  // Same allowance set as the profitability list: pending, included and paid.
  const totalAllowances = allowances
    .filter((a) => ['pending', 'included', 'paid'].includes(a.status))
    .reduce((s, a) => s + a.amountRaw, 0);
  const totalPartnerCosts = partnerAssignments.reduce((s, a) => s + a.cost, 0);

  // One revenue basis for both screens: posted invoices win; until then the
  // trip's selling price is the expected revenue (B3, 13 Dec report).
  // B15/B19: the selling price is entered on the company VAT basis, so the
  // expected revenue is its net part and the expected VAT is shown beside it.
  const expectedPrice = trip.selling_price !== null && trip.selling_price !== undefined
    ? money(trip.selling_price)
    : money(trip.estimated_revenue);
  const expectedSplit = splitVat(expectedPrice, vatRate, priceIncludesVat);
  const expectedRevenue = expectedSplit.net;
  const postedInvoiceCount = invoices.filter((i) => i.posted).length;
  const effectiveRevenue = postedInvoiceCount > 0
    ? postedRevenue
    : (expectedRevenue > 0 ? expectedRevenue : draftRevenue);
  const revenueBasis = postedInvoiceCount > 0 ? 'posted' : (effectiveRevenue > 0 ? 'expected' : 'none');
  // B15: while only drafts exist, show the invoices' VAT (matching the balance
  // due); with no invoice yet, show the expected VAT from the selling price.
  const vatTotal = postedInvoiceCount > 0
    ? postedVat
    : (invoices.length > 0 ? allInvoiceVat : expectedSplit.vat);
  const profit = effectiveRevenue - postedExpenses - totalAllowances - totalPartnerCosts;

  return {
    trip: {
      id: trip.id,
      tripNumber: trip.trip_number,
      tripTitle: trip.trip_title,
      scheduledDate: trip.scheduled_date,
      status: trip.status,
      noOfPax: trip.no_of_pax,
      sellingPrice: trip.selling_price !== null ? money(trip.selling_price) : null,
      routeName: trip.route_name,
      busPlate: trip.plate_number,
      driverName: trip.driver_name,
    },
    summary: {
      postedRevenue: Math.round(postedRevenue * 100) / 100,
      expectedRevenue: Math.round(expectedRevenue * 100) / 100,
      expectedVat: expectedSplit.vat,
      expectedTotal: expectedSplit.total,
      vatRate,
      priceIncludesVat,
      effectiveRevenue: Math.round(effectiveRevenue * 100) / 100,
      revenueBasis,
      postedExpenses: Math.round(postedExpenses * 100) / 100,
      totalAllowances: Math.round(totalAllowances * 100) / 100,
      partnerCosts: Math.round(totalPartnerCosts * 100) / 100,
      profit: Math.round(profit * 100) / 100,
      marginPercent: effectiveRevenue > 0 ? Math.round((profit / effectiveRevenue) * 10000) / 100 : 0,
      vatTotal: Math.round(vatTotal * 100) / 100,
      totalPaid: Math.round(totalPaid * 100) / 100,
      balanceDue: Math.round((invoices.reduce((s, i) => s + Number(i.total || 0), 0) - totalPaid) * 100) / 100,
      draftRevenue: Math.round(draftRevenue * 100) / 100,
      pendingExpenses: Math.round(pendingExpenses * 100) / 100,
      postedInvoiceCount: invoices.filter((i) => i.posted).length,
      draftInvoiceCount: invoices.filter((i) => i.status === 'draft').length,
      postedExpenseCount: expenses.filter((e) => e.posted).length,
      pendingExpenseCount: expenses.filter((e) => e.status === 'pending').length,
    },
    invoices,
    expenses,
    allowances,
    partnerAssignments,
  };
}

/**
 * Legacy trip-completion journal. Kept for backwards compatibility; trip
 * revenue is now posted when an invoice is issued so this is no longer called
 * from the trip lifecycle.
 */
export async function createProfitJournalEntry(tenantId: string, tripId: string) {
  const trip = await queryOne<any>(
    `SELECT t.id, t.estimated_revenue, t.scheduled_date,
            r.name AS route_name, b.plate_number
     FROM trips t
     LEFT JOIN routes r ON r.id = t.route_id
     LEFT JOIN buses b ON b.id = t.bus_id
     WHERE t.id = $1 AND t.tenant_id = $2 AND t.deleted_at IS NULL`,
    [tripId, tenantId],
  );
  if (!trip) return null;

  const revenue = parseFloat(trip.estimated_revenue || '0');
  if (revenue <= 0) return null;

  const revenueAccount = await queryOne<any>(
    `SELECT id FROM accounts WHERE tenant_id = $1 AND code = '4000' AND is_active = true AND deleted_at IS NULL`,
    [tenantId],
  );
  const arAccount = await queryOne<any>(
    `SELECT id FROM accounts WHERE tenant_id = $1 AND code = '1200' AND is_active = true AND deleted_at IS NULL`,
    [tenantId],
  );
  if (!revenueAccount || !arAccount) return null;

  const entryNumber = `AJ-${new Date().getFullYear()}-${String(Math.floor(Math.random() * 9999)).padStart(4, '0')}`;

  const entry = await queryOne<any>(
    `INSERT INTO journal_entries (tenant_id, entry_number, date, description, reference_type, reference_id, status, created_by)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8) RETURNING *`,
    [tenantId, entryNumber, trip.scheduled_date,
     `Auto-journal: Trip revenue ${trip.route_name || ''} ${trip.plate_number || ''}`,
     'trip', tripId, 'posted', null],
  );

  await query(
    `INSERT INTO journal_entry_lines (journal_entry_id, account_id, debit_amount, credit_amount, description)
     VALUES ($1, $2, $3, 0, 'Trip revenue'), ($1, $4, 0, $3, 'Accounts receivable - trip revenue')`,
    [entry!.id, arAccount.id, revenue, revenueAccount.id],
  );

  return entry?.id;
}
