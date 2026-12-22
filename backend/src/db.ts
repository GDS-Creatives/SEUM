import { Pool, types } from 'pg';
import { config } from './config';

// Postgres DATE is a calendar date, not an instant. The default pg parser turns
// it into a JS Date at local midnight, which JSON-serializes to the previous day
// in positive UTC offsets (e.g. IST) and makes date-only forms drift by a day.
// Keep DATE columns as plain YYYY-MM-DD strings.
types.setTypeParser(1082, (value: string) => value);

// A request must never hang forever. If a query is stuck on a lock or a slow
// database, PostgreSQL cancels it after 30 s (SQLSTATE 57014) and the error
// handler returns a clear 503; the client-side query timeout is a second guard
// for a connection that stops answering altogether.
const statementTimeoutMs = parseInt(process.env.DB_STATEMENT_TIMEOUT_MS || '30000', 10);

export const pool = new Pool({
  host: config.db.host,
  port: config.db.port,
  database: config.db.database,
  user: config.db.user,
  password: config.db.password,
  ssl: config.db.ssl ? { rejectUnauthorized: false } : undefined,
  statement_timeout: statementTimeoutMs,
  query_timeout: statementTimeoutMs,
  connectionTimeoutMillis: 10000,
  // B16: the API talks to a remote database, so a cold connection costs a
  // ~1.5s TLS handshake while a warm pooled query is ~200ms. pg's default
  // 10s idle timeout destroys pooled connections during ordinary gaps between
  // requests, so the next request pays the handshake again (the reported
  // "fast at first, slow later" variance). Keep idle connections warm longer
  // and cap how many we hold open.
  idleTimeoutMillis: 30000,
  max: 10,
});

pool.on('error', (err) => {
  console.error('Unexpected database pool error:', err);
  process.exit(-1);
});

export async function query<T = any>(text: string, params?: any[]): Promise<T[]> {
  const result = await pool.query(text, params);
  return result.rows as T[];
}

export async function queryOne<T = any>(text: string, params?: any[]): Promise<T | null> {
  const result = await pool.query(text, params);
  return (result.rows[0] as T) || null;
}

export async function transaction<T>(fn: (client: any) => Promise<T>): Promise<T> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const result = await fn(client);
    await client.query('COMMIT');
    return result;
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}
