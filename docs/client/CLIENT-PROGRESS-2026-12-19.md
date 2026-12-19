# SEUM ERP — 15 December Re-test: Status Report & Test Guide

**Date:** 19 December 2026  
**Prepared for:** SEUM Client Review  
**Sources:** `SEUM-Trips-Retest-15-Dec-2026.pdf` (15 Dec re-test) and `SEUM-Trips-Technical-Report-13-Dec-2026.pdf` (13 Dec report)  
**Code:** `main` at `0314b90` (fix commits `5cb848a` … `0314b90`)

---

## 1. Headline

**Every finding in the 15 December re-test is fixed and covered by automated tests at code level**, together with all items from the 13 December technical report. The current build is **not yet deployed** to `test.seumerp.com`; the "How to test" steps below apply once the new build is live.

| Verification (19 Dec 2026) | Result |
|---|---|
| Backend full Jest suite | **1002 / 1002 passed** (88 suites) |
| Web full Vitest suite | **308 / 308 passed** (45 files) |
| Backend `tsc --noEmit` | **PASS** |
| Web `tsc --noEmit` | **PASS** |
| i18n check (EN + AR) | **PASS** — 169 files, 4,725 `t()` calls |
| Web production build | **PASS** |
| Database migrations | Phase 22, 23 and 24 applied and verified twice on the configured database (idempotent) |
| Full audit | `docs/status/PDF-REPORT-AUDIT-2026-12-15.md` (section E maps every 15 Dec finding) |
| Step-by-step fix plan | `docs/status/FIX-PLAN-15-DEC-RETEST.md` (all 11 steps checked) |

**Deployment status:** the code is on GitHub `main`; `test.seumerp.com` still runs the old build. Live verification of every item below is pending deployment.

---

## 2. Deploy the new build first

Run on the server from the repository root:

```bash
git pull origin main
npm run build:shared
npm run build:backend
npm run build:web
cd backend
npm run migrate:phase22
npm run migrate:phase23
npm run migrate:phase24
cd ..
pm2 restart all
```

- All three migrations are safe to re-run.
- After restart, sign in as **Company Admin (Demo Transport Co)** and hard-refresh the browser once (Ctrl + F5).
- Detailed server guide: `docs/operations/VPS-SETUP.md`.

---

## 3. What was fixed (15 December re-test) and how to test it

### 3.1 B10 — Assigning a bus and driver never finished

**What you saw:** clicking **Assign** left the button on "Saving…" forever and nothing was saved.

**What changed:**
- The root cause was a lock wait: trip/leg status roll-up ran inside the assignment transaction. It now runs only after the assignment transaction commits.
- The Assign dialog shows server/network errors instead of hanging silently.
- **Timeout guard added:** PostgreSQL cancels queries stuck longer than 30 s (returns a clear `503 DB_TIMEOUT` — "The request took too long. Please try again.") and the web client aborts after 45 s with "The request timed out. Please try again." A stalled request can no longer leave the button on "Saving…" forever.

**How to test:**
1. Open **Daily Dispatch → Week** and pick a date with an open leg (for example **TR-2026-0035-S1** on 20 Dec).
2. Open **Assign**, select a free bus and a driver, enter an override reason if shown, and click **Assign**.
3. Confirm the dialog closes in a normal time (seconds, not 30 s), the success message appears and the leg now shows the bus and driver.
4. Reopen the same leg and confirm the assignment was saved; refresh the page and confirm it is still there.
5. Try assigning the same bus/driver to a conflicting leg and confirm a clear error appears instead of a hang.

---

### 3.2 B11 — Uploaded files opened without a login

**What you saw:** opening `/uploads/<file>` with no login returned the file; a missing file returned 500.

**What changed:** all `/uploads` access goes through the authenticated, company-scoped route. Missing files return 404, and path traversal is rejected.

**How to test:**
1. Copy an uploaded file link (for example an expense receipt URL from a trip) and open it in a private/incognito window **without logging in**.
2. Confirm the response is **401 Unauthorized** (not the file).
3. Log in as a user from a **different** company and open the same link; confirm it is refused (403/404).
4. Log in as the owning company and open the link; confirm the file opens.
5. Change the file name in the URL to a non-existent file; confirm **404 Not Found** (not 500).

---

