import type { MigrationBuilder } from 'node-pg-migrate';

export async function up(pgm: MigrationBuilder): Promise<void> {
  // ─── 1. locations ───
  pgm.createTable('locations', {
    id: { type: 'uuid', primaryKey: true, default: pgm.func('uuid_generate_v4()') },
    tenant_id: { type: 'uuid', notNull: true, references: 'tenants(id)', onDelete: 'CASCADE' },
    code: { type: 'varchar(20)', notNull: true }, // JED, MED, MAK, MDN, etc.
    name_en: { type: 'varchar(255)', notNull: true },
    name_ar: { type: 'varchar(255)', notNull: true },
    type: { type: 'varchar(30)', notNull: true }, // airport, hotel, ziyarah, city, station
    city: { type: 'varchar(100)', notNull: true },
    country: { type: 'varchar(100)', default: 'Saudi Arabia' },
    latitude: { type: 'numeric(10, 8)' },
    longitude: { type: 'numeric(11, 8)' },
    pickup_point: { type: 'varchar(255)' }, // e.g., "Terminal 1 Exit Gate"
    exit_buffer_min: { type: 'int', default: 60 }, // airport exit buffer
    is_active: { type: 'boolean', notNull: true, default: true },
    created_at: { type: 'timestamptz', notNull: true, default: pgm.func('now()') },
    updated_at: { type: 'timestamptz', notNull: true, default: pgm.func('now()') },
    deleted_at: { type: 'timestamptz' },
  });
  pgm.createIndex('locations', 'tenant_id');
  pgm.createIndex('locations', 'code');
  pgm.createIndex('locations', 'type');
  pgm.addConstraint('locations', 'unique_tenant_code', 'UNIQUE(tenant_id, code)');

  // ─── 2. seasons ───
  pgm.createTable('seasons', {
    id: { type: 'uuid', primaryKey: true, default: pgm.func('uuid_generate_v4()') },
    tenant_id: { type: 'uuid', notNull: true, references: 'tenants(id)', onDelete: 'CASCADE' },
    name_en: { type: 'varchar(100)', notNull: true },
    name_ar: { type: 'varchar(100)', notNull: true },
    start_date: { type: 'date', notNull: true },
    end_date: { type: 'date', notNull: true },
    is_recurring: { type: 'boolean', notNull: true, default: false },
    hijri_start: { type: 'varchar(20)' }, // e.g., "1448-09-01"
    hijri_end: { type: 'varchar(20)' },
    priority: { type: 'int', notNull: true, default: 0 },
    is_active: { type: 'boolean', notNull: true, default: true },
    created_at: { type: 'timestamptz', notNull: true, default: pgm.func('now()') },
    updated_at: { type: 'timestamptz', notNull: true, default: pgm.func('now()') },
  });
  pgm.createIndex('seasons', 'tenant_id');
  pgm.createIndex('seasons', ['start_date', 'end_date']);

  // ─── 3. settings ───
  pgm.createTable('settings', {
    id: { type: 'uuid', primaryKey: true, default: pgm.func('uuid_generate_v4()') },
    tenant_id: { type: 'uuid', notNull: true, references: 'tenants(id)', onDelete: 'CASCADE' },
    key: { type: 'varchar(100)', notNull: true },
    value: { type: 'jsonb', notNull: true },
    description: { type: 'text' },
    category: { type: 'varchar(50)' }, // buffer, checkin, seats, limits, expiry, etc.
    is_public: { type: 'boolean', notNull: true, default: false },
    created_at: { type: 'timestamptz', notNull: true, default: pgm.func('now()') },
    updated_at: { type: 'timestamptz', notNull: true, default: pgm.func('now()') },
  });
  pgm.addConstraint('settings', 'unique_tenant_key', 'UNIQUE(tenant_id, key)');
  pgm.createIndex('settings', 'tenant_id');
  pgm.createIndex('settings', 'category');

  // ─── 4. rate_cards ───
  pgm.createTable('rate_cards', {
    id: { type: 'uuid', primaryKey: true, default: pgm.func('uuid_generate_v4()') },
    tenant_id: { type: 'uuid', notNull: true, references: 'tenants(id)', onDelete: 'CASCADE' },
    name: { type: 'varchar(255)', notNull: true },
    agent_id: { type: 'uuid', references: 'customers(id)', onDelete: 'SET NULL' }, // null = default for all agents
    season_id: { type: 'uuid', references: 'seasons(id)', onDelete: 'SET NULL' }, // null = all seasons
    leg_type: { type: 'varchar(30)', notNull: true }, // arrival, departure, intercity, transfer, ziyarah
    origin_location_id: { type: 'uuid', references: 'locations(id)', onDelete: 'SET NULL' },
    destination_location_id: { type: 'uuid', references: 'locations(id)', onDelete: 'SET NULL' },
    origin_city: { type: 'varchar(100)' }, // fallback if no location
    destination_city: { type: 'varchar(100)' },
    vehicle_type: { type: 'varchar(30)', notNull: true }, // Bus, Coaster, Hiace, Staria, GMC, Sedan
    price_per_vehicle: { type: 'numeric(12, 2)', notNull: true },
    currency: { type: 'varchar(3)', notNull: true, default: 'SAR' },
    is_active: { type: 'boolean', notNull: true, default: true },
    valid_from: { type: 'date' },
    valid_to: { type: 'date' },
    created_at: { type: 'timestamptz', notNull: true, default: pgm.func('now()') },
    updated_at: { type: 'timestamptz', notNull: true, default: pgm.func('now()') },
  });
  pgm.createIndex('rate_cards', 'tenant_id');
  pgm.createIndex('rate_cards', ['agent_id', 'season_id', 'leg_type', 'vehicle_type']);
  pgm.createIndex('rate_cards', ['origin_location_id', 'destination_location_id']);

  // ─── 5. payments ───
  pgm.createTable('payments', {
    id: { type: 'uuid', primaryKey: true, default: pgm.func('uuid_generate_v4()') },
    tenant_id: { type: 'uuid', notNull: true, references: 'tenants(id)', onDelete: 'CASCADE' },
    invoice_id: { type: 'uuid', notNull: true, references: 'invoices(id)', onDelete: 'CASCADE' },
    agent_id: { type: 'uuid', references: 'customers(id)', onDelete: 'SET NULL' },
    amount: { type: 'numeric(12, 2)', notNull: true },
    currency: { type: 'varchar(3)', notNull: true, default: 'SAR' },
    method: { type: 'varchar(30)', notNull: true }, // cash, bank_transfer, card, cheque, wallet
    reference: { type: 'varchar(255)' },
    received_at: { type: 'timestamptz', notNull: true, default: pgm.func('now()') },
    status: { type: 'varchar(20)', notNull: true, default: 'received' }, // received, pending, failed, refunded
    notes: { type: 'text' },
    created_by: { type: 'uuid', references: 'users(id)', onDelete: 'SET NULL' },
    created_at: { type: 'timestamptz', notNull: true, default: pgm.func('now()') },
    updated_at: { type: 'timestamptz', notNull: true, default: pgm.func('now()') },
  });
  pgm.createIndex('payments', 'tenant_id');
  pgm.createIndex('payments', 'invoice_id');
  pgm.createIndex('payments', 'agent_id');
  pgm.createIndex('payments', 'received_at');

  // ─── 6. credit_notes ───
  pgm.createTable('credit_notes', {
    id: { type: 'uuid', primaryKey: true, default: pgm.func('uuid_generate_v4()') },
    tenant_id: { type: 'uuid', notNull: true, references: 'tenants(id)', onDelete: 'CASCADE' },
    invoice_id: { type: 'uuid', notNull: true, references: 'invoices(id)', onDelete: 'CASCADE' },
    agent_id: { type: 'uuid', notNull: true, references: 'customers(id)', onDelete: 'CASCADE' },
    number: { type: 'varchar(50)', notNull: true },
    reason: { type: 'varchar(100)', notNull: true }, // cancellation, return, discount, error
    status: { type: 'varchar(20)', notNull: true, default: 'draft' }, // draft, issued, applied, void
    total_amount: { type: 'numeric(12, 2)', notNull: true },
    vat_amount: { type: 'numeric(12, 2)', notNull: true, default: 0 },
    currency: { type: 'varchar(3)', notNull: true, default: 'SAR' },
    issued_at: { type: 'timestamptz' },
    applied_at: { type: 'timestamptz' },
    created_by: { type: 'uuid', references: 'users(id)', onDelete: 'SET NULL' },
    created_at: { type: 'timestamptz', notNull: true, default: pgm.func('now()') },
    updated_at: { type: 'timestamptz', notNull: true, default: pgm.func('now()') },
  });
  pgm.createIndex('credit_notes', 'tenant_id');
  pgm.createIndex('credit_notes', 'invoice_id');
  pgm.createIndex('credit_notes', 'agent_id');
  pgm.addConstraint('credit_notes', 'unique_tenant_number', 'UNIQUE(tenant_id, number)');

  // ─── 7. credit_note_lines ───
  pgm.createTable('credit_note_lines', {
    id: { type: 'uuid', primaryKey: true, default: pgm.func('uuid_generate_v4()') },
    tenant_id: { type: 'uuid', notNull: true, references: 'tenants(id)', onDelete: 'CASCADE' },
    credit_note_id: { type: 'uuid', notNull: true, references: 'credit_notes(id)', onDelete: 'CASCADE' },
    invoice_line_item_id: { type: 'uuid', references: 'invoice_line_items(id)', onDelete: 'SET NULL' },
    leg_id: { type: 'uuid', references: 'trip_legs(id)', onDelete: 'SET NULL' },
    description: { type: 'varchar(500)', notNull: true },
    quantity: { type: 'numeric(10, 2)', notNull: true },
    unit_price: { type: 'numeric(12, 2)', notNull: true },
    vat_rate: { type: 'numeric(5, 2)', notNull: true, default: 15 },
    vat_amount: { type: 'numeric(12, 2)', notNull: true },
    total_amount: { type: 'numeric(12, 2)', notNull: true },
    created_at: { type: 'timestamptz', notNull: true, default: pgm.func('now()') },
  });
  pgm.createIndex('credit_note_lines', 'credit_note_id');
  pgm.createIndex('credit_note_lines', 'invoice_line_item_id');

  // ─── 8. driver_allowances ───
  pgm.createTable('driver_allowances', {
    id: { type: 'uuid', primaryKey: true, default: pgm.func('uuid_generate_v4()') },
    tenant_id: { type: 'uuid', notNull: true, references: 'tenants(id)', onDelete: 'CASCADE' },
    driver_id: { type: 'uuid', notNull: true, references: 'drivers(id)', onDelete: 'CASCADE' },
    trip_id: { type: 'uuid', notNull: true, references: 'trips(id)', onDelete: 'CASCADE' },
    leg_id: { type: 'uuid', notNull: true, references: 'trip_legs(id)', onDelete: 'CASCADE' },
    leg_type: { type: 'varchar(30)', notNull: true },
    allowance_type: { type: 'varchar(50)', notNull: true }, // daily, overnight, intercity, ziyarah, special
    amount: { type: 'numeric(10, 2)', notNull: true },
    currency: { type: 'varchar(3)', notNull: true, default: 'SAR' },
    rule_id: { type: 'uuid', references: 'allowance_rules(id)', onDelete: 'SET NULL' },
    status: { type: 'varchar(20)', notNull: true, default: 'pending' }, // pending, approved, paid, cancelled
    payroll_id: { type: 'uuid', references: 'payroll_runs(id)', onDelete: 'SET NULL' },
    approved_by: { type: 'uuid', references: 'users(id)', onDelete: 'SET NULL' },
    approved_at: { type: 'timestamptz' },
    created_at: { type: 'timestamptz', notNull: true, default: pgm.func('now()') },
    updated_at: { type: 'timestamptz', notNull: true, default: pgm.func('now()') },
  });
  pgm.createIndex('driver_allowances', 'tenant_id');
  pgm.createIndex('driver_allowances', ['driver_id', 'status']);
  pgm.createIndex('driver_allowances', ['trip_id', 'leg_id']);
  pgm.createIndex('driver_allowances', 'payroll_id');

  // ─── 9. allowance_rules ───
  pgm.createTable('allowance_rules', {
    id: { type: 'uuid', primaryKey: true, default: pgm.func('uuid_generate_v4()') },
    tenant_id: { type: 'uuid', notNull: true, references: 'tenants(id)', onDelete: 'CASCADE' },
    name: { type: 'varchar(255)', notNull: true },
    leg_type: { type: 'varchar(30)', notNull: true },
    vehicle_type: { type: 'varchar(30)' },
    origin_city: { type: 'varchar(100)' },
    destination_city: { type: 'varchar(100)' },
    amount: { type: 'numeric(10, 2)', notNull: true },
    currency: { type: 'varchar(3)', notNull: true, default: 'SAR' },
    is_active: { type: 'boolean', notNull: true, default: true },
    priority: { type: 'int', notNull: true, default: 0 },
    created_at: { type: 'timestamptz', notNull: true, default: pgm.func('now()') },
    updated_at: { type: 'timestamptz', notNull: true, default: pgm.func('now()') },
  });
  pgm.createIndex('allowance_rules', 'tenant_id');
  pgm.createIndex('allowance_rules', ['leg_type', 'is_active']);

  // ─── 10. location_travel_times ───
  pgm.createTable('location_travel_times', {
    id: { type: 'uuid', primaryKey: true, default: pgm.func('uuid_generate_v4()') },
    tenant_id: { type: 'uuid', notNull: true, references: 'tenants(id)', onDelete: 'CASCADE' },
    from_location_id: { type: 'uuid', notNull: true, references: 'locations(id)', onDelete: 'CASCADE' },
    to_location_id: { type: 'uuid', notNull: true, references: 'locations(id)', onDelete: 'CASCADE' },
    minutes: { type: 'int', notNull: true },
    distance_km: { type: 'numeric(8, 2)' },
    is_active: { type: 'boolean', notNull: true, default: true },
    created_at: { type: 'timestamptz', notNull: true, default: pgm.func('now()') },
    updated_at: { type: 'timestamptz', notNull: true, default: pgm.func('now()') },
  });
  pgm.addConstraint('location_travel_times', 'unique_tenant_locations', 'UNIQUE(tenant_id, from_location_id, to_location_id)');
  pgm.createIndex('location_travel_times', 'tenant_id');
  pgm.createIndex('location_travel_times', 'from_location_id');
  pgm.createIndex('location_travel_times', 'to_location_id');

  // ─── 11. Add missing columns to existing tables ───

  // trips
  pgm.addColumn('trips', {
    program_status: { type: 'varchar(20)', notNull: true, default: 'draft' }, // draft, quoted, confirmed, in_progress, completed, cancelled, closed
    ops_status: { type: 'varchar(20)' }, // derived: confirmed, in_progress, completed, cancelled
    closing_status: { type: 'varchar(20)', notNull: true, default: 'open' }, // open, checklist_pending, closed, locked
    vehicles_required: { type: 'int' },
    closed_at: { type: 'timestamptz' },
    closed_by: { type: 'uuid', references: 'users(id)', onDelete: 'SET NULL' },
  });
  pgm.createIndex('trips', 'program_status');
  pgm.createIndex('trips', 'ops_status');
  pgm.createIndex('trips', 'closing_status');

  // trip_legs
  pgm.addColumn('trip_legs', {
    leg_type: { type: 'varchar(30)' }, // arrival, departure, intercity, transfer, ziyarah
    origin_location_id: { type: 'uuid', references: 'locations(id)', onDelete: 'SET NULL' },
    destination_location_id: { type: 'uuid', references: 'locations(id)', onDelete: 'SET NULL' },
    pickup_at: { type: 'timestamptz' },
    pax_planned: { type: 'int' },
    pax_actual: { type: 'int' },
    delay_reason: { type: 'varchar(100)' }, // flight_late, traffic, group_not_ready, vehicle_issue, other
    pre_delay_status: { type: 'varchar(20)' },
    estimated_at: { type: 'timestamptz' },
    at_pickup_at: { type: 'timestamptz' },
    picked_up_at: { type: 'timestamptz' },
    cancel_reason: { type: 'varchar(255)' },
    flight_number: { type: 'varchar(50)' },
    flight_airline: { type: 'varchar(100)' },
    landing_time: { type: 'timestamptz' },
  });
  pgm.createIndex('trip_legs', 'leg_type');
  pgm.createIndex('trip_legs', 'origin_location_id');
  pgm.createIndex('trip_legs', 'destination_location_id');

  // trip_leg_assignments
  pgm.addColumn('trip_leg_assignments', {
    seats: { type: 'int' },
    assigned_by: { type: 'uuid', references: 'users(id)', onDelete: 'SET NULL' },
    assigned_at: { type: 'timestamptz', notNull: true, default: pgm.func('now()') },
    notified_at: { type: 'timestamptz' },
  });

  // invoice_line_items
  pgm.addColumn('invoice_line_items', {
    leg_id: { type: 'uuid', references: 'trip_legs(id)', onDelete: 'SET NULL' },
    vat_rate: { type: 'numeric(5, 2)', notNull: true, default: 15 },
    vat_amount: { type: 'numeric(12, 2)', notNull: true, default: 0 },
  });
  pgm.createIndex('invoice_line_items', 'leg_id');

  // invoices
  pgm.addColumn('invoices', {
    agent_id: { type: 'uuid', references: 'customers(id)', onDelete: 'SET NULL' },
  });
  pgm.createIndex('invoices', 'agent_id');

  // expenses
  pgm.addColumn('expenses', {
    leg_id: { type: 'uuid', references: 'trip_legs(id)', onDelete: 'SET NULL' },
  });
  pgm.createIndex('expenses', 'leg_id');

  // ─── 12. Seed default settings ───
  pgm.sql(`
    INSERT INTO settings (tenant_id, key, value, description, category, is_public)
    SELECT t.id, k.key, k.value, k.description, k.category, k.is_public
    FROM tenants t
    CROSS JOIN (VALUES
      ('arrival_buffer_min', '{"JED": 90, "MED": 60, "default": 60}', 'Arrival buffer minutes by airport code', 'buffer', false),
      ('departure_buffer_international_min', '240', 'Departure buffer for international flights (minutes)', 'buffer', false),
      ('departure_buffer_domestic_min', '120', 'Departure buffer for domestic flights (minutes)', 'buffer', false),
      ('seat_table', '{"Bus": 45, "Coaster": 22, "Hiace": 11, "Staria": 8, "GMC": 6, "Sedan": 4}', 'Usable seats per vehicle type', 'seats', false),
      ('max_driving_hours_per_day', '10', 'Maximum driving hours per day', 'limits', false),
      ('min_rest_hours', '8', 'Minimum rest hours between duties', 'limits', false),
      ('break_warning_hours', '4.5', 'Continuous driving break warning (hours)', 'limits', false),
      ('license_expiry_warning_days', '30', 'Days before license expiry to warn', 'expiry', false),
      ('doc_expiry_warning_days', '30', 'Days before document expiry to warn', 'expiry', false),
      ('start_window_hours_before_pickup', '3', 'Leg can start this many hours before pickup', 'gates', false),
      ('vat_rate', '15', 'VAT rate percentage', 'pricing', false),
      ('currency', '"SAR"', 'Default currency', 'pricing', false)
    ) AS k(key, value, description, category, is_public)
    WHERE NOT EXISTS (
      SELECT 1 FROM settings s WHERE s.tenant_id = t.id AND s.key = k.key
    );
  `);

  // ─── 13. Seed default seasons (2027 Hijri dates) ───
  pgm.sql(`
    INSERT INTO seasons (tenant_id, name_en, name_ar, start_date, end_date, hijri_start, hijri_end, priority, is_active)
    SELECT t.id, s.name_en, s.name_ar, s.start_date, s.end_date, s.hijri_start, s.hijri_end, s.priority, true
    FROM tenants t
    CROSS JOIN (VALUES
      ('Normal', 'العادي', '2027-01-01', '2027-01-31', '1448-06-13', '1448-07-13', 0),
      ('Ramadan', 'رمضان', '2027-02-10', '2027-03-12', '1448-08-01', '1448-08-30', 10),
      ('Last 10 Nights', 'العشر الأواخر', '2027-03-02', '2027-03-12', '1448-08-21', '1448-08-30', 20),
      ('Hajj', 'الحج', '2027-05-20', '2027-06-10', '1448-11-01', '1448-11-20', 30)
    ) AS s(name_en, name_ar, start_date, end_date, hijri_start, hijri_end, priority)
    WHERE NOT EXISTS (
      SELECT 1 FROM seasons se WHERE se.tenant_id = t.id AND se.name_en = s.name_en
    );
  `);

  // ─── 14. Backfill vehicles_required from vehicle_count ───
  pgm.sql(`
    UPDATE trips
    SET vehicles_required = vehicle_count
    WHERE vehicles_required IS NULL AND vehicle_count IS NOT NULL;
  `);

  // ─── 15. Backfill leg_type from route_type ───
  pgm.sql(`
    UPDATE trip_legs
    SET leg_type = CASE
      WHEN route_type = 'arrival' THEN 'arrival'
      WHEN route_type = 'departure' THEN 'departure'
      WHEN route_type = 'intercity' THEN 'intercity'
      WHEN route_type = 'transfer' THEN 'transfer'
      WHEN route_type = 'ziyarah' THEN 'ziyarah'
      ELSE 'intercity'
    END
    WHERE leg_type IS NULL;
  `);

  // ─── 16. Backfill pickup_at from leg_date + departure_time ───
  pgm.sql(`
    UPDATE trip_legs
    SET pickup_at = (leg_date || ' ' || COALESCE(departure_time, '00:00') || ':00')::timestamptz
    WHERE pickup_at IS NULL AND leg_date IS NOT NULL;
  `);
}

