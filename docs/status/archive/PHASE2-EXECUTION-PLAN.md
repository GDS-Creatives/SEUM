> **ARCHIVED 19 Dec 2026 — superseded historical record, not current status.**
> Current docs: [docs/PROGRESS.md](../../PROGRESS.md) · [PDF-REPORT-AUDIT-2026-12-15.md](../PDF-REPORT-AUDIT-2026-12-15.md) · [FIX-PLAN-15-DEC-RETEST.md](../FIX-PLAN-15-DEC-RETEST.md) · [CONTRACT-VS-LIFECYCLE-COMPARISON-2026-12-19.md](../CONTRACT-VS-LIFECYCLE-COMPARISON-2026-12-19.md)

# SEUM Phase 2 — Execution Plan (Remaining Spec)

**Status:** ready to start · **Last updated:** 25 November 2026
**Companion docs:** [`PHASE2-DONE-VS-LEFT.md`](./PHASE2-DONE-VS-LEFT.md) (status) · [`PHASE2-PLAN.md`](./PHASE2-PLAN.md) (gap analysis & estimates)

This is the working plan. Each phase is a hard gate: the next phase does not start until the previous phase's exit checklist passes.

---

## 1. How we will work

1. **One phase at a time.** No parallel feature work that jumps the gate.
2. **Migration → backend → API tests → frontend → UI tests → build → manual acceptance.**
3. **One idempotent migration per phase**, safe to run twice.
4. **No dual paths.** When a new field or rule replaces an old one, backfill the data and remove the old branch in the same phase.
5. **Every API rule has a refused-path test**, not only a happy-path test.
6. **Every new string has EN + AR.** The i18n CI check enforces this from Phase 2.0.
7. **Audit where the spec requires it:** status changes, assignments, price overrides, invoice issue, trip close.
8. **Keep `trips.bus_id` / `driver_id` as a derived rollup.** The spec says remove them; we keep them for the 20+ legacy services, hidden from the UI, synced from the first leg assignment. Confirmed internal deviation.
9. **Phase report:** update `docs/PROGRESS.md` and the tracker at the end of each phase with files changed, gates, and any deviations.

### Phase gate commands

```bash
# backend
cd backend
npx tsc --noEmit
npx jest

# web
cd apps/web
npx tsc --noEmit
npx vitest run --maxWorkers=2
npx next build

# migration (run twice)
cd backend
npx tsx src/migrate-phase12.ts
npx tsx src/migrate-phase12.ts
```

---

## 2. Phase map

| Phase | Goal | Depends on | Estimate | Exit gate |
|-------|------|-----------|----------|-----------|
| **2.0 Foundation** | Data model, settings, leg gates, audit, reports fix | — | 5 days | Migration twice; unassigned leg cannot start; audit rows appear |
| **2.1 Dispatch & drivers** | One place to assign a leg, with bus/driver availability | 2.0 | 8 days | On-leave driver blocked; 1 of 2 slots; shortfall reason; driver calendar/docs/limits |
| **2.2 Program, pricing & invoicing** | Program statuses, rate cards, per-leg invoices, payments, credit notes | 2.0, 2.1 | 10 days | SAR 4,500 → 5,175; SAR 0 issue disabled; credit note on leg cancel |
| **2.3 Execution, mobile & expenses** | Driver runs the leg; costs land on the trip | 2.1, 2.2 | 9 days | Driver completes leg with 44 pax; variance alert; toll approved; allowance to payroll |
| **2.4 Trip page, closing & reports** | Trip page, closing checklist, profitability, reports | 2.3 | 7 days | Section 15 scenario passes end to end |
| **2.5 AI Dispatch** *(optional)* | Whole-day optimiser | 2.4 | 10–12 days | 200 legs planned in under 10 s; hard rules never broken |

```
2.0 ──► 2.1 ──► 2.2 ──► 2.3 ──► 2.4 ──► 2.5 (optional)
```

**Phase 2.0 can start today — it needs no client decision.** Decisions 1, 3 and 4 (ZATCA, rate-card seed, AI scope) only block 2.2 and 2.5.

---

# 3. Phase 2.0 — Foundation

**Goal:** the database and API can support the rest of the spec. No new screens except small admin surfaces.
**Estimate:** 5 days · **Depends on:** nothing.

