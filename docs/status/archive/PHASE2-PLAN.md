> **ARCHIVED 19 Dec 2026 — superseded historical record, not current status.**
> Current docs: [docs/PROGRESS.md](../../PROGRESS.md) · [PDF-REPORT-AUDIT-2026-12-15.md](../PDF-REPORT-AUDIT-2026-12-15.md) · [FIX-PLAN-15-DEC-RETEST.md](../FIX-PLAN-15-DEC-RETEST.md) · [CONTRACT-VS-LIFECYCLE-COMPARISON-2026-12-19.md](../CONTRACT-VS-LIFECYCLE-COMPARISON-2026-12-19.md)

# SEUM Phase 2 — Gap Analysis & Delivery Plan

**Date:** 25 November 2026
**Companion tracker:** [`PHASE2-DONE-VS-LEFT.md`](./PHASE2-DONE-VS-LEFT.md) — the plain-English done/partial/left view per PDF.
**Execution plan:** [`PHASE2-EXECUTION-PLAN.md`](./PHASE2-EXECUTION-PLAN.md) — phase-by-phase work packages, gates and start sequence.

**Sources reviewed:**

- `SEUM-Phase2-Trips-Dispatch-Billing-Spec.pdf` — 14 pages, 21 Nov 2026 (the contract for Phase 2)
- `SEUM-Phase2-Screen-Concepts.pdf` — 8 pages (AI Dispatch, manual assign, trip page, driver mobile)
- `SEUM-Trips-8-Points-Status.pdf` — 9 pages, 21 Nov 2026 (the original 8-point report)
- Live database schema + code audit of this repository (25 Nov 2026)

**Status legend:** ✅ done · 🟡 partial · ❌ not started

---

## 1. Executive summary

Phase 2 turns the trips module into one closed loop:

> program entered once → priced and invoiced from the same record → each leg assigned to an available driver and bus → driver executes the leg under server-enforced rules → every expense and allowance lands on the trip → profit is real when the trip closes.

The 8-point report has been closed (all 8 items are now done or have a working first pass). The Phase 2 spec goes substantially further: it adds a proper data model (locations, rate cards, payments, credit notes, allowances), server-side status gates, per-leg assignment with availability, program statuses, leg-based invoicing with VAT, a driver mobile view, expenses linked to legs, and trip closing/profitability.

**Remaining core work: ~39 developer-days** (one senior full-stack developer), or **~7 weeks with two developers working in parallel, including a hardening pass**. The optional AI Dispatch screen adds ~10–12 days.

The critical path is:

```
2.0 data model + status gates
      ↓
2.1 dispatch + driver availability
      ↓
2.2 program status + pricing + invoicing
      ↓
2.3 execution + driver mobile + expenses
      ↓
2.4 trip page + closing + profitability + reports
```

Nothing in 2.2 can be accepted before 2.0 and 2.1, because invoicing depends on confirmed programs and per-leg assignment. Nothing in 2.4 can be accepted before 2.3, because closing depends on leg statuses, pax actuals and expenses.

---

## 2. What is already done (since the 21 Nov report)

### 2.1 The 8-point status report

| # | Request | Status now | What remains |
|---|---------|-----------|--------------|
| 1 | Trip Dispatch with driver availability per leg | ✅ first pass | Full spec: one slot per required vehicle, bus availability, capacity reason, bulk assign, notifications, driver sheet (Phase 2.1) |
| 2 | Search in the Trips list | ✅ | Verify Daily Dispatch search filters by trip/leg serial, agent and city |
| 3 | Auto-generated leg locations | ✅ | Departure buffer per spec (4 h international / 2 h domestic + drive time); ziyarah opt-in (Phase 2.2) |
| 4 | Trip page: remove Trip Details card; add Profitability, Add expense, Invoice | 🟡 | Card removed; three header actions still missing (Phase 2.4) |
| 5 | Trip Completion % and Assignment Completion % | ✅ | Both rings live, formula matches the spec |
| 6 | Trip Calendar shows no trips | ✅ | Minor: add trip serial / group name to calendar cards |
| 7 | Trips Manager assignment | ✅ | Screen retired; menu redirects to Daily Dispatch |
| 8 | Type column / leg-level rows | ✅ | Columns no longer shifted |

