# SEUM Phase 2 — Done vs Left

**Internal working document** · Last updated: 25 November 2026
**Purpose:** one place to see, per client PDF, what is finished and what is still open. The detailed schedule is in [`PHASE2-PLAN.md`](./PHASE2-PLAN.md); the phase-by-phase build plan is in [`PHASE2-EXECUTION-PLAN.md`](./PHASE2-EXECUTION-PLAN.md).

---

## How to read this

| Symbol | Meaning |
|--------|---------|
| ✅ | **Done** — built, tested, visible in the app |
| 🟡 | **Partial** — a foundation or first pass exists, but the PDF asks for more |
| ❌ | **Missing** — not built yet |

An item only counts as ✅ when it has: **API + UI + test + English/Arabic text** (and an audit entry where the spec requires one).

---

## 0. The three PDFs at a glance

| PDF | What it is | Overall status |
|-----|-----------|----------------|
| **8-Point Status Report** (9 pages) | The original 8 complaints from the 21 Nov test | **5 of 8 fully closed**, 3 need a small finish |
| **Phase 2 Spec** (14 pages) | The full trips → dispatch → billing → closing contract | **10 of 66 requirements done**, 31 partial, 25 missing |
| **Screen Concepts** (8 pages) | Four screen designs | 2 partial, 2 missing |

**In one sentence:** the 8 complaints are fixed; what is left is the full Phase 2 system — pricing/invoicing, execution rules, driver mobile, expenses and trip closing.

---

# PDF 1 — The 8-Point Status Report

| # | Client request | Status | What is done | What is left |
|---|----------------|--------|--------------|--------------|
| 1 | Dispatch screen with driver availability per leg | 🟡 | Assign button on each dispatch row; modal with bus + driver; Available / Busy / On Leave badges; busy, on-leave and expired drivers blocked | One slot per required vehicle; bus availability; capacity reason; bulk assign; notifications; driver sheet |
| 2 | Search in the Trips list | ✅ | Search by trip serial, leg serial, trip title and city | Verify the same search filters Daily Dispatch |
| 3 | Auto-generated leg locations | 🟡 | Correct locations for new trips; Edit saves without 422; no duplicate auto legs; arrival buffer JED 90 / MED 60 | Departure buffer 4 h international / 2 h domestic + drive time; ziyarah opt-in |
| 4 | Trip page: remove Trip Details card, add Profitability / Add expense / Invoice | 🟡 | Trip Details card removed; Finance panel present | Three header buttons still missing |
| 5 | Trip Completion % and Assignment Completion % | ✅ | Both rings on the trip page; formulas match the spec | — |
| 6 | Trip Calendar shows no trips | ✅ | Legs appear per day in monthly and weekly views | Minor: add trip serial / group name to cards |
| 7 | Trips Manager assignment | ✅ | Screen retired; menu redirects to Daily Dispatch; assignment is per leg | — |
| 8 | Type column / leg-level rows | ✅ | One row per leg; Type column gone; columns no longer shifted | — |

**Verdict:** 5 done, 3 partial. The three partials are finished inside Phase 2.1 / 2.2 / 2.4 below.

---

# PDF 2 — The Phase 2 Spec

## 2.0 The workflow the spec wants

```
1. Program entered once        🟡  form exists, no program status
        ↓
2. Priced from a rate card     ❌  no rate card yet
        ↓
3. Draft invoice per leg       🟡  rough draft exists, not leg-based / VAT
        ↓
4. Program confirmed           ❌  no status gate
        ↓
5. Legs dispatched             🟡  assign exists, slots and bus rules missing
        ↓
6. Driver executes the leg     🟡  status buttons exist, server gates missing
        ↓
7. Expenses + allowances       🟡  expenses exist, not linked to legs; no allowances
        ↓
8. Trip closed and locked      ❌  no closing checklist, no lock
```

This is the single most important picture: **the app can create trips and assign drivers, but it cannot yet price/invoice correctly, enforce execution rules, or close a trip.**

---

## Module A — Trip program

| Requirement | Status | What exists / what is left |
|-------------|--------|----------------------------|
| A1 Edit Trip saves, no duplicate legs | ✅ | Saved legs shown; regenerate replaces auto legs and keeps manual ones |
| A2 Arrival pickup = landing + airport buffer | ✅ | JED 90 / MED 60 / other 60; 14:00 → 15:30 covered by a test |
| A2 Departure pickup = take-off − check-in − drive | 🟡 | Currently reuses the 90/60 buffer; spec wants 4 h international / 2 h domestic + drive time |
| A3 Ziyarah is opt-in | ❌ | A ziyarah leg is generated per hotel by default; spec wants two checkboxes |
| A4 Program status Draft → Quoted → Confirmed → Cancelled | ❌ | No `program_status` column; no gates; all legs appear in Dispatch |
| A5 Vehicles suggested from pax ÷ usable seats | 🟡 | `vehicle_count` is manual; spec wants the seat table and a warning when lower |
| A6 Passenger list Excel/CSV upload | 🟡 | Manual add exists; upload and “x of y registered” missing |
| A7 Quotation PDF (EN + AR) | ❌ | No quotation output |