## WP 2.0.1 — Schema migration

Create `backend/src/migrate-phase12.ts` (next number after `migrate-phase11.ts`), following the existing single-SQL-string + `pool` style. Every statement guarded with `IF NOT EXISTS` / `DO $$`.

### New tables

| Table | Key columns |
|-------|-------------|
| `locations` | `id`, `tenant_id` (nullable = global), `name_en`, `name_ar`, `type` (airport, terminal, hotel, station, ziyarah, other), `city`, `parent_id`, `lat`, `lng`, `pickup_point`, `exit_buffer_min`, `is_active` |
| `company_settings` | `id`, `tenant_id`, `key`, `value jsonb`, `updated_by`, `updated_at`, unique `(tenant_id, key)` |
| `seasons` | `id`, `tenant_id`, `name`, `start_date`, `end_date`, `is_active` |
| `rate_cards` | `id`, `tenant_id`, `leg_type`, `from_city`, `to_city`, `vehicle_type`, `season_id`, `agent_id` (optional override), `price_per_vehicle`, `currency`, `is_active` |
| `location_travel_times` | `id`, `tenant_id`, `from_location_id`, `to_location_id`, `minutes` |
| `payments` | `id`, `tenant_id`, `invoice_id` (nullable), `agent_id` (nullable), `amount`, `method`, `reference`, `received_at`, `created_by` |
| `credit_notes` | `id`, `tenant_id`, `invoice_id`, `credit_note_number`, `reason`, `subtotal`, `vat_amount`, `total`, `status`, `issued_at`, `created_by` |
| `credit_note_lines` | `id`, `credit_note_id`, `invoice_line_id`, `description`, `qty`, `unit_price`, `vat_rate`, `vat_amount` |
| `allowance_rules` | `id`, `tenant_id`, `leg_type`, `from_city`, `to_city`, `amount`, `is_active` |
| `driver_allowances` | `id`, `tenant_id`, `driver_id`, `leg_id`, `amount`, `rule_id`, `payroll_id`, `status`, `created_at` |

### Columns to add

| Table | Columns |
|-------|---------|
| `trips` | `program_status` (draft/quoted/confirmed/cancelled), `ops_status`, `closing_status` (open/closed), `vehicles_required`, `closed_at`, `closed_by` |
| `trip_legs` | `leg_type` (arrival/departure/intercity/intracity/ziyarah), `origin_location_id`, `destination_location_id`, `pickup_at`, `source_ref`, `pax_planned`, `pax_actual`, `delay_reason` |
| `trip_leg_assignments` | `seats`, `assigned_by`, `assigned_at`, `notified_at`, `capacity_override_reason` |
| `invoices` | `agent_id`, `trip_id`, `qr_code`, `xml_payload`, `zatca_status` |
| `invoice_line_items` | `leg_id`, `vat_rate`, `vat_amount` |
| `expenses` | `leg_id` |
| `drivers` | `iqama_number`, `iqama_expiry` (or keep both in `driver_documents` — choose one source, not both) |

### Status constraint

Extend the leg status check to: `scheduled`, `assigned`, `en_route`, `at_pickup`, `picked_up`, `delayed`, `completed`, `cancelled`.
Extend the trip `program_status` check and add `ops_status` / `closing_status` checks.

### Indexes

- `trip_legs (tenant_id, leg_date, status)`
- `trip_leg_assignments (trip_leg_id)`, `(driver_id)`, `(bus_id)`
- `locations (tenant_id, type, city)`
- `rate_cards (tenant_id, leg_type, from_city, to_city, vehicle_type, season_id, agent_id)`
- `payments (invoice_id)`, `(agent_id)`
- `driver_allowances (driver_id, payroll_id)`
- `invoice_line_items (leg_id)`, `expenses (leg_id)`

### Backfills (must not break existing data)