### 2.2 What was built on top

- Edit Trip saves without 422 and keeps 5 legs; no duplicate auto legs on regenerate.
- Arrival pickup = landing + airport exit buffer (JED 90 / MED 60 / other 60). Client acceptance **14:00 JED → 15:30 pickup** is covered by a unit test.
- Single shared leg generator used by create, edit, regenerate, recurring and import.
- `trips.bus_id` / `driver_id` kept as a derived rollup (first leg assignment) so legacy reports keep working; bus/driver no longer live on the trip page.
- Server-side driver availability: available / busy (with conflicting leg) / on leave / license expired.
- Session refresh + 401 redirect; capability-driven sidebar; table column fix; Latin digits in the English UI.
- Rollup verification: 0 bus mismatches, 0 driver mismatches, 0 orphaned rollups.

**Current gates:** web 145/145 tests, backend 522/522 tests, both TypeScript builds clean, `next build` clean.

---

## 3. What is left — by module

### Module A — Trip program

| Item | Status | Remaining work |
|------|--------|----------------|
| A1 Edit Trip fix, no leg duplication | ✅ | — |
| A2 Arrival buffer | ✅ | — |
| A2 Departure pickup | 🟡 | Today it uses the same 90/60-minute buffer. Spec: take-off − 4 h international / 2 h domestic − drive time from hotel. Needs airport check-in settings + drive time. |
| A3 Ziyarah opt-in | ❌ | A ziyarah leg is generated per hotel by default. Replace with two checkboxes (Makkah / Madinah) and generate only when ticked. |
| A4 Program status | ❌ | No `program_status` column. Add Draft → Quoted → Confirmed → Cancelled with the section 4 gates. Only Confirmed legs appear in Daily Dispatch. |
| A5 Vehicles suggested | 🟡 | `vehicle_count` is manual. Add `vehicles_required = ceil(pax ÷ usable seats)` with the seat table (Bus 45, Coaster 22, Hiace 11, Staria 8, GMC 6, Sedan 4), editable with a warning when lower. |
| A6 Passenger list upload | 🟡 | Manual add only. Add Excel/CSV upload (names, passport, phone) and “x of y registered” on the manifest. |
| A7 Quotation PDF | ❌ | No quotation exists. Generate EN + AR PDF from the Quoted status: program, legs, vehicles, price. |

### Module B — Pricing and invoicing

| Item | Status | Remaining work |
|------|--------|----------------|
| B1 Rate card + seasons | ❌ | No `rate_cards`, `seasons` or `locations` tables. Build lookup: agent rate → location rate → city rate. Flag a leg **Unpriced** and block Confirmed. |
| B2 Trip price | 🟡 | `selling_price` exists but is not the sum of leg prices × vehicles. Add calculation, finance-only manual override, audit entry (old/new/user). |
| B3 Invoice lines per leg | 🟡 | `invoice_line_items` exists; the auto draft is a rough SAR 0 invoice. Generate one line per leg: leg serial + route + date, qty = vehicles, unit price, VAT 15%. Refresh the draft on every trip change before issue. |
| B4 Editable draft | 🟡 | API can update a draft; add finance UI to edit lines, add extras (waiting time, extra leg) and discounts. |
| B5 Issue rules + e-invoice | 🟡 | Issue only checks the status transition. Add: total > 0, every line priced, invoice number locked, QR code + ZATCA XML. |
| B6 Payments | 🟡 | Only `invoices.paid_amount` is stored. Add a `payments` table (deposit/partial/full, method, reference, received_at) and the Issued → Partially paid → Paid → Overdue transitions. |
| B7 Credit notes | ❌ | No table. Cancelling an issued leg/trip creates a credit-note draft for the affected lines. |
| B8 Agent statement + ageing | ❌ | Per agent: invoices, payments, credit notes, balance, ageing buckets, PDF export. |

