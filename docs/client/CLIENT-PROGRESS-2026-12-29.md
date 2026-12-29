# SEUM ERP — Trips & Assignment: 27 December Re-test — Missing Functionality Built & Test Guide

**Date:** 29 December 2026  
**Scope:** The missing-functionality list in section 2 of the 27 December 2026 re-test (D11–D29) and the D9 agent portal item. The defects raised in the same report (B11, B25–B31) were fixed in the previous update and are included in the same build.
**Status:** All items below are **built**. The updated build is ready to verify on `test.seumerp.com` once it is deployed. Nothing in this document should be read as "already live" until you confirm it on the updated build.

> **Note:** The 27 December re-test was carried out on the previous live build. Everything below is complete and awaiting verification on the updated build at `test.seumerp.com`.

---

## 1. Summary

| Group | Item | Status |
|---|---|---|
| Bookings | D11 One booking for the whole programme | Built |
| Bookings | D12 Check vehicle and driver availability before confirming | Built |
| Bookings | D13 Temporary hold on vehicles | Built |
| Bookings | D14 Programme templates | Built |
| Bookings | D15 Full details on each leg (mixed vehicles, stops, terminal, flights) | Built |
| Bookings | D16 Checks when saving, and import of a full programme | Built |
| Assignment / dispatch | D17 Propose and approve an assignment | Built |
| Assignment / dispatch | D18 Change an assignment with a reason and history | Built |
| Assignment / dispatch | D19 Timeline board with drag and drop | Built |
| Assignment / dispatch | D20 Second driver on a vehicle | Built |
| Assignment / dispatch | D21 Driver turn order | Built |
| Assignment / dispatch | D22 Dispatch filters and day counters | Built |
| Assignment / dispatch | D23 Work order + programme confirmation PDFs, automatic messages, log | Built |
| Screens | D24 Passenger screen inside the bus (Vehicle account) | Built |
| Screens | D25 Live operations screen by leg | Built |
| Screens | D26 Bus position from the bus screen or driver phone | Built |
| Driver | D27 Driver confirms he received the leg | Built |
| Driver | D28 Daily vehicle check by the driver | Built |
| Driver | D29 Driver page works without internet | Built |
| Agent portal | D9 Agent login, own bookings/trips, downloads, requests | Built |

---

## 2. Where to find the new screens

- **Users** — the role list now includes **Agent** (choose the agent company the login belongs to).
- **Daily Dispatch** — counters and filters at the top, **Timeline board** button.
- **Operations → Live Operations** — the new by-leg live screen (also in the sidebar).
- **Operations → Vehicle Check** — driver daily checklist + recent checks (office) + editable checklist for the company admin.
- **Fleet → Vehicles** — **Screen account** button per bus, and **Default driver / Default second driver** on add/edit.
- **Company Settings** — "Require assignment approval", receipt reminder/escalation hours, "Two-driver allowance policy", "Cancelled leg driver turn".
- **Agent Requests** — new office queue for agent booking/change requests (under Bookings & Customers).
- **Trip page** — per-leg details, template builder, Save as template, Check before confirming, programme confirmation PDF, work order PDF per leg, message log per leg (Resend on failed).
- **New Booking** — **Seat booking / Programme booking** switch.
- **New Trip** — programme template picker, flights/hotels rows with terminal, per-leg editor with mixed vehicles and stops.
- **Import Trips** — programme rows (one row = one draft programme with all legs) with duplicate warnings.
- **Vehicle screen** — a tablet signed in with a Vehicle account opens the full-screen passenger display only.

---

## 3. How to test each item

### Bookings

**D11 — One booking for the whole programme**
Bookings → New Booking → choose **Programme booking**. Enter the agent, group name/number, Nusuk group number, supervisor, flights, hotels, vehicles and price. Save as draft; open it and use **Check availability** / **Hold vehicles** / **Confirm booking**. Confirming creates the trip and all its legs and links both ways (the booking shows **Open Trip**, the trip shows the booking link). The bookings list shows the type, legs assigned / total (e.g. 2/4), arrival and departure dates and payment status. Seat booking remains separate for shuttle trips.  
*Check:* a confirmed group booking appears in Daily Dispatch with all its legs; booking and trip open each other.

