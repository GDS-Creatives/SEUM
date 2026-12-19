# SEUM ERP — Trips & Assignment: Re-test Fixes Status & Test Guide

**Date:** 19 December 2026  
**Scope:** All items from the **15 December 2026 re-test** and the **13 December 2026 technical report** (Trips & Assignment)  
**Status:** All reported issues are **fixed and covered by automated tests**. Use the steps below to verify each fix on `test.seumerp.com` once the updated build is live.

> **Note:** The 15 December re-test was carried out on the previous live build. The fixes listed here are ready and awaiting verification on the updated build at `test.seumerp.com`.

---

## 1. Summary of fixes

| # | Issue from the 15 Dec re-test | Status |
|---|---|---|
| B10 | Assigning a bus and driver never finished ("Saving…") | Fixed |
| B11 | Uploaded files opened without a login; missing file returned 500 | Fixed |
| B12 | Suggest vehicles returned a server error | Fixed |
| B13 | Assign dialog checked capacity per slot; override reason box hidden | Fixed |
| B14 | Expired medical fitness not checked | Fixed |
| B15 | Trip Finance box showed VAT 0.00 | Fixed |
| B16 | API reads took 2.3–3.3 seconds | Fixed |
| B17 | Smaller items (leg times, Fatoora secret, menu, messages, breakdown labels) | Fixed |
| B18 | Out of Dispatch sent a refused status; bus stayed dispatchable | Fixed |
| B19 | Trip estimate and invoice calculated VAT differently | Fixed |
| B20 | Trip status `in_progress` vs `en_route`: Complete Trip refused | Fixed |
| B2 | Price change did not update the draft invoice; no warning | Fixed |
| C4 | Saving an invoice returned 500; Switch VAT basis failed | Fixed |
| B6 | Rate-card price suggestion failed on real trips | Fixed |
| B8 | Breakdown form did not show affected legs or replacement workflow | Fixed |
| B5 | Expiry Alerts column was empty | Fixed |
| — | Dispatch page error when the date field was cleared | Fixed |

Also previously reported and included in this build: **A** (confirmed working items), **B1, B3, B4, B7, B9**, **C1–C3, C5**, and **D1–D10** (driver mobile flow, close-trip checklist, invoice payments, driving hours, flight delays, split passengers, dispatch optimisation, partner vehicles, agent portal, operations reports).

---

## 2. How to test each fix

### B10 — Assigning a bus and driver never finished

**What changed:** the root cause of the hang (a database lock wait during assignment) is fixed. Assignment now completes normally. A timeout guard also ensures that a stalled request returns a clear error message instead of leaving the button on "Saving…".

**How to test:**
1. Open **Daily Dispatch** and select a date with an open leg (for example **TR-2026-0035-S1**, 20 Dec).
2. Open **Assign**, select a free bus and a driver, add an override reason if requested, and click **Assign**.
3. Confirm the dialog closes within a few seconds and a success message appears.
4. Refresh the page and confirm the bus and driver are still assigned to the leg.
5. Try assigning the same bus or driver to another overlapping leg and confirm a clear error is shown instead of a hang.

---

### B11 — Uploaded files opened without a login

**What changed:** every uploaded file now requires an authenticated session and is restricted to the user's company. Missing files return **404 Not Found**.

**How to test:**
1. Copy an uploaded file link (for example an expense receipt URL from a trip).
2. Open it in a private browsing window **without logging in** — confirm access is refused (**401 Unauthorized**), not the file.
3. Log in as a user from a **different company** and open the same link — confirm access is refused.
4. Log in as the owning company and open the link — confirm the file opens normally.
5. Change the file name in the link to a non-existent file — confirm **404 Not Found** (not 500).

---

### B12 — Suggest vehicles returned a server error

**What changed:** the request now returns the company's available buses of the right type, excludes buses in maintenance or assigned to a conflicting leg, and can suggest several buses together when their combined seats cover the passengers. Clear messages appear when no bus fits.

**How to test:**
1. Open an open leg with **50 pax** and vehicle type **Bus** (for example **TR-2026-0035-S1**).
2. Open **Assign** and click **Suggest vehicles**.
3. Confirm there is no server error; free buses and/or a combined suggestion covering 50 seats are shown.
4. Confirm buses in maintenance or busy on the same date are not suggested.
5. If no combination can cover the passengers, confirm a clear message explains this.

---

### B13 — Assign dialog: capacity and override reason

**What changed:** capacity is now checked against the **combined seats of all selected buses** (e.g. 53 + 45 seats easily carry 50 passengers), the override reason box stays visible whenever fewer slots than required vehicles are filled, and errors appear next to the **Assign** button and clear when the form changes.

