# PDF Report Audit — 15 December 2026

**Source:** `phase2pdfs/SEUM-Trips-Technical-Report-13-Dec-2026.pdf`
**Code base:** `main` at `62c11dd` + the 15 December review-fix batch
**Verification date:** 15 December 2026

## How this audit was done

- Every item in the PDF was traced to the current code and, where one exists, to a named automated test.
- The full suites were run on 15 December 2026:
  - Backend Jest: **843/843 passed** (78 suites)
  - Web Vitest: **233/233 passed** (35 files)
  - Backend and web `tsc --noEmit`: **PASS**
  - Web production build: **PASS**
- **Live verification is still pending.** The fixes are not deployed yet. On 15 December 2026 the database migrations (phase 14/15/17) and data corrections (draft invoices, leg vehicles) were run and verified against the configured Supabase database (`docs/status/MIGRATION-RUN-2026-12-15.md`), but the code build is not on `test.seumerp.com`. "Code + tests pass" below does **not** mean "seen working on `test.seumerp.com`".
- **16 December 2026 update:** B7, B8, D1, D2, D5 and D10 are now complete at code level; phase 18 (breakdown ↔ maintenance order link) was applied to the configured Supabase database. Full regression: backend **883/883** (81 suites), web **249/249** (36 files), both `tsc --noEmit`, the i18n check and the web production build pass. The D10 report queries also ran successfully against the configured database. Live verification is still pending.
- **17 December 2026 update:** D5's remaining "show schedule clash" requirement is now complete at code level. Flight-time changes (single-leg `PATCH` and trip-edit recalculation) are checked against other open legs assigned to the same bus or driver using a date-aware overlap; structured `scheduleConflicts`/`scheduleWarnings` are returned and shown as localized English/Arabic warning banners on the trip page (including warnings handed over from the trip edit form). Full regression: backend **891/891** (81 suites), web **252/252** (36 files), both `tsc --noEmit`, the i18n check and the web production build pass. Live verification is still pending.
- **17 December 2026 D6 update:** per-vehicle passenger splitting and per-vehicle printable manifests are complete at code level; phase 19 migration was applied to the configured Supabase database. Full regression: backend **902/902** (82 suites), web **256/256** (36 files), both `tsc --noEmit`, the i18n check and the web production build pass. Live verification is still pending.
- **17 December 2026 D8 update:** partner (rented) companies with vehicles, drivers and per-leg costs are complete at code level; partner costs feed trip profitability and the trip page; phase 20 migration was applied to the configured Supabase database. Full regression: backend **917/917** (83 suites), web **265/265** (37 files), both `tsc --noEmit`, the i18n check and the web production build pass. Live verification is still pending.
- **17 December 2026 D9 update:** the agent portal is complete at code level: a separate `agent` role linked to a company customer (`users.agent_id`), scoped `/api/v1/agent` endpoints for the agent's own trips, live leg status, manifests (JSON + PDF), invoices (detail + PDF) and payments, portal login provisioning from the Customers page, and a `/dashboard/agent` page with EN/AR labels. Phase 21 migration was applied to the configured Supabase database. Full regression: backend **938/938** (84 suites), web **271/271** (38 files), both `tsc --noEmit`, the i18n check and the web production build pass. Live verification is still pending.

## A. Items the report marked FIXED

| Item | Code status | Evidence |
|---|---|---|
| Uploads need login | **Confirmed** | `/uploads` uses the authenticated router; `uploads-security.test.ts` asserts 401 without a login and no `express.static` mount. |
| Invalid IDs return 404, not 500 | **Confirmed** | `error-handler.test.ts` maps PostgreSQL `22P02` to 404 without leaking the DB message; `operations-route-order.test.ts` registers `/rate-cards/find` before `/rate-cards/:id`. |
| Retired bus label | **Confirmed** | `bus-availability.test.ts` — MNO 1234 returns `retired`, not `in_maintenance`. |
| Manual invoice VAT % per line; account 2200 | **Confirmed** | `invoice_line_items.vat_rate/vat_amount` (phase 12), line VAT shown in the invoice screen, and `accountingPostingService` resolves account `2200 VAT Payable`. |
| Dispatch Day / Week / Month, Today / Today +2, overdue | **Confirmed** | `dispatch/__tests__/page.test.tsx` (shortcuts) and `viewUtils.test.ts` (Monday–Sunday week, full month); overdue label in `dispatch/page.tsx`. |
| Departure pickup 4 h for international flight | **Confirmed + improved** | 4 h buffer is used; C3 now adds the drive time to the same calculation. `tripLegs.test.ts` covers the buffer and drive-time subtraction. |
| Company Settings sections + ZATCA endpoints refuse until seller details | **Confirmed** | Settings cards exist; `zatca.test.ts` asserts `ZATCA_SELLER_CONFIG_REQUIRED` before QR/XML/clearance. |
| Profitability list shows revenue/profit/margin/agent | **Confirmed** | `trip-profitability.test.ts` covers the list basis and agent columns. |

