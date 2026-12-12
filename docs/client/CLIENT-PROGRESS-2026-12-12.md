# SEUM ERP — Progress Report & Test Guide

**Date:** 12 December 2026
**Prepared for:** SEUM Client Review
**Scope:** What has been completed, verified by automated tests, and how to verify each change on `test.seumerp.com` after deployment.

---

## 1. Headline

The following items from the 5 December Answers and 10 December Reply are now complete at code level, verified by **791 backend tests** and **224 web tests** (all passing), with a clean production build.

**Nothing has been deployed to `test.seumerp.com` yet.** All changes below are ready for deployment and will be available for your re-test once you confirm the deployment date.

---

## 2. What was completed

### 2.1 Company details (seller / invoice information)

**What changed:**
- **Create Company page** (`/dashboard/companies/new`): added Seller / invoice details section — Legal name, VAT number, Registered address, Invoice logo URL.
- **Edit Company page** (`/dashboard/companies/[id]/edit`): same section added; values persist to `company_settings` and are returned with the tenant detail.
- Super admin can now enter company details on creation and edit them later.

**Why:** You asked for a super-admin screen to add and edit each company's seller details (10 Dec Reply, item 1).

**Test evidence:**
- Backend `tenant-seller-details.test.ts`: **6/6 passed** (create with seller details, skip empty fields, update seller-only, seller returned with tenant).
- Web `EditCompanyPage.test.tsx`: **5/5 passed** (seller section renders, fields populated, PATCH includes seller fields, missing data handled, edit works).
- Web `NewCompanyPage.test.tsx`: **4/4 passed** (seller section renders, POST includes seller fields, empty fields sent as empty strings, name/email validation).

**How to verify on test.seumerp.com:**
1. Log in as **Super Admin** (`super@seum.com`).
2. Go to **Companies → Create Company**.
3. Fill in Name, Contact Email, and the **Seller / invoice details** section (Legal name, VAT number, Registered address, Invoice logo URL).
4. Click **Create Company**. Confirm the company is created and the seller details are saved.
5. Open the same company via **Companies → [company] → Edit**. Confirm the seller fields are populated with the values you entered.
6. Change the VAT number and save. Confirm the new value is persisted.

---

### 2.2 Rate cards and seasons (admin screens)

**What changed:**
- **SeasonsCard** and **RateCardsCard** on `/dashboard/company/settings` — full CRUD for pricing seasons and rate cards.
- Seasons: bilingual names (`name_en`/`name_ar`), start/end dates, priority, active status. Duplicate guard on `name_en + start_date + end_date`.
- Rate cards: leg type, from/to city, vehicle type, season, agent, price per vehicle. Fixed-path ordering corrected (`/rate-cards/find` before `/rate-cards/:id`).

**Why:** You asked for screens to enter rate-card prices and season dates (10 Dec Reply, item 3).

**Test evidence:**
- 4 card test suites: **19/19 passed**.
- Backend `driving-rest-policy` + `company-settings` + `allowance-rules` suites: **30/30 passed**.

**How to verify on test.seumerp.com:**
1. Log in as **Company Admin** (`admin@demotransport.com`).
2. Go to **Company Settings**.
3. Scroll to **Seasons**: add a season (e.g., "Ramadan 2026", EN + AR names, start/end dates, priority, active).
4. Scroll to **Rate Cards**: add a rate card (leg type, from city, to city, vehicle type, season, agent, price per vehicle, SAR).
5. Confirm both appear in the tables below the forms. Edit and delete to confirm CRUD works.

---

### 2.3 Driver allowances and overnight rules

**What changed:**
- **AllowanceRulesCard** on `/dashboard/company/settings` — full CRUD for per-leg allowances and overnight rules.
- `overnight = null` (both scopes), `true` (overnight only), `false` (no overnight). Specific rule wins over "both".
- Amount per leg, from/to city, active status.

**Why:** You asked for an allowance setup screen under Trip Settings (10 Dec Reply, item 5).

**Test evidence:**
- `AllowanceRulesCard.test.tsx`: **5/5 passed**.

**How to verify on test.seumerp.com:**
1. Go to **Company Settings**.
2. Scroll to **Allowance Rules**: add a rule (leg type, from city, to city, amount SAR, overnight scope, active).
3. Confirm the rule appears in the table. Edit and delete to confirm CRUD works.

---

### 2.4 Breakdown-to-maintenance workflow

**What changed:**
- **Trip selector dropdown** on the breakdown report form (replaces typed UUID).
- **Show affected legs**: expandable row shows the trip's legs with status.
- **Take bus out of dispatch**: sets bus status to `in_maintenance` via `PATCH /fleet/buses/:id`.
- **Suggest replacement**: calls `/operations/trips/suggest-vehicles` and displays available buses.
- All actions have EN/AR labels.

**Why:** You asked for a breakdown workflow that picks a trip/leg from a list, shows affected legs, takes the bus out of dispatch, and suggests a replacement (10 Dec Reply, section 4).