**How to test:**
1. Open **Assign** for **TR-2026-0035-S1** (2 vehicles required, 50 pax).
2. Select two buses whose combined seats cover 50 passengers. Confirm **no** false "below capacity" warning appears.
3. Delete the second slot. Confirm the **override reason box is visible** and the message says to fill all slots or give a reason.
4. Choose the same driver in both slots and click **Assign**. Confirm the error appears next to the Assign button.
5. Change a slot and confirm the old error disappears.

---

### B14 — Expired medical fitness not checked

**What changed:** expired medical fitness is treated like an expired licence. It blocks assignment, leg start and the day dispatch plan, and is shown in driver availability/calendar and the Assign dialog.

**How to test:**
1. Open **Drivers → Mohammed Ali** (medical fitness expired 31 Dec 2025) and confirm the profile shows an expired warning.
2. Open **Assign** for any leg and try to select Mohammed Ali. Confirm he is blocked/disabled with an expired medical fitness reason.
3. Confirm a driver with valid licence and medical fitness can still be selected.
4. Confirm expired/expiring medical fitness appears in driver availability and expiry information.

---

### B15 + B19 — Trip Finance VAT and mixed VAT calculations

**What changed:** one shared VAT calculation is now used by the trip estimate, rate-card calculation, trip Finance box, invoice lines, invoice preview and quotation PDF — driven by the company's VAT rate and "Selling prices include VAT" setting. The Finance box shows the linked draft invoice's VAT (or expected VAT from the selling price), so **expected revenue + VAT = balance due**.

**How to test:**
1. Open **TR-2026-0034** (selling price 4,500, VAT 15%).
2. In the Finance box, confirm **Expected revenue 4,500**, **VAT 675**, **Balance due 5,175** — not VAT 0.00.
3. Open **Invoice INV-2026-0020** and confirm VAT **675** and total **5,175**.
4. Open **Rate Cards → preview/calculate** and confirm suggested price, subtotal, VAT and total follow the company VAT setting (preview example: 1,800 + 270 = 2,070).
5. Download a **quotation PDF** and confirm it uses the company VAT settings.
6. If the company's "Selling prices include VAT" setting is changed, confirm the trip estimate, Finance box, rate-card preview and invoice preview all apply the same basis.

---

### B16 — Slow API reads

**What changed:** the number of database round-trips was reduced (dispatch total returned with the list, independent driver/notification reads run in parallel, single-query vehicle suggestions), targeted indexes were added, and the notification bell now refreshes every **60 seconds** and pauses while the browser tab is hidden.

**How to test:**
1. Open the browser's developer tools (Network tab) on **Daily Dispatch**.
2. Refresh the page and check the response times for dispatch, driver availability, vehicle suggestions and notification count.
3. Confirm pages fill noticeably faster than the previous 2.3–3.3 seconds per call and all data is still correct.
4. Confirm the notification bell updates about once a minute and does not poll while the tab is in the background.

---

### B17 — Smaller items

1. **Leg times no longer move silently.**  
   **What changed:** if saving a trip would move any leg's date/time, a confirmation panel shows the exact old and new times (assigned legs marked) and nothing is saved until you confirm.  
   **How to test:** open **TR-2026-0034 → Edit**, change only the selling price to 4,600, click Save. If a leg time would move, the confirmation panel must appear. Click **Back to edit** (nothing saved), then repeat and click **Save with new times** (saved). A leg assigned to a driver is never moved without confirmation.

2. **Fatoora secret is never returned.**  
   **What changed:** the secret stays hidden; the screen only shows whether one is set.  
   **How to test:** open **Company Settings → ZATCA/Fatoora** as company admin. Confirm the secret field is blank/hidden and displays **Set (hidden)** or **Not set**.

3. **Company admin menu shows only usable links.**  
   **What changed:** platform-only menu items (Platform Dashboard, Companies, Subscriptions, Plans, Archived) are hidden from company admins.  
   **How to test:** log in as Company Admin and confirm only accessible links appear. Log in as Super Admin and confirm the platform links are visible there.

4. **Clearer ZATCA message for company admin.**  
   **What changed:** if seller details are missing, the message now says they must be configured by **SEUM Super Admin**.  
   **How to test:** as company admin, try the ZATCA QR/XML action before seller details are set and confirm the message says to contact SEUM Super Admin.

