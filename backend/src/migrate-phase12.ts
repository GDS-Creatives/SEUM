import { pool } from './db';

/**
 * Phase 12 — SEUM Phase 2 foundation.
 *
 * Adds the data model required by the Phase 2 spec:
 *  - locations, company settings, seasons, rate cards, travel times
 *  - payments, credit notes, allowance rules, driver allowances
 *  - trip program/ops/closing status, vehicles_required
 *  - leg type, pickup_at, pax planned/actual, delay reason, location links
 *  - assignment seats/assigned_by/assigned_at/notified_at
 *  - invoice agent/trip links + line VAT columns
 *  - expense leg link + new categories + rejected status
 *  - driver iqama fields
 *
 * Safe to re-run: tables use IF NOT EXISTS, columns use IF NOT EXISTS,
 * constraints are dropped and recreated, backfills only touch NULL values.
 */
const migration = `
-- ============================================================
-- 1. LOCATIONS
-- ============================================================
CREATE TABLE IF NOT EXISTS locations (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  tenant_id UUID REFERENCES tenants(id) ON DELETE CASCADE,
  name_en VARCHAR(255) NOT NULL,
  name_ar VARCHAR(255),
  code VARCHAR(20),
  type VARCHAR(30) NOT NULL,
  city VARCHAR(100),
  parent_id UUID REFERENCES locations(id) ON DELETE SET NULL,
  lat NUMERIC(10, 7),
  lng NUMERIC(10, 7),
  pickup_point TEXT,
  exit_buffer_min INTEGER,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT chk_locations_type CHECK (type IN ('airport', 'terminal', 'hotel', 'station', 'ziyarah', 'other')),
  CONSTRAINT chk_locations_exit_buffer CHECK (exit_buffer_min IS NULL OR exit_buffer_min >= 0)
);

CREATE INDEX IF NOT EXISTS idx_locations_tenant ON locations(tenant_id);
CREATE INDEX IF NOT EXISTS idx_locations_type_city ON locations(type, city);

-- Added after the first release of this migration; ALTER keeps re-runs safe.
ALTER TABLE locations ADD COLUMN IF NOT EXISTS code VARCHAR(20);
CREATE UNIQUE INDEX IF NOT EXISTS uq_locations_global_code
  ON locations (code) WHERE tenant_id IS NULL AND code IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS uq_locations_tenant_code
  ON locations (tenant_id, code) WHERE tenant_id IS NOT NULL AND code IS NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS uq_locations_global_name
  ON locations (LOWER(name_en), type) WHERE tenant_id IS NULL;
CREATE UNIQUE INDEX IF NOT EXISTS uq_locations_tenant_name
  ON locations (tenant_id, LOWER(name_en), type) WHERE tenant_id IS NOT NULL;

-- ============================================================
-- 2. COMPANY SETTINGS
-- ============================================================
CREATE TABLE IF NOT EXISTS company_settings (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  setting_key VARCHAR(100) NOT NULL,
  value JSONB NOT NULL,
  updated_by UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (tenant_id, setting_key)
);

-- ============================================================
-- 3. SEASONS AND RATE CARDS
-- ============================================================
CREATE TABLE IF NOT EXISTS seasons (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  name VARCHAR(100) NOT NULL,
  start_date DATE NOT NULL,
  end_date DATE NOT NULL,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT chk_seasons_dates CHECK (end_date >= start_date)
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_seasons_tenant_name_dates
  ON seasons (tenant_id, name, start_date, end_date);

CREATE TABLE IF NOT EXISTS rate_cards (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  leg_type VARCHAR(20) NOT NULL,
  from_city VARCHAR(100) NOT NULL,
  to_city VARCHAR(100) NOT NULL,
  vehicle_type VARCHAR(100) NOT NULL,
  season_id UUID REFERENCES seasons(id) ON DELETE SET NULL,
  agent_id UUID REFERENCES customers(id) ON DELETE SET NULL,
  price_per_vehicle NUMERIC(12, 2) NOT NULL,
  currency VARCHAR(3) NOT NULL DEFAULT 'SAR',
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT chk_rate_cards_leg_type CHECK (leg_type IN ('arrival', 'departure', 'intercity', 'intracity', 'ziyarah')),
  CONSTRAINT chk_rate_cards_price CHECK (price_per_vehicle >= 0)
);

CREATE INDEX IF NOT EXISTS idx_rate_cards_lookup
  ON rate_cards(tenant_id, leg_type, from_city, to_city, vehicle_type);
CREATE INDEX IF NOT EXISTS idx_rate_cards_season ON rate_cards(season_id);
CREATE INDEX IF NOT EXISTS idx_rate_cards_agent ON rate_cards(agent_id);

-- ============================================================
-- 4. LOCATION TRAVEL TIMES (conflict windows)
-- ============================================================
CREATE TABLE IF NOT EXISTS location_travel_times (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  from_location_id UUID NOT NULL REFERENCES locations(id) ON DELETE CASCADE,
  to_location_id UUID NOT NULL REFERENCES locations(id) ON DELETE CASCADE,
  minutes INTEGER NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT chk_travel_minutes CHECK (minutes > 0),
  UNIQUE (tenant_id, from_location_id, to_location_id)
);

-- ============================================================
-- 5. PAYMENTS
-- ============================================================
CREATE TABLE IF NOT EXISTS payments (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  invoice_id UUID REFERENCES invoices(id) ON DELETE SET NULL,
  agent_id UUID REFERENCES customers(id) ON DELETE SET NULL,
  amount NUMERIC(12, 2) NOT NULL,
  method VARCHAR(30) NOT NULL DEFAULT 'bank_transfer',
  reference VARCHAR(255),
  received_at DATE NOT NULL DEFAULT CURRENT_DATE,
  notes TEXT,
  created_by UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT chk_payments_amount CHECK (amount > 0),
  CONSTRAINT chk_payments_target CHECK (invoice_id IS NOT NULL OR agent_id IS NOT NULL)
);

CREATE INDEX IF NOT EXISTS idx_payments_invoice ON payments(invoice_id);
CREATE INDEX IF NOT EXISTS idx_payments_agent ON payments(agent_id);
CREATE INDEX IF NOT EXISTS idx_payments_received ON payments(tenant_id, received_at);

-- ============================================================
-- 6. CREDIT NOTES
-- ============================================================
CREATE TABLE IF NOT EXISTS credit_notes (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  invoice_id UUID NOT NULL REFERENCES invoices(id) ON DELETE CASCADE,
  credit_note_number VARCHAR(50) NOT NULL,
  reason TEXT NOT NULL,
  subtotal NUMERIC(12, 2) NOT NULL DEFAULT 0,
  vat_amount NUMERIC(12, 2) NOT NULL DEFAULT 0,
  total NUMERIC(12, 2) NOT NULL DEFAULT 0,
  status VARCHAR(20) NOT NULL DEFAULT 'draft',
  issued_at TIMESTAMPTZ,
  created_by UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT chk_credit_notes_status CHECK (status IN ('draft', 'issued', 'applied', 'cancelled')),
  UNIQUE (tenant_id, credit_note_number)
);

CREATE INDEX IF NOT EXISTS idx_credit_notes_invoice ON credit_notes(invoice_id);

CREATE TABLE IF NOT EXISTS credit_note_lines (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  credit_note_id UUID NOT NULL REFERENCES credit_notes(id) ON DELETE CASCADE,
  invoice_line_id UUID REFERENCES invoice_line_items(id) ON DELETE SET NULL,
  description TEXT NOT NULL,
  qty NUMERIC(12, 2) NOT NULL DEFAULT 1,
  unit_price NUMERIC(12, 2) NOT NULL DEFAULT 0,
  vat_rate NUMERIC(5, 2) NOT NULL DEFAULT 15,
  vat_amount NUMERIC(12, 2) NOT NULL DEFAULT 0,
  total NUMERIC(12, 2) NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_credit_note_lines_note ON credit_note_lines(credit_note_id);

-- ============================================================
-- 7. DRIVER ALLOWANCES
-- ============================================================
CREATE TABLE IF NOT EXISTS allowance_rules (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  leg_type VARCHAR(20) NOT NULL,
  from_city VARCHAR(100),
  to_city VARCHAR(100),
  amount NUMERIC(12, 2) NOT NULL,
  overnight BOOLEAN,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT chk_allowance_rules_leg_type CHECK (leg_type IN ('arrival', 'departure', 'intercity', 'intracity', 'ziyarah')),
  CONSTRAINT chk_allowance_rules_amount CHECK (amount >= 0)
);

CREATE INDEX IF NOT EXISTS idx_allowance_rules_lookup
  ON allowance_rules(tenant_id, leg_type, from_city, to_city);

CREATE TABLE IF NOT EXISTS driver_allowances (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  driver_id UUID NOT NULL REFERENCES drivers(id) ON DELETE CASCADE,
  leg_id UUID NOT NULL REFERENCES trip_legs(id) ON DELETE CASCADE,
  amount NUMERIC(12, 2) NOT NULL,
  rule_id UUID REFERENCES allowance_rules(id) ON DELETE SET NULL,
  payroll_id UUID REFERENCES driver_payroll(id) ON DELETE SET NULL,
  status VARCHAR(20) NOT NULL DEFAULT 'pending',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  deleted_at TIMESTAMPTZ,
  CONSTRAINT chk_driver_allowances_status CHECK (status IN ('pending', 'included', 'paid', 'cancelled')),
  CONSTRAINT chk_driver_allowances_amount CHECK (amount >= 0),
  UNIQUE (leg_id, driver_id)
);
ALTER TABLE driver_allowances ADD COLUMN IF NOT EXISTS deleted_at TIMESTAMPTZ;

CREATE INDEX IF NOT EXISTS idx_driver_allowances_driver ON driver_allowances(driver_id, status);
CREATE INDEX IF NOT EXISTS idx_driver_allowances_payroll ON driver_allowances(payroll_id);

-- ============================================================
-- 8. TRIPS: PROGRAM / OPS / CLOSING STATUS
-- ============================================================
ALTER TABLE trips ADD COLUMN IF NOT EXISTS program_status VARCHAR(20);
ALTER TABLE trips ADD COLUMN IF NOT EXISTS ops_status VARCHAR(30);
ALTER TABLE trips ADD COLUMN IF NOT EXISTS closing_status VARCHAR(20);
ALTER TABLE trips ADD COLUMN IF NOT EXISTS vehicles_required INTEGER;
ALTER TABLE trips ADD COLUMN IF NOT EXISTS closed_at TIMESTAMPTZ;
ALTER TABLE trips ADD COLUMN IF NOT EXISTS closed_by UUID REFERENCES users(id) ON DELETE SET NULL;

-- Existing trips are already in operation; keep them visible in Dispatch.
-- New trips start as draft. Null-only backfill keeps this re-runnable.
UPDATE trips SET program_status = 'confirmed' WHERE program_status IS NULL;
ALTER TABLE trips ALTER COLUMN program_status SET DEFAULT 'draft';
ALTER TABLE trips ALTER COLUMN program_status SET NOT NULL;
-- Full program lifecycle: draft → quoted → confirmed → in_progress → completed → closed
ALTER TABLE trips DROP CONSTRAINT IF EXISTS chk_trips_program_status;
ALTER TABLE trips ADD CONSTRAINT chk_trips_program_status
  CHECK (program_status IN ('draft', 'quoted', 'confirmed', 'in_progress', 'completed', 'closed', 'cancelled'));

UPDATE trips SET closing_status = 'open' WHERE closing_status IS NULL;
ALTER TABLE trips ALTER COLUMN closing_status SET DEFAULT 'open';
ALTER TABLE trips ALTER COLUMN closing_status SET NOT NULL;
ALTER TABLE trips DROP CONSTRAINT IF EXISTS chk_trips_closing_status;
ALTER TABLE trips ADD CONSTRAINT chk_trips_closing_status
  CHECK (closing_status IN ('open', 'closed'));

UPDATE trips SET vehicles_required = COALESCE(vehicle_count, 1) WHERE vehicles_required IS NULL;
ALTER TABLE trips ALTER COLUMN vehicles_required SET DEFAULT 1;
ALTER TABLE trips ALTER COLUMN vehicles_required SET NOT NULL;
ALTER TABLE trips DROP CONSTRAINT IF EXISTS chk_trips_vehicles_required;
ALTER TABLE trips ADD CONSTRAINT chk_trips_vehicles_required
  CHECK (vehicles_required >= 1);

-- Unpriced flag: a trip is unpriced when no rate card matches its legs
ALTER TABLE trips ADD COLUMN IF NOT EXISTS unpriced BOOLEAN NOT NULL DEFAULT false;
CREATE INDEX IF NOT EXISTS idx_trips_unpriced ON trips(unpriced) WHERE unpriced = true;

-- Derive the initial operational status from the legs (null-only).
UPDATE trips t
   SET ops_status = sub.status
  FROM (
    SELECT t2.id,
           CASE
             WHEN COUNT(tl.id) = 0 THEN 'confirmed'
             WHEN COUNT(tl.id) FILTER (WHERE tl.status = 'cancelled') = COUNT(tl.id) THEN 'cancelled'
             WHEN COUNT(tl.id) FILTER (WHERE tl.status IN ('en_route', 'at_pickup', 'picked_up')) > 0 THEN 'in_progress'
             WHEN COUNT(tl.id) FILTER (WHERE tl.status = 'completed') > 0
                  AND COUNT(tl.id) FILTER (WHERE tl.status NOT IN ('completed', 'cancelled')) = 0
               THEN 'completed_waiting_closing'
             ELSE 'confirmed'
           END AS status
      FROM trips t2
      LEFT JOIN trip_legs tl ON tl.trip_id = t2.id
     GROUP BY t2.id
  ) sub
 WHERE t.id = sub.id
   AND t.ops_status IS NULL;

ALTER TABLE trips ALTER COLUMN ops_status SET DEFAULT 'confirmed';
ALTER TABLE trips ALTER COLUMN ops_status SET NOT NULL;
ALTER TABLE trips DROP CONSTRAINT IF EXISTS chk_trips_ops_status;
ALTER TABLE trips ADD CONSTRAINT chk_trips_ops_status
  CHECK (ops_status IN ('confirmed', 'in_progress', 'completed_waiting_closing', 'cancelled'));

CREATE INDEX IF NOT EXISTS idx_trips_program_status ON trips(tenant_id, program_status);
CREATE INDEX IF NOT EXISTS idx_trips_ops_status ON trips(tenant_id, ops_status);
CREATE INDEX IF NOT EXISTS idx_trips_closing_status ON trips(tenant_id, closing_status);

-- ============================================================
-- 9. TRIP LEGS: TYPE, PICKUP, PAX, LOCATIONS, DELAY
-- ============================================================
ALTER TABLE trip_legs ADD COLUMN IF NOT EXISTS leg_type VARCHAR(20);
ALTER TABLE trip_legs ADD COLUMN IF NOT EXISTS origin_location_id UUID REFERENCES locations(id) ON DELETE SET NULL;
ALTER TABLE trip_legs ADD COLUMN IF NOT EXISTS destination_location_id UUID REFERENCES locations(id) ON DELETE SET NULL;
ALTER TABLE trip_legs ADD COLUMN IF NOT EXISTS pickup_at TIMESTAMPTZ;
ALTER TABLE trip_legs ADD COLUMN IF NOT EXISTS source_ref VARCHAR(255);
ALTER TABLE trip_legs ADD COLUMN IF NOT EXISTS pax_planned INTEGER;
ALTER TABLE trip_legs ADD COLUMN IF NOT EXISTS pax_actual INTEGER;
ALTER TABLE trip_legs ADD COLUMN IF NOT EXISTS delay_reason TEXT;
ALTER TABLE trip_legs ADD COLUMN IF NOT EXISTS pre_delay_status VARCHAR(30);
ALTER TABLE trip_legs ADD COLUMN IF NOT EXISTS estimated_at TIMESTAMPTZ;
ALTER TABLE trip_legs ADD COLUMN IF NOT EXISTS at_pickup_at TIMESTAMPTZ;
ALTER TABLE trip_legs ADD COLUMN IF NOT EXISTS picked_up_at TIMESTAMPTZ;
ALTER TABLE trip_legs ADD COLUMN IF NOT EXISTS cancel_reason TEXT;
ALTER TABLE trip_legs ADD COLUMN IF NOT EXISTS flight_number VARCHAR(50);
ALTER TABLE trip_legs ADD COLUMN IF NOT EXISTS flight_airline VARCHAR(100);
ALTER TABLE trip_legs ADD COLUMN IF NOT EXISTS landing_time TIMESTAMPTZ;

UPDATE trip_legs
   SET leg_type = CASE route_type
     WHEN 'arrival' THEN 'arrival'
     WHEN 'departure' THEN 'departure'
     WHEN 'intercity' THEN 'intercity'
     WHEN 'intracity' THEN 'intracity'
     WHEN 'ziyarah' THEN 'ziyarah'
     WHEN 'transfer' THEN 'intercity'
   END
 WHERE leg_type IS NULL
   AND route_type IS NOT NULL;

UPDATE trip_legs
   SET pickup_at = (leg_date + departure_time) AT TIME ZONE 'Asia/Riyadh'
 WHERE pickup_at IS NULL
   AND departure_time IS NOT NULL;

UPDATE trip_legs tl
   SET pax_planned = t.no_of_pax
  FROM trips t
 WHERE tl.trip_id = t.id
   AND tl.pax_planned IS NULL
   AND t.no_of_pax IS NOT NULL;

UPDATE trip_legs
   SET source_ref = src_id
 WHERE source_ref IS NULL
   AND src_id IS NOT NULL;

ALTER TABLE trip_legs DROP CONSTRAINT IF EXISTS chk_trip_legs_status;
ALTER TABLE trip_legs ADD CONSTRAINT chk_trip_legs_status
  CHECK (status IN ('scheduled', 'assigned', 'en_route', 'at_pickup', 'picked_up', 'delayed', 'completed', 'cancelled'));

ALTER TABLE trip_legs DROP CONSTRAINT IF EXISTS chk_trip_legs_leg_type;
ALTER TABLE trip_legs ADD CONSTRAINT chk_trip_legs_leg_type
  CHECK (leg_type IS NULL OR leg_type IN ('arrival', 'departure', 'intercity', 'intracity', 'ziyarah'));

-- Legs whose saved assignments already cover the requirement start as assigned.
UPDATE trip_legs tl
   SET status = 'assigned'
 WHERE tl.status = 'scheduled'
   AND (SELECT COUNT(*) FROM trip_leg_assignments a WHERE a.trip_leg_id = tl.id)
       >= COALESCE(tl.required_vehicle_count, 1)
   AND NOT EXISTS (
     SELECT 1 FROM trip_leg_assignments a
      WHERE a.trip_leg_id = tl.id AND a.driver_id IS NULL
   );

CREATE INDEX IF NOT EXISTS idx_trip_legs_leg_type ON trip_legs(tenant_id, leg_type);
CREATE INDEX IF NOT EXISTS idx_trip_legs_pickup_at ON trip_legs(tenant_id, pickup_at);
CREATE INDEX IF NOT EXISTS idx_trip_legs_origin_location ON trip_legs(origin_location_id);
CREATE INDEX IF NOT EXISTS idx_trip_legs_destination_location ON trip_legs(destination_location_id);

-- ============================================================
-- 10. ASSIGNMENTS: SEATS, AUDIT FIELDS
-- ============================================================
ALTER TABLE trip_leg_assignments ADD COLUMN IF NOT EXISTS seats INTEGER;
ALTER TABLE trip_leg_assignments ADD COLUMN IF NOT EXISTS assigned_by UUID REFERENCES users(id) ON DELETE SET NULL;
ALTER TABLE trip_leg_assignments ADD COLUMN IF NOT EXISTS assigned_at TIMESTAMPTZ;
ALTER TABLE trip_leg_assignments ADD COLUMN IF NOT EXISTS notified_at TIMESTAMPTZ;
ALTER TABLE trip_leg_assignments ADD COLUMN IF NOT EXISTS capacity_override_reason TEXT;

UPDATE trip_leg_assignments a
   SET assigned_at = a.created_at
 WHERE a.assigned_at IS NULL;

UPDATE trip_leg_assignments a
   SET seats = b.capacity_seated
  FROM buses b
 WHERE a.bus_id = b.id
   AND a.seats IS NULL;

ALTER TABLE trip_leg_assignments ALTER COLUMN assigned_at SET DEFAULT NOW();
ALTER TABLE trip_leg_assignments ALTER COLUMN assigned_at SET NOT NULL;

CREATE INDEX IF NOT EXISTS idx_leg_assignments_notified ON trip_leg_assignments(notified_at);

-- ============================================================
-- 11. INVOICES: AGENT/TRIP LINKS, E-INVOICE, VAT LINES
-- ============================================================
ALTER TABLE invoices ADD COLUMN IF NOT EXISTS agent_id UUID REFERENCES customers(id) ON DELETE SET NULL;
ALTER TABLE invoices ADD COLUMN IF NOT EXISTS trip_id UUID REFERENCES trips(id) ON DELETE SET NULL;
ALTER TABLE invoices ADD COLUMN IF NOT EXISTS qr_code TEXT;
ALTER TABLE invoices ADD COLUMN IF NOT EXISTS xml_payload TEXT;
ALTER TABLE invoices ADD COLUMN IF NOT EXISTS zatca_status VARCHAR(30);

CREATE INDEX IF NOT EXISTS idx_invoices_agent ON invoices(agent_id);
CREATE INDEX IF NOT EXISTS idx_invoices_trip ON invoices(trip_id);

ALTER TABLE invoices DROP CONSTRAINT IF EXISTS invoices_status_check;
ALTER TABLE invoices ADD CONSTRAINT invoices_status_check
  CHECK (status IN ('draft', 'issued', 'partially_paid', 'paid', 'overdue', 'cancelled', 'refunded'));

ALTER TABLE invoice_line_items ADD COLUMN IF NOT EXISTS leg_id UUID REFERENCES trip_legs(id) ON DELETE SET NULL;
ALTER TABLE invoice_line_items ADD COLUMN IF NOT EXISTS vat_rate NUMERIC(5, 2);
ALTER TABLE invoice_line_items ADD COLUMN IF NOT EXISTS vat_amount NUMERIC(12, 2);
ALTER TABLE invoice_line_items ADD COLUMN IF NOT EXISTS vat_reason TEXT;

CREATE INDEX IF NOT EXISTS idx_invoice_lines_leg ON invoice_line_items(leg_id);

-- Historical lines keep NULL vat_rate/vat_amount; they must not be rewritten.
-- New Phase 2 lines set 15% and the computed amount.

-- ============================================================
-- 12. EXPENSES: LEG LINK, NEW CATEGORIES, REJECTED
-- ============================================================
ALTER TABLE expenses ADD COLUMN IF NOT EXISTS leg_id UUID REFERENCES trip_legs(id) ON DELETE SET NULL;
ALTER TABLE expenses ADD COLUMN IF NOT EXISTS rejection_reason TEXT;

CREATE INDEX IF NOT EXISTS idx_expenses_leg ON expenses(leg_id);

ALTER TABLE expenses DROP CONSTRAINT IF EXISTS expenses_expense_category_check;
ALTER TABLE expenses ADD CONSTRAINT expenses_expense_category_check
  CHECK (expense_category IN (
    'fuel', 'maintenance', 'salary', 'tolls', 'parking', 'permits', 'insurance',
    'utilities', 'office', 'accommodation', 'meals', 'driver_allowance', 'other'
  ));

ALTER TABLE expenses DROP CONSTRAINT IF EXISTS expenses_status_check;
ALTER TABLE expenses ADD CONSTRAINT expenses_status_check
  CHECK (status IN ('pending', 'approved', 'rejected', 'reimbursed', 'reversed'));

-- ============================================================
-- 13. DRIVERS: IQAMA
-- ============================================================
ALTER TABLE drivers ADD COLUMN IF NOT EXISTS iqama_number VARCHAR(50);
ALTER TABLE drivers ADD COLUMN IF NOT EXISTS iqama_expiry DATE;

CREATE INDEX IF NOT EXISTS idx_drivers_iqama_expiry ON drivers(iqama_expiry);

-- ============================================================
-- 14. DEFAULT COMPANY SETTINGS (one JSON object per tenant)
-- ============================================================
INSERT INTO company_settings (tenant_id, setting_key, value)
SELECT t.id,
       'trip',
       '{
         "exitBufferMin": { "JED": 90, "MED": 60, "default": 60 },
         "checkInMin": { "international": 240, "domestic": 120 },
         "seatCapacity": { "Bus": 45, "Coaster": 22, "Hiace": 11, "Staria": 8, "GMC": 6, "Sedan": 4 },
         "legStartWindowMin": 180,
         "maxDrivingHoursPerDay": 10,
         "minRestHours": 8,
         "breakWarningHours": 4.5,
         "licenseWarningDays": 30,
         "unassignedAlertHours": 12,
         "timezone": "Asia/Riyadh"
       }'::jsonb
  FROM tenants t
 WHERE NOT EXISTS (
   SELECT 1 FROM company_settings cs
    WHERE cs.tenant_id = t.id AND cs.setting_key = 'trip'
 );
`;

