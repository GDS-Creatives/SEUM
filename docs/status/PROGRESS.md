# SEUM Phase 2 — Detailed Progress Log

**Structured UTF-8 log started:** 7 December 2026
**Purpose:** Record implementation steps and the actual tests/use cases run after each phase.
**Legacy log backup:** `C:\Users\jaisi\AppData\Local\Temp\opencode\SEUM-PROGRESS-legacy-backup.md`

---

## Phase A — Security and data integrity ✅

### A1. Protect uploaded files
**Implemented**
- Removed public static `/uploads` access.
- Added authenticated, tenant-checked download endpoint.
- Added safe-filename checks and 401/403/404 behaviour.

**Verification**
- `uploads-security.test.ts`: **7/7 passed**.
- Covered anonymous blocked, cross-tenant blocked, same-tenant allowed, unknown file, missing physical file, and traversal attempts.

### A2. Preserve leg IDs, assignments, and history
**Implemented**
- Replaced delete-and-recreate updates with source-aware matching by ID, `srcId`, `autoSig`, and route/date content.
- Only genuinely new legs receive new IDs.
- Assigned or started legs cannot be silently deleted.

**Verification**
- `trips.test.ts`: **43/43 passed**.
- Covered unchanged IDs, new-leg insertion, and refusal to delete history-bearing legs.

### A3. Derive trip status from legs
**Implemented**
- `recalcTripOpsStatus` now updates both `ops_status` and displayed `status`.
- No started legs → Scheduled/Confirmed; started legs → In progress; all done → Completed.
- Manual cancellation remains preserved.

**Verification**
- `trip-leg-workflow.test.ts`: **54/54 passed**.
- Live TR-2026-0033 now has `status=scheduled`, `ops_status=confirmed`, 5/5 legs scheduled, 0 started, and no stale timeline entries.

### Phase A full verification
- Backend TypeScript: **PASS**.
- Targeted Phase A suites: **91/91 passed**.
- Full backend suite: **701 passed, 8 failed (709 total)**.
- All 8 failures are the known pre-existing hardcoded `2026-12-01` fixtures; **no new Phase A regressions**.

---

## Phase B — Core trip, dispatch, and profitability defects

### B1. Upcoming dispatch legs with pagination ✅
**Implemented**
- Default dispatch query now uses `leg_date >= today` with no upper bound.
- Explicit date ranges and Today/Today +2 shortcuts remain supported.
- Initial web range is today with an empty end date.

**Verification**
- Backend `dispatch-legs.test.ts`: **9/9 passed**.
- Web `dispatch/__tests__/page.test.tsx`: **3/3 passed**.
- Backend and web TypeScript: **PASS**.

### B2. Correct departure buffers and drive-time support ✅
**Implemented**
- International vs domestic is determined from the flight route, not just the departure airport.
- 4 h international / 2 h domestic.
- Added optional `departureTravelMin` support for configured hotel-to-airport drive time.
- Existing departure times were corrected without changing leg IDs.

**Verification**
- `tripLegs.test.ts`: **23/23 passed**.
- JED → Mumbai at 18:37 → pickup 14:37.
- MED → New Delhi at 20:30 → pickup 16:30.
- MED → Jakarta at 22:00 → pickup 18:00.
- MED → Jakarta at 21:00 (TR-2026-0034) → pickup 17:00.
- MED → JED at 20:40 (domestic) → pickup 18:40.

### B3. Required vehicles from pax and usable seats ✅
**Implemented**
- Added `requiredVehiclesForPax()` with per-type capacity handling and unknown-type safeguards.
- New and edited legs now receive `pax_planned`, `vehicle_type`, and computed `required_vehicle_count`.
- Bus create/edit already required type and positive seats; legacy fleet data was backfilled.
- Live bus type mapping: Coaster/Hiace/Bus inferred only from explicit known models.

**Verification**
- `vehicle-requirements.test.ts`: **10/10 passed**.
- Covered 45/46 pax Bus, 30 Coaster, Hiace/Staria/GMC/Sedan, case-insensitive matching, and unknown types.
- Live bus data verified: all 8 client-visible buses now have a type and retain their actual seat counts.
- 10 trips/legs recalculated using each company’s settings.