5. **Breakdown trip field labels.**  
   **What changed:** the placeholder is now **"Select a trip (optional)"** and options show readable trip details (route/title/agent/date) instead of an empty arrow.  
   **How to test:** open **Breakdowns → New report** and confirm the Trip field placeholder and dropdown options are readable and contain no raw UUIDs or empty arrows.

---

### B18 + B8 — Out of Dispatch status and Breakdown form

**What changed:** **Out of Dispatch** now sends the status the server accepts (`maintenance`), shows any error on screen, and blocks the bus from appearing in **Assign**. The Breakdown form lists the selected bus's trips and affected legs, suggests free replacement buses with enough seats, lets you create/link a maintenance order, and supports reassigning each affected leg.

**How to test:**
1. Open **Breakdowns → New report** and select a bus.
2. Confirm the **Trip** dropdown lists only trips using that bus (not every trip) and options are readable.
3. Select a trip and confirm its **affected legs** are listed.
4. Click **Out of Dispatch**. Confirm a success message appears and the bus is no longer offered in the **Assign** dialog.
5. If a server or network error occurs, confirm a red error alert is shown and the page does not falsely report success.
6. Click **Suggest replacement** and confirm free buses with enough seats are offered.
7. Create/link a **maintenance order** and confirm it appears under Maintenance.
8. Reassign each affected leg through the Assign dialog and confirm the breakdown leg list updates.

---

### B20 — Trip status `in_progress` vs `en_route`

**What changed:** starting a trip from its legs now keeps the trip status accepted by **Complete Trip**. Existing trips with the old status were corrected.

**How to test:**
1. Start a leg on a trip and confirm the trip shows **In Progress / En Route**.
2. Complete all legs (entering actual passengers), then click **Complete Trip** on the trip page.
3. Confirm Complete Trip is accepted and the trip moves to completed (subject to the closing checklist).
4. Confirm any trip that previously showed `in_progress` can now also be completed.

---

### B2 — Price change did not update the draft invoice

**What changed:** saving a new trip price now refreshes the linked draft invoice and shows a notice on the trip page saying the invoice was **updated**, **created**, **needs a credit note** (if the invoice is already issued), or **failed**. Older mismatched drafts were corrected.

**How to test:**
1. Open **TR-2026-0034** (price 4,500; draft **INV-2026-0020** at 4,500 + 675 = 5,175).
2. Edit the trip price to **4,600** and save. Confirm a notice says the draft invoice was **updated**.
3. Open **INV-2026-0020** and confirm the total is **4,600 + 690 = 5,290**.
4. Restore the price to **4,500** and save; confirm the invoice returns to **4,500 + 675 = 5,175**.
5. Issue the invoice, then change the trip price. Confirm you are warned that a **credit note** is required and the issued invoice is not silently changed.

---

### C4 — Saving an invoice returned 500; Switch VAT basis failed

**What changed:** the missing VAT basis data is stored correctly, the **New Invoice** screen now offers the VAT basis choice, and any create/save/VAT-basis error is shown on screen.

**How to test:**
1. Open **Accounting → Invoices → New Invoice** and confirm the VAT basis option is available.
2. Create an invoice with a basis selected. Confirm it saves without an error.
3. Open **INV-2026-0020** and use **Switch VAT basis**. Confirm it succeeds and totals recalculate correctly (inclusive 4,600 → 4,000 + 600 = 4,600; exclusive → 4,600 + 690 = 5,290).
4. Confirm the chosen basis appears consistently on the invoice, the trip Finance box and the invoice PDF.
5. Confirm any server error is displayed on the screen rather than failing silently.

---

### B6 — Rate-card price suggestion failed on real trips

**What changed:** all leg types used by trips (including **transfer**) are now understood by the pricing engine, hotel names and **ZIYARAH** labels are mapped to their city before pricing, and legs that cannot be priced are listed with a clear message.

**How to test:**
1. Open **TR-2026-0035 → Edit** (5 legs, includes transfer and hotel names).
2. Click **Suggest from rate cards**. Confirm there is no error and a price is suggested.
3. For a trip with a date inside a season (for example arrival 20 Feb 2027, Ramadan), confirm the seasonal rate is used automatically without selecting a season manually (example: Jeddah → Makkah 1,200 × 2 + Makkah → Madinah 2,200 × 2 = 6,800).
4. If any leg cannot be priced, confirm it is named on screen with a clear message.
5. Confirm the suggested price is filled in on the form and follows the company VAT basis.

---

### B5 — Expiry Alerts column

**What changed:** already-expired and soon-to-expire licence and medical fitness dates now appear in the Drivers list and on the driver profile. Editing a driver's licence expiry saves correctly.

