# SEUM ERP — 13 December Technical Report: Fixes & Test Guide

**Date:** 15 December 2026
**Prepared for:** SEUM Client Review
**Source:** *SEUM ERP · Trips & Assignment · technical report · 13 Dec 2026*
**Scope:** The six defects you asked us to fix first — **B1 and B5**, then **B2, B3, B4 and B6** — plus the five change requests **C1–C5**, with what was wrong, what changed, the automated test evidence, and how to verify each on `test.seumerp.com` after deployment. This revision also incorporates the independent review findings and adds the Fatoora fields to the Super Admin company screens.

---

## 1. Headline

All six priority defects from the 13 December report — and all five change requests C1–C5 — are **fixed at code level** (15 December 2026) and covered by automated regression tests. Full verification gates:

| Gate | Result |
|---|---|
| Backend TypeScript | **PASS** |
| Web TypeScript | **PASS** |
| Web production build | **PASS** |
| Backend full Jest suite | **843/843 passed** (78 suites) |
| Web full Vitest suite | **233/233 passed** (35 files) |
| Combined automated tests | **1,076 passed / 0 failed** |
| New regression tests | Added in every fix section below: B1–B6 and B9, C1–C5, plus the review follow-ups (C1 Fatoora fields and write-only secret, C3 vehicle-type conflict check, C4 NULL basis and atomic draft repricing, C5 payroll locking and regeneration guards) |

**Deployment status:** the **code** is **not yet deployed** to `test.seumerp.com` — we are waiting for your confirmed deployment date. However, the three schema migrations and the two one-off data corrections **have already been run and verified against the database on 15 December 2026** (see `docs/status/MIGRATION-RUN-2026-12-15.md`). The "How to verify" steps below apply once the new build is live. All five scripts are idempotent and can be re-run on any other environment.

---

## 2. Fixes in priority order

### B1. Changing the number of legs was refused — FIXED

**What you saw:** adding a leg, removing a leg, or **Regenerate Legs** (3 → 5 legs) failed with *"A record with these values already exists"* (409). Saving with the same number of legs worked.

**Cause:** when legs were added or regenerated, the new leg codes were written before the old ones were removed, so they collided with the existing rows on the unique leg number/code.

**What changed:**
- Legs are renumbered in two steps: affected legs are first parked on temporary negative numbers, then written with their final numbers — no collision is possible mid-update.
- New leg codes continue from the highest existing suffix (`-S4`, `-S5`, …) and are never reused.
- Legs that match an existing flight/hotel keep their code; assigned, started and cancelled legs are preserved.

**Test evidence:** `trips.test.ts` — **35/35 passed**, including a 3 → 5 leg change with a simulated duplicate-key error, monotonic codes, and cancelled-leg preservation.

**How to verify on test.seumerp.com:**
1. Open **TR-2026-0035** (a multi-leg trip) → **Edit**.
2. Click **Generate / Regenerate Legs** or add a manual leg, so the leg count changes from 3 to 5.
3. Save. Confirm the trip saves with no "record already exists" error.
4. Confirm the original legs kept their leg codes and the new legs have new codes (`-S4`, `-S5`).
5. Remove a leg and save again; confirm it succeeds and no cancelled leg disappears.

---

### B5. Editing a driver returned a server error — FIXED

**What you saw:** `PATCH /drivers/{id}` returned **500 Internal server error**; licence expiry could not be renewed and nothing was saved.

**Cause:** the update map sent camelCase field names to snake_case database columns (silently invalid), and the super-admin update branch had a broken `WHERE` clause.

**What changed:** the update map and the super-admin branch are corrected; only provided fields are written, and licence/medical expiry updates persist.

**Test evidence:** `drivers.test.ts` — **11/11 passed**, with 4 new regressions covering the update map, super-admin scope, licence expiry renewal and partial updates.

**How to verify on test.seumerp.com:**
1. Go to **Drivers**.
2. Open **DRV-001** → **Edit**.
3. Change the **Licence expiry** to a new date and save.
4. Confirm the save succeeds (no 500) and the new expiry is shown in the list and in the **Expiry Alerts** column.
5. Repeat as **Super Admin** to confirm the same works there.

---

### B2. Price change did not update the draft invoice — FIXED

