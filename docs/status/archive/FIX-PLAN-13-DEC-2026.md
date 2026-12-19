> **ARCHIVED 19 Dec 2026 — superseded historical record, not current status.**
> Current docs: [docs/PROGRESS.md](../../PROGRESS.md) · [PDF-REPORT-AUDIT-2026-12-15.md](../PDF-REPORT-AUDIT-2026-12-15.md) · [FIX-PLAN-15-DEC-RETEST.md](../FIX-PLAN-15-DEC-RETEST.md) · [CONTRACT-VS-LIFECYCLE-COMPARISON-2026-12-19.md](../CONTRACT-VS-LIFECYCLE-COMPARISON-2026-12-19.md)

# Fix Plan — 13 Dec Technical Report

**Date:** 15 December 2026 (updated after the independent review pass)
**Source:** SEUM-Trips-Technical-Report-13-Dec-2026.pdf
**Full point-by-point audit (including the D section):** `docs/status/PDF-REPORT-AUDIT-2026-12-15.md`
**Client priority:** Fix first **B1 and B5** (they block editing trips and drivers), then **B2, B3, B4 and B6**.

---

## Status at 15 December 2026

| # | Item | Status | Regression test |
|---|---|---|---|
| B1 | Changing the number of legs refused (409) | **FIXED** | `trips.test.ts` |
| B5 | Editing a driver returns 500 | **FIXED** | `drivers.test.ts` |
| B2 | Price change does not update draft invoice | **FIXED** + backfill script | `trip-pricing.test.ts`, `trips.test.ts` |
| B3 | Trip page profit 0.00 vs list 4,500 | **FIXED** (one revenue basis) | `trip-profitability.test.ts` |
| B4 | Required vehicles: trip 2, leg 1 | **FIXED** + backfill script | `trips.test.ts` |
| B6 | Rate cards not used; season not found from date | **FIXED** (lookup + form suggestion) | `season.service.test.ts`, `rateCard.service.test.ts`, `trip-pricing.test.ts` |
| B7 | Trips page lists legs, not trips | **PARTIAL** — one row per trip, search/status/type and pagination are in place; date-range and agent filters are not | `TripsPage.test.tsx` |
| B8 | Breakdown form UUID / no affected legs | **PARTIAL** — bus/trip dropdown, affected legs, out-of-dispatch and replacement suggestions; maintenance order and per-leg reassignment are not built | `BreakdownsPage.test.tsx` |
| B9 | Duplicate buffer sections; Arabic-Indic digits | **FIXED** | new settings page test + `format.test.ts` |
| C1 | Seller/ZATCA details editable by company admin | **FIXED** | `company-settings-auth.test.ts`, `tenant-seller-details.test.ts`, `EditCompanyPage.test.tsx`, `NewCompanyPage.test.tsx` |
| C2 | Seasons managed by Super Admin | **FIXED** | `season-tenant-admin.test.ts`, `SeasonsCard.test.tsx` |
| C3 | Drive times by vehicle type + estimated defaults | **FIXED** | `travel-times.test.ts`, `travel-time-conflict.test.ts`, `TravelTimesCard.test.tsx` |
| C4 | VAT inclusive/exclusive on each invoice | **FIXED** | `invoices.test.ts`, `trip-pricing.test.ts`, `trip-profitability.test.ts`, trip detail VAT-basis test |
| C5 | Driver allowances created and paid via payroll | **FIXED** | `payroll.test.ts`, `driver-payroll.test.ts`, `trip-leg-workflow.test.ts` |
| D1–D10 | New features | **D1/D2/D3/D4/D6/D10 partial or implemented; D5/D7/D8/D9 not built** — item-by-item evidence in `PDF-REPORT-AUDIT-2026-12-15.md` | — |

**Fixes applied:** 14–15 December 2026. **Database:** the three schema migrations (phase 14, 15, 17) and the two one-off corrections (draft invoices, leg vehicles) were **run and verified against the configured Supabase database on 15 December 2026** — evidence in `docs/status/MIGRATION-RUN-2026-12-15.md`. **Code deployment to `test.seumerp.com`:** still pending on the confirmed deployment date; the build currently served there is unchanged.

**Final verification (15 December 2026):** backend Jest **843/843** (78 suites), web Vitest **233/233** (35 files), backend and web `tsc --noEmit` **PASS**, web production build **PASS** — **1,076 tests, 0 failures**.

