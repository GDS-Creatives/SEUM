# SEUM Phase 2 — Consolidated Spec

**Source:** SEUM-Phase2-Trips-Dispatch-Billing-Spec.pdf (14 pages, 21 Nov 2026)  
**Last updated:** 2 December 2026  
**Companion:** [docs/PROGRESS.md](../PROGRESS.md) (status log), [PDF-REPORT-AUDIT-2026-12-15.md](../status/PDF-REPORT-AUDIT-2026-12-15.md) (audit + test evidence), [CONTRACT-VS-LIFECYCLE-COMPARISON-2026-12-19.md](../status/CONTRACT-VS-LIFECYCLE-COMPARISON-2026-12-19.md) (contract vs lifecycle scope). Superseded plans are in `docs/status/archive/`.

---

## Overview

Phase 2 turns the trips module into one closed loop:

> program entered once → priced and invoiced from the same record → each leg assigned to an available driver and bus → driver executes the leg under server-enforced rules → every expense and allowance lands on the trip → profit is real when the trip closes.

The 8-point status report (all 8 items closed or first-pass done) is the foundation. Phase 2 adds: proper data model (locations, rate cards, payments, credit notes, allowances), server-side status gates, per-leg assignment with availability, program statuses, leg-based invoicing with VAT, driver mobile view, expenses linked to legs, and trip closing/profitability.

**Estimated effort:** ~39 developer-days (one senior full-stack), ~7 weeks with two developers.

---

## Phase 2.0 — Foundation, data model and server gates (5 days)

### Goal
Database and API support everything else; no screen changes yet.

### Work items
1. Idempotent migration for all missing tables and columns.
2. `locations` seed + free-text mapping (`makkah`, `medinah`, `MED`, `EGAPT`, etc.).
3. `settings` service + defaults (buffers, check-in, seat table, limits, expiry days).
4. Leg status gates on the API: assignment, start window, pax actual, cancel reason, 422 with plain-language rule.
5. Derived `ops_status` from legs; stop accepting manual trip status.
6. Audit helper + writes for status changes, assignments, price overrides, invoice issue, trip close.
7. Fix `/operations/reports/trip` and compute summary from legs.
8. CI check: every `t("key")` used in web app exists in EN and AR dictionaries.
9. Backfill: `vehicles_required` from `vehicle_count`; `leg_type` from `route_type`; `pickup_at` from `leg_date + departure_time`.

### Acceptance
- Migration runs twice without error.
- TR-2026-0033 edits and keeps 5 legs.
- Unassigned leg cannot move to En route (422 "Assign a driver first").
- Leg 10 days early returns 422 "Outside start window".
- Audit rows appear for each action.

---

## Phase 2.1 — Dispatch completion and driver compliance (8 days)

### Goal
Daily Dispatch is the one place a leg is assigned, with same rules in UI and API.

### Work items
1. Exact column order: Leg serial, Trip serial, Agent, Date, Pickup time, Origin, Destination, Pax, Vehicles (assigned/required), Bus(es), Driver(s), Status, Warnings.
2. Default range today → today + 2 days, sorted by pickup; search by trip serial, leg serial, agent, city.
3. Assign side panel: one slot per required vehicle; each slot picks bus + driver; Save disabled until all slots filled (or override with reason).
4. Bus availability: Available / Busy / In maintenance / Out of service / document expired; seats shown; server rejects.
5. Conflict rule with travel time from location distance matrix; capacity shortfall requires reason.
6. Bulk assign for several legs of one trip.
7. Assignment notifications (in-app + communications stub) and printable driver sheet.
8. Driver availability calendar (legs + approved leaves + days off).
9. Driver documents UI (license/iqama, expiry status) + daily expiry alert.
10. Driving/rest limits + supervisor override with reason.

### Acceptance
- On-leave driver cannot be selected or assigned by API.
- Busy driver shows "Busy: TR-2026-0032-S3".
- 45-pax leg needing 2 buses shows "1 of 2 assigned".
- 29-seat bus on 45 pax shows "Seats below pax by 16".
- Trips Manager remains retired.

---

## Phase 2.2 — Program, pricing and invoicing (10 days)

### Goal
A confirmed trip can never produce a SAR 0 invoice.

### Work items
1. Program status workflow: Draft → Quoted → Confirmed → Cancelled with section 4 gates; only Confirmed legs in Daily Dispatch.
2. Vehicles suggestion from usable seats; editable with warning.
3. Ziyarah opt-in (two checkboxes: Makkah / Madinah).
4. Departure pickup = take-off − 4h international / 2h domestic − drive time.
5. Passenger Excel/CSV upload + "x of y registered".
6. Quotation PDF EN + AR.
7. Rate cards + seasons + agent override; lookup order agent → location → city; Unpriced flag blocks Confirmed.
8. Trip price = sum of leg prices × vehicles; finance-only manual override with audit.
9. Invoice lines per leg with VAT 15%; draft refresh before issue.
10. Editable draft (lines, extras, discounts).
11. Issue rules: total > 0, every line priced; lock number; QR + ZATCA XML structure.
12. Payments table + status transitions (Issued → Partially paid → Paid → Overdue).
13. Credit notes on issued leg/trip cancellation.
14. Agent statement + ageing + PDF export.