### 3.3 B12 — Suggest vehicles returned a server error

**What you saw:** "Suggest vehicles" in the Assign dialog showed "Internal server error" (500).

**What changed:**
- The vehicle-suggestion query now uses valid parameters and the company's fleet only.
- Buses in maintenance or already assigned to a conflicting leg are excluded.
- Suggestions can combine several buses to cover the required seats (for example 50 pax on two buses totalling 98 seats), and messages explain when no free bus fits.

**How to test:**
1. Open an open leg with **50 pax** and vehicle type **Bus** (for example TR-2026-0035-S1).
2. Open **Assign** and click **Suggest vehicles**.
3. Confirm there is no "Internal server error"; free buses are offered and/or the suggested set covers 50 pax with combined seats.
4. Confirm a bus that is in maintenance or already busy on the same date is **not** suggested.
5. If no combination can cover the pax, confirm a clear message says so.

---

### 3.4 B13 — Assign dialog: capacity checked per slot; override box hidden

**What you saw:** capacity was checked per bus instead of across all selected buses, and the override reason box disappeared after deleting a slot.

**What changed:**
- Capacity is compared with the **combined seats of all selected buses** (e.g. 53 + 45 seats for 50 pax is enough).
- A capacity shortfall warning appears once, only when the combined seats are insufficient.
- The override reason box is shown whenever fewer slots than required vehicles are filled (including after deleting a slot).
- Errors appear next to the **Assign** button and clear when the form changes.

**How to test:**
1. Open **Assign** for **TR-2026-0035-S1** (2 slots required, 50 pax).
2. Select two buses whose combined seats exceed 50 (e.g. one 53-seat and one 45-seat bus). Confirm **no** false "below 50 passengers" warning appears.
3. Delete slot 2 so only one slot is filled. Confirm the override reason box **is visible** and the message asks for an override reason.
4. Select the same driver in both slots and click **Assign**. Confirm the error appears next to the Assign button.
5. Change a slot and confirm the old error disappears.

---

### 3.5 B14 — Expired medical fitness was not checked

**What you saw:** a driver with expired medical fitness was listed as "Available" and could be considered for assignment.

**What changed:**
- Medical fitness is treated like licence expiry: **expired medical fitness blocks** assignment, leg start and the day dispatch plan.
- The driver's availability/calendar shows the status, and the Assign and Bulk Assign dialogs block the driver with the reason.
- Expiring-soon medical fitness shows a warning.

**How to test:**
1. Open **Drivers → Mohammed Ali** (medical fitness expired 31 Dec 2025) and confirm the profile shows an expired warning.
2. Open **Assign** for any leg and select Mohammed Ali. Confirm he is disabled/blocked with an expired-medical reason.
3. Confirm a driver with valid licence and medical fitness can still be selected.
4. Confirm the expired medical fitness appears in driver availability and in the Expiry Alerts area.

---

### 3.6 B15 + B19 — Trip Finance VAT 0.00; trip estimate and invoice used different VAT

**What you saw:** TR-2026-0034 Finance showed Expected revenue 4,500, VAT (15%) 0.00, Balance due 5,175 (the draft invoice had VAT 675). The estimate and invoice also used different VAT bases.

**What changed:**
- One shared VAT calculation (`splitVat` in `@seum/shared`) is now used by the trip estimate/preview, rate-card calculation, trip finance box, invoice lines, quotation PDF and web invoice preview — driven by the company's VAT rate and "Selling prices include VAT" setting (a per-invoice VAT basis override is still respected).
- Trip Finance shows the VAT of the trip's linked draft invoice, or the expected VAT from the selling price when no invoice exists, so **expected revenue + VAT = balance due**.
- Quotation PDF follows the company's `vatRate` / `priceIncludesVat` settings instead of always assuming 15% inclusive.

**How to test:**
1. Open **TR-2026-0034** (selling price 4,500, company VAT 15%).
2. Confirm the Finance box shows **Expected revenue 4,500**, **VAT 675**, **Balance due 5,175** — not VAT 0.00.
3. Open **Invoice INV-2026-0020** and confirm VAT is **675** and total **5,175**.
4. Open **Rate Cards → preview/calculate** for a route and confirm the suggested price, subtotal, VAT and total follow the company VAT setting (preview example: 1,800 + 270 = 2,070).
5. Download a **quotation PDF** and confirm it uses the company VAT rate/inclusive setting.
6. Change **Company Settings → "Selling prices include VAT"** (if allowed in your test company) and repeat: the trip estimate, finance box, rate-card preview and invoice preview must all apply the same basis.

