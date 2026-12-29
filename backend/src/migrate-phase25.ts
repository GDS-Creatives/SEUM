import { pool } from './db';

/**
 * Phase 25 — 27 Dec 2026 missing-functionality schema (D11–D29).
 *
 * Additive and idempotent so it can be re-run safely on every environment:
 *  - D11/D15/D16 programme bookings: booking programme fields on bookings,
 *    trips.booking_id back-link, per-leg details (luggage, special requests,
 *    stops, pickup point/map link, flight terminal, vehicle requirements),
 *    trip_templates.
 *  - D12/D13 availability + temporary vehicle holds: vehicle_holds.
 *  - D17/D18/D20/D27 assignments: approval state + change reason + second
 *    driver + driver receipt on trip_leg_assignments; assignment history;
 *    trip_leg_change_requests; driver_turn_skips; bus default drivers;
 *    drivers.base_city.
 *  - D24/D26 vehicle account + GPS: users.bus_id + 'vehicle' role;
 *    gps_positions.accuracy/source.
 *  - D28 driver daily vehicle check: vehicle_checks.
 *  - D23 work orders / programme confirmations + message log: leg_documents,
 *    leg_message_log.
 *  - D9 agent portal: agent_requests (new booking / change requests for the
 *    office to approve).
 */
export const PHASE25_TABLES = [
  'trip_templates',
  'vehicle_holds',
  'trip_leg_assignment_history',
  'trip_leg_change_requests',
  'driver_turn_skips',
  'vehicle_checks',
  'leg_documents',
  'leg_message_log',
  'agent_requests',
] as const;