### B4. Profitability calculation and columns ✅
**Implemented**
- Uses selling/estimated revenue when no posted invoice exists; posted invoice revenue takes precedence otherwise.
- Includes driver allowances through the real `driver_allowances.leg_id` relationship.
- Added agent name to API results and trip serial/agent columns to the UI.

**Verification**
- `trip-profitability.test.ts`: **12/12 passed**.
- Live TR-2026-0034 result: revenue **4,500**, costs **0**, profit **4,500**, margin **100%**, agent **adel alharbi**.

### B5. Distinct Retired bus status ✅
**Implemented**
- `retired` no longer maps to `in_maintenance`.
- API, dispatch types, and assign dialog now show **Retired**.
- Retired buses remain disabled.

**Verification**
- `bus-availability.test.ts`: **8/8 passed**.
- Includes the retired-vs-maintenance regression case.

### B6. Suggest vehicles action ✅
**Implemented**
- Added the missing `/operations/trips/suggest-vehicles` route.
- Reused the existing validator/controller/service.
- Suggestions now use actual fleet seats before falling back to configured type capacity.
- Added **Suggest vehicles** to the Assign dialog; it fills the first empty bus slot without overwriting an existing assignment.

**Verification**
- `suggest-vehicles.test.ts`: **3/3 passed**.
- Covered query-string validation, actual fleet seats, and conflict exclusion.
- Web TypeScript: **PASS**.

---

## Client answers received — 5 December 2026

- VAT-inclusive/exclusive and VAT rates are **per-company settings**.
- ZATCA Phase 1 **and Phase 2** are required in this phase.
- Drive times use a **manual per-company table**, not a maps provider.
- Dispatch requires **day/week/month views**, including a vehicle timeline.
- No external WhatsApp/SMS/email integrations for now.
- Drivers use username/password and see only their own legs.
- TR-2026-0033 assignments do **not** need restoration.
- AI Dispatch must be delivered; phase/date estimate is still ours to propose.

## Next implementation phase

### Phase C — Invoice, expense, and PDF work ✅

### C1. Create/update draft invoices on price change ✅
**Implemented**
- `refreshDraftInvoiceForTrip()` in `tripService.ts` — creates draft if missing, updates existing draft when `selling_price` changes
- `autoDraftInvoiceForTrip()` — refuses to create SAR 0 drafts when selling_price is empty/zero
- Backfilled `INV-2026-0020` (TR-2026-0034): SAR 4,500 + 675 VAT = SAR 5,175

**Verification**
- `trip-pricing.test.ts`: **6/6 passed**
- Web `trips.test.ts`: **41/41 passed** (updated tests for SAR 0 prevention)
- Live DB: `INV-2026-0020` updated to SAR 4,500 subtotal, SAR 675 VAT, SAR 5,175 total

### C2. Automatic VAT calculation ✅
**Implemented**
- `createInvoice()` calculates VAT automatically from company settings (`vatRate`, `priceIncludesVat`)
- `updateInvoice()` recalculates VAT when line items change
- `tripProfitabilityService` uses `selling_price` as revenue when no issued invoice exists

**Verification**
- `trip-profitability.test.ts`: **12/12 passed**
- `invoices.test.ts`: **23/23 passed** (updated for automatic VAT)
- Live TR-2026-0034: revenue **4,500**, profit **4,500**, margin **100%**

### C3. Receipt size/type validation ✅
**Implemented**
- `uploadReceipt` in `expenseController.ts` — max 5MB, image/PDF only
- Frontend: error display in expense form when upload fails

**Verification**
- `uploads-security.test.ts`: **7/7 passed** (upload security)
- Web TypeScript: **PASS**
- Web Vitest: **167/167 passed**

### C4. ZATCA QR/PDF and Fatoora integration — CODE COMPLETE ✅
**Implemented**
- Real ZATCA TLV QR payload generation and PNG data URLs.
- Seller legal name, VAT number, address, and logo settings per company.
- Seller details and QR image embedded on invoice PDFs.
- UBL-style XML generation with seller/customer/tax/total values and XML escaping.
- `qr_code` and `xml_payload` persisted with generation statuses.
- Configurable Fatoora API credentials and sandbox/production environment.
- Clearance submission with base64 XML, SHA-256 `invoiceHash`, Basic Auth, and returned/failed status persistence.
- API endpoints: `GET /accounting/invoices/:id/qr`, `GET /accounting/invoices/:id/xml`, `POST /accounting/invoices/:id/clearance`.
- Missing seller/Fatoora configuration returns explicit setup errors; no fake seller data.