| Field | Backfill |
|-------|----------|
| `trips.program_status` | Existing trips → `confirmed` (so Dispatch does not go empty); new rows default `draft` |
| `trips.closing_status` | `open` |
| `trips.vehicles_required` | `COALESCE(vehicle_count, 1)` |
| `trips.ops_status` | Derived from legs by the service (see WP 2.0.5) |
| `trip_legs.leg_type` | Map `route_type`: arrival→arrival, departure→departure, intercity→intercity, intracity→intracity, ziyarah→ziyarah, transfer→intercity (refine when locations are mapped) |
| `trip_legs.pickup_at` | `(leg_date + departure_time)` in `Asia/Riyadh`; null if no time |
| `trip_legs.pax_planned` | `trips.no_of_pax` |
| `trip_legs.source_ref` | `src_id` |
| `trip_leg_assignments.assigned_at` | `created_at` |
| `trip_leg_assignments.seats` | `buses.capacity_seated` |
| `invoice_line_items.vat_rate` / `vat_amount` | Leave null on historical rows; new lines get 15 / computed. Do not rewrite issued invoices. |
| `expenses.leg_id` | null |

**Acceptance:** migration runs twice with no error; row counts unchanged except new tables; no null `program_status`, `leg_type`, `pickup_at` where a time exists.

---

## WP 2.0.2 — Locations seed and free-text mapping

- Seed global locations: JED, MED, RUH, DMM, Makkah, Madinah, Jeddah, Riyadh, and the common hotel/ziyarah points used in test data.
- `type`, `city`, `lat`, `lng`, `pickup_point`, `exit_buffer_min` (JED 90, MED 60, other 60).
- Map existing `trip_legs.origin` / `destination` to `origin_location_id` / `destination_location_id` on exact, case-insensitive match.
- Produce a report of unmapped values (expected: old free text like `EGAPT`); do not guess silently.
- Keep the text columns until every read path uses location IDs; remove them in Phase 2.4.

**Acceptance:** every airport code in the test data resolves; unmapped list is reviewed; no `Unknown` locations introduced.

---

## WP 2.0.3 — Settings service

- `company_settings` key/value store with typed getters and defaults.
- Defaults: JED 90 / MED 60 / other 60 exit buffer; international check-in 240 min; domestic 120 min; seat table (Bus 45, Coaster 22, Hiace 11, Staria 8, GMC 6, Sedan 4); leg start window 180 min; driving 10 h/day; rest 8 h; break warning 4.5 h; license warning 30 days; unassigned alert hours.
- `GET /api/v1/settings/company` and `PUT /api/v1/settings/company` (company admin).
- Web: add a “Trip rules” section to the existing Settings page.

**Acceptance:** changing the JED buffer changes the generated pickup; invalid values rejected; defaults apply when no row exists.

---

## WP 2.0.4 — Leg status gates

Replace the current “accept any status” behaviour in `updateLegStatus`.

| Transition | Gate | Side effect |
|-----------|------|-------------|
| scheduled → assigned | Assignments cover `vehicles_required`; seats ≥ pax; no driver/bus conflict; driver available and licensed | Notify driver and group leader |
| assigned → en_route | Now within 3 h before `pickup_at`; actor is the assigned driver or a dispatcher | Trip `ops_status` = in progress |
| en_route → at_pickup | Previous status only | Save time + GPS |
| at_pickup → picked_up | `pax_actual` required | Variance alert if `pax_actual ≠ pax_planned` |
| picked_up → completed | Previous status only | Create driver allowances |
| any open → delayed | `delay_reason` + new estimated time required | Notify group leader and dispatcher |
| any open → cancelled | Reason required | Release assignments; flag invoice line for credit if issued |

- Return **422** with a stable code and a plain-language message, e.g. `ASSIGN_DRIVER_FIRST` / “Assign a driver first”.
- Unit tests for every refused path, plus the happy path.

**Acceptance:** unassigned leg → En route returns 422 “Assign a driver first”; 10 days early → 422 “Outside start window”; Picked up without pax → 422.

---

## WP 2.0.5 — Derived trip operational status

- `ops_status` is computed, never set by hand:
  - all legs scheduled/assigned → **confirmed**
  - any leg en route / at pickup / picked up while others are open → **in progress**
  - all legs completed or cancelled, at least one completed → **completed, waiting for closing**
  - all legs cancelled → **cancelled**
- Recompute after every leg status change, assignment change, leg add/remove.
- Trip page shows it read-only; remove any remaining manual Start/Complete path.
- Unit tests for each combination.

**Acceptance:** a trip with one open leg never shows Completed; a trip with all legs cancelled shows Cancelled.

---

## WP 2.0.6 — Audit helper

