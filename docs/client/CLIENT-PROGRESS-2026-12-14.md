# SEUM ERP — 13 December Technical Report: Fixes & Test Guide

**Date:** 14 December 2026
**Prepared for:** SEUM Client Review
**Source:** *SEUM ERP · Trips & Assignment · technical report · 13 Dec 2026*
**Scope:** The six defects you asked us to fix first — **B1 and B5**, then **B2, B3, B4 and B6** — with what was wrong, what changed, the automated test evidence, and how to verify each on `test.seumerp.com` after deployment.

---

## 1. Headline

All six priority defects from the 13 December report are **fixed at code level** (14 December 2026) and covered by automated regression tests. Full verification gates:

| Gate | Result |
|---|---|
| Backend TypeScript | **PASS** |
| Web TypeScript | **PASS** |
| Web production build | **PASS** |
| Backend full Jest suite | **808/808 passed** (76 suites; baseline 791) |
| Web full Vitest suite | **226/226 passed** (34 files; baseline 224) |
| New regression tests | **17 backend + 2 web** across B1–B6 and B9 |

**Deployment status:** these fixes are **not yet deployed** to `test.seumerp.com` — we are waiting for your confirmed deployment date. The "How to verify" steps below apply once the build is live. Two one-off data corrections (included in the release) will be run at deployment to bring existing invoices and legs in line.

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

**Test evidence:** `trip-profitability.test.ts` — **14/14 passed**, with new cases for draft-only trips (expected basis) and posted-invoice trips (posted basis).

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
1. Go to **Company Settings → Seasons** and add a Ramadan season, e.g. **15 Feb – 15 Mar 2027**, priority **10**, active.
2. In **Rate Cards**, add a card **Jeddah → Makkah, arrival, Bus, Ramadan season = 1,200 SAR**. Keep the existing non-season card at its base price.
3. API check: `GET /operations/rate-cards/find?legType=arrival&fromCity=Jeddah&toCity=Makkah&vehicleType=Bus&date=2027-02-20` — with **no `seasonId`** it should return the **1,200** Ramadan card.
4. In the UI: **Trips → New Trip**, add a leg Jeddah → Makkah on **20 Feb 2027**, vehicle type Bus, 2 vehicles. Click **Suggest from rate cards**.
5. Confirm **Selling Price** is filled with **2,400 + VAT = 2,760** and a note shows the suggestion; edit it to another value and confirm the edit is kept.
6. Change the leg date to a date outside Ramadan and suggest again — the base price should be used.

---

## 3. Also fixed in this pass

### B9. Settings: duplicate buffer sections; Arabic-Indic digits — FIXED

**What you saw:** Company Settings had both **"Airport check-in"** and **"Departure buffers"**, each asking for international and domestic minutes. Numbers also appeared in Arabic-Indic digits (٠١٢٣…) in the English interface.

**What changed:**
- The duplicate **"Airport check-in"** card is removed. Only **"Departure buffers"** remains — that is the setting the trip-leg generator actually uses to work backwards from a flight time.
- Every remaining screen that used the browser's default number/date formatting (20 places across 11 screens, including fuel logs, fleet analytics, maintenance, plans and notifications) now uses the app's locale-aware formatters. English always shows Western digits; Arabic shows Arabic labels with Western digits (the Saudi business standard).

**Test evidence:** new settings-page test (one buffer section, no check-in card) + a formatting test. Web suite **226/226 passed (34 files)**; web type-check and production build pass.

**How to verify on test.seumerp.com:**
1. Open **Company Settings** and scroll to the buffer sections: confirm **one** section ("Departure buffers"), no "Airport check-in" duplicate.
2. Change the international departure buffer and save; create a trip with an international flight and confirm the pickup time reflects the new value.
3. Switch between English and Arabic: confirm all numbers, dates and money use Western digits (0-9) in both.

---

## 4. What is NOT included in this pass

| Item | Status |
|---|---|
| **B7** Trips page lists legs, not trips | Verify on the deployed build; the 12 Dec build already renders one row per trip — the 13 Dec report may predate that deploy. |
| **B8** Breakdown form UUID / affected legs | Verify on the deployed build; the 12 Dec build has the trip dropdown and affected-legs workflow. |
| **C1–C5** Change requests (seller/ZATCA screen, seasons by Super Admin, drive times by vehicle type, per-invoice VAT toggle, allowances by company admin) | Scheduled after the B items. |
| **D1–D10** New features | To be scoped and estimated separately. |
| **Live Fatoora clearance** | Requires client OTP / Fatoora credentials. |

---

## 5. Deployment checklist (for our team)

1. Deploy the `main` branch build to `test.seumerp.com`.
2. Run the two idempotent data corrections in `backend/`:
   - `npx tsx src/migrate-fix-draft-invoices.ts` — re-sync existing draft invoices to their trip price (B2).
   - `npx tsx src/migrate-fix-leg-vehicles.ts` — propagate required vehicles and pax to all open legs (B4).
3. Confirm the deployment date with the client and update this report's "Deployment status" line.

---

**Prepared by:** SEUM Development Team
**Report date:** 14 December 2026