export async function down(pgm: MigrationBuilder): Promise<void> {
  // Drop columns in reverse order
  pgm.dropColumn('expenses', 'leg_id');
  pgm.dropColumn('invoices', 'agent_id');
  pgm.dropColumn('invoice_line_items', ['vat_amount', 'vat_rate', 'leg_id']);
  pgm.dropColumn('trip_leg_assignments', ['notified_at', 'assigned_at', 'assigned_by', 'seats']);
  pgm.dropColumn('trip_legs', [
    'flight_airline', 'flight_number', 'landing_time', 'cancel_reason',
    'picked_up_at', 'at_pickup_at', 'estimated_at', 'pre_delay_status',
    'delay_reason', 'pax_actual', 'pax_planned', 'pickup_at',
    'destination_location_id', 'origin_location_id', 'leg_type'
  ]);
  pgm.dropColumn('trips', ['closed_by', 'closed_at', 'vehicles_required', 'closing_status', 'ops_status', 'program_status']);

  // Drop tables
  pgm.dropTable('location_travel_times');
  pgm.dropTable('allowance_rules');
  pgm.dropTable('driver_allowances');
  pgm.dropTable('credit_note_lines');
  pgm.dropTable('credit_notes');
  pgm.dropTable('payments');
  pgm.dropTable('rate_cards');
  pgm.dropTable('settings');
  pgm.dropTable('seasons');
  pgm.dropTable('locations');
}