### Module C — Dispatch and assignment

| Item | Status | Remaining work |
|------|--------|----------------|
| C1 Leg rows | 🟡 | Add Agent, Pax, Vehicles (assigned of required) and Warnings columns in the exact order. Default range today → today + 2 days, sorted by pickup time. Search by trip serial, leg serial, agent, city. |
| C2 Assign panel | 🟡 | Current modal assigns one bus + one driver. Spec wants a side panel with one slot per required vehicle; Save disabled until every slot has a driver (or explicit override with reason). |
| C3 Driver availability | ✅ | Available / Busy (conflicting leg) / On leave / license status; server rejects busy, on-leave and expired drivers. |
| C4 Bus availability | ❌ | Only active buses are listed. Add Available / Busy (conflicting leg) / In maintenance / Out of service / document expired, with seats shown. Server must reject invalid buses. |
| C5 Conflict rule | 🟡 | Driver overlap uses the leg window. Add travel time from the location distance table: window = pickup − travel from previous drop-off → estimated arrival. |
| C6 Capacity rule | 🟡 | Warning only. Add “Seats below pax by N” and require a reason to save a shortfall. |
| C7 Bulk assign | ❌ | Select several legs of one trip and assign the same bus + driver where no conflict. |
| C8 Assignment notifications | ❌ | No notification is sent. Driver gets leg time, pickup point, group leader, pax; group leader gets driver name, phone, plate a configurable time before pickup. |
| C9 Driver sheet | ❌ | Printable/mobile daily sheet per driver, legs in order. |

### Module D — Drivers

| Item | Status | Remaining work |
|------|--------|----------------|
| D1 Availability calendar | ❌ | One timeline per driver: assigned legs, approved leaves, days off. Same data feeds dispatch labels. |
| D2 Documents | 🟡 | `driver_documents` table exists but is empty and has no UI. Add license + iqama number/expiry, Valid / Expiring (30 days) / Expired, daily alert to HR and dispatch. |
| D3 Driving and rest limits | ❌ | Add company settings (10 h driving/day, 8 h rest, 4.5 h break warning), dispatch warning, supervisor override with reason. |
| D4 Driver mobile view | ❌ | No driver route. Build PWA: today/tomorrow legs, pickup point + map link, group leader call, status buttons in order, pax count, delay report, expense with photo, hours vs limit, allowance today, AR/EN, offline queue. |
| D5 Allowance per leg | 🟡 | `driver_payroll.trip_allowance` exists as an aggregate. Add `driver_allowances` table, rules by leg type and city pair, create on leg completion, pull unpaid into payroll. |
| D6 Performance | 🟡 | Driver Scores screen exists. Add on-time pickup rate, completed legs and violations computed from legs. |

### Module E — Execution

| Item | Status | Remaining work |
|------|--------|----------------|
| E1 Leg status gates | ❌ | `PATCH /trip-legs/:id/status` accepts any status. Enforce: assignment covers vehicles_required; seats ≥ pax; no conflict; driver available/licensed; start window (3 h before pickup); pax_actual at Picked up; reason at Cancelled. Return 422 with the failing rule in plain words. |
| E2 Derived trip status | 🟡 | Start/Complete buttons are gone from the trip page, but `ops_status` does not exist. Derive it from legs (Confirmed / In progress / Completed, waiting for closing / Cancelled) and make it read-only. |
| E3 Delay handling | 🟡 | Delay fields exist. Add reason list (flight late, traffic, group not ready, vehicle issue, other), new estimated time, notify group leader and dispatcher. |
| E4 Flight-linked pickup | ❌ | Dispatch can update landing time and the arrival pickup follows. Real flight tracking when a provider is chosen. |
| E5 Pax actual + variance | ❌ | Add `pax_actual`; require it at Picked up; alert operations when it differs from planned and show it on the manifest. |
| E6 Live refresh | 🟡 | Socket.IO provider exists; pages do not subscribe. Refresh dispatch and trip page after each action without manual reload. |
| E7 Translated status labels | 🟡 | Dispatch uses shared status keys; the trip page still prints raw `en_route`. Use the same mapping everywhere. |