---

### 3.7 B16 — API reads took 2.3–3.3 seconds

**What you saw:** `/operations/dispatch` ~2.7 s, `/notifications/count` ~2.4–2.7 s, `/operations/drivers/availability` ~3.3 s, suggest-vehicles ~2.3 s.

**What changed:**
- Dispatch total is returned in the same query with `COUNT(*) OVER()` instead of a second query.
- Driver availability/calendar and notification count/rows run independent reads in parallel.
- Suggest-vehicles loads buses and same-day conflicts in a single query.
- Phase 24 migration adds **7 targeted indexes** (notifications, leg assignments by bus/driver, maintenance tasks, approved driver leaves, trip driver/date, trip-leg date/status).
- The notification bell polls every **60 s** (was 30 s) and pauses while the tab is hidden.

**How to test (after deployment):**
1. Open DevTools → **Network** on Daily Dispatch and measure `/operations/dispatch`, `/operations/drivers/availability`, suggest-vehicles and `/notifications/count`.
2. Confirm the page fills noticeably faster than 2.3–3.3 s per call (configured-DB timings improved: dispatch ~0.9 → 0.34 s, warm availability ~1.3 → 0.32 s, suggestions ~0.64 → 0.34 s — live timings will depend on the server/network and should be measured here).
3. Confirm the notification bell refreshes about once a minute and does not poll while the browser tab is in the background.
4. Confirm dispatch rows/total, availability and suggestions return the same data as before.

---

### 3.8 B17 — Smaller items

**What you saw and what changed:**

1. **Leg times moved silently on save.** Editing a trip (for example changing price only) moved a leg from 17:00 to 16:50 without asking.
   - **Now:** before saving, the server previews any leg date/time changes. If any leg would move, the trip page/form shows the exact before/after times (assigned legs marked) and requires **"Save with new times"** or **"Back to edit"**. Nothing is saved until you confirm. Assigned legs are never moved silently.
   - **Test:** open **TR-2026-0034 → Edit**, change only the selling price to 4,600, click Save. If a leg time would change, the confirmation panel must appear with the old and new times. Click **Back to edit** → nothing saved. Repeat and click **Save with new times** → saved with the new times.
2. **Fatoora secret returned to company admin.** `/settings/company` now always redacts the Fatoora client secret and returns only `fatooraClientSecretSet` (true/false).
   - **Test:** open **Company Settings → ZATCA/Fatoora** as company admin. Confirm the secret field is blank/hidden and shows **Set (hidden)** or **Not set**; confirm API responses do not contain the secret value.
3. **Company admin sidebar showed Super Admin links.** Platform Dashboard, Companies, Subscriptions, Plans and Archived were visible to company admins and redirected when clicked.
   - **Test:** log in as Company Admin and confirm only the links that role can open are shown (no Platform Dashboard, Companies, Subscriptions, Plans, Archived). Log in as Super Admin and confirm they are visible there.
4. **ZATCA error pointed to a screen company admin cannot edit.** Error now says seller details must be configured by **SEUM Super Admin**.
   - **Test:** as company admin, try ZATCA QR/XML before seller details are set. Confirm the message tells you to contact SEUM Super Admin.
5. **Breakdown trip placeholder and empty option labels.** Trip field placeholder is now "Select a trip (optional)" and options no longer show "TR-… — → …"; they use route/title/agent/date fallbacks.
   - **Test:** open **Breakdowns → New report**. Confirm the Trip field placeholder and dropdown options are readable, with no empty arrows or raw UUID hint.

---

### 3.9 B18 + B8 — Out of Dispatch refused status; breakdown form incomplete

**What you saw:** the **Out of Dispatch** button sent `in_maintenance`, which the server refused, and the page showed no error (so the bus stayed assignable). On Breakdowns the Trip field listed all trips, showed no affected legs, no replacement buses and no maintenance order.