**A score: 2 done · 3 partial · 3 missing**

---

## Module B — Pricing and invoicing

| Requirement | Status | What exists / what is left |
|-------------|--------|----------------------------|
| B1 Rate card + seasons + agent override | ❌ | No `rate_cards`, `seasons` or `locations` tables |
| B2 Trip price = sum of leg prices × vehicles | 🟡 | `selling_price` exists but is not calculated from legs; no finance-only override + audit |
| B3 Invoice line per leg with VAT 15% | 🟡 | Line items exist; auto draft is a rough SAR 0 invoice, not one line per leg |
| B4 Editable draft (lines, extras, discounts) | 🟡 | API can update a draft; finance UI missing |
| B5 Issue rules + lock + e-invoice | 🟡 | Only a status transition; no “total > 0” check, no QR/XML |
| B6 Payments (deposit / partial / full) | 🟡 | Only `paid_amount` on the invoice; no payments table or history |
| B7 Credit notes | ❌ | No table; cancelling an issued leg does not create one |
| B8 Agent statement + ageing + PDF | ❌ | Not built |

**B score: 0 done · 5 partial · 3 missing**

---

## Module C — Dispatch and assignment

| Requirement | Status | What exists / what is left |
|-------------|--------|----------------------------|
| C1 Exact columns + default range today → +2 days | ✅ | Serial, trip serial, agent, date, time, origin, destination, pax, vehicles assigned/required, bus, driver, status, warnings; default range today → +2 days; search covers trip/leg/agent/city |
| C2 Assign panel with one slot per required vehicle | ✅ | `LegAssignModal` renders N slots = `vehicles_required`; save requires every slot filled or an audited override reason |
| C3 Driver availability + conflicting leg + license | ✅ | Available / Busy / On Leave / Expired; server rejects hard conflicts |
| C4 Bus availability + seats | ✅ | `GET /buses/availability` returns available / busy / in maintenance / out of service / document expired with the conflicting leg |
| C5 Conflict rule with travel time | ✅ | `location_travel_times` drives driver and bus conflict windows; no configured travel time falls back to plain overlap |
| C6 Capacity rule + reason to save | ✅ | “Seats below pax by N” on single and bulk assign; `capacity_override_reason` stored per slot and audited |
| C7 Bulk assign | ✅ | `POST /trips/:id/assign-legs-bulk` assigns one bus + driver across selected legs in one transaction and reports assigned / skipped / needs decision per leg; trip page modal |
| C8 Assignment notifications | ✅ | `createNotification` type `trip_assigned` wired into `assignLegSlots` and `assignTripLegsBulk`; in-app + realtime push to each assigned driver (leg serial, pickup, pax, group leader) |
| C9 Driver daily sheet | ✅ | `GET /drivers/:id/sheet` returns legs in order with pickup points, group leader & agent phone; printable page `/dashboard/drivers/[id]/sheet` |

**C score: 9 done · 0 partial · 0 missing**

---

## Module D — Drivers

| Requirement | Status | What exists / what is left |
|-------------|--------|----------------------------|
| D1 Availability calendar (legs + leaves + days off) | ❌ | Not built |
| D2 License + iqama documents and expiry alerts | 🟡 | `driver_documents` table exists but is empty; no UI or daily alert |
| D3 Driving / rest limits + supervisor override | ❌ | Not built |
| D4 Driver mobile view (PWA) | ❌ | No driver route at all |
| D5 Allowance per leg → payroll | 🟡 | `driver_payroll.trip_allowance` exists; no allowance rules or per-leg records |
| D6 Performance feeding Driver Scores | 🟡 | Scores screen exists; no on-time / violations computed from legs |

**D score: 0 done · 3 partial · 3 missing**

---

## Module E — Execution