**Verification**
- `zatca.test.ts`: **9/9 passed**.
- Covered TLV fields/order, PNG data URL, missing seller config, XML generation/escaping, clearance success, missing Fatoora config, and failed clearance.
- Existing `invoices.test.ts`: **23/23 passed**.
- Backend TypeScript: **PASS**.
- Full backend suite: **722 passed, 8 failed (730 total)**; all 8 remain pre-existing hardcoded-date fixtures.

**Live integration note:** Production Fatoora clearance requires each company to configure its real API URL, client ID, and client secret. The implementation is tested with mocked HTTP responses; no live clearance has been claimed.

### C5. Invoice/payment journal posting — CODE COMPLETE + LIVE BACKFILL ✅
**Implemented**
- Existing `postInvoiceIssued()` retained for revenue, VAT payable, and accounts receivable.
- Added `postPaymentReceived()` to record payment rows and post balanced Cash/AR journals.
- Added `postPaymentById()` for existing payment records and backfill usage.
- Payment references are reused on retry to prevent duplicate payments or journals.
- Added `backfillInvoiceAndPaymentJournals()` for issued/paid/overdue invoices.
- Payment API now records and posts payments automatically.

**Verification**
- `payment-posting.test.ts`: **5/5 passed**.
- Covered balanced Cash/AR posting, duplicate prevention, missing mappings, zero payments, and empty backfill.
- Backend TypeScript: **PASS**.
- Full backend suite: **727 passed, 8 failed (735 total)**; all 8 remain pre-existing hardcoded-date fixtures.

**Live backfill results**
- Demo Transport Co: **4 invoice journals + 4 payment journals**.
- SEUM Platform: **1 invoice journal**.
- Live DB verification: 4 posted `invoice` entries and 4 posted `invoice_payment` entries confirmed.

## R3 — Dispatch day/week/month timeline — CODE COMPLETE ✅
**Implemented**
- Day view: hourly timeline grouped per vehicle, including real availability and multiple legs per bus on the same day.
- Week view: existing dispatch table with Monday–Sunday filtering and pagination.
- Month view: calendar grid with daily leg cards, times, routes, and status colors.
- Selected-date picker, EN/AR labels, and Today/Today+2 shortcuts preserved.
- Reusable date/grouping/timeline helpers with focused tests.

**Verification**
- `viewUtils.test.ts` + `page.test.tsx`: **10/10 passed**.
- Web TypeScript: **PASS**.
- Web production build: **PASS**.

## R4a — Drive-time settings API and pickup integration — CODE COMPLETE ✅
**Implemented**
- Tenant-scoped `location_travel_times` CRUD with validation, duplicate prevention, joined location details, and pagination.
- `GET /settings/travel-times/lookup` resolves company drive times by airport code, city, or location name.
- Trip Form now looks up hotel-to-airport drive time and passes it to departure leg generation.
- Existing `getTravelTime()` conflict logic remains compatible; no maps provider required.

**Verification**
- `travel-times.test.ts`: **11/11 passed** after the R4b schema alignment (7/7 at the time of R4a).
- Backend and web TypeScript: **PASS**.
- Web Vitest: **174/174 passed** at the time of R4a.
- Web production build: **PASS**.

## R4b — Company Trip Settings administration UI — CODE COMPLETE ✅
**Implemented**
- Extended `/dashboard/company/settings` with departure buffers (international/domestic), VAT rate and VAT-inclusive pricing, seller legal/VAT/address/logo details, and Fatoora (ZATCA) credentials/environment.
- Added a company drive-time manager: location pickers, minutes, add/delete, duplicate and same-origin validation, empty state, and inline success/error feedback.
- Added `GET /settings/locations` (tenant + global locations) for the picker.
- Travel-time writes are limited to company admins (`companyDashboard`); lookup/list remain available to operations roles.
- Aligned travel-time SQL to the deployed schema: `locations` and `location_travel_times` have no `deleted_at`, `distance_km`, or `is_active`, and seeded locations use `tenant_id IS NULL`.
- Trip Form lookup now uses the authenticated API client instead of a localStorage bearer token.