**What changed:**
- One shared bus status list now drives the server and all screens. **Out of Dispatch sends `maintenance`** (the value the server accepts); the bus availability API maps it to "in maintenance" so the bus is **blocked in Assign**.
- The Breakdowns page shows server/network errors and only refreshes on success.
- Breakdown report reads affected legs from the real trip response, lists the selected bus's trips (including buses assigned only at leg level), resets the trip when the bus changes, suggests free replacement buses with enough seats, and lets you create/link a workshop maintenance order and reassign each affected leg.

**How to test:**
1. Open **Breakdowns → New report**. Select a bus. Confirm the **Trip** dropdown lists only trips using that bus (not all trips), and placeholder/labels are readable.
2. Select a trip. Confirm its **affected legs** are listed.
3. Click **Out of Dispatch**. Confirm a success message appears, the bus status becomes out of dispatch/maintenance, and the bus no longer appears in the **Assign** dialog for any leg.
4. If a server/network error is returned, confirm the red error alert is shown and the page does not falsely look successful.
5. Use **Suggest replacement** and confirm free buses with enough seats are offered.
6. Create/link a **maintenance order** from the breakdown and confirm it appears in Maintenance.
7. Reassign each affected leg through the Assign dialog and confirm the breakdown legs update.

---

### 3.10 B20 — Trip status `in_progress` vs `en_route`; Complete Trip refused

**What you saw:** starting a trip from its legs set the trip status to `in_progress`, but **Complete Trip** accepted only `en_route` and refused.

**What changed:** leg roll-up now writes the legacy `trips.status = 'en_route'` while keeping `ops_status = 'in_progress'`. The phase 22 migration normalized existing rows (0 invalid statuses remain on the configured database).

**How to test:**
1. On a trip with all legs open, start the first leg from Dispatch/leg workflow. Confirm the trip shows **In Progress / En Route**.
2. Complete all legs (with actual pax entered), then use **Complete Trip** on the trip page.
3. Confirm Complete Trip is accepted and the trip moves to completed (subject to the closing checklist — see D2 below).
4. Confirm any older trip that previously showed `in_progress` can also be completed.

---

### 3.11 B2 — Price change did not update the draft invoice; no warning shown

**What you saw:** TR-2026-0034 price changed 4,500 → 4,600, trip saved, but draft **INV-2026-0020** stayed 4,500 + 675 = 5,175. No warning was shown.

**Cause:** the draft/issued lookup mixed `$2::text` with `li.trip_id = $2`, so PostgreSQL failed with `uuid = text` and the error was hidden inside trip update.

**What changed:**
- Both lookups now use `li.trip_id = $2::uuid`.
- Changing the trip price refreshes the linked draft invoice and returns the outcome (`invoiceSync`): **updated**, **created**, **credit note required** (if the linked invoice is already issued), **no price**, or **failed**.
- The trip page shows a dismissible notice telling you the invoice was updated/created, needs a credit note, or the refresh failed.
- Older mismatched drafts were corrected (for example INV-2026-0021 and INV-2026-0017).

**How to test:**
1. Open **TR-2026-0034** (price 4,500, INV-2026-0020 draft at 4,500 + 675 = 5,175).
2. Edit the trip price to **4,600** and save. Confirm a notice says the draft invoice was **updated**.
3. Open **INV-2026-0020** and confirm total is **4,600 + 690 = 5,290**.
4. Restore the price to **4,500** and save. Confirm the notice again and the invoice returns to **4,500 + 675 = 5,175**.
5. Issue the invoice, then change the trip price. Confirm the saved notice says a **credit note** is required and the issued invoice is not silently changed.

---

### 3.12 C4 — Saving an invoice returned 500; VAT basis switch failed

**What you saw:** switching VAT basis sent `PATCH /accounting/invoices/{id}` and returned 500 because the `vat_reason` column was missing; choosing the VAT basis was also absent on **New Invoice**.

**What changed:**
- Phase 23 migration adds `invoice_line_items.vat_reason` and `invoices.price_includes_vat` (already applied on the configured database).
- **New Invoice** exposes the VAT basis (defaulting to the company setting).
- Create/save/VAT-basis errors are shown on screen instead of failing silently.
- Inclusive 4,600 → 4,000 + 600; exclusive 4,600 + 690 = 5,290.

