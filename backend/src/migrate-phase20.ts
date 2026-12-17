import { pool } from './db';

/**
 * Phase 20 — D8: partner (rented) companies, vehicles, drivers and per-leg cost.
 *
 * Partner vehicles are assigned to a leg through trip_leg_assignments (with
 * bus_id NULL and partner_vehicle_id set) so the existing per-vehicle passenger
 * allocation / manifest flow (D6) covers rented vehicles too. The agreed cost
 * per leg is stored on the assignment and feeds trip profitability.
 * Safe to re-run.
 */
const migration = `
CREATE TABLE IF NOT EXISTS partner_companies (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  name VARCHAR(255) NOT NULL,
  contact_name VARCHAR(255),
  contact_phone VARCHAR(50),
  contact_email VARCHAR(255),
  notes TEXT,
  is_active BOOLEAN NOT NULL DEFAULT true,
  created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW()
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_partner_companies_tenant_name
  ON partner_companies(tenant_id, LOWER(name));
CREATE INDEX IF NOT EXISTS idx_partner_companies_tenant
  ON partner_companies(tenant_id, is_active);

CREATE TABLE IF NOT EXISTS partner_vehicles (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  partner_company_id UUID NOT NULL REFERENCES partner_companies(id) ON DELETE CASCADE,
  plate_number VARCHAR(50) NOT NULL,
  vehicle_type VARCHAR(100),
  make VARCHAR(100),
  model VARCHAR(100),
  year INTEGER,
  capacity_seated INTEGER NOT NULL DEFAULT 0 CHECK (capacity_seated >= 0),
  notes TEXT,
  is_active BOOLEAN NOT NULL DEFAULT true,
  created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW()
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_partner_vehicles_tenant_plate
  ON partner_vehicles(tenant_id, partner_company_id, LOWER(plate_number));
CREATE INDEX IF NOT EXISTS idx_partner_vehicles_company
  ON partner_vehicles(tenant_id, partner_company_id);

CREATE TABLE IF NOT EXISTS partner_drivers (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  partner_company_id UUID NOT NULL REFERENCES partner_companies(id) ON DELETE CASCADE,
  name VARCHAR(255) NOT NULL,
  phone VARCHAR(50),
  license_number VARCHAR(100),
  license_expiry DATE,
  notes TEXT,
  is_active BOOLEAN NOT NULL DEFAULT true,
  created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_partner_drivers_company
  ON partner_drivers(tenant_id, partner_company_id);

ALTER TABLE trip_leg_assignments
  ADD COLUMN IF NOT EXISTS partner_company_id UUID REFERENCES partner_companies(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS partner_vehicle_id UUID REFERENCES partner_vehicles(id) ON DELETE RESTRICT,
  ADD COLUMN IF NOT EXISTS partner_driver_id UUID REFERENCES partner_drivers(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS partner_cost NUMERIC(12, 2),
  ADD COLUMN IF NOT EXISTS partner_currency VARCHAR(3) NOT NULL DEFAULT 'SAR';

ALTER TABLE trip_leg_assignments ALTER COLUMN bus_id DROP NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS idx_leg_assignments_partner_vehicle
  ON trip_leg_assignments(trip_leg_id, partner_vehicle_id)
  WHERE partner_vehicle_id IS NOT NULL;

ALTER TABLE trip_leg_assignments DROP CONSTRAINT IF EXISTS chk_leg_assignment_vehicle;
ALTER TABLE trip_leg_assignments ADD CONSTRAINT chk_leg_assignment_vehicle
  CHECK (bus_id IS NOT NULL OR partner_vehicle_id IS NOT NULL);
`;

async function run() {
  console.log('Running Phase 20 migration (partner companies, vehicles, drivers, leg costs)...');
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query(migration);
    const tables = await client.query(`
      SELECT table_name
        FROM information_schema.tables
       WHERE table_name IN ('partner_companies', 'partner_vehicles', 'partner_drivers')
       ORDER BY table_name
    `);
    const columns = await client.query(`
      SELECT column_name, data_type, is_nullable
        FROM information_schema.columns
       WHERE table_name = 'trip_leg_assignments'
         AND column_name IN ('bus_id', 'partner_company_id', 'partner_vehicle_id',
                             'partner_driver_id', 'partner_cost', 'partner_currency')
       ORDER BY column_name
    `);
    await client.query('COMMIT');
    console.log('Phase 20 migration completed successfully.', { tables: tables.rows, columns: columns.rows });
  } catch (err) {
    await client.query('ROLLBACK');
    console.error('Phase 20 migration failed:', err);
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