- `audit(tenantId, actorId, action, resource, resourceId, oldValue, newValue)` writing to `audit_logs`.
- Wire: leg status change, assignment add/remove, price override, invoice issue, trip close/reopen.
- `GET /api/v1/audit-logs` already exists; verify it filters by resource.
- Tests: each action produces one row with user and time.

**Acceptance:** the audit log is no longer empty after the acceptance run; every row has actor, action, resource and timestamp.

---

## WP 2.0.7 — Fix `/operations/reports/trip`

- Reproduce the 500 with a real tenant and date range.
- Recompute the summary from legs: total legs, completed, delayed, cancelled, on-time rate, by route/bus/driver.
- Keep the response shape compatible with the existing report page, or update the page in the same change.
- Tests: empty range, one leg, mixed statuses.

**Acceptance:** endpoint returns 200 for the test tenant; numbers match the legs table.

---

## WP 2.0.8 — i18n missing-key CI check

- Script scans every `t("...")` in `apps/web` and checks the key exists in both EN and AR dictionaries.
- Fail with the file and key list; allow an explicit ignore list for dynamic keys.
- Add to `npm test` / CI.
- Fix the keys it finds today (including any raw status labels).

**Acceptance:** script passes on the current code; removing a key makes it fail.

---

## WP 2.0.9 — Verification script

`backend/src/scripts/verify-phase2-foundation.ts` checks:

- no trip with null `program_status` / `closing_status`
- no leg with null `leg_type` where `route_type` exists
- no leg with null `pickup_at` where date + time exist
- no assignment with null `assigned_at`
- no orphan `origin_location_id` / `destination_location_id`
- no duplicate leg codes
- counts: trips, legs, assignments, locations, rate cards

Run after the migration in dev and CI.

## Phase 2.0 exit gate

- [ ] Migration runs twice with no error
- [ ] Verification script passes
- [ ] Locations seeded; unmapped report reviewed
- [ ] Settings read/write works and changes a generated pickup
- [ ] Leg gates return 422 for every refused path
- [ ] Derived trip status matches the spec table
- [ ] Audit rows appear for status/assignment/price/issue/close
- [ ] `/reports/trip` returns 200 and matches legs
- [ ] i18n CI check passes
- [ ] Backend tsc + Jest, web tsc + Vitest + build all green
- [ ] `docs/PROGRESS.md` updated

---

# 4. Phase 2.1 — Dispatch and drivers

**Goal:** Daily Dispatch is the single place a leg is assigned, with the same rules in UI and API.
**Estimate:** 8 days · **Depends on:** 2.0.

## WP 2.1.1 — Dispatch query and columns

- Exact order: Leg serial, Trip serial, Agent, Date, Pickup time, Origin, Destination, Pax, Vehicles (assigned of required), Bus(es), Driver(s), Status, Warnings.
- Add agent name, pax planned, `vehicles_required`, assigned count and warning list to `listDispatchLegs`.
- Default range today → today + 2 days, sorted by pickup time.
- Search: trip serial, leg serial, agent, city.
- Keep the shared status mapping; no raw keys.
- Tests: column data shape, default range, search by each field.

## WP 2.1.2 — Assign panel with slots

- Compute required slots from `vehicles_required` (or the seat rule).
- Side panel: pickup time, route, pax, then N slots. Each slot = bus + driver.
- Filled slots show plate + driver; empty slots are required.
- Save disabled until every slot has a driver, or an explicit override with reason.
- API accepts the full assignment set in one transaction; partial save rejected.
- Edit existing assignments in the same panel.
- Tests: 2 required slots, save disabled at 1, override path, edit path.

## WP 2.1.3 — Bus availability

- Status per bus for the leg window: Available / Busy (conflicting leg) / In maintenance / Out of service / document expired.
- Show seats next to each bus.
- Server rejects unavailable buses; tests for each state.
- Reuse `bus_readiness`, `bus_documents`, `maintenance_tasks`.

## WP 2.1.4 — Conflict rule with travel time

- Add `location_travel_times` rows (airport ↔ hotels, Haram, ziyarah).
- Window = pickup − travel from previous drop-off → estimated arrival.
- Driver and bus conflict checks use the same window.
- Estimated end time stored on the leg or computed from route duration.
- Tests: overlapping legs conflict; a 30-minute gap with 45-minute travel conflicts.