**D12 — Check availability before confirming**
On a programme booking open **Check availability**. Each leg shows Available / Partly available / Needs partner vehicle / Not available, how many vehicles and drivers are short, the reason, and suggested alternatives (another time the same day, another date, another vehicle type, a partner vehicle). Confirming checks again; if there is a shortage the confirmation is refused unless a manager enters a written reason (recorded on the booking).  
*Check:* with 5 buses free, two programmes that each need 3 buses at the same time cannot both be confirmed without a recorded reason.

**D13 — Temporary hold on vehicles**
On a programme booking choose **Hold vehicles**. Holds start at the default time (120 minutes; default and maximum are in Company Settings), show a countdown, can be **Extended** or **Released**, count against availability for other bookings and release themselves when the time ends. Confirming the booking converts its holds.  
*Check:* a hold reduces availability for others and frees it by itself when the time ends.

**D14 — Programme templates**
Trips → New Trip shows **Programme Template**: Full Programme (arrival, Makkah ziyarah, intercity, Madinah ziyarah, departure), Arrival Only, Departure Only, plus any saved templates. Enter flights, hotels, start date and passengers, then **Build legs from template** — the legs are created from the flights and hotels. **Rebuild** keeps legs you edited by hand. On any trip page use **Save as template** to reuse it later.  
*Check:* a new 5-leg programme is created from a template by entering only flights, hotels and passengers.

**D15 — Full details on each leg**
New Trip starts with one flight row, one hotel row and the legs section. Each flight row has a **terminal** and passenger count; several arrival or departure flights are allowed. Each leg has passengers, luggage, special requests, ordered stops (add / remove / move up/down), pickup point, pickup map link, flight terminal, and **Vehicles** rows with mixed types (e.g. **1 Bus + 1 Hiace** for arrival, **2 Buses** for intercity). When assigning, the Assign dialog asks for exactly those vehicle types and slots.  
*Check:* a 60-pax trip has 1 Bus + 1 Hiace on arrival and 2 Buses on intercity, and Assign asks for exactly those.

**D16 — Checks when saving + programme import**
Saving a trip warns when the same agent already has the same group number, Nusuk number or arrival flight and date, with a link to open the existing trip or continue anyway. **Check before confirming** on the trip page lists anything missing on each leg and refuses wrong order (a leg starting before the previous one ends, arrival pickup before the flight lands, a departure leg after take-off). If two users edit the same trip, the second save is refused with the name of who changed it. Import Trips accepts a programme row (group, Nusuk, supervisor, flights, hotels, pax, vehicle type/count) and opens one draft programme with all its legs; uploading it again shows the duplicate warning with **Import anyway**.  
*Check:* uploading one row with 2 flights and 2 hotels gives a draft with all its legs; uploading it again shows the duplicate warning.

### Assignment and dispatch

**D17 — Propose and approve an assignment**
In Company Settings turn on **Require assignment approval**. A dispatcher assigning a leg now creates a **proposal**: the bus and driver are held for others, the driver is not notified yet. Managers see **Pending assignment approvals** in Daily Dispatch with each proposal's conflicts; **Approve** (checks conflicts again at that moment and tells the driver only now), **Reject** (reason required) or **Withdraw**. Turn the setting off to assign directly as before.  
*Check:* a dispatcher's proposal appears in the manager's approvals list and reaches the driver only after approval.

**D18 — Change an assignment with reason and history**
Open **Edit** on an assigned leg, change the bus or driver (or second driver) and enter a **Reason for change** (driver apology / breakdown / office decision / other) — it is required. On a leg with an approved assignment use **Request change** to propose a new date, time, passengers, pickup point or route: you see old vs new side by side and the old values stay in force until the request is **Accepted** (or **Rejected** with a note). Cancel one leg with a reason; it shows who cancelled it (company or agent) and frees its bus and driver. **History** on a leg lists who proposed, approved, replaced or cancelled, when and why.  
*Check:* replacing a driver keeps the old assignment in the history with its reason, and the new driver sees the leg.

**D19 — Timeline board with drag and drop**
Daily Dispatch → **Timeline board**. The board shows one day across 24 hours with a row per bus and per driver, blocks for legs, maintenance and driver leave, conflict highlights, a current-time line and a list of unassigned legs. Drag a leg onto a bus or driver row to assign it; depending on whether approval is required you get "Assigned" or "Proposed — waiting for approval". A refused drop shows the reason (bus busy, maintenance, not ready, wrong vehicle type, driver on leave, etc.). Drag a proposed block onto another bus to move the proposal. Empty days offer the nearest day that has legs.  
*Check:* a dispatcher can assign a leg by dragging it onto a free bus, and a drop on a busy bus is refused with the reason.