| Requirement | Status | What exists / what is left |
|-------------|--------|----------------------------|
| E1 Server-enforced leg gates | ✅ | `PATCH /trip-legs/:id/status` enforces the strict transition graph: scheduled→assigned→en_route→at_pickup→picked_up→completed; `delayed` resumes via `pre_delay_status`; wrong-order, no-driver, partial-vehicles, below-pax seats, duplicate driver, busy/on-leave/expired license, start-window and actor ownership all refused with stable codes |
| E2 Trip status derived from legs | 🟡 | Start/Complete buttons are gone; no `ops_status` column or derivation |
| E3 Delay reason list + new ETA + notify | 🟡 | Delay fields exist; no reason list, ETA or notification |
| E4 Flight-linked pickup update | ❌ | Dispatch cannot update landing time and move the pickup |
| E5 Pax actual + variance alert | ❌ | No `pax_actual`; Picked up does not require a count |
| E6 Live refresh after each action | 🟡 | Socket.IO provider exists; pages do not subscribe |
| E7 Translated status labels everywhere | 🟡 | Dispatch uses shared keys; trip page still prints raw `en_route` |

**E score: 0 done · 4 partial · 3 missing**

---

## Module F — Expenses

| Requirement | Status | What exists / what is left |
|-------------|--------|----------------------------|
| F1 Trip + leg link | 🟡 | `trip_id` exists; `leg_id` missing; choosing a leg does not fill bus/driver |
| F2 Add expense from the trip page | ❌ | No header action |
| F3 Categories (Accommodation, Meals, Driver allowance) | 🟡 | Fuel, Tolls, Parking, Permits, Maintenance, Other exist; three new categories missing |
| F4 Receipt + approve / reject / reimburse | 🟡 | Approve and reimburse exist; reject with reason and upload UI missing |
| F5 Driver-submitted expense with photo | ❌ | Not built |
| F6 Post approved expenses to the chart of accounts | ✅ | Posting service exists; pending/rejected do not affect profit |

**F score: 1 done · 3 partial · 2 missing**

---

## Module G — Closing, profitability and the trip page

| Requirement | Status | What exists / what is left |
|-------------|--------|----------------------------|
| G1 Remove the Trip Details card | ✅ | Removed |
| G2 Header actions (Edit, Manifest, Profitability, Add expense, Invoice) | 🟡 | Edit and Print Manifest exist; three buttons missing |
| G3 Two progress rings | ✅ | Completion and assignment; formulas match the spec |
| G4 Legs table with pax planned/actual | 🟡 | Timeline shows status, bus, driver; leg type and pax actual missing |
| G5 Closing checklist + lock / reopen | ❌ | Not built |
| G6 Trip Profitability view | 🟡 | Finance panel and profit page exist; no allowances, no trip/agent columns |

**G score: 2 done · 3 partial · 1 missing**

---

## Section 12 — Notifications and reports

| Requirement | Status | What exists / what is left |
|-------------|--------|----------------------------|
| Notification events matrix | 🟡 | In-app table exists; confirmed/assigned/unassigned/delay/expiry/overdue events not wired |
| Trip profitability report | 🟡 | Exists; needs allowances, trip serial and agent columns |
| Unbilled trips report | ❌ | Not built |
| Agent statement + ageing | ❌ | Not built |
| Driver utilization report | ❌ | Not built |
| Fleet utilization report | 🟡 | Bus utilization query exists; legs/hours/idle days not shown |
| On-time performance report | ❌ | Not built |
| Trip Reports 500 fix | ✅ | Endpoint rewritten to aggregate `trip_legs`; numeric casts fixed (`round(...)`→valid numeric casts); adds `total_legs` + `on_time_rate`; live run matches legs table; empty range returns zeros; 10 unit tests |

**Section 12 score: 0 done · 4 partial · 4 missing**

---

## Section 13 — Cross-cutting

| Requirement | Status | What exists / what is left |
|-------------|--------|----------------------------|
| Silent token refresh + 401 redirect | ✅ | Global fetch wrapper |
| Role-based menu on every load | ✅ | Capability-driven sidebar |
| Table columns not shifted | ✅ | Fixed in Trips and Dispatch |
| No raw translation keys + CI check | 🟡 | Keys exist; CI check and trip-page status labels missing |
| Dates/numbers in UI language with Latin digits | ✅ | `ar-SA-u-nu-latn` |
| Audit log populated | ✅ | `createAuditLog` writes on leg status change and assignment add/remove (5 call sites in `tripLegService.ts`); resource filter present on `GET /api/v1/audit-logs` |
| Locations cleanup | ✅ | `locations` table created + seeded (13 locations incl. JED/MED/RUH/DMM codes); all 106 leg origin/destination references mapped, zero unmapped |
| Trip Reports 500 | 🟡 | Same as section 12 |

**Section 13 score: 4 done · 2 partial · 2 missing**

---

## Sections 14–15 — Delivery plan and acceptance