**How to test:**
1. Open **Accounting → Invoices → New Invoice**. Confirm the VAT basis choice is available.
2. Create an invoice with the basis selected. Confirm it saves with no 500 error.
3. Open **INV-2026-0020**, click **Switch VAT basis** (or the VAT basis toggle). Confirm the request succeeds, the basis label changes, and the totals recalculate (e.g. 4,600 inclusive → 4,000 + 600 = 4,600; exclusive → 4,600 + 690 = 5,290).
4. Confirm the chosen basis is shown consistently on the invoice, the trip Finance box and the invoice PDF.
5. Force an invalid value if possible (e.g. via API) and confirm the error is displayed on screen.

---

### 3.13 B6 — Rate-card price suggestion failed on real trips

**What you saw:** "Suggest from rate cards" returned 422 because a leg's route type was `transfer` (not accepted), and legs using hotel names like "TEST3 Makkah Hotel" came back unpriced because rate cards use cities ("Makkah").

**What changed:**
- One shared **LEG_TYPES** list now includes `transfer`; transfer legs are priced from the intercity card.
- Hotel names and `ZIYARAH` labels are resolved to their city before pricing (using the trip's hotel list/locations).
- The price preview/calculation returns per-leg resolved city/type and lists unpriced legs with messages; **TripForm** sends the trip's hotels and shows inline errors when legs cannot be priced.

**How to test:**
1. Open **TR-2026-0035 → Edit** (5 legs, includes transfer and hotel names).
2. Click **Suggest from rate cards**. Confirm no 422 error appears and a price is suggested.
3. Confirm the suggested price on a trip with a Ramadan date (e.g. arrival 20 Feb 2027) uses the Ramadan season automatically without passing a season manually (example: Jeddah → Makkah 1,200 × 2 + Makkah → Madinah 2,200 × 2 = 6,800).
4. Confirm any leg that cannot be priced is listed by name with a clear message instead of failing silently.
5. Confirm the suggested price fills the selling price on the form and the VAT basis matches Company Settings (see B15/B19).

---

### 3.14 B8 — Breakdown form

Covered under **3.9 (B18 + B8)** above; the test steps there verify the trip list, affected legs, replacement suggestions, maintenance order and per-leg reassignment.

---

### 3.15 B5 — Expiry Alerts column

**What you saw:** the Drivers list showed "—" under Expiry Alerts even though licences had expired. Also editing a driver had returned 500 (fixed earlier).

**What changed:**
- Expiry alerts now include **already-expired** licences and medical fitness, not only upcoming ones.
- The Drivers list shows expired/expiring licence and medical dates (expired entries highlighted), and the driver profile shows expired banners.
- The driver update mapping (`PATCH /drivers/{id}`) and super-admin branch are fixed, so editing a driver saves.

**How to test:**
1. Open **Drivers**. Confirm **Expiry Alerts** shows the expired/soon-to-expire licence and medical dates (for example Ahmed Farouk's licence expired 20 Sep 2026) instead of "—".
2. Open **Mohammed Ali → Edit**, change licence expiry to **15 Jun 2027** and save. Confirm no 500 error and the new date is saved.
3. Confirm expired entries show a red/expired status and the profile shows the expiry banner.

---

### 3.16 New fix (19 Dec) — Dispatch page crashed when the date field was cleared

**What you saw:** `RangeError: Invalid time value` at `apps/web/app/dashboard/trips/dispatch/viewUtils.ts` when the selected date became empty or invalid.

**What changed:** dates are validated (`YYYY-MM-DD`; empty, partial and invalid dates like 2026-02-31 are rejected and fall back to today); clearing the view date input keeps the previous date; the month grid anchors to today if the range start is invalid.

**How to test:**
1. Open **Daily Dispatch**.
2. Clear the date box in the view controls (or type an incomplete date).
3. Confirm the page stays on the previous date and does **not** crash/blank.
4. Switch between **Day / Week / Month** and confirm the ranges are correct.

---

## 4. Quick re-check list — earlier 13 December items

These were fixed and reported on 15 Dec; re-check them quickly on the newly deployed build (full steps in `docs/client/CLIENT-PROGRESS-2026-12-14.md`):

| Item | Expected result |
|---|---|
| A — uploads, 404, retired label, VAT % per line, dispatch views, 4 h international buffer, settings, profitability list | All still correct |
| B1 — leg count change | Regenerate Legs 3 → 5 saves; existing leg codes preserved, new codes continue |
| B3 — trip page profit | TR-2026-0034 trip page profit matches the profitability list |
| B4 — required vehicles | TR-2026-0035 shows 2 required on trip, dispatch and Assign dialog |
| B7 — Trips page | One row per trip with search/date/status/agent filters and pagination |
| B9 — Settings duplicate buffers | Only one buffer section; no duplicate cards |
| C1 — seller/ZATCA details | Super Admin enters seller details; company admin view-only; no secret shown |
| C2 — seasons | Super Admin manages seasons; company admin view-only |
| C3 — drive times | Per vehicle type plus estimated defaults; Madinah → JED 18:00 international pickup ≈ 08:40 / 09:30 per data |
| C4 — VAT basis per invoice | See 3.12 |
| C5 — driver allowances | Rules in Company Settings; completing a leg creates pending allowances; payroll pays and locks |
| D1 — driver mobile flow | Driver logs in, sees own today/tomorrow legs; en route → at pickup → picked up (actual pax) → dropped off; delay with reason/minutes; expense with receipt photo |
| D2 — close trip checklist + lock | Close is refused if any leg open, actual pax missing, pending expenses, no issued invoice or allowances missing; closed trip is read-only; reopen needs manager role + reason |
| D3 — payments on invoices | Record full/partial payment; balance updates on invoice and trip Finance box |
| D4 — driving hours / rest | Assignment blocks or asks for override reason per policy; hours shown in driver list |
| D5 — flight delay handling | Update flight time from trip page; arrival/departure pickup recalculates; clash warnings shown EN/AR |
| D6 — split group across vehicles | Split 60 pax across 2 buses by count or name; print a manifest per vehicle summing to 60 |
| D7 — dispatch optimisation | One-click day plan proposes assignments, respects hard rules, supports swap/skip, approve saves |
| D8 — partner vehicles | Partner company/vehicles/drivers, per-leg partner cost deducted from trip profitability |
| D9 — agent portal | Agent logs in and sees only own trips, live leg status, invoices, payments, manifest/invoice PDFs |
| D10 — operations reports | On-time pickup %, delays by reason/route/driver, utilisation, estimated empty km, profit per agent/trip; Excel/PDF export |

---

## 5. Test data notes (from 15 Dec re-test)

- **TR-2026-0034:** selling price was restored to **4,500**; leg S5 moved to 16:50 after Regenerate Legs. Its draft invoice **INV-2026-0020** was corrected to 4,500 + 675 = 5,175.
- **TR-2026-0035:** now has **5 legs** (3 → 5), 50 pax, 2 required vehicles.
- **INV-2026-0021** matches its trip (6,500 + 975 = 7,475); **INV-2026-0017** is no longer SAR 0.
- **Mohammed Ali:** licence expiry updated to **15 Jun 2027**; medical fitness expired **31 Dec 2025** (used to test B14).
- **Ahmed Farouk:** licence expired **20 Sep 2026** (used to test B5).
- Assignment attempts on TR-2026-0035-S1 during the 15 Dec re-test were not saved.

---

## 6. Not verified live yet / known limits

- **Deployment:** `test.seumerp.com` still runs the old build; every "How to test" step above must be re-checked after deploying `0314b90`.
- **Live latency (B16):** measure on the deployed server; the timings in this report are from the configured database.
- **Real phone PWA:** install the driver app on a phone and test offline mode.
- **ZATCA/Fatoora live onboarding:** seller details and sandbox/production onboarding require client credentials; QR/XML generation code is built.
- **Flight tracking:** manual flight-time update works; automatic live flight tracking is a later integration.
- **D7 scope:** the deterministic one-click optimisation engine is built; the "AI for text commands and explanations" wording from the PDF is not built and should be confirmed with the client.

---

## 7. Reference documents

- `docs/status/PDF-REPORT-AUDIT-2026-12-15.md` — audit of both PDFs with evidence (section E = 15 Dec re-test).
- `docs/status/FIX-PLAN-15-DEC-RETEST.md` — 11-step fix plan with per-step verification.
- `docs/status/MIGRATION-RUN-2026-12-15.md` — migration run log.
- `docs/status/README.md` — index of current vs archived status docs.
- `docs/operations/VPS-SETUP.md` — deployment guide.