## WP 2.1.5 — Capacity rule

- Seats assigned ≥ pax planned.
- Message: “Seats below pax by 16”.
- Saving a shortfall requires a reason; store `capacity_override_reason`; audit it.
- Tests: 29-seat bus on 45 pax, two buses cover, reason required.

## WP 2.1.6 — Bulk assign

- Select several legs of the same trip; assign the same bus + driver where no conflict.
- Report per leg: assigned / skipped (conflict) / needs decision.
- One transaction; no partial silent success.
- Tests.

## WP 2.1.7 — Assignment notifications and driver sheet

- On assignment: in-app notification to the driver (leg serial, pickup time and point, group leader, pax).
- Group leader message scheduled a configurable time before pickup (driver name, phone, plate).
- Use the existing communications stub; templates EN/AR.
- Driver sheet: printable page per driver, legs in order, pickup points, group leader phone.
- Tests: notification row created; driver sheet renders.

## WP 2.1.8 — Driver availability calendar

- API: assigned legs + approved leaves + days off for a date range.
- UI: per-driver timeline; same data feeds the Available/Busy/On Leave labels.
- Tests: leave overlaps a leg → On Leave; two legs overlap → Busy.

## WP 2.1.9 — Driver documents and expiry alerts

- CRUD license and iqama (number, expiry, file).
- Status: Valid / Expiring in N days / Expired (N from settings).
- Daily job creates notifications for HR and dispatch.
- UI on the driver detail page.
- Tests: 20 days → Expiring in 20 days; expired blocks assignment.

## WP 2.1.10 — Driving and rest limits

- Compute driving hours per day and rest between duties from legs.
- Warn when an assignment breaks 10 h/day, 8 h rest or 4.5 h continuous driving.
- Supervisor override with reason + audit.
- Tests for each limit and the override.

## Phase 2.1 exit gate

- [ ] On-leave driver cannot be selected or assigned by API
- [ ] Busy driver shows the conflicting leg serial
- [ ] 45-pax leg needing 2 buses shows “1 of 2 assigned”
- [ ] 29-seat bus on 45 pax shows “Seats below pax by 16” and needs a reason
- [ ] Bulk assign works and reports skips
- [ ] Assignment notification + driver sheet work
- [ ] Driver calendar, documents and limits work
- [ ] Dispatch default range and search match the spec
- [ ] All gates green

---

# 5. Phase 2.2 — Program, pricing and invoicing

**Goal:** a confirmed trip can never produce a SAR 0 invoice.
**Estimate:** 10 days · **Depends on:** 2.0, 2.1.

## WP 2.2.1 — Program status workflow

- `draft → quoted → confirmed → cancelled` with the section 4 gates.
- Draft → Quoted: at least one leg; vehicle type and count; price calculated or entered.
- Quoted → Confirmed: linked agent (not free text); `selling_price > 0`; every leg priced.
- Only Confirmed legs appear in Daily Dispatch.
- UI: status bar and actions on the trip page; refusal messages name the failing rule.
- Tests for every refused transition.

## WP 2.2.2 — Vehicles, ziyarah and departure buffer

- `vehicles_required = ceil(pax ÷ usable seats)` using the settings seat table; editable with a warning when lower.
- Two ziyarah checkboxes (Makkah, Madinah); generate only when ticked.
- Departure pickup = take-off − international 4 h / domestic 2 h − drive time from hotel.
- Arrival buffer continues to use JED 90 / MED 60 / other 60.
- Tests: 45 pax Bus → 1 bus? (45 usable seats) vs 2 buses if the client uses 22-seat Coasters; 14:00 JED → 15:30; international departure 4 h; domestic 2 h.

## WP 2.2.3 — Passenger upload and manifest

- CSV/Excel upload: name, passport, phone; validate and dedupe.
- Manifest shows “x of y registered”.
- Tests: valid file, duplicate row, missing column, large file.

## WP 2.2.4 — Quotation PDF

- PDF from the Quoted status: program, legs, vehicles, price.
- English and Arabic templates.
- Endpoint + download button.
- Tests: both languages render; totals match the trip.

## WP 2.2.5 — Rate cards, seasons and locations