## B. Open defects from the report

| # | Status | What is actually true now |
|---|---|---|
| **B1** Leg count change refused | **Fixed** | Two-phase leg renumbering, stable matching, monotonic leg codes. `trips.test.ts` covers 3 → 5 legs and cancelled-leg preservation. |
| **B2** Price change does not update draft invoice | **Fixed** | `updateTrip` refreshes every linked draft (manual or auto), rewrites only trip lines and recomputes totals; issued invoice logs a credit-note warning. `trip-pricing.test.ts`, `trips.test.ts`. |
| **B3** Trip page profit 0.00 | **Fixed** | Trip financials and profitability list share one basis: posted invoice wins, otherwise selling price is expected revenue. `trip-profitability.test.ts`. |
| **B4** Required vehicles mismatch | **Fixed** | Pax, vehicle type and required count are written to every open leg and fall back to the trip values in the API. `trips.test.ts`, `vehicle-requirements.test.ts`. |
| **B5** Editing a driver returns 500 | **Fixed** | Camel-case → snake-case update map corrected; super-admin branch fixed; expiry alerts shown. `drivers.test.ts` (11/11). |
| **B6** Rate cards not used / season not found | **Fixed** | Season resolves from the date by priority; agent override then season then base; New/Edit Trip has "Suggest from rate cards". `season.service.test.ts`, `rate-card.service.test.ts`, `trip-pricing.test.ts`. |
| **B7** Trips page lists legs, not trips | **Fixed** | One row per trip with search, status/type filters, date range, agent filter and pagination. `trips.test.ts`, `TripsPage.test.tsx`. |
| **B8** Breakdown form UUID / no affected legs | **Fixed** | Trip dropdown, affected legs, take-bus-out-of-dispatch, valid vehicle suggestions, linked workshop maintenance order (phase 18 + `POST /maintenance/breakdowns/:id/maintenance-order`) and per-leg reassignment through the assignment modal. `breakdowns.test.ts`, `BreakdownsPage.test.tsx`. |
| **B9** Duplicate buffer sections; Arabic-Indic digits | **Fixed** | One "Departure buffers" card; locale-aware formatting across the remaining screens. Settings page test + `format.test.ts`. |

## C. Required changes

| # | Status | Notes |
|---|---|---|
| **C1** Seller/ZATCA details in a Super Admin screen | **Fixed** | All seller and Fatoora fields are on the Super Admin company create/edit screens; Company Settings is read-only for company users; API strips the fields for non-super-admin writes; the Fatoora secret is write-only. `tenant-seller-details.test.ts`, `company-settings-auth.test.ts`, company page tests. **Live "Done when" (PDF shows seller + QR) still needs a run on the deployed build.** |
| **C2** Seasons managed by Super Admin | **Fixed** | Season writes are Super Admin only; per-company CRUD at `/tenants/:id/seasons`; Company Settings seasons are view-only. `season-tenant-admin.test.ts` (4/4), `SeasonsCard.test.tsx`. |
| **C3** Drive times by vehicle type + estimated defaults | **Fixed** | Per-type rows with generic fallback; distance estimate with 1.25 road factor and per-type speeds; form sends the vehicle type; driver conflicts use the assigned bus type. `travel-times.test.ts`, `travel-time-conflict.test.ts`, `TravelTimesCard.test.tsx`. **Live "Done when" (Madinah → JED 18:00 ≈ 09:30) still needs a run on the deployed build.** |
| **C4** VAT inclusive/exclusive per invoice | **Fixed** | Explicit per-invoice basis, `NULL` follows company setting, draft toggle is a locked transaction, issued invoices locked, trip finance table and PDF show the basis. `invoices.test.ts` (NULL default, explicit false, atomic update), `trip-pricing.test.ts`, `trip-profitability.test.ts`, trip page VAT-basis test. |
| **C5** Driver allowances at company-admin level | **Fixed** | Rules stay in Company Settings; completed legs create pending allowances; both payroll paths pay configured amounts, lock the period and allowance rows, join the correct driver ID, and refuse to regenerate approved/paid payroll. `trip-leg-workflow.test.ts`, `payroll.test.ts`, `driver-payroll.test.ts`. |

## D. Missing functionality