### Acceptance
- Confirmed trip priced at SAR 4,500 shows 4,500 + 675 VAT = SAR 5,175.
- Issue disabled on SAR 0 invoice.
- Cancelling one leg of issued invoice creates credit note for that line.
- Trip without agent cannot be confirmed.
- Quotation downloads in EN and AR.

---

## Phase 2.3 — Execution, driver mobile and expenses (9 days)

### Goal
Driver runs the leg from the road; every cost lands on the trip.

### Work items
1. Leg status flow: En route → At pickup → Picked up → Completed with server gates; pax_actual required at Picked up; variance alert.
2. Delay reasons + new estimated time + notifications.
3. Flight-linked pickup: dispatch updates landing time, pickup follows.
4. Live refresh of dispatch and trip page via Socket.IO.
5. Driver PWA: mobile + OTP login, today/tomorrow legs, pickup point + map link, group leader call, status buttons, pax count, delay, expense with photo, hours vs limit, allowance today, AR/EN, offline queue.
6. Expenses: `leg_id`, add from trip, categories (Accommodation, Meals, Driver allowance system-only), receipt upload, reject with reason, driver-submitted pending, posting to CoA.
7. Driver allowance rules + creation on completion + payroll pull.
8. Driver performance metrics (on-time, completed legs, violations) into Driver Scores.

### Acceptance
- Driver moves arrival leg through all four statuses and enters 44 pax.
- Variance alert shows 44 of 45.
- Driver submits SAR 150 toll with photo; finance approves it.
- Completing a leg with allowance rule adds it to next payroll run.

---

## Phase 2.4 — Trip page, closing, profitability and reports (7 days)

### Goal
A trip is finished only when it is closed.

### Work items
1. Trip page header: program status + ops status, client, pax, nationality, fleet, dates.
2. Header actions: Edit Trip, Print Manifest, Trip Profitability, Add an expense, Invoice (open or create).
3. Legs table: type, pickup date/time, route, buses, drivers, pax actual/planned, status; unassigned "0 of 2" in red linking to Dispatch.
4. Finance panel: invoice number/status, revenue ex-VAT, VAT, paid, balance; approved expenses, allowances, profit; pending expenses in orange.
5. Closing checklist + Close Trip disabled until all pass; lock trip/legs/expenses; reopen with finance role + audit.
6. Trip Profitability view: revenue (issued invoices − credit notes, ex-VAT), expenses by category, allowances, profit, margin.
7. Reports: unbilled trips, agent statement/ageing, driver utilization, fleet utilization, on-time performance; trip profitability with trip serial + agent columns.
8. Notification matrix (confirmed, assigned, unassigned N hours before, delay, document expiring, invoice overdue).
9. Full section 15 acceptance scenario as automated E2E test.

### Acceptance
- 9-step section 15 scenario passes end to end without touching database.
- Profit = revenue − SAR 150 − driver allowances.
- Trip locks after closing.
- Payroll shows both drivers' allowances.

---

## Phase 2.5 — AI Dispatch (optional, scope decision required)

### Goal
Plan a whole day in one click.

### Work items
1. OR-Tools solver service: legs, vehicles, drivers, times, travel durations.
2. Proposed plan table with WHY reasons and "Needs your decision" options.
3. Accept-and-notify, re-plan, unlock accepted legs.
4. Rules screen for soft-rule weights.
5. Natural-language commands (Arabic/English) → solver actions; approval before save.
6. Audit of accepted plans and manual swaps; target 200 legs in under 10 seconds.

### Estimate
10–12 days. Separate optimiser build, not a screen tweak.

---

## Missing database tables

| Table | Needed for |
|-------|-----------|
| `locations` | Canonical airports, hotels, stations, ziyarah points, city, lat/lng, pickup point, exit buffer |
| `rate_cards` | Price per vehicle by leg type, from/to city, vehicle type, season, agent override |
| `seasons` | Normal, Ramadan, last 10 nights, Hajj |
| `payments` | Deposits/partial payments against invoice or agent |
| `credit_notes` | Credit note header + lines |
| `driver_allowances` | Per-leg allowance, rule, payroll link |
| `settings` | Company settings: buffers, check-in times, seat table, driving limits, expiry warning days |

## Missing columns

| Table | Columns |
|-------|---------|
| `trips` | `program_status`, `ops_status`, `closing_status`, `vehicles_required`, `closed_at`, `closed_by` |
| `trip_legs` | `leg_type`, `origin_location_id`, `destination_location_id`, `pickup_at`, `source_ref`, `pax_planned`, `pax_actual`, `delay_reason` |
| `trip_leg_assignments` | `seats`, `assigned_by`, `assigned_at`, `notified_at` |
| `invoice_line_items` | `leg_id`, `vat_rate`, `vat_amount` |
| `invoices` | `agent_id` |
| `expenses` | `leg_id` |

## Decisions needed before Phase 2.2

1. ZATCA phase and integration path
2. WhatsApp/SMS provider
3. Flight tracking provider
4. AI Dispatch scope
5. Rate card seed data
6. Seasons dates (Hijri 2027)
7. Allowance amounts and driving limits
8. Driver login method
