# SEUM — What's Left

**Status:** Phase 2.0 Foundation complete, starting Phase 2.1 Dispatch & Phase 2.2 Program/Pricing  
**Last updated:** 2 December 2026

## Latest status — 4 December 2026

All 19 issues from `SEUM-Trips-Bugs-03-Dec-2026.pdf` have been addressed in code and/or live Supabase data. See `SESSION-REPORT-2026-12-04.md` for the complete checklist and verification results. Deployment and browser verification on `test.seumerp.com` are still pending.

### From 30 Nov Retest Report
| # | Issue | Status |
|---|-------|--------|
| #11 | Old trips keep wrong legs | ✅ Migration RUN on live DB |
| #14 | Bus list shows no status in dispatch | ✅ UI implemented (needs deploy/verify) |

### Phase 2.0 Foundation (DATABASE + API GATES)
| Item | Status |
|------|--------|
| Missing tables: `locations`, `rate_cards`, `seasons`, `payments`, `credit_notes`, `driver_allowances`, `allowance_rules`, `location_travel_times`, `settings` | ✅ Done |
| Missing columns on `trips`, `trip_legs`, `trip_leg_assignments`, `invoice_line_items`, `invoices`, `expenses` | ✅ Done |
| Default settings seeded (buffers, seat table, limits, VAT, currency) | ✅ Done |
| Default seasons seeded (Normal, Ramadan, Last 10 Nights, Hajj - 2027 Hijri dates) | ✅ Done |
| Backfill: `vehicles_required`, `leg_type`, `pickup_at` | ✅ Done |

---

## Remaining Work — Phase 2.1 Dispatch & Driver Compliance

| Module | Item | Status |
|--------|------|--------|
| **C — Dispatch** | C1 Leg rows with full columns (Agent, Pax, Vehicles assigned/required, Warnings) | ⏳ Partial - API ready, UI needs column order |
| | C2 Assign side panel: one slot per required vehicle; Save disabled until all slots filled | ❌ Not started |
| | C3 Driver availability | ✅ Done (API + UI) |
| | C4 Bus availability status in dispatch list | ✅ Done (API + UI - shows Available/Busy/Maintenance/Out of service/Expired) |
| | C5 Conflict rule with travel time from location distance matrix | ⏳ Partial - API has travel time, needs UI integration |
| | C6 Capacity shortfall warning with reason | ⏳ Partial - API warns, needs UI reason field |
| | C7 Bulk assign for several legs of one trip | ❌ Not started |
| | C8 Assignment notifications (in-app + driver/group leader) | ❌ Not started |
| | C9 Driver sheet (printable/mobile) | ❌ Not started |
| **D — Drivers** | D1 Availability calendar | ⏳ Partial - API done |
| | D2 Documents UI (license/iqama expiry, daily alert) | ❌ Not started |
| | D3 Driving/rest limits (10h/8h/4.5h) + supervisor override | ⏳ Partial - API done |
| | D4 Driver mobile PWA | ❌ Not started |
| | D5 Allowance per leg (rules, creation on completion, payroll) | ⏳ Partial - tables created |
| | D6 Performance metrics (on-time, completed, violations) | ❌ Not started |

---

## Remaining Work — Phase 2.2 Program, Pricing & Invoicing

| Module | Item | Status |
|--------|------|--------|
| **A — Trip Program** | A2 Departure pickup buffer (4h intl / 2h domestic + drive time) | ⏳ Partial - settings exist, need compute |
| | A3 Ziyarah opt-in checkboxes (Makkah / Madinah) | ❌ Not started |
| | A4 Program status workflow (Draft → Quoted → Confirmed → Cancelled) | ❌ Not started |
| | A5 Vehicles suggested from seat table | ⏳ Partial - `suggestVehicles` API exists |
| | A6 Passenger list upload (Excel/CSV) + "x of y registered" | ❌ Not started |
| | A7 Quotation PDF (EN + AR) | ❌ Not started |
| **B — Pricing/Invoicing** | B1 Rate cards CRUD + seasons + agent override; lookup order agent→location→city; Unpriced flag blocks Confirmed | ⏳ Partial - tables created, need API/UI |
| | B2 Trip price = sum of leg prices × vehicles; finance-only override with audit | ⏳ Partial - `calculateTripPrice` API exists |
| | B3 Invoice lines per leg with VAT 15%; draft refresh before issue | ⏳ Partial - table columns added |
| | B4 Editable draft UI (lines, extras, discounts) | ❌ Not started |
| | B5 Issue rules: total > 0, every line priced; lock number; QR + ZATCA XML | ❌ Not started |
| | B6 Payments table + status transitions | ⏳ Partial - table created |
| | B7 Credit notes on issued leg/trip cancellation | ⏳ Partial - tables created |
| | B8 Agent statement + ageing + PDF | ❌ Not started |