**D20 — Second driver on a vehicle**
In the Assign dialog each slot has an optional **Second driver** (checked like the first driver: licence, leave, conflicts, hours). On Fleet → Vehicles set a **Default driver** and **Default second driver** for a bus — they fill in when that bus is chosen. In Company Settings choose the **Two-driver allowance policy**: split between both drivers, full for both, or first driver only. Dispatch shows both drivers and a received / not received chip for each; both drivers see the leg on their page; the work order PDF lists both drivers.  
*Check:* an overnight leg shows both drivers in Dispatch, on the work order and on each driver's page.

**D21 — Driver turn order**
The driver list in the Assign dialog is ordered by turn: drivers based in the pickup city first, then the longest since their last leg, then the fewest legs — each row shows its position and the reason (e.g. "#1 Based in Jeddah · 5 days since last leg"). Unavailable drivers are shown disabled with the reason. Choosing a different free driver opens an optional **Skip reason** and records who was skipped, by whom, and why. In Company Settings choose whether a cancelled leg gives the driver his turn back or keeps the turn used.  
*Check:* Assign lists drivers in turn order, and choosing another driver is recorded.

**D22 — Dispatch filters and day counters**
Daily Dispatch shows clickable counters for the day: All, Unassigned, Partly assigned, Waiting approval, Conflicts, In progress, Completed — one click shows only those legs. Filter by leg type, city and agent; search by group, leader, driver, plate, trip or leg number. **Free vehicles** and **Free drivers** are shown with the shortfall for the day. On an empty day buttons jump to the nearest earlier or later day that has legs.  
*Check:* one click shows only the unassigned legs of the day, and the counters match the list.