**Verification**
- `travel-times.test.ts`: **11/11 passed**.
- Web `TravelTimesCard.test.tsx`: **4/4 passed** (list, add, same-origin block, delete).
- Live DB smoke test: create Jeddah → JED (40 min), lookup returned 40, list returned the row, delete cleaned up — **PASS**.
- Backend and web TypeScript: **PASS**.
- Full backend suite: **738 passed, 8 failed (746 total)**; all 8 are the known pre-existing hardcoded-date fixtures.
- Full web Vitest: **178/178 passed** (25 files).
- i18n check: 156 files / 4,112 calls, all EN + AR keys present.
- Web production build: **PASS**.

**Not included in this pass**
- Rate card and season admin screens (APIs already exist); not required by the 3–5 Dec retest PDFs. Tracked as backlog.

## R5 — Driver Mobile Experience — CODE COMPLETE ✅

**Implemented**
- `/dashboard/schedules` — driver self-service page (mobile-first, EN/AR).
- Fetches driver's own legs via `GET /operations/drivers/me/legs` (today + tomorrow, backend defaults).
- Leg cards show: code, route, time, bus, pax, status badge.
- Status actions per leg status:
  - **Start Leg** (scheduled/assigned → en_route)
  - **At Pickup** (en_route → at_pickup)
  - **Picked Up** (at_pickup → picked_up, prompts for pax actual)
  - **Complete Leg** (picked_up/en_route → completed)
  - **Delay** (any open leg → delayed, prompts for reason + estimated time)
- **Add Expense** button posts to `POST /operations/drivers/expenses` (amount, description, leg).
- Refresh button re-fetches legs.
- Responsive CSS with RTL support.
- New i18n keys: `drivers.schedule.myLegs`, `.today`, `.noLegs`, `.refresh`, `.legDetail`, `.paxPlanned`, `.paxActual`, `.paxActualLabel`, `.delayReason`, `.estimatedTime`, `.cancelReason`, `.statusUpdated`, `.expenseAdded`, `.saving`, `.colRoute`, `.colTime`, `.colBus`, `.colPax`, `.addExpense` (EN + AR).

**Verification**
- `app/dashboard/schedules/__tests__/page.test.tsx`: **8/8 passed** (fetch, render, start, pax prompt, delay, empty, refresh, today/tomorrow grouping).
- Web TypeScript: **PASS**.
- Full web Vitest: **187/187 passed** (26 files).
- Web production build: **PASS**.
- i18n check: all keys present EN + AR.

## R8 — Replace hardcoded-date test fixtures — CODE COMPLETE ✅

**Implemented**
- Updated all `2026-12-01` (and related) hardcoded dates in the 4 failing test files to future dates (`2027-01-15`, `2027-01-16`):
  - `travel-time-conflict.test.ts` — 2 failures fixed
  - `assign-slots.test.ts` — 1 failure fixed
  - `bulk-assign.test.ts` — 4 failures fixed
  - `driver-notification.test.ts` — 1 failure fixed
- `assignLegSlots` checks `leg_date < todayIso()`; past dates threw `ConflictError`. Future dates pass.

**Verification**
- Previously failing tests: **33/33 passed** (4 suites).
- Full backend suite: **746 passed, 0 failed (746 total)** — first time fully green.

## R4c — Company Settings: seasons, rate cards, allowance rules, driving/rest policy — CODE COMPLETE ✅

**Implemented**
- Seasons: bilingual schema (`name_en`/`name_ar`, `is_recurring`, `hijri_*`, `priority`); duplicate guard on `name_en + start_date + end_date`.
- Rate cards: price by leg type, route, vehicle type, season, and agent with lookup priority; fixed-path ordering (`/rate-cards/find` before `/rate-cards/:id`) corrected in `operations.ts`.
- Allowance rules: per-leg allowances and overnight rules; `overnight = null` (both scopes), `true`/`false` specific; specific rule wins.
- Driving/rest policy: `allow_with_reason` default, `block` optional; written reason required on breach; limits (10 h / 8 h / 4.5 h).
- EN/AR i18n across all settings cards.
- Settings UI cards: seasons, rate cards, allowance rules, driving/rest policy, company trip settings.