### Module F — Expenses

| Item | Status | Remaining work |
|------|--------|----------------|
| F1 Trip + leg link | 🟡 | `trip_id` exists; `leg_id` does not. Add leg searchable by serial; choosing a leg fills bus and driver from its assignment. |
| F2 Add expense from trip | ❌ | Add a header action that opens the expense form pre-filled with the trip. |
| F3 Categories | 🟡 | Missing Accommodation, Meals, Driver allowance (system only). Keep Fuel, Tolls, Parking, Permits, Maintenance, Other. |
| F4 Receipt + approval | 🟡 | `receipt_url`, approve and reimburse exist; add reject with reason, receipt upload UI, and show Pending in orange. |
| F5 Driver-submitted expenses | ❌ | From the driver mobile leg: fuel, toll, parking with photo, entering as Pending. |
| F6 Posting | ✅ | Approved expenses post to the chart of accounts; pending and rejected do not affect profit. |

### Module G — Closing, profitability and the trip page

| Item | Status | Remaining work |
|------|--------|----------------|
| G1 Remove Trip Details card | ✅ | — |
| G2 Header actions | 🟡 | Edit and Print Manifest exist. Add Trip Profitability, Add an expense, Invoice (open or create). |
| G3 Two progress rings | ✅ | Formula matches the spec; both update after leg/assignment changes. |
| G4 Legs table | 🟡 | Timeline exists; add leg type, pickup date/time, buses, drivers, pax actual/planned, status. Unassigned legs show “0 of 2” in red and link to Dispatch. |
| G5 Closing checklist + lock | ❌ | Add checklist (all legs completed/cancelled, pax actual entered, no pending expenses, invoice issued, allowances created), Close Trip disabled until all pass, lock trip/legs/expenses, reopen with finance role + audit. |
| G6 Profitability view | 🟡 | Finance panel exists; add driver allowances and the full Trip Profitability view. Report needs trip serial and agent columns. |

### Section 12 — Notifications and reports

| Item | Status | Remaining work |
|------|--------|----------------|
| Notification events | 🟡 | In-app notifications table exists; wire the matrix: trip confirmed, leg assigned, leg unassigned N hours before, delay, document expiring, invoice overdue. |
| Trip profitability report | 🟡 | Exists; add allowances, trip serial and agent columns. |
| Unbilled trips | ❌ | Confirmed/completed trips with no issued invoice. |
| Agent statement and ageing | ❌ | See B8. |
| Driver utilization | ❌ | Legs, driving hours, allowances per driver and period. |
| Fleet utilization | 🟡 | Bus utilization query exists; add legs/hours/idle days to the report UI. |
| On-time performance | ❌ | On-time vs late pickups by driver, location and leg type. |
| Trip Reports 500 | 🟡 | Verify `GET /operations/reports/trip`; recompute from legs. |

### Section 13 — Cross-cutting

| Item | Status | Remaining work |
|------|--------|----------------|
| Session refresh + 401 redirect | ✅ | — |
| Role-based menu | ✅ | Capability-driven sidebar. |
| Table columns | ✅ | — |
| Translations | 🟡 | Keys exist; add the CI check for missing keys and remove raw status labels. |
| Dates and numbers | ✅ | `ar-SA-u-nu-latn` keeps Latin digits in both UIs. |
| Audit log | ❌ | Table exists but is empty. Record status changes, assignments, price overrides, invoice issue, trip close — user + time. |
| Locations cleanup | ❌ | No `locations` table. Create it, seed airports/hotels/cities, map existing free text (makkah, medinah, MED, EGAPT). |
| Trip Reports 500 | 🟡 | See section 12. |

### Screen concepts