- CRUD for rate cards and seasons (finance role).
- Lookup order: agent rate → location rate → city rate.
- A leg with no rate is **Unpriced** and blocks Confirmed.
- Tests: each lookup level, no rate, season boundary.

## WP 2.2.6 — Trip price and override

- Price = Σ(leg price × vehicles).
- Manual override requires the finance role; write old/new/user to audit.
- UI shows calculated vs override.
- Tests: calculation, override permission, audit row.

## WP 2.2.7 — Invoice lines per leg with VAT

- On Confirmed, generate one line per leg: description (leg serial, route, date), qty = vehicles, unit price, VAT 15%.
- Refresh the draft whenever the trip changes before issue.
- Tests: 4,500 + 675 = 5,175; line count equals leg count; refresh after a leg change.

## WP 2.2.8 — Editable draft

- Finance can edit lines, add extras (waiting time, extra leg) and discounts.
- Totals and VAT recalculate.
- Tests: edit, add, discount, totals.

## WP 2.2.9 — Issue rules and e-invoice

- Issue disabled when total = 0 or any line is unpriced.
- Issuing locks the invoice number.
- Generate QR code + ZATCA XML structure; store on the invoice.
- ZATCA Phase 2 clearance is behind the accountant decision; build QR + XML-ready now.
- Tests: zero total, unpriced line, successful issue, locked after issue.

## WP 2.2.10 — Payments

- Record deposit/partial/full against an invoice or the agent account.
- Status: Issued → Partially paid → Paid → Overdue.
- UI: payment form and history.
- Tests: partial, full, overpayment rejected, overdue.

## WP 2.2.11 — Credit notes

- Cancelling an issued leg/trip creates a credit-note draft for the affected lines.
- Issue credit note reduces the agent balance.
- UI: credit note list and detail.
- Tests: one leg cancelled, whole trip cancelled, no duplicate credit note.

## WP 2.2.12 — Agent statement and ageing

- Per agent: invoices, payments, credit notes, balance, ageing buckets (0–30, 31–60, 61–90, 90+).
- PDF export.
- Tests: balance math, ageing buckets, PDF.

## Phase 2.2 exit gate

- [ ] A confirmed trip priced at SAR 4,500 shows 4,500 + 675 = SAR 5,175
- [ ] Issue is disabled on a SAR 0 invoice
- [ ] Cancelling one leg of an issued invoice creates a credit note for that line
- [ ] A trip without an agent cannot be confirmed
- [ ] Quotation downloads in EN and AR
- [ ] Payment changes invoice status correctly
- [ ] Agent statement balance and ageing match the ledger
- [ ] All gates green

---

# 6. Phase 2.3 — Execution, driver mobile and expenses

**Goal:** the driver runs the leg from the road and every cost lands on the trip.
**Estimate:** 9 days · **Depends on:** 2.1, 2.2.

## WP 2.3.1 — Leg status flow and pax actual

- UI buttons in order: En route → At pickup → Picked up → Completed.
- `pax_actual` required at Picked up; variance alert when it differs from planned.
- Server gates from 2.0.4 apply; no UI-only checks.
- Tests: full flow, wrong order, missing pax, variance.

## WP 2.3.2 — Delay reasons and ETA

- Reason list: flight late, traffic, group not ready, vehicle issue, other.
- New estimated time required; group leader and dispatcher notified.
- Tests: reason required, ETA update, notification.

## WP 2.3.3 — Flight-linked pickup

- Dispatch can update the landing time; the arrival pickup shifts by the buffer.
- Driver alert on change.
- Real flight tracking is a later integration; the manual path must work now.
- Tests: landing +30 min → pickup +30 min.

## WP 2.3.4 — Live refresh

- Emit Socket.IO events on leg status, assignment and expense changes.
- Dispatch and trip page subscribe and refresh without a manual reload.
- Tests: event updates the row; no duplicate rows.

## WP 2.3.5 — Driver PWA

- Route `/driver` (separate from the admin dashboard).
- Login with mobile + OTP (decision 8) or existing user login.
- Today and tomorrow legs; pickup point + map link; group leader call button.
- Status buttons in order with time + GPS; pax count before Picked up.
- Report delay; add expense with photo.
- Driving hours today vs 10 h; today’s allowance.
- AR/EN; large buttons; offline queue for weak signal.
- Tests: component tests for each state; one Playwright flow.