**Verification**
- Backend `driving-rest-policy` + `company-settings` + `allowance-rules` suites: **30/30 passed**.
- `AllowanceRulesCard.test.tsx`: **5/5 passed**; seasons/rate-card/allowance UI tests all pass.
- Web i18n check: 159 files / 4,238 calls, all EN + AR keys present.

## R9 — Error handling, upload security, trip-level lists, vehicle count, VAT per line — CODE COMPLETE ✅

**Implemented**
- `errorHandler.ts` rewritten: `22P02` (invalid UUID) → 404; safe mappings for `23505`/`23503`/`23502`/`23514`/`22001`; generic 500 message with no DB leakage.
- Upload regression: every `/uploads` route requires `authenticate` + tenant ownership check; `index.ts` must not mount `express.static` on `/uploads`.
- Trips page rewritten to call `/operations/trips` and render trip-level rows (one row per trip) with search/status/type filters, leg progress, and vehicle count.
- Dispatch page uses request-sequence guards (`legRequestSeq`, `busRequestSeq`) to discard stale date-range responses.
- Vehicle-count propagation in `tripService.ts`: create honors explicit `vehicleCount`; update calls `syncVehicleRequirementsForTrip()` to update trip and auto-leg required counts.
- Invoice VAT per line: `createInvoice()`/`updateInvoice()` derive VAT per line from `vat_rate` + `priceIncludesVat`; `vat_rate=0` requires `vat_reason`; legacy `tax_amount` ignored for new writes.
- `refreshDraftInvoiceForTrip()` uses per-company `vatRate`/`priceIncludesVat` instead of hardcoded 15%.
- Super-admin company details screen: seller legal name, VAT number, address, and logo editable on `/dashboard/companies/[id]/edit`, persisted to `company_settings` and returned with tenant detail.
- Western digits everywhere: `localeOf("ar") = "ar-SA-u-nu-latn"`, `localeOf("en") = "en-US"`; no Arabic-Indic digits in dates/numbers/currency.

**Verification**
- `error-handler.test.ts` + `uploads-security.test.ts`: **14/14 passed**.
- Backend `tsc`: **PASS**; full backend suite: **775/775 passed (74 suites)**.
- Web `tsc`: **PASS**; web Vitest: **206/206 passed (30 files)**.
- Web production build: **PASS**; i18n check: 159 files / 4,242 calls, all keys present.
- `tenant-seller-details.test.ts`: **3/3 passed**.
- `TripsPage.test.tsx` rewritten for trip-level list: **12/12 passed**.
- `format.test.ts` (Western digits): created and passing.

## R10 — Rate cards, seasons, allowances admin UI — ALREADY COMPLETE (confirmed) ✅

**Status**
- `SeasonsCard`, `RateCardsCard`, `AllowanceRulesCard`, and `TravelTimesCard` already exist as fully-functional cards on `/dashboard/company/settings` (lines 543-546).
- Full CRUD: create, edit, delete, list with filters. All i18n keys present in EN + AR.

**Verification**
- 4 card test suites: **19/19 passed**.
- i18n check: 159 files / 4,260 calls, all keys present.

## R11 — Breakdown-to-maintenance web workflow — CODE COMPLETE ✅

**Implemented**
- Trip selector dropdown on breakdown report form (replaces typed UUID).
- Show affected legs: expandable row shows trip's legs with status.
- Take bus out of dispatch: sets bus status to `in_maintenance` via `PATCH /fleet/buses/:id`.
- Suggest replacement: calls `/operations/trips/suggest-vehicles` and displays available buses.
- i18n keys for all workflow actions in EN + AR.

**Verification**
- Web `tsc`: **PASS**; web production build: **PASS**.
- Web Vitest: **206/206 passed (30 files)**.
- Backend full Jest suite: **778/778 passed (75 suites)**.

## R12 — Test company with valid driver licences — CODE COMPLETE ✅