| Screen | Status | Remaining work |
|--------|--------|----------------|
| 1. AI Dispatch | ❌ | Whole-day optimiser (OR-Tools), WHY column, needs-decision options, natural-language commands, rules screen. **Scope decision required** — see section 7. |
| 2. Daily Dispatch manual assign | 🟡 | Side panel with slots, bus availability, save-disabled counter (Phase 2.1). |
| 3. Trip page | 🟡 | Header actions, legs table, finance panel, closing checklist (Phase 2.4). |
| 4. Driver mobile | ❌ | PWA (Phase 2.3). |

---

## 4. Verified data-model gaps

Checked against the live database on 25 Nov 2026.

### Missing tables

| Table | Needed for |
|-------|-----------|
| `locations` | Canonical airports, hotels, stations, ziyarah points, city, lat/lng, pickup point, exit buffer |
| `rate_cards` | Price per vehicle by leg type, from/to city, vehicle type, season, agent override |
| `seasons` | Normal, Ramadan, last 10 nights, Hajj |
| `payments` | Deposits/partial payments against invoice or agent |
| `credit_notes` | Credit note header + lines |
| `driver_allowances` | Per-leg allowance, rule, payroll link |
| `settings` | Company settings: buffers, check-in times, seat table, driving limits, expiry warning days |

Existing tables that can be reused: `bus_documents`, `bus_readiness`, `driver_documents`, `driver_leaves`, `trip_status_logs`, `notifications`, `audit_logs`, `trip_passengers`, `invoice_line_items`, `communication_settings`, `whatsapp_templates`.

### Missing columns

| Table | Columns to add |
|-------|----------------|
| `trips` | `program_status`, `ops_status`, `closing_status`, `vehicles_required`, `closed_at`, `closed_by` |
| `trip_legs` | `leg_type`, `origin_location_id`, `destination_location_id`, `pickup_at`, `source_ref`, `pax_planned`, `pax_actual`, `delay_reason` |
| `trip_leg_assignments` | `seats`, `assigned_by`, `assigned_at`, `notified_at` |
| `invoice_line_items` | `leg_id`, `vat_rate`, `vat_amount` |
| `invoices` | `agent_id` (currently free-text `customer_name`) |
| `expenses` | `leg_id` (approval uses existing `status`/`approved_by`) |

**Compatibility note:** the spec says to remove `trips.bus_id` / `driver_id`. We deliberately keep them as a derived rollup because 20+ backend services and legacy reports read them. They are hidden from the UI and synced from the first leg assignment. This deviation is already agreed internally and should be confirmed with the client.

---

## 5. Delivery plan

### Phase 2.0 — Foundation, data model and server gates

**Goal:** the database and API can support everything else; no screen changes yet.

1. Idempotent migration for all missing tables and columns in section 4.
2. `locations` seed + free-text mapping (`makkah`, `medinah`, `MED`, `EGAPT`, etc.).
3. `settings` service + defaults (buffers, check-in, seat table, limits, expiry days).
4. Leg status gates on the API: assignment, start window, pax actual, cancel reason, 422 with plain-language rule.
5. Derived `ops_status` from legs; stop accepting manual trip status.
6. Audit helper + writes for status changes, assignments, price overrides, invoice issue, trip close.
7. Fix `/operations/reports/trip` and compute the summary from legs.
8. CI check: every `t("key")` used in the web app exists in EN and AR dictionaries.
9. Backfill: `vehicles_required` from `vehicle_count`; `leg_type` from `route_type`; `pickup_at` from `leg_date + departure_time`.

**Acceptance:** migration runs twice without error; TR-2026-0033 edits and keeps 5 legs; an unassigned leg cannot move to En route (422 “Assign a driver first”); a leg 10 days early returns 422 “Outside start window”; audit rows appear for each action.

**Estimate:** 5 days.

---

### Phase 2.1 — Dispatch completion and driver compliance

**Goal:** Daily Dispatch is the one place a leg is assigned, with the same rules in UI and API.