**What you saw:** TR-2026-0034 price changed 4,500 → 4,600 in Edit Trip. The trip saved at 4,600, but draft invoice **INV-2026-0020** stayed at 4,500 + 675 = 5,175.

**Cause:** the draft-invoice refresh skipped any draft whose notes did not start with *"Auto-generated"*, so manually created drafts (INV-2026-0020, 0021, 0017) were never refreshed.

**What changed:**
- Changing the selling price on a trip now refreshes **every draft invoice linked to that trip**, whether created automatically or manually.
- Only the trip-linked invoice lines are rewritten; other lines on the same invoice are kept.
- Invoice totals (subtotal, VAT, total) are recomputed from **all** lines after the update.
- If the only linked invoice is already issued, the price is still saved and a warning is logged that a **credit note** is required.
- A one-off correction script re-syncs existing draft invoices to their trip (run at deployment; idempotent).

**Test evidence:** `trip-pricing.test.ts` (4 new cases) + `trips.test.ts` (1 new case).

**How to verify on test.seumerp.com:**
1. Open **TR-2026-0034** (selling price 4,500) → **Edit**.
2. Change the selling price to **4,600** and save.
3. Open **Accounting → Invoices → INV-2026-0020** (draft). Confirm the total is now **4,600 + 690 = 5,290**, not 5,175.
4. Change the trip price back to **4,500** and save; confirm the draft returns to **4,500 + 675 = 5,175**.
5. Open an invoice with a manual (non-trip) line and confirm that line was not altered.
6. If an invoice linked to a trip is already issued and you change the price, confirm the trip saves and you are told a credit note is needed.

---

### B3. Trip page profit 0.00 while the profitability list showed 4,500 — FIXED

**What you saw:** TR-2026-0034 trip page Finance showed Trip Profit **SAR 0.00** with posted revenue 0.00, while the Trip Profitability list showed **4,500** for the same trip.

**Cause:** the trip page's financials counted **posted invoices only** (zero for a trip whose invoice is still a draft), while the profitability list fell back to the selling price. Two different calculations.

**What changed:**
- Both screens now use **one shared calculation**.
- If a posted invoice exists it is used as revenue; otherwise the selling price is shown as **expected revenue**. The trip page labels it "Expected revenue" so the basis is clear.
- Driver allowances are counted on the same basis on both screens (only pending, approved or paid allowances).

**Test evidence:** `trip-profitability.test.ts` — **15/15 passed**, including draft-only trips (expected basis), posted-invoice trips (posted basis) and the invoice VAT basis exposed without collapsing `NULL`.

**How to verify on test.seumerp.com:**
1. Open **TR-2026-0034** (draft invoice only).
2. On the trip page, open **Finance**: confirm revenue shows **4,500.00** marked as expected, and profit is non-zero — matching the **Trip Profitability** list row for TR-2026-0034.
3. Confirm the two screens show the same figure.
4. Post/issue the invoice, then re-open the trip: the basis should switch to posted revenue and match the invoice net amount.

---

### B4. Required vehicles: trip said 2, leg said 1 — FIXED

**What you saw:** **TR-2026-0035** (50 pax, Bus) showed **2** vehicles on the trip, each leg's warning said "0 of 2 required", but **Dispatch** showed "0 of 1". The trip API returned `requiredVehicleCount: null` and pax `0` on its legs.

**Cause:** the vehicle-requirement sync only updated legs flagged `source = 'auto'`; manual legs were skipped, so their `required_vehicle_count` and `pax_planned` stayed empty.

**What changed:**
- Saving pax, vehicle type or vehicle count writes those values and the required count to **every open leg**, manual or auto, so the trip, legs, Dispatch and Assign dialog all agree.
- The trip API now returns these values on each leg, falling back to the trip's own numbers if a leg column is still empty.
- A one-off correction script backfills existing legs (run at deployment; idempotent).

**Test evidence:** `trips.test.ts` — **35/35 passed**, including a case where 50 pax ÷ 45 seats = **2 required vehicles** on the trip and on its leg, and the API fills null leg fields from the trip.