**Implemented**
- Seed data updated: DRV-001 licence expiry → 2027-06-15, medical → 2027-01-31; DRV-002 licence expiry → 2027-09-20, medical → 2027-03-15.
- New migration `migrate-phase13.ts` updates existing DB records to valid future dates.

**Verification**
- Backend full Jest suite: **778/778 passed (75 suites)**.
- Migration created and ready to run.

## Next major work

- R6: Execution/closing/reporting hardening.
- R7: AI Dispatch scope and delivery estimate.
- Remaining 10 Dec reply items: AI Dispatch estimate, Fatoora onboarding method.

## Client answers received — 5 December 2026

- VAT-inclusive/exclusive and VAT rates are **per-company settings**
- ZATCA Phase 1 **and Phase 2** are required in this phase
- Drive times use a **manual per-company table**, not a maps provider
- Dispatch requires **day/week/month views**, including a vehicle timeline
- No external WhatsApp/SMS/email integrations for now (deferred)
- Drivers use username/password and see only their own legs
- TR-2026-0033 assignments do **not** need restoration
- AI Dispatch must be delivered; phase/date estimate still needed

## Next implementation priority

Per client priority list ("Fix first: 11, then 1, 9, 10, 3, and 4"):
- ✅ #11 Security (uploaded files) — Phase A1 complete
- ✅ #1 Trips list showing only 2 rows — Phase B1 complete
- ✅ #9 VAT inconsistency — Phase C1/C2 complete
- ✅ #10 Invoice not created/updated on price change — Phase C1 complete
- ✅ #3 Required vehicles calculation — Phase B3 complete
- ✅ #4 Trip profitability showing profit 0 — Phase B4 complete

---

## Phase B — 13 December 2026 report fixes (B1–B6) ✅ CODE COMPLETE

**Date:** 14 December 2026. **Deployed:** no — awaiting confirmed deployment date.
**Source:** `docs/status/archive/FIX-PLAN-13-DEC-2026.md` (extracted from the client PDF).

### B1. Changing the number of legs refused (409) — FIXED
- Root cause: new legs were inserted with leg numbers/codes that collided with existing rows under `uq_trip_legs_trip_no` / `(trip_id, leg_code)` before the old rows were removed.
- Fix in `tripService.ts`: two-phase renumber — park affected legs at negative `leg_no` first, then write final numbers; leg codes regenerate from the highest existing suffix (`-S4`, `-S5`), matched legs keep their code, cancelled legs keep their status.
- Tests: `trips.test.ts` 3→5 leg change with a simulated `23505`, monotonic codes, cancelled-leg preservation. **35/35 passed.**

### B5. Editing a driver returns 500 — FIXED
- Root cause: update map used camelCase keys against snake_case columns; super-admin branch had a malformed `WHERE`.
- Fix in `driverService.ts`.
- Tests: 4 new regressions in `drivers.test.ts`. **11/11 passed.**

### B2. Price change does not update draft invoice — FIXED
- Root cause: `refreshDraftInvoiceForTrip` bailed out on drafts whose notes were not prefixed "Auto-generated", so manual drafts (INV-2026-0020/0021/0017) were never refreshed.
- Fix: refresh every draft linked to the trip, rewrite only trip-linked lines, recompute totals from all lines, and log a credit-note warning when only an issued invoice exists. Exported `syncDraftInvoiceForTrip` + `recomputeInvoiceTotals`.
- Backfill: `backend/src/migrate-fix-draft-invoices.ts` (idempotent).
- Tests: 4 in `trip-pricing.test.ts` + 1 in `trips.test.ts`.

### B3. Trip page profit 0.00 vs list 4,500 — FIXED
- Root cause: the trip financials endpoint counted posted invoices only; the profitability list fell back to `selling_price`.
- Fix: one basis in `tripProfitabilityService.ts` — posted revenue wins, otherwise selling price is *expected* revenue (`revenueBasis: posted | expected | none`); allowances limited to pending/approved/paid on both screens. Trip page label switches to "Expected revenue".
- Tests: 2 new in `trip-profitability.test.ts`. **14/14 passed.**