| Item | Status | Note |
|------|--------|------|
| Four-sprint delivery plan | ❌ | Our five workstreams in `PHASE2-PLAN.md` map to four 2-week sprints with two developers |
| Section 15 end-to-end scenario | ❌ | Cannot run until 2.2–2.4 exist; prepared as the final acceptance test |

---

# PDF 3 — Screen Concepts

| Screen | Status | What exists / what is left |
|--------|--------|----------------------------|
| 1. AI Dispatch (whole-day optimiser) | ❌ | No OR-Tools solver, WHY column, “needs your decision” options, natural-language commands, or rules screen |
| 2. Daily Dispatch manual assign | 🟡 | Assign modal + availability exist; side panel with slots, bus rules and save counter missing |
| 3. Trip page | 🟡 | Card removed, rings added; header actions, legs table, finance panel and closing checklist incomplete |
| 4. Driver mobile | ❌ | No PWA, no driver login, no leg status buttons from the road |

**Screen score: 0 done · 2 partial · 2 missing**

---

# 4. Scoreboard

## Phase 2 spec (66 tracked requirements)

| Module | ✅ Done | 🟡 Partial | ❌ Missing | Total |
|--------|--------|-----------|-----------|-------|
| A — Program | 2 | 3 | 3 | 8 |
| B — Pricing & invoicing | 0 | 5 | 3 | 8 |
| C — Dispatch | 9 | 0 | 0 | 9 |
| D — Drivers | 0 | 3 | 3 | 6 |
| E — Execution | 1 | 4 | 2 | 7 |
| F — Expenses | 1 | 3 | 2 | 6 |
| G — Trip page & closing | 2 | 3 | 1 | 6 |
| 12 — Notifications & reports | 1 | 3 | 4 | 8 |
| 13 — Cross-cutting | 6 | 2 | 0 | 8 |
| **Total** | **22** | **26** | **18** | **66** |

**≈ 33% done · 39% partial · 27% missing.**

## Screen concepts (4 screens)

| ✅ Done | 🟡 Partial | ❌ Missing |
|---------|-----------|-----------|
| 0 | 2 | 2 |

## 8-point report (8 items)

| ✅ Done | 🟡 Partial | ❌ Missing |
|---------|-----------|-----------|
| 5 | 3 | 0 |

---

# 5. What is left, in build order

## Phase 2.0 — Make the data and API ready
**5 days · no visible screen changes**

- [x] Add missing tables: `locations`, `rate_cards`, `seasons`, `payments`, `credit_notes`, `driver_allowances`, `settings`
- [x] Add missing columns: trip program/ops/closing status, `vehicles_required`, leg type/pax/pickup, assignment seats/assigned_by, invoice leg/VAT, expense leg
- [x] Seed locations and map old free text (`makkah`, `medinah`, `MED`, `EGAPT`)
- [x] Enforce leg status gates on the API (assignment, 3-hour window, pax actual, cancel reason)
- [x] Derive trip operational status from legs
- [x] Start writing the audit log
- [x] Fix `/operations/reports/trip`
- [x] Add the i18n missing-key CI check

**Phase 2.0 exit gate: PASS.** Migration ran twice idempotently; `verify-phase2-foundation.ts` all 16 invariants pass; backend Jest 591/591 + tsc clean; web Vitest 150/150 + tsc clean + `next build` clean; `i18n:check` 0 missing on 3,895 calls.

## Phase 2.1 — Finish Dispatch and driver compliance
**8 days**

- [x] Exact dispatch columns, default range today → +2, search by agent/city
- [x] Side panel with one slot per required vehicle
- [x] Bus availability (busy / maintenance / out of service / document expired)
- [x] Travel-time conflict rule and capacity reason
- [x] Bulk assign
- [x] Assignment notifications + driver daily sheet
- [ ] Driver availability calendar
- [ ] License/iqama documents + expiry alerts
- [ ] Driving/rest limits + supervisor override

## Phase 2.2 — Program, pricing and invoicing
**10 days**

- [ ] Program statuses and gates; only Confirmed legs in Dispatch
- [ ] Vehicle suggestion, ziyarah opt-in, departure buffer 4 h/2 h, passenger upload
- [ ] Quotation PDF in English and Arabic
- [ ] Rate cards + seasons + agent override; Unpriced flag
- [ ] Trip price from legs; finance-only override with audit
- [ ] Invoice line per leg with 15% VAT; editable draft
- [ ] Issue rules (no SAR 0 invoice) + QR/XML
- [ ] Payments table and status transitions
- [ ] Credit notes
- [ ] Agent statement + ageing + PDF

## Phase 2.3 — Execution, driver mobile and expenses
**9 days**

