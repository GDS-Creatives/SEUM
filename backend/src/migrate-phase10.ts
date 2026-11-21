import { pool } from './db';

const migration = `
-- ============================================================
-- PHASE 10: LEG-LEVEL DISPATCH, ASSIGNMENTS, PROGRESS
-- ============================================================

-- ─── trip_legs: per-leg status, vehicle requirement, auto-generation tracking ───
ALTER TABLE trip_legs ADD COLUMN IF NOT EXISTS status VARCHAR(20) NOT NULL DEFAULT 'scheduled';
ALTER TABLE trip_legs ADD COLUMN IF NOT EXISTS required_vehicle_count INTEGER;
ALTER TABLE trip_legs ADD COLUMN IF NOT EXISTS vehicle_type VARCHAR(100);
ALTER TABLE trip_legs ADD COLUMN IF NOT EXISTS source VARCHAR(20);
ALTER TABLE trip_legs ADD COLUMN IF NOT EXISTS src_id VARCHAR(255);
ALTER TABLE trip_legs ADD COLUMN IF NOT EXISTS auto_key VARCHAR(255);
ALTER TABLE trip_legs ADD COLUMN IF NOT EXISTS auto_sig VARCHAR(255);
ALTER TABLE trip_legs ADD COLUMN IF NOT EXISTS started_at TIMESTAMP WITH TIME ZONE;
ALTER TABLE trip_legs ADD COLUMN IF NOT EXISTS completed_at TIMESTAMP WITH TIME ZONE;

ALTER TABLE trip_legs DROP CONSTRAINT IF EXISTS chk_trip_legs_status;
ALTER TABLE trip_legs ADD CONSTRAINT chk_trip_legs_status
  CHECK (status IN ('scheduled', 'en_route', 'completed', 'cancelled'));

-- Auto legs use transfer/ziyarah route types in addition to the original four.
ALTER TABLE trip_legs DROP CONSTRAINT IF EXISTS chk_trip_legs_route_type;
ALTER TABLE trip_legs ADD CONSTRAINT chk_trip_legs_route_type
  CHECK (route_type IS NULL OR route_type IN ('arrival', 'departure', 'intercity', 'intracity', 'transfer', 'ziyarah'));

-- Backfill per-leg requirements from the parent trip (safe to re-run).
UPDATE trip_legs tl
   SET required_vehicle_count = COALESCE(tl.required_vehicle_count, t.vehicle_count),
       vehicle_type = COALESCE(tl.vehicle_type, t.vehicle_type)
  FROM trips t
 WHERE tl.trip_id = t.id
   AND (tl.required_vehicle_count IS NULL OR tl.vehicle_type IS NULL);

-- ─── trip_leg_assignments: multiple buses + drivers per leg ───
CREATE TABLE IF NOT EXISTS trip_leg_assignments (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  trip_leg_id UUID NOT NULL REFERENCES trip_legs(id) ON DELETE CASCADE,
  bus_id UUID NOT NULL REFERENCES buses(id) ON DELETE RESTRICT,
  driver_id UUID REFERENCES users(id) ON DELETE SET NULL,
  notes TEXT,
  created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
  UNIQUE(trip_leg_id, bus_id)
);

CREATE INDEX IF NOT EXISTS idx_leg_assignments_tenant ON trip_leg_assignments(tenant_id);
CREATE INDEX IF NOT EXISTS idx_leg_assignments_leg ON trip_leg_assignments(trip_leg_id);
CREATE INDEX IF NOT EXISTS idx_leg_assignments_bus ON trip_leg_assignments(bus_id);
CREATE INDEX IF NOT EXISTS idx_leg_assignments_driver ON trip_leg_assignments(driver_id);

-- ─── buses: explicit vehicle type so dispatch can validate leg requirements ───
ALTER TABLE buses ADD COLUMN IF NOT EXISTS vehicle_type VARCHAR(100);
CREATE INDEX IF NOT EXISTS idx_buses_vehicle_type ON buses(tenant_id, vehicle_type);

-- ─── expenses: allow a reversed state (reversal posts a reversing journal) ───
ALTER TABLE expenses DROP CONSTRAINT IF EXISTS expenses_status_check;
ALTER TABLE expenses ADD CONSTRAINT expenses_status_check
  CHECK (status IN ('pending', 'approved', 'reimbursed', 'reversed'));

-- ─── dispatch query indexes ───
CREATE INDEX IF NOT EXISTS idx_trip_legs_dispatch
  ON trip_legs(tenant_id, leg_date, departure_time)
  WHERE status <> 'cancelled';
CREATE INDEX IF NOT EXISTS idx_trip_legs_leg_code ON trip_legs(tenant_id, leg_code);
`;

async function run() {
  console.log('Running Phase 10 migration (leg-level dispatch + assignments)...');
  try {
    await pool.query(migration);
    console.log('Phase 10 migration completed successfully.');
  } catch (err) {
    console.error('Phase 10 migration failed:', err);
    throw err;
  } finally {
    await pool.end();
  }
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