### What changed, in one line each

- **B1** — legs are renumbered through a negative "parking" step before the final numbers are written (two-phase update), so `(trip_id, leg_no)` and `(trip_id, leg_code)` never collide mid-update. New leg codes continue from the highest existing suffix; matched legs keep their code; cancelled legs keep their status.
- **B5** — the driver update map sent camelCase keys into snake_case columns (silently invalid) and the super-admin branch had a broken `WHERE`. Both corrected; licence expiry updates now persist.
- **B2** — `refreshDraftInvoiceForTrip` skipped any draft whose notes did not start with "Auto-generated", so manual drafts stayed stale. It now refreshes every draft linked to the trip, rewrites only trip-linked lines, and recomputes invoice totals from all lines.
- **B3** — trip financials counted posted invoices only (0 for draft-only trips) while the profitability list fell back to selling price. Both now share one basis: posted wins, otherwise selling price is *expected* revenue; allowances restricted to pending/approved/paid on both screens.
- **B4** — the sync only touched legs with `source = 'auto'`, so manual legs kept `required_vehicle_count` and `pax_planned` at null/0. It now writes the trip's pax, vehicle type and required count to every open leg, and the API falls back to the trip's values when a leg column is still null.
- **B6** — the lookup now resolves the season from the leg date (priority, then shortest range, then newest), honours the agent override, and a new `POST /operations/trips/price-preview` prices unsaved legs for the New/Edit Trip form ("Suggest from rate cards", editable).
- **B9** — the duplicate "Airport check-in" card is gone (only "Departure buffers", the setting the leg generator reads, remains); every remaining bare `toLocaleString()`/`toLocaleDateString()` (20 sites) now uses the locale-aware formatters, so digits stay Western in both languages.
- **C1** — seller/Fatoora fields stay visible in Company Settings but are read-only for company users; the API strips them from a company-admin write, so the restriction cannot be bypassed. The Super Admin edits **all** seller and Fatoora fields (API URL, client ID, client secret, environment) on the company create/edit screens; the secret is write-only and blank means "keep the stored value".
- **C2** — seasons are read-only in Company Settings and only the Super Admin writes them (per-company card on the company screen); rate cards still read the company's seasons.
- **C3** — travel times can be stored per vehicle type (generic row = fallback, exact type wins, bus checks pass the bus type); when no row exists the drive time is estimated from the city distance (Haversine × 1.25 road factor, per-type speed) and marked "estimated" on the trip form. The trip form now sends the selected vehicle type on lookup, and the driver-conflict check uses the assigned bus's type.
- **C4** — each invoice can choose "prices include VAT" or "VAT added"; a new invoice stores `NULL` when no choice is made so it keeps following the company setting, while an explicit choice is stored. Changing the choice on a draft reinterprets its lines and header totals in one locked transaction; issued invoices stay locked. The trip finance invoice table shows the basis for each invoice.
- **C5** — completing a matching leg creates one allowance per assigned driver from the company's rules; payroll now pays those configured allowances (not a flat SAR 25/trip) and tracks them pending → included → paid, returning them to pending if the draft batch is deleted. Trip counts join `trips.driver_id` (a user) to `drivers.user_id`, allowance rows are locked per period so two payroll screens cannot pay the same row, and an approved/paid driver payroll can no longer be regenerated as a draft.

### Deployment order

The schema migrations and data corrections **have already been run on the
configured database on 15 December 2026** (`docs/status/MIGRATION-RUN-2026-12-15.md`).
Keep this order for any fresh environment: schema **before** the new code,
data corrections **after** it.

Run the schema migrations **before** starting the new code; the new queries
reference the added columns. Run the data corrections **after** the new code is
live, because they use the new services.

```bash
cd /var/www/seum/backend

# 1. Schema migrations (before code deployment)
npx tsx src/migrate-phase14.ts   # invoices.price_includes_vat
npx tsx src/migrate-phase15.ts   # location_travel_times.vehicle_type
npx tsx src/migrate-phase17.ts   # driver_allowances.payroll_batch_id

# 2. Deploy the main build and restart the backend

# 3. One-off data corrections (after code deployment)
npx tsx src/migrate-fix-draft-invoices.ts
npx tsx src/migrate-fix-leg-vehicles.ts
```

All five are idempotent and print what they changed.

---

## B1. Changing number of legs refused (409) — HIGH

