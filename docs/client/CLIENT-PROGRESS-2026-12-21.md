# SEUM ERP — Trips & Assignment: 21 December Re-test — Fix Status & Test Guide

**Date:** 23 December 2026 (prepared for the **21 December 2026 re-test**)  
**Scope:** Every item raised in the 21 December re-test of Trips & Assignment, including the follow-up notes.  
**Status:** All reported issues are **fixed**. The updated build is ready; use the steps below to verify each fix on `test.seumerp.com` once it is deployed. Nothing here should be read as "already live" until you confirm it on the updated build.

> **Note:** The 21 December re-test was carried out on the previous live build. The fixes below are complete and awaiting verification on the updated build at `test.seumerp.com`.

---

## 1. Summary of fixes

| # | Issue from the 21 Dec re-test | Status |
|---|---|---|
| B23 | Day plan proposed nothing ("0 legs · 0 vehicles") when only part of a leg could be covered | Fixed |
| B24 | New Invoice "Add VAT on top of unit prices" started unticked despite the company setting | Fixed |
| B17 (follow-up) | "Plans" (Platform) was still in the company admin menu | Fixed |
| B12 (follow-up) | "Suggest vehicles" filled only the first slot on a multi-vehicle leg | Fixed |
| D6 (follow-up) | Saving the split-passenger manifest gave no confirmation | Fixed |
| D8 (follow-up) | Partner vehicle type was free text | Fixed |
| B16 | API response times varied (~0.4 s early, ~2.6–2.9 s later) | Fixed |
| B10 | Assigning a bus and driver took ~12 seconds | Fixed |
| B11 | Uploaded files opened without a login; a missing file returned a server error | Fixed |
| B21 | A leg approved with a shortage override could not be started; refusals were hidden | Fixed |
| B22 | Partner vehicle cost did not appear in the trip Finance box | Fixed |

---

## 2. How to test each fix

### B23 — Day plan proposed nothing when a leg could only be part-covered

**What changed:** when a leg needs more vehicles than can be fully staffed (for example 2 buses required but only one driver is free), the day plan now **proposes the vehicles it can** and labels the shortfall with the real reason — for example *"Partial plan: 1 of 2 vehicles assigned — Only 1 driver available for this leg, 2 needed."* It no longer collapses to "0 legs · 0 vehicles" / "No bus and driver pair satisfies the rules". A leg that genuinely cannot carry its passengers is still flagged, with the specific reason. A partial plan can be approved only when the assigned seats still cover every passenger.

**How to test:**
1. Open **Daily Dispatch → Propose day plan** for a date that has a leg needing 2 vehicles but only one free driver (for example **TR-2026-0035-S5**, 24 Dec).
2. Confirm the plan now proposes the vehicle it can and shows a **partial-plan warning** naming the real constraint (the driver shortage), instead of "0 legs · 0 vehicles".
3. Confirm the warning states the shortage explicitly (e.g. "Only 1 driver available — 2 needed").
4. If the proposed seats cover all passengers, confirm you can approve; if seats are insufficient, confirm a clear message that approval stays blocked until the remaining vehicle is assigned.
5. Confirm a leg that cannot be staffed at all still appears under **Needs attention** with a specific reason.

---

### B24 — New Invoice "Add VAT on top of unit prices" default

**What changed:** the New Invoice option **"Add VAT on top of unit prices"** now defaults to match the company setting **"Selling prices include VAT"**. When that setting is **off** (prices exclude VAT, so VAT is added on top) the option is **ticked**; when it is **on** (prices include VAT) the option is **unticked**. Ticking still chooses "add on top" vs "backed out", and the subtotal / tax / total preview follows it.

**How to test:**
1. As a company whose **"Selling prices include VAT" is off**, open **Accounting → Invoices → New Invoice**. Confirm **"Add VAT on top of unit prices" is ticked**.
2. Confirm the preview shows VAT added **on top of** the unit prices.
3. Untick it (or, for a company with the setting **on**, confirm it starts unticked) and confirm the preview switches to VAT **backed out** of the prices.
4. Create the invoice and confirm the saved VAT basis matches the checkbox.

---

### B17 (follow-up) — "Plans" hidden from the company admin menu

**What changed:** **Plans** (subscription-plan management) is now hidden from company admins, exactly like the other Platform pages (Companies, Subscriptions, Archived). It remains available to Super Admin, and the page can no longer be reached by URL as a company admin.

**How to test:**
1. Log in as **Company Admin** and confirm **Plans** no longer appears under Platform.
2. Try to open the Plans page directly by URL and confirm you are refused/redirected.
3. Log in as **Super Admin** and confirm **Plans** is still present and usable.

---

### B12 (follow-up) — "Suggest vehicles" filled only the first slot

**What changed:** when a leg requires more vehicles than the passenger count needs (for example 2 vehicles for 40 passengers when one 53-seat bus would fit), **Suggest vehicles** now fills **every required slot** using the other free buses. If not enough free buses exist, it explains the shortfall instead of leaving a slot silently empty.

**How to test:**
1. Open **Assign** for a 2-vehicle leg where one bus can cover the passengers (for example the leg with the 53-seat bus **STU 9012**).
2. Click **Suggest vehicles**. Confirm **both required slots** are filled when two free buses are available.
3. If only one bus is free, confirm a clear message that the leg requires 2 vehicles and the remaining slot must be assigned manually (or an override reason provided).

---

### D6 (follow-up) — Confirmation after saving the passenger split

**What changed:** after saving the per-vehicle passenger split, a green **"Passenger allocation saved."** confirmation appears. It clears as soon as you edit again or reopen the dialog.