**Test evidence:**
- Web `BreakdownsPage.test.tsx`: **9/9 passed** (page title, breakdown rows, workflow buttons, "Show Legs" only when trip exists, affected legs expandable, trip selector on report tab, out of dispatch API call, suggest replacement API call, empty state).

**How to verify on test.seumerp.com:**
1. Log in as **Company Admin**.
2. Go to **Maintenance → Breakdowns**.
3. Click **Report Breakdown**: select a bus and a trip from the dropdowns (no typed UUID). Fill in type, severity, location, and submit.
4. In the breakdowns list, click **Show Legs** on the new breakdown to see the affected legs.
5. Click **Out of Dispatch** to set the bus status to `in_maintenance`. Confirm the bus status changes.
6. Click **Suggest Replacement** to see available buses.
7. Use **Dispatch** → **Start** → **Resolve** to complete the workflow.

---

### 2.5 Nationality validation

**What changed:**
- Server-side validation: `tripGroupSchema` and `manifestSchema` reject invalid nationality values (e.g., "EGAPT").
- Only valid ISO 3166 country names accepted. Null and empty values allowed (optional field).
- Trip Form also validates against the country list on the client side.

**Why:** You reported invalid nationality values like "EGAPT" (10 Dec Reply, item 9).

**Test evidence:**
- Backend `nationality-validation.test.ts`: **9/9 passed** (valid ISO names accepted, "EGAPT" rejected, arbitrary free-text rejected, null/empty allowed).

**How to verify on test.seumerp.com:**
1. Go to **Trips → New Trip**.
2. Select a nationality from the dropdown (only valid ISO country names are listed).
3. Try to submit with an invalid value (e.g., "EGAPT") — the server will reject it with a validation error.

---

### 2.6 VAT per line on invoices

**What changed:**
- `createInvoice()` and `updateInvoice()` derive VAT per line from `vat_rate` and `priceIncludesVat`.
- `vat_rate = 0` requires a `vat_reason` (zero-rated or exempt supply).
- Legacy invoice-level `tax_amount` is ignored for new writes.
- `refreshDraftInvoiceForTrip()` uses per-company `vatRate`/`priceIncludesVat` instead of hardcoded 15%.

**Why:** You asked for VAT as a rate per line, not a typed amount, with VAT-inclusive/exclusive per company (10 Dec Reply, step 4).

**Test evidence:**
- `invoices.test.ts`: **31 passed** (per-line VAT, `priceIncludesVat` back-out, `vat_reason` required when 0%).
- `trip-pricing.test.ts`: **6/6 passed** (draft invoice refresh with per-company VAT settings).

**How to verify on test.seumerp.com:**
1. Go to **Company Settings**: set VAT rate and choose VAT-inclusive or VAT-exclusive.
2. Go to **Accounting → Invoices → New Invoice**.
3. Add a line with a VAT rate (e.g., 15%) and another with 0% + a reason (e.g., "Exempt supply").
4. Confirm the invoice calculates VAT per line correctly.
5. Change the company to VAT-inclusive and verify the VAT is backed out of the price instead of added on top.

---

### 2.7 Trips page lists trips (not legs)

**What changed:**
- `/dashboard/trips` now calls `/operations/trips` and renders **one row per trip** with search, status/type filters, leg progress, and vehicle count.
- A five-leg trip appears once, not five times.

**Why:** You reported the Trips page showed only 2 legs (10 Dec Reply, item 1).

**Test evidence:**
- Web `TripsPage.test.tsx`: **12/12 passed** (trip-level list, one row per trip, status indicators, empty state, loading state).
- Backend `trips.test.ts`: trip-level list returns leg progress (`completionPercent`, `assignmentPercent`) and `vehicleCount`.

**How to verify on test.seumerp.com:**
1. Go to **Trips**.
2. Confirm trips are listed one row per trip (not per leg), with search and status/type filters.
3. Confirm leg progress and vehicle count are shown.

---

### 2.8 Dispatch date-range race condition

**What changed:**
- Dispatch page uses request-sequence guards (`legRequestSeq`, `busRequestSeq`) to discard stale date-range responses.

**Why:** You reported that changing both dates could show the result of an older request (10 Dec Reply, item 8).

**Test evidence:**
- `dispatch/__tests__/page.test.tsx`: race regression test added.

**How to verify on test.seumerp.com:**
1. Go to **Trips → Dispatch**.
2. Change the date range rapidly (e.g., Today → Today +2 → custom range).
3. Confirm the list always shows the result of the latest request, not an older one.

---

### 2.9 Vehicle count consistency

**What changed:**
- `tripService.ts`: create honors explicit `vehicleCount`; update calls `syncVehicleRequirementsForTrip()` to update trip and auto-leg required counts.
- Trip, leg, Dispatch, Assign dialog, and server all show the same required count.