**Observed:** Adding a leg, removing a leg, and Regenerate Legs (3 → 5 legs) all fail with "A record with these values already exists" (HTTP 409). Saving with the same number of legs works.

**Root cause:** When legs are added or regenerated, new leg codes conflict with existing ones. The unique constraint on `(trip_id, leg_code)` is violated because new legs get codes that already exist.

**Fix:**
1. When generating new legs, find the highest existing leg code number for the trip and increment from there (never reuse codes).
2. When removing legs, ensure deleted legs' codes are not reused by new legs.
3. Match legs by stable key (flight, or hotel + date + type), never by position.
4. Keep assigned, started and cancelled legs.

**Files:** `tripLegService.ts` (leg generation/update), `tripLegWorkflowService.ts`

**Verification:** Add a test that changes 3 → 5 legs and confirms no 409 error, leg IDs preserved, new codes are unique.

---

## B5. Editing a driver returns server error (500) — HIGH

**Observed:** `PATCH /drivers/{id}` returns 500 "Internal server error". Licence expiry cannot be renewed. Nothing is saved.

**Root cause:** Unknown — likely a database error or validation issue in the driver update. The first try returned 401, then 500.

**Fix:**
1. Check the driver update controller/service for the error.
2. Ensure the error handler returns the real cause if a field is invalid.
3. Show expired and soon-to-expire licences in the Expiry Alerts column.

**Files:** `driverService.ts`, `drivers.ts` (controller), `errorHandler.ts`

**Verification:** Test PATCH /drivers/{id} with a valid licence expiry update and confirm it saves.

---

## B2. Price change does not update draft invoice — HIGH

**Observed:** TR-2026-0034 price changed 4,500 → 4,600 through Edit Trip. Trip saved at 4,600, but draft invoice INV-2026-0020 stayed at 4,500 + 675 = 5,175.

**Root cause:** `refreshDraftInvoiceForTrip` is called from `setTripPrice` but NOT from `updateTrip` (which handles the Edit Trip save). The Edit Trip form saves via `updateTrip`, which doesn't refresh the invoice.

**Fix:**
1. Call `refreshDraftInvoiceForTrip` from `updateTrip` when `selling_price` changes.
2. If the invoice is issued, warn and offer a credit note.
3. Correct the existing drafts that don't match their trip.

**Files:** `tripService.ts` (updateTrip)

**Verification:** Test price change via `updateTrip` and confirm the draft invoice is refreshed.

---

## B3. Trip page profit 0.00 while profitability list shows 4,500 — HIGH

**Observed:** TR-2026-0034 trip page Finance: Trip Profit SAR 0.00, posted revenue 0.00. But the Trip Profitability list shows 4,500 for the same trip.

**Root cause:** The trip page's financials endpoint uses posted revenue (which is 0 for a draft invoice), while the profitability list uses selling price. Different calculations.

**Fix:**
1. Make the trip page's financials use the same calculation as the profitability list: expected profit from the selling price when nothing is posted.
2. Use one shared calculation function.

**Files:** `tripProfitabilityService.ts`, trip detail page financials endpoint

**Verification:** Confirm the trip page shows the same profit as the profitability list.

---

## B4. Required vehicles: trip says 2, leg says 1 — HIGH

**Observed:** TR-2026-0035 (50 pax, Bus): trip shows 2 vehicles, each leg's warning says "0 of 2 required", but Dispatch shows "0 of 1". Trip API returns `requiredVehicleCount: null` and `pax: 0` on its legs.

**Root cause:** `syncVehicleRequirementsForTrip` is not correctly propagating to legs. Legs have `required_vehicle_count: null` and `pax_planned: 0`.

**Fix:**
1. Ensure legs have correct `required_vehicle_count` and `pax_planned` values.
2. The API must return these values on legs.
3. Recalculate when pax, vehicle type or seats change.

**Files:** `tripService.ts` (syncVehicleRequirementsForTrip), `tripLegService.ts`

**Verification:** Test that legs have the same required count as the trip (50 ÷ 45 = 2).

---

## B6. Rate cards not used when trip created; season not found from date — HIGH

**Observed:** `/operations/rate-cards/find` returns the base price even when a Ramadan date is sent. It returns the Ramadan price only when `seasonId` is passed by hand. The New Trip form does not call rate cards at all.

**Root cause:** The rate card lookup doesn't find the season from the date. The New Trip form doesn't call rate cards.