**How to test:**
1. Open **Drivers**. Confirm **Expiry Alerts** shows the expired/expiring licence and medical dates (for example **Ahmed Farouk**, licence expired 20 Sep 2026) instead of "—".
2. Open **Mohammed Ali → Edit**, change the licence expiry date and save. Confirm the save succeeds and the new date appears in the list and profile.
3. Confirm expired dates are highlighted as expired.

---

### Dispatch page date error

**What changed:** clearing or partially entering the selected date on **Daily Dispatch** no longer crashes the page; it keeps the previous valid date.

**How to test:**
1. Open **Daily Dispatch**.
2. Clear the date box in the view controls, or type an incomplete date.
3. Confirm the page does not crash and remains on the previous date.
4. Switch between **Day**, **Week** and **Month** views and confirm the date ranges are correct.

---

## 3. Quick re-check list — earlier items from the 13 December report

These were fixed earlier; please re-confirm them on the updated build:

| Item | Expected result |
|---|---|
| A — uploads, 404 for invalid IDs, retired bus label, VAT % per line, dispatch Day/Week/Month views, 4 h international departure pickup, Company Settings, profitability list | All working as confirmed |
| B1 — changing the number of legs | Regenerate Legs 3 → 5 saves; existing leg codes are kept and new legs get new codes |
| B3 — trip page profit | TR-2026-0034 trip page profit matches the Trip Profitability list |
| B4 — required vehicles | TR-2026-0035 shows 2 required vehicles on the trip, Dispatch and Assign dialog |
| B7 — Trips page | One row per trip with search, date range, status, agent filters and pagination |
| B9 — Settings duplicate buffer section | Only one buffer section is shown |
| C1 — seller/ZATCA details | Super Admin edits seller details; company admin can view but not edit; secret is hidden |
| C2 — seasons | Super Admin manages seasons; company admin can view but not edit |
| C3 — drive times by vehicle type | Drive times exist per vehicle type with estimated defaults; pickup times include drive time |
| C5 — driver allowances | Rules stay in Company Settings; completing a leg creates pending allowances; payroll pays and locks |
| D1 — driver mobile flow | Driver sees own today/tomorrow legs; status flow on the way → at pickup → picked up (actual pax) → dropped off; delay reason/minutes; expense with receipt photo |
| D2 — close trip checklist + lock | Close is refused if a leg is open, actual pax is missing, expenses are pending, no invoice is issued or allowances are missing; closed trip is read-only; reopening requires a manager and a reason |
| D3 — payments on invoices | Full and partial payments can be recorded; balance updates on the invoice and the trip Finance box |
| D4 — driving hours and rest | Assignment blocks or asks for an override reason per company policy |
| D5 — flight delay handling | Changing a flight time recalculates linked pickup times and shows clash warnings |
| D6 — split group across vehicles | Split passengers by count or name across vehicles and print a manifest per vehicle (total equals pax) |
| D7 — dispatch optimisation | One click proposes a whole-day assignment; hard rules are respected; review, swap, skip and approve works |
| D8 — partner (rented) vehicles | Partner companies/vehicles/drivers can be added and assigned per leg; partner cost reduces trip profitability |
| D9 — agent portal | Agent logs in and sees only own trips, live leg status, invoices, payments and PDF downloads |
| D10 — operations reports | On-time pickup %, delays by reason/route/driver, bus/driver utilisation, estimated empty km, profit per agent/trip, Excel/PDF export |

---

## 4. Reference test data on `test.seumerp.com`

- **TR-2026-0034:** selling price **4,500**; draft **INV-2026-0020** = 4,500 + 675 = 5,175.
- **TR-2026-0035:** **5 legs**, 50 pax, 2 required vehicles.
- **INV-2026-0021** matches its trip (6,500 + 975 = 7,475); **INV-2026-0017** is no longer SAR 0.
- **Mohammed Ali:** licence expiry **15 Jun 2027**; medical fitness expired **31 Dec 2025**.
- **Ahmed Farouk:** licence expired **20 Sep 2026**.

---

## 5. Still needs a live check

- **B16 response times:** measure on the live server after the update; the improvement figures come from the configured test database.
- **Driver mobile app on a real phone:** install and test the offline-ready mobile schedule.
- **ZATCA/Fatoora live onboarding:** seller details and Fatoora production onboarding require client credentials; QR/XML generation is built.
- **Flight tracking:** manual flight-time updates work; automatic live flight tracking is a later integration.
- **D7 scope:** the deterministic one-click dispatch optimisation is built; the "AI for text commands and explanations" wording in the report is not built and should be confirmed separately.
