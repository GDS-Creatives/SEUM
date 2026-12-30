# SEUM ERP — Trips & Assignment: 29 December Re-test — Fix Status & Test Guide

**Date:** 30 December 2026 (prepared for the **29 December 2026 re-test**)
**Scope:** The 8 new defects raised in the 29 December re-test (B32–B39).
**Status:** All 8 defects are **fixed and deployed** to `test.seumerp.com` on 30 December 2026. Use the steps below to verify each fix on the updated build.

> **Note:** The 29 December re-test was carried out on the previous build. The updated build is now live on `test.seumerp.com` — the test data from your report (TR-2026-0036, BK-2026-0005/0006, etc.) has been kept and repaired where needed (see B32/B39).

---

## 1. Summary

| # | Issue from the 29 Dec re-test | Status |
|---|---|---|
| B32 | Work order keeps the old pickup time after an accepted time change | Fixed |
| B33 | Hold vehicles returns 404 | Fixed |
| B34 | Timeline board picks a driver with an expired licence; cannot assign a leg that needs 2 vehicles | Fixed |
| B35 | The same group can be booked twice with no warning | Fixed |
| B36 | Free vehicles and drivers counters are wrong | Fixed |
| B37 | Assigning takes over 8 seconds | Fixed |
| B38 | Emails to the agent fail | Fixed — awaiting SMTP provider credentials on your side/server |
| B39 | Text details in PDFs and messages | Fixed |

Also confirmed closed by your report: B11, B23, B25–B31.

---

## 2. How to test each fix

### B32 — One consistent time everywhere after an accepted change
The accepted change on **TR-2026-0036-S1** (10:30 → 11:00) is repaired: the leg's pickup time, the order of reminders/driver page/bus screen and both PDFs now all use **11:00**. Accepting any future time/date change updates the pickup time and the trip start automatically.
1. Open **TR-2026-0036-S1** → **Work order PDF**: confirm it now shows **Version 3**, `Departure 11:00` and `Pickup time 10 Jan 2027, 11:00` (no 10:30).
2. Download the **Programme confirmation PDF**: confirm `Start time 11:00` (Version 4) and the leg departure 11:00.
3. Optional: request another small time change on a leg, accept it, and confirm every document/screen shows the new time once.

### B33 — Hold vehicles
`/api/v1/vehicle-holds` is now served. On a programme booking (e.g. BK-2026-0005/0006 or a new one), **Hold vehicles** creates holds with a countdown; **Extend** / **Release** work; a hold lowers availability for another booking and expires by itself.
*Check:* create a hold, run Check availability on another booking for the same date and see the reduced vehicles; release it and see availability return.

### B34 — Timeline board
1. Open **Daily Dispatch → Timeline board** for a day with a 2-vehicle leg (e.g. **10 Jan 2027**, TR-2026-0036-S1).
2. Drag the leg onto a free bus (e.g. **GHI 3456**). The board now takes the driver from the same turn-order list as the Assign window (skips expired/unavailable drivers) and saves a **partial assignment** ("1 of 2 assigned" — the leg stays in the list).
3. Drag the same leg onto a second bus: both slots are now filled and the assignment completes ("Assigned"/"Proposed").
4. Driver rows with expired licence/medical are shown **Unavailable** with the reason and are refused if used.

### B35 — Duplicate group warning
1. **Bookings → New Booking → Programme booking**: enter the same agent and any of the same group number (`TEST-004`), Nusuk number (`NSK-TEST-004`) or arrival flight (`SV 811`, 10 Jan 2027) as an existing booking.
2. Before saving, a warning lists the matching bookings with reasons: use **Open existing** to open it, **Create anyway** to save the new one, or **Cancel**.
3. **Import Bookings**: optional columns `group_no`, `nusuk_group_no`, `arrival_flight`, `arrival_date` are checked too; duplicate rows are skipped and listed with **Open existing** links.

### B36 — Free vehicles and drivers counters
1. Open **Daily Dispatch** for **10 Jan 2027**: Free drivers should now read **0 / 2** (Mohammed Ali is assigned, Ahmed Farouk's licence has expired), matching Check availability.
2. Switch to **Week** (or Month) with 10 Jan 2027 selected: the counters/stats now follow the selected day and are labelled **"Counters for 10 Jan 2027"**.
3. Switch to another day: the free counts update for that day.

### B37 — Fast assign / accept
Assigning a bus/driver and accepting a change request now respond immediately; document versions, notifications and emails are prepared in the background after the save. Please re-time **assign-slots** and **accept change request** on the live build (should be well under 2 seconds; reads are unchanged).

### B38 — Emails to the agent
- The message log now shows the provider's real error instead of "Email delivery failed".
- Emails now carry the PDF attached (programme confirmation for the agent; work order for the driver).
- On the current test server the SMTP account fields are empty, so the log shows **"SMTP credentials not configured (SMTP_USER / SMTP_PASS missing on server)"**.
- **Action needed:** please provide the SMTP provider credentials you want the test system to use (e.g. Gmail app password or a transactional email provider). Once configured on the server, **Resend** changes the row to **Sent** and delivers the email with the PDF attached.

### B39 — Text details in PDFs and messages
- PDFs (work order, programme confirmation, agent confirmation/manifest) now use a Unicode font that supports both English and Arabic, and the arrow prints as `->` (e.g. `Jeddah -> TEST4 Makkah Hotel`, Arabic hotel/driver names readable).
- The work order now prints the flight number and airline (e.g. `SV 811 · Saudia`) as well as terminal and landing time.
- Availability messages now read e.g. **"5 vehicles free (2 needed), 1 driver free (2 needed) on …"**.
- Driver turn order returns the real phone number (or blank, never the email) and drivers now have a **Base city** field (Drivers → Add/Edit driver; Mohammed Ali and Ahmed Farouk are set to Jeddah in the test data), so "based in the pickup city" applies.
- **Live Operations → Not closed**: a **Close all old legs (N)** button opens a reason box and cancels all earlier-day open legs in one step (assignments freed, stamped as cancelled by the company). Use it to clear the 50 old legs in one click.

---

## 3. Notes

- **B38 SMTP credentials** are the only item needing input from your side before the Resend → Sent path can be verified.
- Still without client UAT using dedicated logins: driver page (D1, D27, D28, D29), bus screen (D24, D26), agent portal (D9), second driver (D20), assignment approval (D17), closing a trip (D2), payments (D3), driving hours (D4). "Screen account" (Fleet → Vehicles) and "Portal login" (Customers) create those logins.
- Reference test data: **TR-2026-0036** (10–16 Jan 2027, 5 legs, S1/S2 2 vehicles with STU 9012 + Mohammed Ali), **BK-2026-0005** (confirmed), **BK-2026-0006** (duplicate draft), **TR-2026-0035-S5** completed.