1. Exact column order: Leg serial, Trip serial, Agent, Date, Pickup time, Origin, Destination, Pax, Vehicles (assigned/required), Bus(es), Driver(s), Status, Warnings.
2. Default range today → today + 2 days, sorted by pickup; search by trip serial, leg serial, agent, city.
3. Assign side panel: one slot per required vehicle; each slot picks a bus + driver; Save disabled until all slots filled (or override with reason).
4. Bus availability: Available / Busy (conflicting leg) / In maintenance / Out of service / document expired; seats shown; server rejects.
5. Conflict rule with travel time from the location distance matrix; capacity shortfall requires a reason.
6. Bulk assign for several legs of one trip.
7. Assignment notifications (in-app + communications stub) and printable driver sheet.
8. Driver availability calendar (legs + approved leaves + days off).
9. Driver documents UI (license/iqama, expiry status) + daily expiry alert.
10. Driving/rest limits + supervisor override with reason.

**Acceptance (from the spec):** an on-leave driver cannot be selected or assigned by API; a busy driver shows “Busy: TR-2026-0032-S3”; a 45-pax leg needing 2 buses shows “1 of 2 assigned”; a 29-seat bus on 45 pax shows “Seats below pax by 16”; Trips Manager remains retired.

**Estimate:** 8 days.

---

### Phase 2.2 — Program, pricing and invoicing

**Goal:** a confirmed trip can never produce a SAR 0 invoice.

1. Program status workflow Draft → Quoted → Confirmed → Cancelled with section 4 gates; only Confirmed legs in Daily Dispatch.
2. Vehicles suggestion from usable seats; editable with warning.
3. Ziyarah opt-in (two checkboxes).
4. Departure pickup = take-off − 4 h international / 2 h domestic − drive time.
5. Passenger Excel/CSV upload + “x of y registered”.
6. Quotation PDF EN + AR.
7. Rate cards + seasons + agent override; lookup order agent → location → city; Unpriced flag blocks Confirmed.
8. Trip price = sum of leg prices × vehicles; finance-only manual override with audit.
9. Invoice lines per leg with VAT 15%; draft refresh before issue.
10. Editable draft (lines, extras, discounts).
11. Issue rules: total > 0, every line priced; lock number; QR + ZATCA XML structure.
12. Payments table + status transitions.
13. Credit notes on issued leg/trip cancellation.
14. Agent statement + ageing + PDF.

**Acceptance:** a confirmed trip priced at SAR 4,500 shows 4,500 + 675 VAT = SAR 5,175; Issue is disabled on a SAR 0 invoice; cancelling one leg of an issued invoice creates a credit note for that line; a trip without an agent cannot be confirmed; quotation downloads in EN and AR.

**Estimate:** 10 days.

---

### Phase 2.3 — Execution, driver mobile and expenses

**Goal:** the driver runs the leg from the road and every cost lands on the trip.

1. Leg status flow En route → At pickup → Picked up → Completed with server gates; pax_actual required at Picked up; variance alert.
2. Delay reasons + new estimated time + notifications.
3. Flight-linked pickup: dispatch updates landing time, pickup follows; provider integration later.
4. Live refresh of dispatch and trip page via Socket.IO.
5. Driver PWA: mobile + OTP login, today/tomorrow legs, pickup point + map link, group leader call, status buttons, pax count, delay, expense with photo, hours vs limit, allowance today, AR/EN, offline queue.
6. Expenses: `leg_id`, add from trip, categories (Accommodation, Meals, Driver allowance system-only), receipt upload, reject with reason, driver-submitted pending, posting to CoA.
7. Driver allowance rules + creation on completion + payroll pull.
8. Driver performance metrics (on-time, completed legs, violations) into Driver Scores.

**Acceptance (spec section 15 steps 6–7):** a driver moves the arrival leg through all four statuses and enters 44 pax; a variance alert shows 44 of 45; a driver submits a SAR 150 toll with a photo and finance approves it; completing a leg with an allowance rule adds it to the next payroll run.

**Estimate:** 9 days.

---