**How to test:**
1. Open a trip → **Split passengers**, allocate passengers across the vehicles.
2. Click **Save allocation**. Confirm the green **"Passenger allocation saved."** message appears.
3. Change a count and confirm the message disappears until you save again.

---

### D8 (follow-up) — Partner vehicle type is a list

**What changed:** the partner **Add vehicle** form now uses a **dropdown** with the standard fleet vehicle list (Bus · Coaster · Hiace · Staria · GMC · Sedan) instead of free text, so partner vehicles stay consistent with the rest of the fleet. The field remains optional.

**How to test:**
1. Open **Partners → Add vehicle** for a partner company.
2. Confirm the vehicle type is a **dropdown** with the standard list (not free text).
3. Choose a type, add the vehicle, and confirm it is saved and displayed with that type.

---

### B16 — Variable API response times

**What changed:** the bus list and the breakdown list are now fetched in a **single database round-trip** (instead of two), and the database connection pool **keeps connections warm** between requests instead of tearing them down — each cold re-connection was adding roughly a 1.5-second handshake, which is what made later calls slow. This reduces the "fast at first, slow later" variation.

**How to test:**
1. Open the browser's developer tools (Network tab) on **Fleet → Vehicles**, **Maintenance → Breakdowns** and **Daily Dispatch**.
2. Refresh repeatedly over a few minutes and confirm response times stay consistently quick, without repeated multi-second spikes.
3. Confirm the data is still correct (totals, pagination, filters).

---

### B10 — Assigning a bus and driver took ~12 seconds

**What changed:** the assignment flow was reduced from about 34 sequential database round-trips to about 6, so it completes in a few seconds. Validation order, messages and audit logging are unchanged.

**How to test:**
1. Open **Daily Dispatch → Assign** for an open leg.
2. Select a free bus and driver (add an override reason if requested) and click **Assign**.
3. Confirm it completes within a few seconds (not ~12 s) and shows a success message.
4. Refresh and confirm the assignment persisted.

---

### B11 — Uploaded files required no login; missing file returned a server error

**What changed:** every uploaded file now requires an authenticated session and is restricted to the user's company; a missing file returns **404** instead of a server error. File links inside the app resolve against the authenticated API.

**How to test:**
1. Copy an uploaded file link (for example an expense receipt from a trip) and open it in a private window **without logging in** — confirm access is refused.
2. Open the same link as a user from a **different company** — confirm access is refused.
3. Open it as the owning company — confirm the file opens normally.
4. Change the file name to a non-existent one — confirm **404** (not a server error).

---

### B21 — A shortage-approved leg could not start; refusals were hidden

**What changed:** a leg whose vehicle/seat shortage was approved with a non-blank **override reason** can now be **started** (all other readiness rules still apply). Every status refusal is now shown next to the status buttons instead of being silently ignored.

**How to test:**
1. Assign a leg with fewer vehicles or seats than required, providing an **override reason**.
2. Start the leg and confirm it is accepted.
3. Attempt an action that should be refused and confirm a clear on-screen message appears next to the button.

---

### B22 — Partner vehicle cost missing from the trip Finance box

**What changed:** the trip **Finance box** refreshes immediately after assigning, editing or removing a **partner vehicle**, so the partner cost and profit update without a full page reload.

**How to test:**
1. Open a trip and assign a **partner vehicle** with a cost.
2. Confirm the Finance box immediately shows the partner cost and the updated profit.
3. Edit or remove the partner vehicle and confirm the Finance box updates.

---

## 3. Ready for re-verification (built earlier, not re-tested on 21 Dec)

These were fixed or built in earlier rounds but could not be exercised during the 21 December re-test (some were blocked by the B21 start issue, which is now fixed). Please re-confirm them on the updated build:

| Item | Expected result |
|---|---|
| B19 — VAT consistency | Trip estimate, rate-card calculation, Finance box, invoice lines, preview and quotation PDF all use the same company VAT basis |
| B20 — Complete Trip | A trip started from its legs keeps the status **Complete Trip** accepts; `in_progress` trips were corrected |
| Schedule / driving-hour conflicts | Assigning a bus or driver to an overlapping leg, or exceeding daily driving hours / minimum rest, is blocked or asks for an override |
| Driver page with a real leg | The driver sees their own legs with pickup point, group-leader/agent phone, and the on-the-way → picked-up → dropped-off flow |
| Close trip (D2) | Closing enforces actual pax, allowances, expenses and invoice; a closed trip is read-only; reopening needs a manager and a reason |
| Super Admin C1 / C2 | Super Admin edits seller/ZATCA details and seasons; company admin can view but not edit; the Fatoora secret stays hidden |

---

## 4. Reference test data on `test.seumerp.com`

- **TR-2026-0035:** 5 legs, 50 pax, 2 required vehicles; leg **S5** on 24 Dec is the B23 partial-coverage example (one free driver, several free buses).
- **STU 9012:** 53-seat bus used in the B12 suggest-vehicles example.
- **TR-2026-0034:** selling price 4,500; draft **INV-2026-0020** (VAT basis toggles for B24 / B19 checks).
- **Mohammed Ali:** the valid driver referenced by the B23 example.

---

## 5. Still needs a live check

- **B16 response times:** measure on the live server after deployment; the improvement figures come from the configured test database, not from `test.seumerp.com` under real traffic.
- **Deployment itself:** none of the fixes above should be treated as live until the updated build is deployed and verified on `test.seumerp.com`.
- **ZATCA/Fatoora live onboarding** and **WhatsApp/SMS live sending** still require client credentials/providers.
- **Automatic flight tracking** remains a later integration; manual flight-time updates work.