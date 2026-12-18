import { pool } from './db';

/**
 * Phase 23 — C4: required invoice VAT columns on every environment.
 *
 * The broad historical phase12 migration is not a safe way to repair just this
 * schema on older databases, so this targeted, idempotent migration adds only
 * the columns used by current invoice create/update/read code.
 */
async function run() {
  console.log('Running Phase 23 migration (invoice VAT columns)...');
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query(`
      ALTER TABLE invoice_line_items ADD COLUMN IF NOT EXISTS vat_reason TEXT;
      ALTER TABLE invoices ADD COLUMN IF NOT EXISTS price_includes_vat BOOLEAN;
    `);
    const columns = await client.query(`
      SELECT table_name, column_name, data_type, is_nullable
        FROM information_schema.columns
       WHERE (table_name = 'invoice_line_items' AND column_name = 'vat_reason')
          OR (table_name = 'invoices' AND column_name = 'price_includes_vat')
       ORDER BY table_name, column_name
    `);
    if (columns.rowCount !== 2) {
      throw new Error(`Expected both VAT columns, found ${columns.rowCount}`);
    }
    await client.query('COMMIT');
    console.log('Phase 23 migration completed successfully.', { columns: columns.rows });
  } catch (err) {
    await client.query('ROLLBACK');
    console.error('Phase 23 migration failed:', err);
    throw err;
  } finally {
    client.release();
    await pool.end();
  }
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