**How to verify on test.seumerp.com:**
1. Open **TR-2026-0035** (50 pax, Bus).
2. Confirm the trip shows **2 required vehicles**.
3. Open each leg, then **Dispatch** and the **Assign** dialog for a leg: all should show **2** required.
4. Change pax to 45 and save: all locations should show **1**. Change back to 50: all show **2**.
5. In the API response for the trip, confirm each leg has `requiredVehicleCount: 2` and `passengerCount: 50` (not null / 0).

---

### B6. Rate cards not used when a trip was created; season not found from the date — FIXED

**What you saw:** `/operations/rate-cards/find` returned the **base** price even when a Ramadan date was sent; it returned the Ramadan price only when `seasonId` was passed by hand. The **New Trip** form never called rate cards at all.

**What changed:**
- **Season from date:** the server finds the season covering a date automatically (highest priority wins, then the shortest range, then the newest), with no `seasonId` needed.
- **Lookup priority:** agent-specific rate card → season-specific rate card → base rate card. The lookup accepts `date`, `legDate` or `tripDate`.
- **New / Edit Trip form:** a new **"Suggest from rate cards"** button sends the legs on screen to the server and fills **Selling Price** with the suggested total (each leg's price per vehicle × required vehicles, plus VAT). The suggestion is **editable** — you can overwrite it. If some routes have no rate card, the form says how many legs were priced.

**Test evidence:** `season.service.test.ts` (2 new cases), `rateCard.service.test.ts` (1 new case for date-resolved season), `trip-pricing.test.ts` (2 new preview cases). Combined **32/32 passed**.

**How to verify on test.seumerp.com:**
1. As **Super Admin**, open **Companies → [your company] → Seasons** and add a Ramadan season, e.g. **15 Feb – 15 Mar 2027**, priority **10**, active. (Seasons are Super Admin-managed from this pass onwards; the company sees them in read-only mode under Company Settings.)
2. In **Rate Cards**, add a card **Jeddah → Makkah, arrival, Bus, Ramadan season = 1,200 SAR**. Keep the existing non-season card at its base price.
3. API check: `GET /operations/rate-cards/find?legType=arrival&fromCity=Jeddah&toCity=Makkah&vehicleType=Bus&date=2027-02-20` — with **no `seasonId`** it should return the **1,200** Ramadan card.
4. In the UI: **Trips → New Trip**, add a leg Jeddah → Makkah on **20 Feb 2027**, vehicle type Bus, 2 vehicles. Click **Suggest from rate cards**.
5. Confirm **Selling Price** is filled with **2,400 + VAT = 2,760** and a note shows the suggestion; edit it to another value and confirm the edit is kept.
6. Change the leg date to a date outside Ramadan and suggest again — the base price should be used.

---

## 3. Change requests C1–C5 — all fixed

### C1. Seller / ZATCA details are Super Admin only — FIXED

**What you asked:** legal name, VAT number, address, logo and Fatoora settings must move to a Super Admin screen per company; the company admin can view them but not edit them.

**What changed:**
- **Company Settings** still shows the seller/Fatoora section, but the inputs are disabled for company users with a note that the SEUM Super Admin maintains them.
- The **Super Admin company create/edit screens** now include all seller fields **and all Fatoora/ZATCA fields**: API URL, client ID, client secret and environment (sandbox/production).
- The client secret is **write-only**: it is never sent back to the browser, and leaving the field blank keeps the stored secret; entering a value sets or replaces it.
- The API also strips these fields from any company-admin save, so the restriction cannot be bypassed with a crafted request.
- Invoice PDF, QR and XML continue to read the values from the company settings.

**Test evidence:** `tenant-seller-details.test.ts` (create/edit seller and Fatoora fields, redacted secret, blank secret keeps value), `company-settings-auth.test.ts` — **5/5 passed**, `EditCompanyPage.test.tsx` / `NewCompanyPage.test.tsx` (all fields render, secret never pre-filled, replacement secret sent).

**How to verify on test.seumerp.com:**
1. Log in as a **Company Admin** → **Company Settings** → seller/ZATCA section: values are visible but greyed out, with the "edited by SEUM Super Admin" note.
2. Log in as **Super Admin** → **Companies → [company] → Edit**: change the legal name or VAT number and save; the invoice PDF/QR now uses the new value.
3. On the same screen, set the Fatoora API URL, client ID and environment, enter a secret once and save; reopen the company: the secret field is blank (write-only) but the other values persist.
4. As Company Admin, try to save settings via the API with `sellerVatNumber` changed — the response succeeds but the stored value is unchanged.

---

### C2. Season names and dates are managed by the Super Admin — FIXED

**What you asked:** the Super Admin creates and edits seasons; companies only use them in rate cards; remove the sample dates once real ones are entered.

**What changed:**
- Season **create/edit/delete** is restricted to the **Super Admin** role. Company users keep read-only access, so existing rate cards continue to resolve their season by date.
- A company's seasons are managed from **Super Admin → Companies → [company] → Seasons**, where the Super Admin can add, rename, re-date or delete rows for that company.
- **Company Settings → Seasons** is now view-only for company users, with an EN/AR note explaining who manages it.
- The four sample 2027 rows can be deleted on the company screen and replaced with the real seasons. A rate card whose season is deleted falls back to its base price.

**Test evidence:** `season-tenant-admin.test.ts` — **4/4 passed** (list/create/update/delete target the company in the URL); web `SeasonsCard.test.tsx` covers the view-only company view and the Super Admin manage flow.

**How to verify on test.seumerp.com:**
1. As **Company Admin** → **Company Settings → Seasons**: rows are visible but there is no add/edit/delete control; the note says the Super Admin manages them.
2. As **Super Admin** → **Companies → [company] → Seasons**: add **Ramadan 2027 (15 Feb – 15 Mar 2027)** and delete the four sample 2027 rows.
3. Confirm **Rate Cards** can still select the new season and a Ramadan-dated rate lookup returns the Ramadan price (see B6 step 3).
4. As Company Admin, call `POST /operations/seasons` directly: it returns **403**.

---

### C3. Drive times by vehicle type, with estimated defaults — FIXED

**What you asked:** drive times per vehicle type (bus slower than GMC/sedan), entered by the company admin; when no entry exists, use an estimated default from the city distance so pickup still includes drive time.

**What changed:**
- The travel-time table now stores a **vehicle type**. A generic row applies to all vehicles; an exact type row wins. Bus conflict checks use the bus's own type.
- **Company Settings → Travel Times** has a vehicle-type selector and a Vehicle column (EN/AR).
- When no row exists, the server estimates the drive from the location coordinates (airports carry coordinates; city fallback and a built-in city table cover hotels), using a 1.25 road factor and per-type speeds: bus ~80 km/h, GMC/SUV ~95, sedan ~100. The estimate is rounded to 5 minutes.
- The **New/Edit Trip** form sends the selected vehicle type to the lookup and shows **Hotel → airport drive time** under the departure flight, and labels it *estimated from distance (no saved route yet)* when the default is used. Pickup is calculated as **take-off − check-in buffer − drive time**, so the estimate immediately affects the generated leg.
- Conflict checks use the same estimate **and the assigned bus's vehicle type**, so a bus is checked with bus travel time rather than the generic row.

**Test evidence:** `travel-times.test.ts` (vehicle-specific CRUD, precedence, estimate flag, bus slower than sedan), `travel-time-conflict.test.ts` (estimate used when no row; driver-conflict lookup receives the bus type). Combined backend **35/35 passed**; `TravelTimesCard.test.tsx` **5/5 passed**.

**How to verify on test.seumerp.com:**
1. **Company Settings → Travel Times**: add **Madinah (hotel) → JED** with **GMC = 300 min** and **Bus = 360 min**. Confirm both rows appear with their vehicle type.
2. Set the departure check-in buffer to **4 h** (international) if not already.
3. **Trips → New Trip**: Madinah hotel, departure flight from **JED at 18:00** (international). The form shows the drive time; with no saved Madinah → JED row, it shows the estimate (~4.5 h for GMC) marked *estimated*.
4. Confirm the generated departure leg pickup is about **09:30** (18:00 − 4 h − ~4.5 h).
5. Add the saved **GMC = 300 min** row and regenerate: the pickup moves to **10:00** and the *estimated* label disappears.
6. Assign a bus to a leg that ends close to another leg's pickup: the conflict message uses the bus row (360 min), not the GMC row.

---

### C4. VAT inclusive or exclusive on each invoice — FIXED

**What you asked:** on New Invoice (and the trip's invoice), choose "price includes VAT" or "VAT added", defaulting to the company setting.

**What changed:**
- Each invoice now has its own VAT basis: **follow company setting** (default), **includes VAT**, or **VAT added**.
- Creating an invoice without choosing a basis stores no override, so it **keeps following the company setting** if that setting later changes. An explicit choice is stored as-is.
- **New Invoice** has a "Prices include VAT" checkbox initialised from the company setting. The trip's auto-created draft follows the same rules.
- Changing the choice on a **draft** invoice reinterprets the stored line amounts and recomputes net, VAT and total **in one locked transaction**. **Issued invoices stay locked**, so posted history cannot change.
- The invoice screen, trip finance invoice table and PDF all show which basis was used.

**Test evidence:** `invoices.test.ts` (NULL default preserved and still follows the company setting, explicit false stored, atomic line/total update, issued invoices locked, inclusive 4,600 → net 4,000 + VAT 600 and exclusive 4,600 + 690 = 5,290), `trip-pricing.test.ts`, `trip-profitability.test.ts`. Combined related suites **56/56 passed**.

**How to verify on test.seumerp.com:**
1. **Accounting → Invoices → New Invoice**: the checkbox starts from the company setting. Enter a line of **4,600** with **Prices include VAT ON**: net **4,000**, VAT **600**, total **4,600**.
2. Turn the checkbox **OFF** on the same draft and confirm the line is reinterpreted: net **4,600**, VAT **690**, total **5,290**.
3. Save the draft, reopen it, and confirm the chosen basis and totals persist.
4. Issue the invoice, then try to switch the basis: it is disabled/locked.
5. Open a trip's auto-created draft invoice and confirm it uses the company default unless it was explicitly set; its row in the trip Finance table shows **Company default**, **Prices include VAT**, or **VAT added**.

---

### C5. Driver allowances stay at company-admin level and reach payroll — FIXED

**What you asked:** keep allowance rules under the company admin; create allowances when a matching leg is completed; show them on the trip and in driver payroll.

**What changed:**
- **Company Settings → Allowance Rules** remains company-admin level (company admin or Super Admin can edit; operations can read).
- Completing a leg creates one **pending** allowance per assigned driver from the best matching rule (city pair, overnight, leg type), with duplicate protection.
- Both payroll screens now pay the **configured** allowance for completed legs in the period instead of a flat **SAR 25 per trip**. The flat rate remains only as a fallback when the company has **no allowance rows at all** in the period; allowances already included or paid can never trigger it again.
- Trip counts used for overtime and the fallback now correctly match a trip's driver user to the driver profile; before this correction they silently counted zero trips.
- Both payroll screens lock the period and the allowance rows before calculating, so two concurrent runs cannot pay the same allowance twice.
- Allowance status follows payroll: **pending → included** when a batch includes it → **paid** when the batch is paid. Deleting a draft batch returns included allowances to **pending**, so they are never paid twice.
- Regenerating a driver payroll keeps allowances already linked to that same draft; an approved or paid payroll is refused instead of being reset to draft.
- The trip Finance panel lists allowances and totals; the profitability list counts pending, included and paid allowances on the same basis.

**Test evidence:** `trip-leg-workflow.test.ts` (creation, rule matching, duplicates), `payroll.test.ts` (configured SAR 60 over 3 trips rather than 3 × SAR 25, included marking, fallback not revived, correct driver join), `driver-payroll.test.ts` (draft regeneration, approved/paid refusal, locking). Combined related suites **80/80 passed**.

**How to verify on test.seumerp.com:**
1. **Company Settings → Allowance Rules**: add **arrival, Madinah → Jeddah, 40 SAR** and **intercity, 20 SAR**.
2. Assign a driver to a matching arrival leg and mark the leg **Completed**. Open the trip → **Finance**: the allowance appears, total **40**.
3. **Accounting → Payroll → New batch** for that month: the driver's **Trip allowance** is **40**, not SAR 25 × trips. Create the batch and confirm the allowance row moves to **included** on the trip.
4. Approve and pay the batch: the allowance shows **paid**.
5. Create a draft batch, delete it, and confirm the allowance returns to **pending** and can be included again.

---

## 4. Also fixed in this pass

### B9. Settings: duplicate buffer sections; Arabic-Indic digits — FIXED

**What you saw:** Company Settings had both **"Airport check-in"** and **"Departure buffers"**, each asking for international and domestic minutes. Numbers also appeared in Arabic-Indic digits (٠١٢٣…) in the English interface.

**What changed:**
- The duplicate **"Airport check-in"** card is removed. Only **"Departure buffers"** remains — that is the setting the trip-leg generator actually uses to work backwards from a flight time.
- Every remaining screen that used the browser's default number/date formatting (20 places across 11 screens, including fuel logs, fleet analytics, maintenance, plans and notifications) now uses the app's locale-aware formatters. English always shows Western digits; Arabic shows Arabic labels with Western digits (the Saudi business standard).

**Test evidence:** new settings-page test (one buffer section, no check-in card) + a formatting test. Web suite **233/233 passed (35 files)**; web type-check and production build pass.

**How to verify on test.seumerp.com:**
1. Open **Company Settings** and scroll to the buffer sections: confirm **one** section ("Departure buffers"), no "Airport check-in" duplicate.
2. Change the international departure buffer and save; create a trip with an international flight and confirm the pickup time reflects the new value.
3. Switch between English and Arabic: confirm all numbers, dates and money use Western digits (0-9) in both.

---

## 5. What is still open after this pass

| Item | Status |
|---|---|
| **B7** Trips page lists legs, not trips | **Partial in code** — the page now loads one row per trip with search, status/type filters and pagination. Date-range and agent filters are still to add. |
| **B8** Breakdown form UUID / affected legs | **Partial in code** — the form now has a trip dropdown, an affected-legs list, "take bus out of dispatch" and free-bus suggestions. A maintenance order link and per-leg reassignment are still to add. |
| **D1** Driver mobile flow | **Partial in code** — a driver can see today/tomorrow legs and advance the status with actual pax, delay reason and an expense. Receipt-photo upload and the full group-leader/office confirmation checks still need work. |
| **D2** Close trip with checklist and lock | **Implemented in code** — close is blocked until legs are completed/cancelled, expenses cleared and an invoice issued; closed trips are locked and reopening is finance-role only. Needs a run on the deployed build. |
| **D3** Payments on invoices | **Implemented in code** — record a payment (amount, method, reference) and see the balance; needs a screen-level run on the deployed build. |
| **D4** Driving hours and rest enforcement | **Implemented in code** — assignment checks daily driving, continuous driving and minimum rest against the company policy, with a written override reason. Needs a run on the deployed build. |
| **D5** Flight delay handling | **Not built** — changing a flight time does not yet move the linked legs automatically. |
| **D6** Split a group across vehicles | **Not built** — a trip manifest prints, but there is no per-vehicle passenger split or per-vehicle manifest. |
| **D7** AI dispatch | **Not built** — assignment is manual. |
| **D8** Partner (rented) vehicles | **Not built** — only the company's own fleet can be assigned. |
| **D9** Agent portal | **Not built** — agents do not have their own login. |
| **D10** Operations reports | **Partial** — the trips report has on-time %, delays by route/driver, bus/driver utilisation and CSV export. Empty kilometres, profit per agent/trip and Excel/PDF export are still missing. |
| **Live Fatoora clearance** | Requires client OTP / Fatoora credentials. |

---

## 6. Deployment checklist (for our team)

**Already done on 15 December 2026** (verified against the configured Supabase database — see `docs/status/MIGRATION-RUN-2026-12-15.md`):

1. **Schema migrations** — `migrate-phase14.ts`, `migrate-phase15.ts`, `migrate-phase17.ts`: all passed; columns/index/FK confirmed.
2. **Data corrections** — `migrate-fix-draft-invoices.ts` (4 invoices corrected) and `migrate-fix-leg-vehicles.ts` (4 trips / 11 legs backfilled): passed.
3. **Idempotency** — all five scripts re-ran with **0 changes, 0 failures**.

**Still to do:**

1. **Deploy the `main` branch build** (`b39c7f3` or later) to `test.seumerp.com` and restart the backend.
2. Confirm the deployment date with the client and update this report's "Deployment status" line.
3. Run the "How to verify" steps above on the deployed build.

---

**Prepared by:** SEUM Development Team
**Report date:** 15 December 2026