### Phase 2.4 — Trip page, closing, profitability and reports

**Goal:** a trip is finished only when it is closed.

1. Trip page header: program status + ops status, client, pax, nationality, fleet, dates.
2. Header actions: Edit Trip, Print Manifest, Trip Profitability, Add an expense, Invoice (open or create).
3. Legs table: type, pickup date/time, route, buses, drivers, pax actual/planned, status; unassigned “0 of 2” in red linking to Dispatch.
4. Finance panel: invoice number/status, revenue ex-VAT, VAT, paid, balance; approved expenses, allowances, profit; pending expenses in orange.
5. Closing checklist + Close Trip disabled until all pass; lock trip/legs/expenses; reopen with finance role + audit.
6. Trip Profitability view: revenue (issued invoices − credit notes, ex-VAT), expenses by category, allowances, profit, margin.
7. Reports: unbilled trips, agent statement/ageing, driver utilization, fleet utilization, on-time performance; trip profitability with trip serial + agent columns.
8. Notification matrix (confirmed, assigned, unassigned N hours before, delay, document expiring, invoice overdue).
9. Full section 15 acceptance scenario as an automated E2E test.

**Acceptance:** the 9-step section 15 scenario passes end to end without touching the database; profit = revenue − SAR 150 − driver allowances; the trip locks after closing; payroll shows both drivers’ allowances.

**Estimate:** 7 days.

---

### Phase 2.5 — AI Dispatch (optional, scope decision required)

**Goal:** plan a whole day in one click.

1. OR-Tools solver service: legs, vehicles, drivers, times, travel durations; hard rules as constraints, soft rules as score.
2. Proposed plan table with WHY reasons and “Needs your decision” options.
3. Accept-and-notify, re-plan, unlock accepted legs.
4. Rules screen for soft-rule weights.
5. Natural-language commands (Arabic/English) translated to solver actions; approval before save.
6. Audit of accepted plans and manual swaps; target 200 legs in under 10 seconds.

**Estimate:** 10–12 days. This is a separate optimiser build, not a screen tweak; recommend confirming whether it is Phase 2 or Phase 3.

---

## 6. Schedule

### With one senior full-stack developer

| Phase | Days | Cumulative |
|-------|------|-----------|
| 2.0 Foundation | 5 | 5 |
| 2.1 Dispatch + drivers | 8 | 13 |
| 2.2 Program + pricing + invoicing | 10 | 23 |
| 2.3 Execution + mobile + expenses | 9 | 32 |
| 2.4 Trip page + closing + reports | 7 | 39 |
| Buffer (15%) | 6 | 45 |
| **Core total** | | **~9 weeks** |
| 2.5 AI Dispatch (optional) | 10–12 | +2–2.5 weeks |

### With two developers (one backend, one frontend)

| Sprint | Weeks | Backend | Frontend |
|--------|-------|---------|----------|
| Sprint 1 | 1–2 | 2.0 migration, locations, settings, leg gates, audit | 2.0 settings UI, i18n check, dispatch column prep |
| Sprint 2 | 3–4 | 2.1 availability/conflicts/notifications + 2.2 rate cards, invoice lines | 2.1 assign panel, bus/driver UI, calendar + 2.2 program status, quotation |
| Sprint 3 | 5–6 | 2.2 payments, credit notes + 2.3 leg gates, allowances | 2.2 invoice UI, agent statement + 2.3 driver PWA, expenses |
| Sprint 4 | 7 | 2.4 reports, closing lock | 2.4 trip page, checklist, profitability |

**Core delivery: 7 weeks with two developers**, including a one-week hardening/E2E pass at the end.

The client’s four-sprint structure still fits; the difference is that sprint 1 now includes the data model and gates, which the original plan assumed already existed.

---

## 7. Decisions needed before Phase 2.2

