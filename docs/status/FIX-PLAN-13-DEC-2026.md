# Fix Plan — 13 Dec Technical Report

**Date:** 14 December 2026
**Source:** SEUM-Trips-Technical-Report-13-Dec-2026.pdf
**Client priority:** Fix first **B1 and B5** (they block editing trips and drivers), then **B2, B3, B4 and B6**.

---

## Status at 14 December 2026

| # | Item | Status | Regression test |
|---|---|---|---|
| B1 | Changing the number of legs refused (409) | **FIXED** | `trips.test.ts` |
| B5 | Editing a driver returns 500 | **FIXED** | `drivers.test.ts` |
| B2 | Price change does not update draft invoice | **FIXED** + backfill script | `trip-pricing.test.ts`, `trips.test.ts` |
| B3 | Trip page profit 0.00 vs list 4,500 | **FIXED** (one revenue basis) | `trip-profitability.test.ts` |
| B4 | Required vehicles: trip 2, leg 1 | **FIXED** + backfill script | `trips.test.ts` |
| B6 | Rate cards not used; season not found from date | **FIXED** (lookup + form suggestion) | `season.service.test.ts`, `rateCard.service.test.ts`, `trip-pricing.test.ts` |
| B7 | Trips page lists legs, not trips | Open — verify once deployed | `TripsPage.test.tsx` |
| B8 | Breakdown form UUID / no affected legs | Open — verify once deployed | `BreakdownsPage.test.tsx` |
| B9 | Duplicate buffer sections; Arabic-Indic digits | **FIXED** | new settings page test + `format.test.ts` |
| C1–C5 | Change requests | Open | — |
| D1–D10 | New features | Not started | — |

**Fixes applied:** 14 December 2026. **Deployment to `test.seumerp.com`:** pending — waiting on the confirmed deployment date; nothing in this table is deployed yet.

### What changed, in one line each

- **B1** — legs are renumbered through a negative "parking" step before the final numbers are written (two-phase update), so `(trip_id, leg_no)` and `(trip_id, leg_code)` never collide mid-update. New leg codes continue from the highest existing suffix; matched legs keep their code; cancelled legs keep their status.
- **B5** — the driver update map sent camelCase keys into snake_case columns (silently invalid) and the super-admin branch had a broken `WHERE`. Both corrected; licence expiry updates now persist.
- **B2** — `refreshDraftInvoiceForTrip` skipped any draft whose notes did not start with "Auto-generated", so manual drafts stayed stale. It now refreshes every draft linked to the trip, rewrites only trip-linked lines, and recomputes invoice totals from all lines.
- **B3** — trip financials counted posted invoices only (0 for draft-only trips) while the profitability list fell back to selling price. Both now share one basis: posted wins, otherwise selling price is *expected* revenue; allowances restricted to pending/approved/paid on both screens.
- **B4** — the sync only touched legs with `source = 'auto'`, so manual legs kept `required_vehicle_count` and `pax_planned` at null/0. It now writes the trip's pax, vehicle type and required count to every open leg, and the API falls back to the trip's values when a leg column is still null.
- **B6** — the lookup now resolves the season from the leg date (priority, then shortest range, then newest), honours the agent override, and a new `POST /operations/trips/price-preview` prices unsaved legs for the New/Edit Trip form ("Suggest from rate cards", editable).
- **B9** — the duplicate "Airport check-in" card is gone (only "Departure buffers", the setting the leg generator reads, remains); every remaining bare `toLocaleString()`/`toLocaleDateString()` (20 sites) now uses the locale-aware formatters, so digits stay Western in both languages.

### One-off data corrections (run after deploy)

```bash
cd /var/www/seum/backend
npx tsx src/migrate-fix-draft-invoices.ts
npx tsx src/migrate-fix-leg-vehicles.ts
```

Both are idempotent and print what they changed.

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

**Fix:**
1. Seller details are already on the Super Admin create/edit company pages (done).
2. Make the Company Settings seller section read-only for company admin.
3. The invoice PDF, QR and XML already read from `company_settings` (done).

**Files:** `apps/web/app/dashboard/company/settings/page.tsx`

**Verification:** Confirm company admin can view but not edit seller details.

---

## C2. Seasons managed by Super Admin — MEDIUM

**Observed:** Seasons are in Company Settings with 4 sample entries for 2027.

**Required:** Season names and dates are created and edited by the Super Admin; companies use them in their rate cards. Remove the sample dates once the real ones are entered.

**Fix:**
1. Move season management to a Super Admin screen (or make seasons global/shared across companies).
2. Companies use the shared seasons in their rate cards.

**Files:** `seasonService.ts`, `seasonController.ts`, `SeasonsCard.tsx`

**Verification:** Confirm seasons are managed by Super Admin and companies can use them in rate cards.

---

## C3. Drive times by vehicle type, with estimated defaults — HIGH

**Observed:** Drive times are a single table of minutes between fixed locations, empty today, so departure pickup adds no drive time.

**Required:** Drive times per vehicle type (bus is slower than GMC/sedan), entered by the company admin. When no entry exists, use an estimated default from the city-to-city distance so pickup still includes drive time.

**Fix:**
1. Add vehicle type to the drive-time table.
2. Add estimated defaults from city-to-city distance.
3. Show that the time is estimated when a default is used.

**Files:** `locationTravelTimeService.ts`, `travelTimeController.ts`, `tripLegService.ts`

**Verification:** A Madinah hotel with a JED international flight at 18:00 gives a pickup of about 09:30 (18:00 - 4h check-in - ~4.5h drive), even before anyone enters that route.

---

## C4. VAT inclusive or exclusive on each invoice — HIGH

**Observed:** There is one company-level switch, "Selling prices include VAT" (off).

**Required:** On New Invoice (and on the trip's invoice), a choice: price includes VAT or VAT added, defaulting to the company setting.

**Fix:**
1. Add per-invoice VAT-inclusive/exclusive toggle, defaulting to the company setting.
2. Show the same on the trip sheet, the invoice and the PDF.

**Files:** `invoiceService.ts`, `invoices.ts` (validator), invoice create/edit pages

**Verification:** Inclusive: 4,600 → net 4,000 + VAT 600 = 4,600. Exclusive: 4,600 + 690 = 5,290.

---

## C5. Driver allowances set by company admin — LOW

**Observed:** The allowance rules screen exists in Company Settings.

**Required:** Keep it at company-admin level. Allowances are created when a matching leg is completed and appear on the trip and in driver payroll.

**Fix:**
1. Ensure allowances are auto-created when a matching leg is completed.
2. Show allowances on the trip and in driver payroll.

**Files:** `allowanceRuleService.ts`, `tripLegWorkflowService.ts`, `driverPayrollService.ts`

**Verification:** Complete a leg and confirm the allowance is created and appears in payroll.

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