### B4. Required vehicles: trip 2, leg 1 — FIXED
- Root cause: `syncVehicleRequirementsForTrip` only updated legs with `source = 'auto'`, leaving manual legs at `required_vehicle_count = null`, `pax_planned = 0`.
- Fix: write pax, vehicle type and required count to **every** open leg; `getTripById` falls back to the trip's values when a leg column is null.
- Backfill: `backend/src/migrate-fix-leg-vehicles.ts`.
- Tests: new `trips.test.ts` case (50 pax → 2 on trip and leg). **35/35 passed.**

### B6. Rate cards not used; season not found from date — FIXED
- Fix: `seasonService.findSeasonForDate` resolves the season from a date (priority DESC → shortest range → newest); `rateCardService.findRateCard` accepts `date`, resolves the season first, then agent override → season card → base card; `/operations/rate-cards/find` accepts `date`/`legDate`/`tripDate`; new `POST /operations/trips/price-preview` prices unsaved legs.
- Web: TripForm has "Suggest from rate cards" with an editable suggestion and partial-pricing warning (EN + AR).
- Tests: `season.service.test.ts` (2), `rateCard.service.test.ts` (1 date-resolved season), `trip-pricing.test.ts` (2 preview cases). Combined **32/32 passed.**

### Full verification gate (14 December 2026)
- Backend `tsc --noEmit`: **PASS**
- Web `tsc --noEmit`: **PASS**
- Web production build: **PASS**
- Backend Jest: **808/808 passed (76 suites)** — baseline was 791
- Web Vitest: **224/224 passed (33 files)**
- i18n keys test: **PASS** (new `trips.new.*` EN + AR keys)

### Not done in this pass
- B7/B8 need verification on the deployed build before code changes.
- C1–C5 and D1–D10 unchanged.
- Graphify CLI unavailable, so `graphify update .` could not run.

### B9. Settings: duplicate buffer sections; Arabic-Indic digits — FIXED
- Duplicate section: the "Airport check-in" card (`checkInMin`) was removed from Company Settings; "Departure buffers" (`departureBufferMin`) remains — it is the value the leg generator actually reads. `checkInMin` stays in the API/stored settings for compatibility.
- Digits: every remaining bare `toLocaleString()` / `toLocaleDateString()` (20 sites across 11 screens) now uses `formatNumber` / `formatDateTime` / `formatCurrency`, which use `localeOf(lang)` (`en-US`, `ar-SA-u-nu-latn`). `formatNumber` without an explicit digit count keeps up to 2 decimals and drops trailing zeros.
- Tests: new `company/settings/__tests__/page.test.tsx` (single buffer section, no check-in card) + a `format.test.ts` case for default decimals. Web **226/226 passed (34 files)**; web `tsc` and production build pass.

---

## Phase C — 13 December 2026 change requests (C1–C5) ✅ CODE COMPLETE

**Date:** 14 December 2026. **Deployed:** no — awaiting confirmed deployment date.
**Source:** `docs/status/archive/FIX-PLAN-13-DEC-2026.md` (client report C items).

### C1. Seller/ZATCA details are Super Admin only — FIXED
- Company Settings keeps the seller/Fatoora section visible but disabled for company users, with EN/AR notes that the SEUM Super Admin edits it; the Super Admin edits it on the company create/edit screens.
- Defense in depth: `settingsController.ts` strips `sellerLegalName`, `sellerVatNumber`, `sellerAddress`, `sellerLogoUrl` and all Fatoora fields from any non-super-admin write, so a crafted API call cannot change them.
- Tests: new `company-settings-auth.test.ts` **5/5** (strip, keep for super admin, empty patch, service-write guard, super-admin write) + settings page read-only test.

### C2. Seasons created and edited by the Super Admin — FIXED
- `POST`/`PATCH`/`DELETE /operations/seasons` now require `CAP.platformAdmin` (Super Admin); company users keep read access for rate cards.
- New per-company endpoints `GET/POST/PATCH/DELETE /tenants/:id/seasons` expose a company's season set to the Super Admin; the company detail screen renders the season card for that company.
- Company Settings → Seasons is view-only (`readOnly` prop), with an EN/AR note. Sample/incorrect rows (including the four 2027 samples) can now be deleted from the Super Admin company screen and replaced with real seasons.
- Tests: new `season-tenant-admin.test.ts` **4/4** (list/create/update/delete target the company in the URL) + web `SeasonsCard.test.tsx` **view-only and Super Admin manage** cases. Combined season/rate-card/settings suites **29/29**; web seasons + keys **10/10**.