**Fix:**
1. Update rate card lookup: find the season from the leg/trip date (highest priority wins), then agent override, then base price.
2. New Trip and Edit Trip forms call the rate card lookup and suggest the trip price (sum of each leg's price per vehicle × number of vehicles, editable with a reason).

**Files:** `rateCardService.ts`, `tripLegService.ts` (price suggestion), `TripForm.tsx`

**Verification:** Test that a Ramadan date returns the Ramadan price without passing `seasonId`.

---

## B7. Trips page lists legs, not trips — MEDIUM

**Observed:** The Trips page shows upcoming legs, so a trip appears once per leg and past trips are not listed.

**Root cause:** The trips page might still be calling `/operations/dispatch` instead of `/operations/trips`, or the deployment didn't include the fix.

**Fix:**
1. Verify the trips page calls `/operations/trips` (not `/operations/dispatch`).
2. Confirm the API returns trip-level data (one row per trip).
3. Add search, filters (date range, agent, status), and pagination.

**Files:** `apps/web/app/dashboard/trips/page.tsx`

**Verification:** Confirm the Trips page shows one row per trip with search and filters.

---

## B8. Breakdown form: trip typed as UUID, no affected legs — MEDIUM

**Observed:** Report Breakdown asks for "Trip UUID if on a trip" as free text. No leg list, no replacement, no maintenance order.

**Root cause:** The breakdown page might not have been deployed with the trip selector, or the selector isn't working.

**Fix:**
1. Verify the breakdown page has the trip selector dropdown (not a text input).
2. Confirm affected legs, out of dispatch, and suggest replacement work.
3. Add a maintenance order link.

**Files:** `apps/web/app/dashboard/maintenance/breakdowns/page.tsx`

**Verification:** Confirm the breakdown form has a trip dropdown and the workflow features work.

---

## B9. Settings: duplicate buffer sections; Arabic-Indic digits — LOW

**Observed:** Company Settings has both "Airport check-in" and "Departure buffers", each with international and domestic minutes. Numbers show in Arabic-Indic digits in the English interface.

**Root cause:** Two sections for the same setting. The locale might not be applied correctly.

**Fix:**
1. Keep one section (the one the trip form uses — `departureBufferMin`).
2. Ensure `localeOf("en") = "en-US"` is used everywhere in the English interface.

**Files:** `apps/web/app/dashboard/company/settings/page.tsx`, `apps/web/lib/i18n/format.ts`

**Verification:** Confirm only one buffer section exists and digits are Western.

---

## C1. Seller/ZATCA details in a Super Admin screen — HIGH

**Observed:** Legal name, VAT number, address, logo and Fatoora settings are in Company Settings, editable by the company admin.

**Required:** Move them to a Super Admin screen per company. The company admin can view them, not edit them. The invoice PDF, QR and XML read them from there.

**Status:** **FIXED** (14 December 2026).

**Fix:**
1. Seller details **and Fatoora/ZATCA fields** (API URL, client ID, client secret, environment) are on the Super Admin create/edit company pages.
2. In Company Settings the seller/Fatoora inputs are visible but disabled for company users, with an EN/AR note that they are edited by the SEUM Super Admin.
3. Defense in depth: the settings API strips seller/Fatoora fields from any write by a non-super-admin, so a crafted request cannot change them either.
4. The Fatoora secret is write-only: API responses return `hasClientSecret` instead of the value, and a blank field keeps the stored secret.
5. The invoice PDF, QR and XML still read from `company_settings`.

**Files:** `apps/web/app/dashboard/company/settings/page.tsx`, `apps/web/app/dashboard/companies/new/page.tsx`, `apps/web/app/dashboard/companies/[id]/edit/page.tsx`, `backend/src/controllers/settingsController.ts`, `backend/src/controllers/tenantController.ts`

**Verification:** `tenant-seller-details.test.ts` (create/edit seller and Fatoora fields, redacted secret, blank secret keeps value), `company-settings-auth.test.ts` 5/5, `EditCompanyPage.test.tsx` / `NewCompanyPage.test.tsx` (fields render, secret never pre-filled, replacement secret sent).

---

## C2. Seasons managed by Super Admin — MEDIUM

**Observed:** Seasons are in Company Settings with 4 sample entries for 2027.

**Required:** Season names and dates are created and edited by the Super Admin; companies use them in their rate cards. Remove the sample dates once the real ones are entered.

**Status:** **FIXED** (14 December 2026).

**Fix:**
1. Season writes (`POST`/`PATCH`/`DELETE /operations/seasons`) are restricted to the Super Admin role; company users keep read access for their rate cards.
2. A company's seasons are managed from **Super Admin → Companies → [company]**, which now shows the season card for that company via `/tenants/:id/seasons`.
3. **Company Settings → Seasons** is view-only for company users, with a note that the Super Admin manages names and dates.
4. The four sample 2027 rows can be deleted on the company screen and replaced with the real seasons; rate cards linked to a deleted season fall back to the base price.

**Files:** `backend/src/routes/operations.ts`, `backend/src/routes/tenants.ts`, `backend/src/controllers/seasonController.ts`, `apps/web/app/dashboard/company/settings/SeasonsCard.tsx`, `apps/web/app/dashboard/companies/[id]/page.tsx`

**Verification:** `season-tenant-admin.test.ts` 4/4 + `SeasonsCard.test.tsx` (view-only and Super Admin manage flows); confirm a company admin gets 403 on a season write and rate cards still resolve a season by date.

---

## C3. Drive times by vehicle type, with estimated defaults — HIGH

**Observed:** Drive times are a single table of minutes between fixed locations, empty today, so departure pickup adds no drive time.

**Required:** Drive times per vehicle type (bus is slower than GMC/sedan), entered by the company admin. When no entry exists, use an estimated default from the city-to-city distance so pickup still includes drive time.

**Status:** **FIXED** (14 December 2026).

**Fix:**
1. `location_travel_times.vehicle_type` added; a generic (NULL) row applies to every type and an exact vehicle-type row wins. Bus conflict checks now pass the bus's type.
2. The Company Settings travel-time card has a vehicle-type selector and column (EN/AR).
3. When no row exists, the drive time is estimated from the city coordinates on the location rows (airports carry them), with a per-vehicle speed: bus ~80 km/h, GMC/SUV ~95, sedan ~100, plus a 1.25 road factor. The result is rounded to 5 minutes and never below 10.
4. The New/Edit Trip form sends the selected vehicle type to the lookup, shows **Hotel → airport drive time** for the departure flight, and marks it *estimated from distance (no saved route yet)* when the default is used, so pickup = take-off − check-in buffer − drive time works before anyone configures the route.
5. Conflict checks use the same estimate **and the assigned bus's vehicle type**, so a bus is checked with bus travel time, not the generic/sedan row.

**Files:** `backend/src/migrate-phase15.ts`, `backend/src/services/locationTravelTimeService.ts`, `backend/src/services/tripLegService.ts`, `apps/web/app/dashboard/company/settings/TravelTimesCard.tsx`, `apps/web/app/dashboard/trips/_components/TripForm.tsx`

**Verification:** `travel-times.test.ts` (vehicle-type precedence, estimate flag, bus slower than sedan), `travel-time-conflict.test.ts` (estimate used when no row; driver-conflict lookup receives the bus type), `TravelTimesCard.test.tsx`. Example check: Madinah hotel + JED international flight at 18:00 → pickup ≈ 09:30 (18:00 − 4 h check-in − ~4.5 h estimated drive).

---

## C4. VAT inclusive or exclusive on each invoice — HIGH

**Observed:** There is one company-level switch, "Selling prices include VAT" (off).

**Required:** On New Invoice (and on the trip's invoice), a choice: price includes VAT or VAT added, defaulting to the company setting.

**Status:** **FIXED** (14 December 2026).

**Fix:**
1. `invoices.price_includes_vat` added and nullable: `NULL` follows the company setting, `true`/`false` is an explicit per-invoice choice.
2. Creating an invoice **without** a choice stores `NULL` (it keeps following later company-setting changes); only an explicit boolean is stored. Auto-created trip drafts therefore stay on the company default.
3. New Invoice has a **Prices include VAT** checkbox initialised from the company setting; the trip's auto-created draft uses the same rules.
4. Toggling a **draft** invoice locks the invoice row, reinterprets the stored line amounts, replaces its lines and updates header totals in **one transaction**; issued invoices stay locked, so history cannot change.
5. The invoice API, trip finance invoice table and PDF show the basis used (`Company default`, `Prices include VAT`, or `VAT added`).

**Files:** `backend/src/migrate-phase14.ts`, `backend/src/services/invoiceService.ts`, `backend/src/services/tripService.ts`, `backend/src/services/tripProfitabilityService.ts`, `backend/src/validators/invoices.ts`, `apps/web/app/dashboard/accounting/invoices/page.tsx`, `apps/web/app/dashboard/trips/[id]/page.tsx`

**Verification:** `invoices.test.ts` (NULL default preserved, explicit false stored, atomic line replacement, locked transaction, inclusive 4,600 → net 4,000 + VAT 600 and exclusive 4,600 + 690 = 5,290), `trip-pricing.test.ts` (trip drafts omit the override), `trip-profitability.test.ts` (invoice basis exposed without collapsing NULL). Combined 134/134 with the related suites.

---

## C5. Driver allowances set by company admin — LOW

**Observed:** The allowance rules screen exists in Company Settings.

**Required:** Keep it at company-admin level. Allowances are created when a matching leg is completed and appear on the trip and in driver payroll.

**Status:** **FIXED** (14 December 2026).

**Fix:**
1. Allowance rules stay in **Company Settings**, writable by the Company Admin (and Super Admin), read by operations.
2. Completing a leg creates one pending allowance per assigned driver from the best matching rule (city pair, overnight, leg type); the `(leg_id, driver_id)` key prevents duplicates.
3. Both payroll screens now pay the **configured** allowances for completed legs in the period instead of a flat SAR 25/trip. The flat rate remains only as a fallback when the company has **no allowance rows at all** in the period; already included/paid rows can never re-enable it.
4. Allowance status follows payroll: `pending` → `included` when a batch/record includes it → `paid` when paid; deleting a draft batch returns them to `pending` so they can be paid once.
5. Trip counts for overtime/fallback now join `trips.driver_id` (a `users.id`) to `drivers.user_id`, not `drivers.id`; the previous join silently counted zero trips.
6. Both payroll paths lock the tenant/period and the allowance rows (`pg_advisory_xact_lock` + `SELECT … FOR UPDATE`) before totalling and claiming, so two concurrent runs cannot pay the same allowance twice.
7. Regenerating driver payroll keeps allowances already linked to the same draft, and an approved or paid payroll is rejected instead of being reset to draft.
8. The trip Finance panel lists allowances and totals; profitability counts pending, included and paid allowances on the same basis.

**Files:** `backend/src/services/tripLegWorkflowService.ts`, `backend/src/services/payrollService.ts`, `backend/src/services/driverPayrollService.ts`, `backend/src/migrate-phase17.ts`, `backend/src/services/tripProfitabilityService.ts`

**Verification:** `trip-leg-workflow.test.ts` (allowance creation on completion, rules and duplicates), `payroll.test.ts` (configured allowance used instead of SAR 25/trip, included marking, fallback not revived, `drivers.user_id` join), `driver-payroll.test.ts` (draft regeneration reuses linked allowances, approved/paid rejected, fallback and join). Combined 134/134 with the related suites. UI paths: Company Settings → Allowance Rules; trip Finance panel; Accounting → Payroll batch detail and Drivers → Payroll.

---

## D1–D10. Missing functionality (new features)

These are new features that need to be built. They should be planned and estimated separately.

| # | Feature | Priority | Estimate |
|---|---|---|---|
| D1 | Driver mobile complete flow | HIGH | Not estimated |
| D2 | Close trip with checklist and lock | HIGH | Not estimated |
| D3 | Payments on invoices (screen) | HIGH | Not estimated |
| D4 | Driving hours and rest enforcement | HIGH | Not estimated |
| D5 | Flight delay handling | MEDIUM | Not estimated |
| D6 | Split a group across vehicles | MEDIUM | Not estimated |
| D7 | AI dispatch | HIGH | Not estimated |
| D8 | Partner (rented) vehicles | MEDIUM | Not estimated |
| D9 | Agent portal | MEDIUM | Not estimated |
| D10 | Operations reports | MEDIUM | Not estimated |

---

## Recommended fix order

1. **B5** (driver edit 500) — blocks everything
2. **B1** (leg count change 409) — blocks trip editing
3. **B2** (price change doesn't update invoice)
4. **B3** (trip page profit 0)
5. **B4** (required vehicles mismatch)
6. **B6** (rate cards not used)
7. **B7** (trips page lists legs)
8. **B8** (breakdown form)
9. **B9** (duplicate settings, digits)
10. **C1–C5** (required changes)
11. **D1–D10** (new features, planned separately)

---

**Prepared by:** SEUM Development Team
**Report date:** 14 December 2026
