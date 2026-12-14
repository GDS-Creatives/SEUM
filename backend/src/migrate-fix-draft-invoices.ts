import { pool } from './db';
import { syncDraftInvoiceForTrip } from './services/tripService';

/**
 * B2 data fix (13 Dec 2026 report).
 *
 * Price changes now refresh the linked draft invoice (see
 * `syncDraftInvoiceForTrip`), but drafts created before that fix can still
 * carry old totals: INV-2026-0020 (4,500 vs trip 4,500/4,600),
 * INV-2026-0021 (6,000 vs trip 6,500), INV-2026-0017 (0 vs trip 2,500).
 *
 * This walks every draft invoice that references a trip and re-applies the
 * trip's current selling price to the trip's own lines, then recomputes the
 * invoice subtotal/VAT/total from all lines. Other lines are untouched.
 *
 * Idempotent: re-running writes the same numbers again.
 */
async function run() {
  console.log('Running B2 migration (sync draft invoices with trip selling prices)...');
  const client = await pool.connect();
  let updated = 0;
  let skipped = 0;
  let failed = 0;

  try {
    const drafts = await client.query(`
      SELECT i.id, i.tenant_id, i.invoice_number, i.subtotal, i.tax_amount, i.total,
             COALESCE(
               i.reference_trip_ids,
               ARRAY(
                 SELECT DISTINCT li.trip_id
                   FROM invoice_line_items li
                  WHERE li.invoice_id = i.id AND li.trip_id IS NOT NULL
               )
             ) AS trip_ids
        FROM invoices i
       WHERE i.status = 'draft'
         AND i.deleted_at IS NULL
         AND (
           i.reference_trip_ids IS NOT NULL
           OR EXISTS (
             SELECT 1 FROM invoice_line_items li
              WHERE li.invoice_id = i.id AND li.trip_id IS NOT NULL
           )
         )
       ORDER BY i.tenant_id, i.invoice_number
    `);

    console.log(`Found ${drafts.rows.length} draft invoice(s) linked to trips.`);

    for (const row of drafts.rows) {
      const tripIds: string[] = (row.trip_ids || []).filter(Boolean);
      if (!tripIds.length) {
        skipped++;
        continue;
      }

      let touched = false;
      for (const tripId of tripIds) {
        try {
          const changed = await syncDraftInvoiceForTrip(row.tenant_id, row.id, tripId);
          touched = touched || changed;
        } catch (err) {
          failed++;
          console.error(`  ${row.invoice_number}: trip ${tripId} failed —`, err);
        }
      }
      if (!touched) {
        skipped++;
        continue;
      }

      const after = await client.query(
        `SELECT subtotal, tax_amount, total FROM invoices WHERE id = $1`,
        [row.id],
      );
      const next = after.rows[0] || {};
      const changed = Number(next.subtotal) !== Number(row.subtotal)
        || Number(next.tax_amount) !== Number(row.tax_amount)
        || Number(next.total) !== Number(row.total);
      if (changed) {
        updated++;
        console.log(
          `  ${row.invoice_number}: ${row.subtotal} + ${row.tax_amount} = ${row.total}`
          + `  ->  ${next.subtotal} + ${next.tax_amount} = ${next.total}`,
        );
      } else {
        skipped++;
      }
    }

    console.log(`B2 migration done: ${updated} corrected, ${skipped} already correct/skipped, ${failed} failed.`);
  } finally {
    client.release();
    await pool.end();
  }

  if (failed > 0) process.exitCode = 1;
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