async function run() {
  console.log('Running Phase 25 migration (27 Dec features: bookings programme, approval/history, holds, vehicle check, documents)...');
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query(`
      -- D11 / D12 / D15 / D16: programme bookings
      ALTER TABLE bookings ADD COLUMN IF NOT EXISTS booking_type VARCHAR(20) NOT NULL DEFAULT 'seat';
      ALTER TABLE bookings ADD COLUMN IF NOT EXISTS group_name VARCHAR(255);
      ALTER TABLE bookings ADD COLUMN IF NOT EXISTS group_no VARCHAR(80);
      ALTER TABLE bookings ADD COLUMN IF NOT EXISTS nusuk_group_no VARCHAR(80);
      ALTER TABLE bookings ADD COLUMN IF NOT EXISTS supervisor_name VARCHAR(255);
      ALTER TABLE bookings ADD COLUMN IF NOT EXISTS supervisor_phone VARCHAR(50);
      ALTER TABLE bookings ADD COLUMN IF NOT EXISTS flights JSONB NOT NULL DEFAULT '[]'::jsonb;
      ALTER TABLE bookings ADD COLUMN IF NOT EXISTS hotels JSONB NOT NULL DEFAULT '[]'::jsonb;
      ALTER TABLE bookings ADD COLUMN IF NOT EXISTS programme_json JSONB;
      ALTER TABLE bookings ADD COLUMN IF NOT EXISTS shortage_override_reason TEXT;
      ALTER TABLE bookings ADD COLUMN IF NOT EXISTS shortage_override_by UUID;
      ALTER TABLE bookings ADD COLUMN IF NOT EXISTS shortage_override_at TIMESTAMPTZ;
      ALTER TABLE bookings ADD COLUMN IF NOT EXISTS language VARCHAR(5) NOT NULL DEFAULT 'en';

      ALTER TABLE trips ADD COLUMN IF NOT EXISTS booking_id UUID;
      -- D16: who last edited the trip (concurrent-edit conflict message).
      ALTER TABLE trips ADD COLUMN IF NOT EXISTS updated_by UUID;
      CREATE INDEX IF NOT EXISTS idx_trips_booking_id ON trips (booking_id) WHERE booking_id IS NOT NULL;
      -- Review: one trip per programme booking (prevents duplicate confirms).
      CREATE UNIQUE INDEX IF NOT EXISTS uq_trips_booking_id ON trips (booking_id) WHERE booking_id IS NOT NULL;

      ALTER TABLE trip_legs ADD COLUMN IF NOT EXISTS luggage TEXT;
      ALTER TABLE trip_legs ADD COLUMN IF NOT EXISTS special_requests TEXT;
      ALTER TABLE trip_legs ADD COLUMN IF NOT EXISTS stops JSONB NOT NULL DEFAULT '[]'::jsonb;
      ALTER TABLE trip_legs ADD COLUMN IF NOT EXISTS pickup_point VARCHAR(255);
      ALTER TABLE trip_legs ADD COLUMN IF NOT EXISTS pickup_map_link TEXT;
      ALTER TABLE trip_legs ADD COLUMN IF NOT EXISTS flight_terminal VARCHAR(50);
      ALTER TABLE trip_legs ADD COLUMN IF NOT EXISTS vehicle_requirements JSONB;
      -- D14: hand-edited legs survive rebuilding from a template.
      ALTER TABLE trip_legs ADD COLUMN IF NOT EXISTS edited_manually BOOLEAN NOT NULL DEFAULT FALSE;
      -- D18: who cancelled a leg (company or agent) and when.
      ALTER TABLE trip_legs ADD COLUMN IF NOT EXISTS cancelled_by UUID;
      ALTER TABLE trip_legs ADD COLUMN IF NOT EXISTS cancelled_by_type VARCHAR(20);
      ALTER TABLE trip_legs ADD COLUMN IF NOT EXISTS cancelled_at TIMESTAMPTZ;

      CREATE TABLE IF NOT EXISTS trip_templates (
        id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
        tenant_id UUID NOT NULL,
        name VARCHAR(200) NOT NULL,
        description TEXT,
        trip_type VARCHAR(50),
        payload JSONB NOT NULL DEFAULT '{}'::jsonb,
        is_active BOOLEAN NOT NULL DEFAULT TRUE,
        created_by UUID,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
      CREATE INDEX IF NOT EXISTS idx_trip_templates_tenant ON trip_templates (tenant_id, is_active);

      -- D13: temporary vehicle holds
      CREATE TABLE IF NOT EXISTS vehicle_holds (
        id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
        tenant_id UUID NOT NULL,
        booking_id UUID,
        trip_id UUID,
        leg_label VARCHAR(120),
        leg_date DATE NOT NULL,
        departure_time TIME,
        arrival_time TIME,
        vehicle_type VARCHAR(60),
        vehicle_count INTEGER NOT NULL DEFAULT 1,
        bus_ids UUID[],
        expires_at TIMESTAMPTZ NOT NULL,
        status VARCHAR(20) NOT NULL DEFAULT 'active',
        created_by UUID,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
      CREATE INDEX IF NOT EXISTS idx_vehicle_holds_tenant_status ON vehicle_holds (tenant_id, status, expires_at);

      -- D17/D18/D20/D27: assignments
      ALTER TABLE trip_leg_assignments ADD COLUMN IF NOT EXISTS approval_status VARCHAR(20) NOT NULL DEFAULT 'approved';
      ALTER TABLE trip_leg_assignments ADD COLUMN IF NOT EXISTS proposed_by UUID;
      ALTER TABLE trip_leg_assignments ADD COLUMN IF NOT EXISTS proposed_at TIMESTAMPTZ;
      ALTER TABLE trip_leg_assignments ADD COLUMN IF NOT EXISTS approved_by UUID;
      ALTER TABLE trip_leg_assignments ADD COLUMN IF NOT EXISTS approved_at TIMESTAMPTZ;
      ALTER TABLE trip_leg_assignments ADD COLUMN IF NOT EXISTS rejected_by UUID;
      ALTER TABLE trip_leg_assignments ADD COLUMN IF NOT EXISTS rejected_reason TEXT;
      ALTER TABLE trip_leg_assignments ADD COLUMN IF NOT EXISTS change_reason TEXT;
      ALTER TABLE trip_leg_assignments ADD COLUMN IF NOT EXISTS second_driver_id UUID;
      ALTER TABLE trip_leg_assignments ADD COLUMN IF NOT EXISTS driver_received_at TIMESTAMPTZ;
      -- D27/D20 review: each driver on a slot confirms receipt independently.
      ALTER TABLE trip_leg_assignments ADD COLUMN IF NOT EXISTS second_driver_received_at TIMESTAMPTZ;

      CREATE TABLE IF NOT EXISTS trip_leg_assignment_history (
        id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
        tenant_id UUID NOT NULL,
        trip_leg_id UUID NOT NULL,
        assignment_id UUID,
        action VARCHAR(40) NOT NULL,
        bus_id UUID,
        driver_id UUID,
        second_driver_id UUID,
        partner_vehicle_id UUID,
        partner_driver_id UUID,
        reason TEXT,
        actor_id UUID,
        snapshot JSONB,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
      CREATE INDEX IF NOT EXISTS idx_leg_assignment_history_leg
        ON trip_leg_assignment_history (tenant_id, trip_leg_id, created_at DESC);

      CREATE TABLE IF NOT EXISTS trip_leg_change_requests (
        id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
        tenant_id UUID NOT NULL,
        trip_leg_id UUID NOT NULL,
        requested_by UUID,
        requested_by_type VARCHAR(20) NOT NULL DEFAULT 'company',
        changes JSONB NOT NULL DEFAULT '{}'::jsonb,
        reason TEXT,
        status VARCHAR(20) NOT NULL DEFAULT 'pending',
        decided_by UUID,
        decided_at TIMESTAMPTZ,
        decision_note TEXT,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
      CREATE INDEX IF NOT EXISTS idx_leg_change_requests_leg
        ON trip_leg_change_requests (tenant_id, trip_leg_id, status);

      CREATE TABLE IF NOT EXISTS driver_turn_skips (
        id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
        tenant_id UUID NOT NULL,
        trip_leg_id UUID NOT NULL,
        driver_id UUID NOT NULL,
        skipped_by UUID,
        reason TEXT,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );

      ALTER TABLE buses ADD COLUMN IF NOT EXISTS default_driver_id UUID;
      ALTER TABLE buses ADD COLUMN IF NOT EXISTS default_second_driver_id UUID;
      ALTER TABLE drivers ADD COLUMN IF NOT EXISTS base_city VARCHAR(120);

      -- D24 / D26: vehicle screen account + GPS accuracy/source
      ALTER TABLE users ADD COLUMN IF NOT EXISTS bus_id UUID;
      -- D25: driver / staff phone for the live operations call button.
      ALTER TABLE users ADD COLUMN IF NOT EXISTS phone VARCHAR(50);
      ALTER TABLE gps_positions ADD COLUMN IF NOT EXISTS accuracy DOUBLE PRECISION;
      ALTER TABLE gps_positions ADD COLUMN IF NOT EXISTS source VARCHAR(30);
      CREATE INDEX IF NOT EXISTS idx_gps_positions_bus_recorded
        ON gps_positions (tenant_id, bus_id, recorded_at DESC);

      -- D28: daily vehicle check by the driver
      CREATE TABLE IF NOT EXISTS vehicle_checks (
        id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
        tenant_id UUID NOT NULL,
        bus_id UUID NOT NULL,
        driver_id UUID,
        check_date DATE NOT NULL DEFAULT CURRENT_DATE,
        odometer_km INTEGER,
        items JSONB NOT NULL DEFAULT '[]'::jsonb,
        overall_status VARCHAR(20) NOT NULL DEFAULT 'passed',
        notes TEXT,
        maintenance_task_id UUID,
        cleared_at TIMESTAMPTZ,
        cleared_by UUID,
        clear_note TEXT,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
      ALTER TABLE vehicle_checks ADD COLUMN IF NOT EXISTS cleared_at TIMESTAMPTZ;
      ALTER TABLE vehicle_checks ADD COLUMN IF NOT EXISTS cleared_by UUID;
      ALTER TABLE vehicle_checks ADD COLUMN IF NOT EXISTS clear_note TEXT;
      -- D28: photos uploaded for vehicle checks get an explicit tenant owner at
      -- upload time (the check row does not exist yet when the photo is sent).
      CREATE TABLE IF NOT EXISTS upload_uploads (
        id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
        url VARCHAR(255) NOT NULL UNIQUE,
        tenant_id UUID NOT NULL,
        uploaded_by UUID,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
      CREATE INDEX IF NOT EXISTS idx_upload_uploads_tenant ON upload_uploads (tenant_id);

      -- D29 review: idempotency key for offline-queued driver expenses.
      ALTER TABLE expenses ADD COLUMN IF NOT EXISTS client_event_id VARCHAR(120);
      CREATE UNIQUE INDEX IF NOT EXISTS uq_expenses_client_event
        ON expenses (tenant_id, client_event_id) WHERE client_event_id IS NOT NULL;

      CREATE INDEX IF NOT EXISTS idx_vehicle_checks_bus_date
        ON vehicle_checks (tenant_id, bus_id, check_date DESC);

      -- D23: versioned work orders / programme confirmations + message log
      CREATE TABLE IF NOT EXISTS leg_documents (
        id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
        tenant_id UUID NOT NULL,
        trip_id UUID,
        trip_leg_id UUID,
        scope_key VARCHAR(80) NOT NULL,
        doc_type VARCHAR(40) NOT NULL,
        version INTEGER NOT NULL DEFAULT 1,
        language VARCHAR(5) NOT NULL DEFAULT 'en',
        snapshot JSONB NOT NULL DEFAULT '{}'::jsonb,
        created_by UUID,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
      CREATE UNIQUE INDEX IF NOT EXISTS uq_leg_documents_version
        ON leg_documents (tenant_id, scope_key, doc_type, version);

      CREATE TABLE IF NOT EXISTS leg_message_log (
        id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
        tenant_id UUID NOT NULL,
        trip_id UUID,
        trip_leg_id UUID,
        event_key VARCHAR(120) NOT NULL,
        recipient_type VARCHAR(20) NOT NULL,
        recipient_key VARCHAR(160) NOT NULL,
        recipient_name VARCHAR(200),
        channel VARCHAR(20) NOT NULL DEFAULT 'in_app',
        status VARCHAR(20) NOT NULL DEFAULT 'sent',
        error TEXT,
        language VARCHAR(5) NOT NULL DEFAULT 'en',
        document_version INTEGER,
        payload JSONB,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
      CREATE UNIQUE INDEX IF NOT EXISTS uq_leg_message_log_event
        ON leg_message_log (tenant_id, event_key, recipient_type, recipient_key);

      -- D9: agent portal booking / change requests for office approval
      CREATE TABLE IF NOT EXISTS agent_requests (
        id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
        tenant_id UUID NOT NULL,
        agent_id UUID NOT NULL,
        requested_by UUID,
        request_type VARCHAR(30) NOT NULL DEFAULT 'new_booking',
        booking_id UUID,
        trip_id UUID,
        status VARCHAR(20) NOT NULL DEFAULT 'pending',
        payload JSONB NOT NULL DEFAULT '{}'::jsonb,
        reason TEXT,
        decision_note TEXT,
        decided_by UUID,
        decided_at TIMESTAMPTZ,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
      CREATE INDEX IF NOT EXISTS idx_agent_requests_agent
        ON agent_requests (tenant_id, agent_id, status, created_at DESC);
      CREATE INDEX IF NOT EXISTS idx_agent_requests_tenant_status
        ON agent_requests (tenant_id, status, created_at DESC);
    `);

    // D24: the vehicle-screen account role (idempotent: insert only when absent).
    await client.query(
      `INSERT INTO roles (id, name, description)
       SELECT uuid_generate_v4(), 'vehicle', 'Vehicle screen account tied to one bus'
        WHERE NOT EXISTS (SELECT 1 FROM roles WHERE name = 'vehicle')`
    );

    const tables = await client.query(
      `SELECT table_name FROM information_schema.tables
        WHERE table_schema = 'public' AND table_name = ANY($1::text[])
        ORDER BY table_name`,
      [PHASE25_TABLES],
    );
    if (tables.rowCount !== PHASE25_TABLES.length) {
      throw new Error(`Expected ${PHASE25_TABLES.length} phase-25 tables, found ${tables.rowCount}`);
    }
    const cols = await client.query(
      `SELECT COUNT(*)::int AS c FROM information_schema.columns
        WHERE table_schema = 'public' AND (
          (table_name = 'bookings' AND column_name IN ('booking_type','group_name','group_no','nusuk_group_no','supervisor_name','supervisor_phone','flights','hotels','programme_json','shortage_override_reason'))
          OR (table_name = 'trips' AND column_name = 'booking_id')
          OR (table_name = 'trip_legs' AND column_name IN ('luggage','special_requests','stops','pickup_point','pickup_map_link','flight_terminal','vehicle_requirements'))
          OR (table_name = 'trip_leg_assignments' AND column_name IN ('approval_status','proposed_by','proposed_at','approved_by','approved_at','rejected_by','rejected_reason','change_reason','second_driver_id','driver_received_at'))
          OR (table_name = 'users' AND column_name = 'bus_id')
          OR (table_name = 'gps_positions' AND column_name IN ('accuracy','source'))
          OR (table_name = 'buses' AND column_name IN ('default_driver_id','default_second_driver_id'))
          OR (table_name = 'drivers' AND column_name = 'base_city')
        )`,
    );
    await client.query('COMMIT');
    console.log('Phase 25 migration completed successfully.', {
      tables: tables.rows.map((r: any) => r.table_name),
      columnsChecked: cols.rows[0]?.c,
    });
  } catch (err) {
    await client.query('ROLLBACK');
    console.error('Phase 25 migration failed:', err);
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