**Why:** You reported a mismatch (trip said 2, leg said 1) on TR-2026-0035 (10 Dec Reply, step 3).

**Test evidence:**
- `vehicle-requirements.test.ts`: **10/10 passed**.
- `trips.test.ts`: trip-level list with leg progress and vehicle count.

**How to verify on test.seumerp.com:**
1. Open a trip with 45–50 pax (e.g., TR-2026-0035).
2. Confirm the required vehicle count is the same on the trip page, each leg, Dispatch, and the Assign dialog.

---

### 2.10 Upload security

**What changed:**
- Every `/uploads` route requires `authenticate` + tenant ownership check.
- `index.ts` does not mount `express.static` on `/uploads`.

**Why:** You reported that uploaded files opened without login (10 Dec Reply, item 17).

**Test evidence:**
- `error-handler.test.ts` + `uploads-security.test.ts`: **14/14 passed**.

**How to verify on test.seumerp.com:**
1. Upload a receipt on an expense.
2. Copy the file URL (e.g., `https://api.seumerp.com/uploads/...`).
3. Open it in a private/incognito window (no login). Confirm you get **401**, not the file.
4. Log in as a different company. Confirm you get **403**.

---

### 2.11 Error handling (invalid IDs → 404)

**What changed:**
- `errorHandler.ts`: `22P02` (invalid UUID) → **404**; safe mappings for `23505`/`23503`/`23502`/`23514`/`22001`; generic 500 message with no DB leakage.

**Why:** You reported invalid IDs returning 500 with a database message (10 Dec Reply, item 18).

**Test evidence:**
- `error-handler.test.ts`: **7/7 passed**.

**How to verify on test.seumerp.com:**
1. Call any API endpoint with an invalid UUID (e.g., `/operations/trips/not-a-uuid`).
2. Confirm you get **404**, not 500 with a database error message.

---

### 2.12 Western digits everywhere

**What changed:**
- `localeOf("ar") = "ar-SA-u-nu-latn"`, `localeOf("en") = "en-US"`. Arabic month/day names with Western digits (0-9).
- No Arabic-Indic digits (٠١٢٣٤٥٦٧٨٩) in dates, numbers, or currency.

**Why:** You asked for Western digits in the English interface (10 Dec Reply, Company Settings note).

**Test evidence:**
- `format.test.ts`: created and passing.

**How to verify on test.seumerp.com:**
1. Switch to the English interface.
2. Confirm all numbers, dates, and currency show Western digits (0-9), not Arabic-Indic digits.

---

### 2.13 Test company with valid driver licences

**What changed:**
- Seed data updated: DRV-001 licence expiry → 2027-06-15, medical → 2027-01-31; DRV-002 licence expiry → 2027-09-20, medical → 2027-03-15.
- New migration `migrate-phase13.ts` updates existing DB records to valid future dates.

**Why:** You reported that both demo drivers have expired licences, preventing full bus + driver assignment tests (10 Dec Reply, item 8).

**Test evidence:**
- Backend full Jest suite: **791/791 passed**.

**How to verify on test.seumerp.com:**
1. Go to **Drivers**.
2. Confirm DRV-001 and DRV-002 have valid (future) licence expiry dates.
3. Go to **Trips → Dispatch** and try assigning a bus + driver to a leg. Confirm the driver is not disabled for an expired licence.

---

## 3. Full verification totals

| Gate | Result |
|---|---|
| Backend TypeScript | **PASS** |
| Web TypeScript | **PASS** |
| Web production build | **PASS** (101 pages) |
| Backend full Jest suite | **791/791 passed** (76 suites) |
| Web full Vitest suite | **224/224 passed** (33 files) |
| i18n check | 159 files / 4,269 calls; all EN + AR keys present |

**New tests added in this pass:** 24 (9 backend nationality + 1 backend trips + 6 backend tenant seller + 9 web breakdown + 5 web edit company + 4 web new company).

---

## 4. What is NOT done yet

| Item | Status | Next step |
|---|---|---|
| **Live deployment to `test.seumerp.com`** | Not deployed | You confirm the deployment date; we deploy; you re-test. |
| **Live Fatoora clearance / production CSID** | Code/mocked only | Requires client OTP + credentials from Fatoora portal. |
| **AI Dispatch** | Not implemented | Phase/date estimate still needed from our side. |
| **Complete test company with valid driver licences and vehicles** | Seed updated; migration ready | Run `migrate-phase13.ts` on the test database. |

---

## 5. Next steps

1. **You:** confirm the deployment date for `test.seumerp.com`.
2. **Us:** deploy the current build and run `migrate-phase13.ts` on the test database.
3. **You:** re-test in your order plus the additions in section 4 of the 10 Dec Reply, using the step-by-step guide above.
4. **Both:** schedule the Fatoora OTP exchange when you are ready for production onboarding.

---

**Prepared by:** SEUM Development Team
**Report date:** 12 December 2026
