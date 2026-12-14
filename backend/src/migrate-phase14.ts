import { pool } from './db';

/**
 * Phase 14 — C4 (13 Dec report): VAT inclusive/exclusive per invoice.
 *
 * `NULL`  → invoice follows the company setting (historical rows).
 * `TRUE`  → the entered unit prices already include VAT; VAT is backed out.
 * `FALSE` → the entered unit prices are net; VAT is added on top.
 *
 * Safe to re-run.
 */
const migration = `
ALTER TABLE invoices
  ADD COLUMN IF NOT EXISTS price_includes_vat BOOLEAN;

COMMENT ON COLUMN invoices.price_includes_vat IS
  'NULL = follow company setting; TRUE = unit prices include VAT; FALSE = VAT added on top';
`;

async function run() {
  console.log('Running Phase 14 migration (per-invoice VAT inclusive/exclusive)...');
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query(migration);

    const check = await client.query(`
      SELECT column_name, is_nullable, data_type
        FROM information_schema.columns
       WHERE table_name = 'invoices' AND column_name = 'price_includes_vat'
    `);

    await client.query('COMMIT');

    console.log('Phase 14 migration completed successfully.');
    for (const row of check.rows) {
      console.log(`  invoices.price_includes_vat: ${row.data_type} nullable=${row.is_nullable}`);
    }
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
    await pool.end();
  }
}

run().catch((err) => {
  console.error('Phase 14 migration failed:', err);
  process.exit(1);
});