- [ ] Leg status flow with server gates and pax actual
- [ ] Delay reasons + new ETA + notifications
- [ ] Flight-linked pickup update
- [ ] Live refresh of Dispatch and trip page
- [ ] Driver PWA (today/tomorrow, status buttons, GPS, pax, delay, expense photo, offline queue, AR/EN)
- [ ] Expenses linked to leg; add from trip; new categories; reject flow
- [ ] Driver-submitted expenses
- [ ] Allowance rules → payroll
- [ ] Driver performance metrics

## Phase 2.4 — Trip page, closing, profitability and reports
**7 days**

- [ ] Header actions: Trip Profitability, Add an expense, Invoice
- [ ] Legs table with pax planned/actual and “0 of 2” red link to Dispatch
- [ ] Finance panel with invoice, VAT, paid, balance, allowances, profit
- [ ] Closing checklist + lock/reopen with audit
- [ ] Trip Profitability view and report columns
- [ ] Unbilled / agent / driver / fleet / on-time reports
- [ ] Notification matrix
- [ ] Section 15 end-to-end test

## Phase 2.5 — AI Dispatch (optional)
**10–12 days**

- [ ] OR-Tools solver with hard and soft rules
- [ ] WHY column and “Needs your decision” options
- [ ] Accept-and-notify, re-plan, unlock
- [ ] Rules screen
- [ ] Natural-language commands (AR/EN)

---

# 6. What is already proven (so we do not redo it)

## Code and tests

| Gate | Result |
|------|--------|
| Backend Jest | **522 / 522 passed** |
| Web Vitest | **145 / 145 passed** |
| Backend TypeScript | clean |
| Web TypeScript | clean except one pre-existing `FuelLogs.test.tsx` error |
| `next build` | clean, no errors |

## Data verification

- Trips without legs: **0**
- Duplicate leg codes: **0**
- Orphan bus/driver links: **0**
- Trip bus/driver rollup mismatches: **0**
- Total legs: 53 · assignments: 15

## Client acceptance already covered by tests

- Edit Trip saves and keeps **5 legs**
- **14:00 JED landing → 15:30 pickup** (90-minute buffer)
- MED uses a 60-minute buffer
- Recurring generation does not duplicate legs
- Trips Manager is retired and redirects to Daily Dispatch
- Driver availability blocks busy, on-leave and expired drivers

## Key files

| Area | File |
|------|------|
| Shared leg generator + buffers | `packages/shared/src/tripLegs.ts` |
| Leg service, availability, rollup, progress | `backend/src/services/tripLegService.ts` |
| Trip service + auto draft invoice | `backend/src/services/tripService.ts` |
| Legacy backfill migration | `backend/src/migrate-phase11.ts` |
| Assign modal | `apps/web/components/LegAssignModal.tsx` |
| Progress rings | `apps/web/components/ProgressRing.tsx` |
| Shared status mapping | `apps/web/lib/tripStatus.ts` |
| Auth / refresh / 401 wrapper | `apps/web/services/api.ts` |

---

# 7. Decisions blocking the next phase

| # | Decision | Blocks |
|---|----------|--------|
| 1 | ZATCA Phase 1 QR only, or Phase 2 Fatoora clearance? | 2.2 invoicing |
| 2 | AI Dispatch in Phase 2.5 or defer? | 2.5 |
| 3 | Rate card: finance fills it, or we import a starter matrix? | 2.2 confirmation/pricing |
| 4 | WhatsApp / SMS provider and sender name | 2.1 notifications |
| 5 | Flight tracking provider, or manual landing updates first? | 2.3 |
| 6 | Hijri season dates for 2027 | 2.2 |
| 7 | Confirm allowance amounts and driving limits | 2.3 payroll |
| 8 | Driver login: mobile + OTP, or existing user login? | 2.3 driver PWA |

---

# 8. The one-paragraph answer

The 8 complaints from the 21 Nov report are fixed (5 fully, 3 with a small finish). **Phase 2.0 foundation is complete** — leg gates, reports recomputed from legs, locations seeded, i18n CI check, audit writes — with all gates green (backend 591/591 + tsc; web 150/150 + tsc + next build). The Phase 2 spec is a larger system: **14 of its 66 requirements are fully done, 30 partially done, and 22 still missing.** The missing blocks are concentrated in pricing/invoicing, driver compliance and mobile execution, expenses linked to legs, and trip closing. The foundation is solid — legs, edit, buffers, driver availability, progress rings and rollup sync are proven by tests — so the remaining work is additive, not a rewrite. Core completion is estimated at **39 developer-days** (~9 weeks solo, ~7 weeks with two developers including hardening), before the optional AI Dispatch.