**D23 — Work order + programme confirmation PDFs, automatic messages, log**
On a trip page download the **Programme confirmation PDF** (all legs with bus and driver) and on each leg the **Work order PDF** (time, pickup, destination, flight, group, leader's phone, bus, drivers, passengers — no prices). Both are versioned: changing a leg's time or assignment issues **Version 2** and replaces the old one. Automatic messages go to the driver(s) and the agent on approval, time change, bus/driver change and cancellation, in Arabic or English, with a link to the right PDF (the driver gets the work order, the agent gets the programme confirmation). Each leg has a **Messages** panel showing sent / failed, recipient, version and time, with **Resend** on failed rows; the same event is never sent twice.  
*Check:* changing a leg's time issues version 2 of its work order and sends one message to the agent and one to the driver.

### Screens and vehicle position

**D24 — Passenger screen inside the bus**
Fleet → Vehicles → **Screen account** on a bus creates a login tied to that bus (email + password). Signing in with that account opens only the full-screen passenger screen and stays signed in. It shows, in Arabic and English together, the company name and logo, bus plate, driver(s), trip number, group, flight, from/to, arrival time, time left with a progress bar, a live map and the clock. It picks the running leg by itself, or the next leg from one hour before its time; with no trip it shows a welcome message. It refreshes every 10 seconds and sends the bus position from the device GPS. After 2 minutes offline it hides the trip and shows a notice with the time of the last update. It never shows prices, phone numbers or internal notes. Moving the account to another bus moves the screen to that bus's trip.  
*Check:* a tablet signed in as STU 9012 shows its running leg and changes to the next leg with nobody touching it.

**D25 — Live operations screen**
Operations → **Live Operations**. The screen lists by leg: **Running now**, **Late** (pickup time passed and not started, with the minutes late), **Next 2 hours** and **Unassigned**, plus **Not closed** for earlier-day legs still open. Each row shows the bus, the driver with a call button, the last position with its age and the time left. It refreshes every 30 seconds.  
*Check:* a leg that passes its pickup time without starting appears in "Late" within a minute, and TR-2026-0035-S5 appears as not closed.

**D26 — Bus position from the bus screen or driver phone**
Positions are accepted from the vehicle screen and from a driver's phone while a leg is running; inaccurate points are ignored. The screen and Live Operations show the age of the last position and the position source.  
*Check:* a phone or tablet on a running leg puts the bus position on the live screens.

### Driver

**D27 — Driver confirms he received the leg**
On the driver's schedule page each new or changed leg has a **Received** button; tapping it saves the time. Changing the leg's time, pickup point or bus asks for it again. Dispatch shows **Received / Not received** for each driver on the leg. A reminder goes to the driver at the configured hours before pickup; if still not received, the office gets an alert at the escalation hours. Both thresholds are in Company Settings (0 disables a step).  
*Check:* a leg the driver has not confirmed is marked in Dispatch and raises one alert before pickup.

**D28 — Daily vehicle check by the driver**
On the driver page open **Vehicle Check** before the first leg: the checklist (tyres, brakes, lights, air conditioning, doors, fire extinguisher, first-aid kit, cleanliness, odometer) has Pass / Fail for each item. A failed item needs a note and a photo and opens a maintenance request. A critical item (brakes by default) takes the bus out of assignment until the workshop clears the check; the office can clear it from **Recent checks** on the same page. The bus's status updates in Fleet → Readiness. The company admin can edit the checklist items (add/remove, mark critical, EN/AR labels) at the bottom of the Vehicle Check page.  
*Check:* a failed brake check removes the bus from the Assign list and shows its next legs as needing another bus.

**D29 — Driver page works without internet**
Open the driver schedule once while online so today's and tomorrow's legs are saved on the phone, then go offline: the legs stay readable with an "Offline — showing saved schedule" banner. Status buttons, passenger counts and expenses are saved on the phone with the real time and listed under **Waiting to send**; the driver sees what is still waiting (Waiting / Failed / Conflict). When the connection returns the queue is sent once automatically; if the office changed the leg meanwhile, the item is marked **Conflict** with the reason and is not sent — the driver can discard it.  
*Check:* a leg run in airplane mode shows the correct step times in the office after reconnecting, with nothing sent twice.

### Agent portal

**D9 — Agent login, own bookings/trips, downloads, requests**
Users → Add/Edit user now offers **Agent**; pick the agent company the login belongs to. That login opens only the Agent Portal: own **Bookings** (status, group, legs assigned/total, arrival/departure, payment), own **Trips** and legs (live status, bus and driver), **Requests**, **Invoices** and **Payments**. Download the **Programme confirmation PDF** from a booking/trip, leg manifests and invoices. The agent can send a **New booking request** or a **Change request**; it appears in the office queue **Agent Requests** for approval or rejection with a note (approving a new booking request creates a draft booking for the agent). Another agent's trip link is refused.  
*Check:* an agent sees only his own trips, and another agent's trip link is refused.

---

## 4. Notes and known limits in this delivery

- **Work order and programme confirmation PDFs** are formatted in English. The automatic message text is sent in Arabic or English, and the email version carries a download link to the PDF.
- **Automatic messages** are delivered as in-app notifications and email (with the PDF link). SMS/WhatsApp delivery still depends on the external provider credentials.
- **Programme import** accepts Excel/CSV rows (with flights and hotels in the row); an agent PDF upload is not part of this delivery.
- **Availability check** covers vehicles, drivers, maintenance, leave, documents, existing assignments and unassigned confirmed legs, and combines the legs of the same programme; intercity travel-time and driving-hour buffers remain enforced at assignment time.
- **Live Trips map:** the current build exposes the bus position, its age and source from the bus screen/phone for the live screens; the separate Live Trips map page was not redesigned in this delivery.

---

## 5. Reference test data on `test.seumerp.com`

- **TR-2026-0035** — 5 legs; leg **S5** (24 Dec, started, STU 9012 + Mohammed Ali) is useful for D25 "not closed" / running checks; legs S1/S3/S4 are overdue unassigned examples for D25 "Late".
- **STU 9012** — use for D24 (Vehicle account + passenger screen) and D20 (default drivers).
- **TR-2026-0034** — second trip with open legs for D19/D22 board and counter checks.

---

## 6. Still needs a live check

- **Deployment itself:** none of the items above should be treated as live until the updated build is deployed and verified on `test.seumerp.com`.
- **Real phone/tablet checks:** the Vehicle passenger screen on a 16:9 tablet (D24), GPS position from a real phone (D26), airplane-mode offline queue (D29) and a dual-driver overnight leg (D20/D27) are best confirmed on real devices after deployment.
- **ZATCA/Fatoora live onboarding** and **WhatsApp/SMS live sending** still require client credentials/providers.