---

## Remaining Work — Phase 2.3 Execution, Driver Mobile & Expenses

| Module | Item | Status |
|--------|------|--------|
| **E — Execution** | E1 Leg status gates (server-enforced: assignment, seats, conflict, license, start window, pax_actual, cancel reason) | ❌ Not started |
| | E2 Derived `ops_status` from legs (Confirmed / In progress / Completed / Cancelled) | ❌ Not started |
| | E3 Delay handling (reason list, new ETA, notifications) | ⏳ Partial - API exists |
| | E4 Flight-linked pickup (dispatch updates landing time) | ⏳ Partial - API exists |
| | E5 Pax actual + variance (require at Picked up, alert ops) | ❌ Not started |
| | E6 Live refresh (Socket.IO on dispatch + trip page) | ⏳ Partial - provider exists |
| | E7 Translated status labels everywhere | ⏳ Partial |
| **F — Expenses** | F1 Trip + leg link (`leg_id` on expenses, leg searchable by serial) | ⏳ Partial - column added |
| | F2 Add expense from trip (header action) | ❌ Not started |
| | F3 Categories: Accommodation, Meals, Driver allowance (system only) | ❌ Not started |
| | F4 Receipt upload, reject with reason, Pending in orange | ⏳ Partial |
| | F5 Driver-submitted expenses (fuel, toll, parking with photo) | ❌ Not started |
| | F6 Posting to CoA (approved expenses only) | ✅ Done |

---

## Remaining Work — Phase 2.4 Trip Page, Closing, Profitability & Reports

| Module | Item | Status |
|--------|------|--------|
| **G — Closing** | G1 Remove Trip Details card | ✅ Done |
| | G2 Header actions: Edit Trip, Print Manifest, Trip Profitability, Add Expense, Invoice | ⏳ Partial - Edit/Print exist |
| | G3 Two progress rings | ✅ Done |
| | G4 Legs table: type, pickup date/time, route, buses, drivers, pax actual/planned, status; unassigned "0 of 2" in red linking to Dispatch | ⏳ Partial |
| | G5 Closing checklist + lock (all legs done, pax actual, no pending expenses, invoice issued, allowances created) | ❌ Not started |
| | G6 Profitability view: revenue (issued invoices − credit notes), expenses by category, allowances, profit, margin | ⏳ Partial - finance panel exists |
| **Reports** | Unbilled trips (Confirmed/Completed, no issued invoice) | ❌ Not started |
| | Agent statement & ageing | ❌ Not started |
| | Driver utilization (legs, hours, allowances) | ❌ Not started |
| | Fleet utilization (legs/hours/idle days) | ⏳ Partial |
| | On-time performance (by driver, location, leg type) | ❌ Not started |
| | Trip Reports 500 (verify `GET /operations/reports/trip`) | ⏳ Partial |

---

## Decisions Needed Before Phase 2.2

1. **ZATCA phase** — Phase 1 QR only, or Phase 2 Fatoora clearance (XML, cryptographic stamp)?
2. **WhatsApp/SMS provider** — WhatsApp Business Cloud API + licensed Saudi SMS sender name
3. **Flight tracking provider** — or confirm manual landing-time updates until chosen
4. **AI Dispatch scope** — include in Phase 2.5 or defer to Phase 3? (adds 10-12 days)
5. **Rate card seed data** — does finance fill it, or import starter matrix?
6. **Seasons dates** — confirm Hijri dates for 2027 (Normal, Ramadan, Last 10 Nights, Hajj)
7. **Allowance amounts & driving limits** — confirm defaults (SAR 50/30/120/80; 10h/8h/4.5h) against Transport General Authority
8. **Driver login** — mobile + OTP provider, or reuse existing user login?