### C3. Drive times by vehicle type + estimated defaults — FIXED
- `location_travel_times.vehicle_type` (nullable): generic NULL row is the fallback, an exact vehicle-type row wins; unique index is `(tenant_id, from, to, COALESCE(vehicle_type,''))`. Bus conflict checks pass the bus type.
- `locationTravelTimeService` now computes an estimated drive time from location coordinates (lat/lng on airport rows, city fallback, built-in city table) with a 1.25 road factor and per-type speeds (bus 80, GMC/SUV 95, sedan 100 km/h), rounded to 5 minutes, minimum 10.
- `getTravelTime` and `/settings/travel-times/lookup` fall back to the estimate; the lookup returns `estimated: true`. The New/Edit Trip form shows "Hotel → airport drive time" on the departure flight and marks it *estimated from distance (no saved route yet)*. Verified example: Madinah hotel + JED international 18:00 → ~09:30 pickup (4 h check-in + ~4.5 h estimated drive).
- Tests: `travel-times.test.ts` (vehicle-specific CRUD/precedence, estimate flag, bus > sedan), `travel-time-conflict.test.ts` (estimate used when no row), `TravelTimesCard.test.tsx`. C3 backend suites **98/98** across travel-time, conflict, bulk-assign and leg-workflow; web card + keys **15/15**.

### C4. VAT inclusive/exclusive per invoice — FIXED
- `invoices.price_includes_vat` (nullable): NULL follows the company setting; explicit true/false wins. New Invoice checkbox defaults to the company setting.
- Changing the basis on a **draft** reinterprets stored line amounts and recomputes net/VAT/total; issued invoices stay locked. Invoice API, trip finance and PDF expose the basis.
- Tests: `invoices.test.ts` **27/27**, including inclusive 4,600 → net 4,000 + VAT 600 and exclusive 4,600 + 690 = 5,290; combined invoices + trip-pricing + trips **74/74**.

### C5. Driver allowances stay company-admin and reach payroll — FIXED
- Allowance rules remain in Company Settings (company-admin/Super Admin writes); completing a matching leg creates one pending allowance per assigned driver with duplicate protection.
- Payroll now pays the **configured** allowances for completed legs in the period (`driver_allowances` joined through `trip_legs`) instead of a flat SAR 25/trip; the flat rate is a fallback only when no allowance rows exist. Status lifecycle: pending → included (batch) → paid; deleting a draft batch returns included rows to pending. `driver_allowances.payroll_batch_id` added (Phase 17) alongside the existing `payroll_id`.
- Also fixed `payrollService` joining the non-existent `users.full_name` column (the schema has `users.name`), which would have broken batch creation on a real database.
- Tests: `payroll.test.ts` (configured SAR 60 over 3 trips rather than 3 × 25, and included marking), `driver-payroll.test.ts`, `trip-leg-workflow.test.ts` (creation rules/duplicates). Combined **89/89**.

### Full verification gate (14 December 2026)
- Backend `tsc --noEmit`: **PASS**
- Web `tsc --noEmit`: **PASS**
- Web production build: **PASS**
- Backend Jest: **827/827 passed (78 suites)**
- Web Vitest: **230/230 passed (34 files)**
- New C regression cases: **20 backend + 4 web** (C1 5+1, C2 4+2, C3 9+1, C4 2, C5 1)

### Deployment migrations (run after deploy)
- `npx tsx src/migrate-phase14.ts` — per-invoice VAT basis.
- `npx tsx src/migrate-phase15.ts` — travel-time vehicle type + unique index.
- `npx tsx src/migrate-phase17.ts` — allowance ↔ payroll batch link.
- Existing: `migrate-fix-draft-invoices.ts`, `migrate-fix-leg-vehicles.ts`.

### Not done in this pass
- B7/B8 still need verification on the deployed build.
- D1–D10 new features remain to be scoped.
- Live Fatoora clearance still needs client OTP/credentials.
- Graphify CLI unavailable, so `graphify update .` could not run.



