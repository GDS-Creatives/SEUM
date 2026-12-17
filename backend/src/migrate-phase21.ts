import { pool } from './db';

/**
 * Phase 21 — D9: agent portal logins.
 *
 * Agents are existing company customers (`customers.is_company = true`). A user
 * login is linked to one agent through `users.agent_id`, and the `agent` role
 * grants the `agentSelfService` capability (own trips, leg status, invoices,
 * payments, manifest and invoice downloads).
 * Safe to re-run.
 */
const migration = `
INSERT INTO roles (name, description)
VALUES ('agent', 'Agent portal user linked to a company customer')
ON CONFLICT (name) DO NOTHING;

ALTER TABLE users ADD COLUMN IF NOT EXISTS agent_id UUID REFERENCES customers(id) ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS idx_users_agent ON users(agent_id);
`;

async function run() {
  console.log('Running Phase 21 migration (agent portal login linkage)...');
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query(migration);
    const role = await client.query(
      `SELECT name FROM roles WHERE name = 'agent'`
    );
    const columns = await client.query(`
      SELECT column_name, data_type, is_nullable
        FROM information_schema.columns
       WHERE table_name = 'users' AND column_name = 'agent_id'
    `);
    const indexes = await client.query(`
      SELECT indexname FROM pg_indexes
       WHERE tablename = 'users' AND indexname = 'idx_users_agent'
    `);
    await client.query('COMMIT');
    console.log('Phase 21 migration completed successfully.', {
      role: role.rows,
      columns: columns.rows,
      indexes: indexes.rows,
    });
  } catch (err) {
    await client.query('ROLLBACK');
    console.error('Phase 21 migration failed:', err);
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