| # | Status | What exists / what is missing |
|---|---|---|
| **D1** Driver mobile flow | **Fixed (code)** | Driver sees only own today/tomorrow legs with pickup point, route, pax and group-leader phone; buttons follow on the way → arrived at pickup → picked up (actual pax) → dropped off on the same server rules; delayed legs resume from `pre_delay_status`; delay takes reason + minutes and stores the new ETA; expense dialog sends valid category/date/trip/leg fields and uploads a receipt photo to the driver-owned expense. `driver-assignment.test.ts`, `expenses.test.ts`, `operations-route-order.test.ts`, `schedules/__tests__/page.test.tsx`. **Live phone run still pending.** |
| **D2** Close trip checklist + lock | **Fixed, backend tested** | Close checks open legs, actual pax on completed legs, pending expenses, an issued invoice and driver allowances. Trip detail now receives `closing_status` and leg `paxActual`; closed trips reject trip, leg, assignment, price, passenger and expense writes until reopened. Reopen requires the finance/manager role plus a reason, which is audit-logged. `trip-close.test.ts` (12 tests), `expenses.test.ts`. **Live close/reopen run still pending.** |
| **D3** Payments on invoices | **Implemented, backend tested** | `recordPayment` handles full/partial payments and rejects drafts; the invoice screen has the payment modal and balance. `invoices.test.ts`, `payment-posting.test.ts`. |
| **D4** Driving hours and rest enforcement | **Implemented, tested** | Assignment checks daily driving, continuous driving and minimum rest against the company policy, with override reasons. `driver-driving-rest.test.ts`, `driving-rest-policy.test.ts`, assignment tests. |
| **D5** Flight delay handling | **Fixed, tested** | Dispatch can update an arrival leg's landing time or a departure leg's flight time from the trip page (`PATCH /operations/trip-legs/:id/flight`), and saving flights/hotels on a trip recalculates the derived legs server-side using the same shared generator + tenant buffers. Arrival pickup = landing + airport/tenant exit buffer; departure pickup = flight time − departure buffer (international/domestic) − drive time. Updates `leg_date`, `departure_time`, `pickup_at` and `landing_time`, keeps the matching `trips.flights` row aligned, notifies assigned drivers on an actual time change and writes `leg.flight_updated` / `trip.flights_rescheduled` audit logs while preserving manual legs, assignments and leg history. After a flight-time change, both paths also check other open legs assigned to the same bus or driver with a date-aware overlap, return `scheduleConflicts` / `scheduleWarnings`, and the trip page shows localized EN/AR clash warnings (including warnings stored by the trip edit form) with a dismiss action. `trip-flight-sync.test.ts` (20), `trips.test.ts`, trip detail page test. Manual path works now; real flight tracking is still a later integration. **Live verification still pending.** |
| **D6** Split a group across vehicles | **Fixed, tested** | `GET/PUT /operations/trip-legs/:id/vehicle-manifest` returns and atomically saves per-vehicle allocations for every assigned vehicle. Supports count splits (validated against the leg total and seated capacity) and named splits (passenger IDs snapshotted per vehicle, duplicates rejected). The trip page's "Split passengers" dialog offers by-count/by-name modes, even split and server-error display, then prints one labelled manifest per vehicle with each vehicle's count/names and the total across buses. Phase 19 migration was applied to the configured database. `leg-vehicle-manifest.test.ts` (11), trip detail page tests (60 pax on 2 buses = 35 + 25 = 60, named split, validation). **Live verification still pending.** |
| **D7** AI dispatch | **Not built** | Assignment is manual. |
| **D8** Partner (rented) vehicles | **Fixed, tested** | Separate partner companies, vehicles and drivers (CRUD, audit-logged, deactivate instead of delete when used). Partner vehicles and drivers are assigned per leg with an agreed cost per leg; cross-company, inactive, duplicate-vehicle, vehicle-count, overlap and past/closed-trip checks apply. Partner costs are deducted from trip profitability (list, analytics, financials) and shown on the trip page; the Partners page manages companies/vehicles/drivers. Phase 20 migration was applied to the configured database. `partner-vehicles.test.ts`, `trip-profitability.test.ts`, trip detail and Partners page tests. **Live verification still pending.** |
| **D9** Agent portal | **Fixed, tested** | A separate `agent` role (exclusive `agentSelfService` capability) is linked to a company customer through `users.agent_id`. Agent logins are provisioned/reset from the Customers page (`POST /agents/:id/portal-login`, audit-logged, sessions revoked). Scoped `/api/v1/agent/me` endpoints return only that agent's trips, per-leg live status and vehicles, invoices (with line items), payments, and manifest/invoice PDFs; cross-agent access returns 404. The `/dashboard/agent` page shows trips with expandable legs and live status, invoice details/PDF downloads, and payments, in EN/AR. Phase 21 migration was applied to the configured database. `agent-portal.test.ts` (20), `capabilities.test.ts`, agent portal page tests. **Live verification still pending.** |
| **D10** Operations reports | **Fixed, tested** | On-time pickup %, delays by route/driver and by reason, bus/driver utilisation, estimated empty kilometres (deadhead between consecutive bus legs using matching route distances, with unestimated legs disclosed), profit per agent/trip and full Excel/PDF export. Existing CSV exports remain. `report-service.test.ts`, `operations-report-export.test.ts`, `TripReportsPage.test.tsx`; report SQL also ran against the configured database. **Live verification still pending.** |

## Bottom line

- **Fixed and covered by automated tests:** A, B1–B9, C1–C5, D1, D2, D5, D6, D8, D9, D10.
- **Implemented but still needs a live run:** D3, D4.
- **Not built:** D7.
- **Not yet live-verified anywhere:** everything above, because `test.seumerp.com` has not been deployed with this build.