## WP 2.3.6 — Expenses linked to legs

- Add `leg_id` to the form (search by serial); choosing a leg fills bus and driver.
- Header action on the trip page opens the form pre-filled.
- Categories: add Accommodation, Meals, Driver allowance (system only).
- Receipt upload; reject with reason.
- Tests: leg link, prefill, categories, reject, profit impact.

## WP 2.3.7 — Driver-submitted expenses

- From the driver PWA: fuel, toll, parking + photo, status Pending.
- Finance approves; it appears in the trip Finance panel.
- Tests: submit, approve, profit changes only after approval.

## WP 2.3.8 — Allowances and payroll

- Allowance rules by leg type and city pair (defaults SAR 50/30/120/80).
- Completing a leg creates a `driver_allowances` row per assigned driver.
- Payroll Generate pulls unpaid allowances into `trip_allowance`.
- Tests: rule match, completion creates one row per driver, payroll picks it up once.

## WP 2.3.9 — Driver performance

- On-time pickup rate, completed legs, violations per driver.
- Feed the existing Driver Scores screen.
- Tests: on-time vs late, completed count.

## Phase 2.3 exit gate

- [ ] Driver moves a leg through all four statuses and enters 44 pax
- [ ] Variance alert shows 44 of 45
- [ ] Driver submits a SAR 150 toll with a photo; finance approves it
- [ ] Completing a leg with an allowance rule adds it to the next payroll
- [ ] Dispatch and trip page refresh without manual reload
- [ ] Driver PWA works on a phone viewport, AR and EN
- [ ] All gates green

---

# 7. Phase 2.4 — Trip page, closing, profitability and reports

**Goal:** a trip is finished only when it is closed.
**Estimate:** 7 days · **Depends on:** 2.3.

## WP 2.4.1 — Trip page header and program box

- Header: trip name, number, program status, ops status, client, pax, nationality, fleet, dates.
- Actions: Edit Trip, Print Manifest, Trip Profitability, Add an expense, Invoice (open or create).
- Remove the old Trip Details card permanently; no duplicate data.
- Tests: each action routes correctly; status is read-only.

## WP 2.4.2 — Legs table

- One row per leg: type, pickup date/time, route, buses, drivers, pax actual/planned, status.
- Unassigned legs show “0 of 2” in red and link to Dispatch.
- Tests: assigned/unassigned rendering, link target.

## WP 2.4.3 — Finance panel

- Invoice number/status, revenue ex-VAT, VAT 15%, paid, balance.
- Approved expenses, driver allowances, profit so far.
- Pending expenses in orange.
- Tests: totals match the invoice and expenses; pending excluded from profit.

## WP 2.4.4 — Closing checklist and lock

- Checklist: all legs completed/cancelled · pax actual on every completed leg · no pending expenses · invoice issued · allowances created.
- Close Trip disabled until all pass; shows how many items are open.
- Closing locks trip, legs and expenses.
- Reopen requires the finance role; audit old/new status.
- Tests: each blocked item, successful close, locked write rejected, reopen audit.

## WP 2.4.5 — Profitability view

- Revenue = issued invoices − credit notes, ex-VAT.
- Expenses by category; driver allowances; profit and margin.
- Same figures feed the Trip Profitability report, with trip serial and agent columns.
- Tests: profit math with allowance and credit note.

## WP 2.4.6 — Reports

- Unbilled trips: confirmed/completed with no issued invoice.
- Agent statement and ageing (from 2.2.12).
- Driver utilization: legs, driving hours, allowances per driver and period.
- Fleet utilization: legs, hours, idle days per bus.
- On-time performance: on-time vs late by driver, location, leg type.
- Tests: seed data with known totals; each report matches.

## WP 2.4.7 — Notification matrix

- Trip confirmed → agent.
- Leg assigned → driver.
- Before pickup → group leader.
- Leg unassigned N hours before → dispatcher.
- Delay → group leader + dispatcher.
- Document expiring → HR + dispatcher.
- Invoice overdue → finance.
- Tests: each event creates the right notification for the right role.

## WP 2.4.8 — Section 15 end-to-end

Automate the nine-step scenario:

1. Create the 45-pax program (GA 980 JED 14:00, Makkah 4 nights, Madinah 3 nights, SV 821 MED 22:00) → 3 legs, 15:30 pickup, 2 buses.
2. Quoted → rate card price → quotation PDF.
3. Confirmed without agent refused; with agent → invoice lines + VAT.
4. On-leave driver refused; assign 2 buses + 2 drivers → 2 of 2.
5. Intercity leg 10 days early refused.
6. Driver moves the arrival leg through all statuses, 44 pax → variance 44 of 45.
7. SAR 150 toll with photo → finance approves.
8. All legs complete → Completed, 100%, checklist shows unissued invoice.
9. Issue invoice, record payment, close trip → profit = revenue − 150 − allowances; locked; payroll shows allowances.

## Phase 2.4 exit gate

- [ ] Section 15 scenario passes end to end without touching the database
- [ ] Closing checklist blocks and then locks correctly
- [ ] Profit matches revenue − expenses − allowances
- [ ] All five reports return correct numbers
- [ ] Notification matrix fires for every event
- [ ] No raw translation keys anywhere
- [ ] All gates green

---

# 8. Phase 2.5 — AI Dispatch (optional)

**Estimate:** 10–12 days · **Depends on:** 2.4 · **Decision required.**

- OR-Tools solver service: legs, vehicles, drivers, times, travel durations.
- Hard rules as constraints: availability, license/iqama, 10 h/day, 8 h rest, seats, maintenance, registration/insurance.
- Soft rules as score: same driver, empty km, fair hours, preferred driver, own fleet first.
- Proposed plan table with WHY reasons.
- “Needs your decision” options with one-click apply.
- Accept-and-notify, re-plan, unlock accepted legs.
- Rules screen for soft-rule weights.
- Natural-language commands (AR/EN) → solver actions, approval before save.
- Audit accepted plans and manual swaps.
- Performance target: 200 legs in under 10 seconds.

**Exit gate:** the plan respects every hard rule; same input gives the same plan; accepted plan is audited; 200 legs under 10 s.

---

# 9. Schedule with two developers

| Sprint | Weeks | Backend | Frontend |
|--------|-------|---------|----------|
| **1** | 1–2 | 2.0 migration, locations, settings, leg gates, audit | 2.0 settings UI, i18n check, dispatch column prep |
| **2** | 3–4 | 2.1 availability/conflicts/notifications + 2.2 rate cards, invoice lines | 2.1 assign panel, bus/driver UI, calendar + 2.2 program status, quotation |
| **3** | 5–6 | 2.2 payments, credit notes + 2.3 leg gates, allowances | 2.2 invoice UI, agent statement + 2.3 driver PWA, expenses |
| **4** | 7 | 2.4 reports, closing lock | 2.4 trip page, checklist, profitability |

**Core delivery: 7 weeks with two developers**, including a one-week hardening/E2E pass at the end. One developer: ~9 weeks. AI Dispatch adds 2–3 weeks.

---

# 10. Phase gate checklist (copy for each phase)

- [ ] Migration runs twice with no error
- [ ] Backend `tsc --noEmit` clean
- [ ] Backend Jest green (currently 522/522)
- [ ] Web `tsc --noEmit` clean
- [ ] Web Vitest green (currently 145/145)
- [ ] `next build` clean
- [ ] Every new API gate has a refused-path test
- [ ] Every new string has EN + AR
- [ ] Audit rows written where required
- [ ] Manual acceptance on the dev environment
- [ ] No stale code, dual paths or fallback rendering
- [ ] `docs/PROGRESS.md` and the tracker updated

---

# 11. Start sequence — first 10 tasks

Phase 2.0 needs no client decision. Start here:

1. Create `backend/src/migrate-phase12.ts` with the new tables and columns.
2. Add indexes and the status check constraints.
3. Write the backfills.
4. Run the migration twice; run the verification script.
5. Seed `locations` and map existing free text.
6. Add `company_settings` + typed defaults + settings endpoints.
7. Implement the leg status gates + refused-path tests.
8. Implement derived `ops_status` + tests.
9. Add the audit helper and wire the five actions.
10. Fix `/reports/trip`, add the i18n CI check, run the full gate.

Then report Phase 2.0 as complete and start Phase 2.1.