| # | Decision | Why it blocks |
|---|----------|---------------|
| 1 | **ZATCA phase and integration path** — Phase 1 QR only, or Phase 2 Fatoora clearance (XML, cryptographic stamp)? | Determines the e-invoice implementation and whether go-live waits for accountant sign-off. |
| 2 | **WhatsApp / SMS provider** — WhatsApp Business Cloud API + licensed Saudi SMS sender name. | Notification delivery; templates can be built now, credentials needed before go-live. |
| 3 | **Flight tracking provider** — or confirm manual landing-time updates until one is chosen. | Module E4. |
| 4 | **AI Dispatch scope** — include in Phase 2.5 or defer to Phase 3? | Adds 10–12 days and an OR-Tools service. |
| 5 | **Rate card seed data** — does finance fill it, or do we import a starter matrix? | Without rates every leg is Unpriced and Confirmed is blocked. |
| 6 | **Seasons dates** — Hijri dates for 2027 (Normal, Ramadan, last 10 nights, Hajj). | Pricing lookup. |
| 7 | **Allowance amounts and driving limits** — confirm the defaults (SAR 50/30/120/80; 10 h/8 h/4.5 h) against company policy and the Transport General Authority. | Payroll and dispatch warnings. |
| 8 | **Driver login** — mobile + OTP provider, or reuse the existing user login? | Driver PWA authentication. |

---

## 8. Definition of Done — section 15 acceptance scenario

Run on the test environment after Phase 2.4; every step must pass without touching the database.

1. Create a program for agent SEUM DEMO: 45 pax, Indonesia, arrival GA 980 at JED 14:00, Makkah hotel 4 nights, Madinah hotel 3 nights, departure SV 821 from MED 22:00. Expect 3 legs (plus ziyarah only if ticked), arrival pickup 15:30, 2 buses suggested.
2. Move to Quoted: price comes from the rate card; download the quotation PDF.
3. Try Confirmed without an agent link: refused. Link the agent and confirm: invoice draft shows one line per leg with 15% VAT.
4. In Daily Dispatch, try to assign a driver who is on leave: refused. Assign two buses and two available drivers to the arrival leg: leg shows 2 of 2; driver and group leader are notified.
5. Try to start the intercity leg 10 days early: refused.
6. On the day, the driver moves the arrival leg to En route, At pickup, Picked up (enters 44 pax), Completed. A variance alert shows 44 of 45.
7. Driver submits a SAR 150 toll with a photo; finance approves it.
8. Finish all legs. Trip shows Completed, 100% completion; closing checklist lists the unissued invoice.
9. Issue the invoice, record full payment, close the trip. Profit = revenue − SAR 150 − driver allowances; the trip is locked; payroll shows both drivers’ allowances.

**Cross-cutting gates for every phase:**

- Backend `tsc --noEmit` clean.
- Backend Jest suite green (currently 522/522).
- Web `tsc --noEmit` clean (currently one pre-existing `FuelLogs.test.tsx` error).
- Web Vitest suite green (currently 145/145).
- `next build` clean.
- Migration runs twice without error.
- New i18n keys present in EN and AR; CI check passes.
- Every new API gate has a unit test for the refused path, not only the happy path.

---

## 9. Recommended immediate next actions

1. Confirm decisions 1–8 above (at minimum 1, 4 and 5).
2. Start **Phase 2.0** — migration + locations + settings + leg gates + audit.
3. Keep the existing 8-point fixes frozen; no new work on Trips Manager or trip-level assignment.
4. Prepare test data for the section 15 scenario (agent, 45-pax program, JED/MED flights) so acceptance can run as soon as Phase 2.4 lands.
5. Hold the code handover to the client’s repository until the end of the project, as agreed; push milestone tags internally so progress is visible.

---

## 10. Out of scope for Phase 2 (unless the client adds it)

- Native iOS/Android app — the spec asks for a PWA first.
- Real GPS hardware integration beyond the existing GPS module.
- Customer portals and online payments (separate roadmap item).
- Full ZATCA Phase 2 cryptographic clearance until the accountant confirms the go-live date; we will build QR + XML-ready output first.
- AI Dispatch if decision 4 defers it.