async function run() {
  console.log('Running Phase 12 migration (SEUM Phase 2 foundation)...');
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query(migration);

    const checks = await client.query(`
      SELECT
        (SELECT COUNT(*)::int FROM trips WHERE program_status IS NULL) AS trips_null_program,
        (SELECT COUNT(*)::int FROM trips WHERE ops_status IS NULL) AS trips_null_ops,
        (SELECT COUNT(*)::int FROM trips WHERE closing_status IS NULL) AS trips_null_closing,
        (SELECT COUNT(*)::int FROM trips WHERE vehicles_required IS NULL) AS trips_null_vehicles,
        (SELECT COUNT(*)::int FROM trip_legs WHERE leg_type IS NULL AND route_type IS NOT NULL) AS legs_null_type,
        (SELECT COUNT(*)::int FROM trip_legs WHERE pickup_at IS NULL AND departure_time IS NOT NULL) AS legs_null_pickup,
        (SELECT COUNT(*)::int FROM trip_leg_assignments WHERE assigned_at IS NULL) AS assignments_null_assigned_at,
        (SELECT COUNT(*)::int FROM locations) AS locations,
        (SELECT COUNT(*)::int FROM company_settings) AS settings,
        (SELECT COUNT(*)::int FROM rate_cards) AS rate_cards
    `);
    const c = checks.rows[0];

    if (c.trips_null_program > 0) throw new Error(`${c.trips_null_program} trips have no program_status`);
    if (c.trips_null_ops > 0) throw new Error(`${c.trips_null_ops} trips have no ops_status`);
    if (c.trips_null_closing > 0) throw new Error(`${c.trips_null_closing} trips have no closing_status`);
    if (c.trips_null_vehicles > 0) throw new Error(`${c.trips_null_vehicles} trips have no vehicles_required`);
    if (c.legs_null_type > 0) throw new Error(`${c.legs_null_type} legs have no leg_type`);
    if (c.legs_null_pickup > 0) throw new Error(`${c.legs_null_pickup} legs have no pickup_at`);
    if (c.assignments_null_assigned_at > 0) throw new Error(`${c.assignments_null_assigned_at} assignments have no assigned_at`);

    await client.query('COMMIT');

    console.log('Phase 12 migration completed successfully.');
    console.log('  trips with program status:   ', c.trips_null_program === 0 ? 'all' : `${c.trips_null_program} missing`);
    console.log('  trips with ops status:       ', c.trips_null_ops === 0 ? 'all' : `${c.trips_null_ops} missing`);
    console.log('  legs with leg_type:          ', c.legs_null_type === 0 ? 'all' : `${c.legs_null_type} missing`);
    console.log('  legs with pickup_at:         ', c.legs_null_pickup === 0 ? 'all' : `${c.legs_null_pickup} missing`);
    console.log('  locations:                   ', c.locations);
    console.log('  company settings rows:       ', c.settings);
    console.log('  rate cards:                  ', c.rate_cards);
  } catch (err) {
    await client.query('ROLLBACK');
    console.error('Phase 12 migration failed:', err);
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
