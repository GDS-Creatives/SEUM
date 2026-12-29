# 27 December client re-test — code fix plan

Source: `SEUM-Trips-Retest-27-Dec-2026.pdf` (14 pages — re-test of the 21 Dec report + missing functionality).
Baseline: `main` at `8ab47b7` (the Dec 23 build the client tested). Bug-fix commits: `7ddf712`..`33c296f`. Missing-functionality feature commits: `9b5c94a`..`41926d3` (see `FEATURES-27-DEC-2026.md`).

## Verification convention

- **Code fixed** means implementation + targeted automated tests at current HEAD, then full backend/web regression, both `tsc --noEmit`, `i18n:check` and the web production build.
- **Live verified** is separate. The new build is **not deployed** to `test.seumerp.com` yet.

## 1. Defects fixed (all code-fixed at `33c296f`)

- [x] **B11 (HIGH) — "Uploaded files open without a login".** The 27 Dec report shows `/uploads/7611ab3f…` served 200 with `Cache-Control: public, max-age=0` (Express `res.sendFile`'s default). Live probe on 28 Dec: an anonymous request to the exact receipt on `api.seumerp.com/uploads/7611ab3fd2406fb84b1237358947c81b` returns **401** (random/missing names also 401) and `test.seumerp.com/uploads/...` returns Next.js 404 — so the reported 200 most likely came from a browser request carrying the login cookie or an older build. Hardened anyway: `downloadUpload` sets `Cache-Control: private, no-store` before `sendFile`. **Commit `7ddf712`.** Tests: `uploads-security` 12/12 (asserts the header).
- [x] **B25 (HIGH) — "The office cannot finish a leg that is en route".** Server flow is `scheduled/assigned → en_route → at_pickup → picked_up (paxActual) → completed`; Dispatch only offered 4 buttons and never the intermediate steps. Dispatch now shows the next valid action per status, collects `paxActual` inline for "Picked up" and a cancel reason inline, hides invalid transitions, and keeps refusals under the row. Delayed legs use the real `preDelayStatus` from the API (`listDispatchLegs` payload maps `pre_delay_status`). Wording fixed: `Cannot move an en route leg to completed.` **Commit `35798d2`.** Tests: web dispatch 23/23 (2 files), `trip-leg-workflow` 57/57, `dispatch-legs` 12/12.
- [x] **B26 (MEDIUM) — "Complete Trip is refused with no message".** `performAction` read `json.message` (API errors live in `error.message`) and used `alert()`. It now stores the server message and renders it as a `role="alert"` box under the trip actions; when `complete` fails the open legs (code, route, date, status) are listed. The "Open in Dispatch" link now carries `&legId=`. **Commit `c1727ad`.** Tests: trip detail page 22/22.
- [x] **B27 (LOW) — "Bus shows 'Available' while its leg is en route".** Dispatch now fetches bus availability per leg date (capped at 10 dates), active leg statuses force **In use**, and a leg's own scheduled bus no longer shows "Busy" (self-conflict suppressed). **Commit `35798d2`.** Tests: dispatch page 23/23.
- [x] **B28 (HIGH) — "New Booking offers past trips and shows a group trip as empty".** `GET /operations/trips?bookable=true` returns only `scheduled` trips with `scheduled_date >= CURRENT_DATE` and no `actual_start_time`; `origin/destination` derive from the first/last non-cancelled leg (no more "null → null"). Seat availability counts the trip's group passengers (manifest `trip_passengers` → `trips.no_of_pax` → `groups[].noOfPax`) as occupied on the lowest free seats; `getTripAvailability` returns `groupPax`. `createBooking` / availability refuse started, completed, cancelled or past trips; `updateBooking` stays allowed on any trip (`enforceBookable=false`) and excludes the edited booking's own seats from the group fill. New Booking page sends `bookable=true`, filters defensively and shows trip number/title/route/date/bus; waitlist keeps an all-trips list (`tripService.all`). **Commit `2c5ad75`.** Tests: `bookings.test` 29/29, `trips.test` 53/53, web `NewBookingPage` 6/6.
- [x] **B29 (MEDIUM) — "'Open in Dispatch' opens an empty list".** Dispatch reads `?tripId=&legId=`, fetches the trip, opens on the leg's date (target leg → earliest open leg → first leg → trip date), filters **server-side** by `tripId` (existing `listDispatchLegs` filter), highlights the row in week/day/month views, and shows a filter banner with a Clear filter action. **Commit `35798d2`.** Tests: dispatch page 23/23.
- [x] **B30 (MEDIUM) — "Edit Leg Assignment does not show the partner vehicle".** `LegAssignModal` renders partner rows as read-only filled slots marked **Partner** (plate, company, partner driver), counts them for override/capacity warnings and excludes them from submitted slots/duplicates/suggestions. `assignLegSlots` counts existing partner rows toward required/too-many vehicles and capacity, and its delete now preserves partner rows (`partner_vehicle_id IS NULL`). Submitting zero own-fleet slots is allowed (`bulkLegAssignmentSchema.slots` min 0 + delete-only branch) so the last own-fleet bus can be removed on a partner-covered leg. **Commit `0ddc708`.** Tests: `assign-slots` (+performance), `partner-vehicles` 13/13, web `LegAssignModal` 11/11.
- [x] **B31 (MEDIUM) — "No alert for legs without a driver".** New `unassignedLegAlertService` job (boot + every 15 min in `index.ts`): per active tenant with `unassignedAlertHours > 0` (0 disables), finds open legs with no driver/partner driver whose effective pickup (`pickup_at`, else `leg_date + departure_time` in `Asia/Riyadh`) is within the alert window — including overdue legs up to 14 days back — and alerts active `company_admin` + `operations_manager` users **once per leg per recipient** (per-recipient dedupe lets partial failures retry) with a link to `/dashboard/trips/dispatch?tripId=…&legId=…`. Message shows the effective pickup clock. Notification list + bell render internal links; `POST /notifications` is now admin-only with a recipient-tenant check and internal-path validation. **Commit `33c296f`.** Tests: `unassigned-leg-alert` 12/12, `notification-create` 4/4, NotificationsPage 3/3. Configured-DB read-only smoke: 5 overdue unassigned legs found (TR-2026-0035-S1/S4/S3, TR-2026-0034-S4/S5) and 2 recipients, 0 already notified.

The client also confirmed fixed on 27 Dec: **B21, B22, B24, B12, B17**; improved: **B10** (11.8 s → 2.4 s), **B16** (mostly 0.4–0.5 s); **B20** partial (`en_route` set correctly).

### Review follow-up (same pass)

A fresh-context review of the full diff flagged 2 major + several minor items; all were fixed before the commits:
- B29 trip filter is now server-side (pagination wasn't safe client-side) and highlights in day/month views.
- B28: `updateBooking` seat edits no longer blocked by the bookable checks; group-seat fill reserves the edited booking's own seats (no self-conflict).
- B25: dispatch payload now exposes `preDelayStatus` so delayed legs get the correct next step.
- B30: empty own-fleet submission supported (removing the last own-fleet bus).
- B27: own scheduled leg no longer shows "Busy".
- B31: per-recipient dedupe, message uses effective pickup time; `POST /notifications` hardened.
- Waitlist trip filter no longer limited to bookable trips; notification links reject backslashes; `tripId` URL-encoded.

## 2. Missing functionality — built 29 Dec 2026 (D9, D11–D29)

The client's 27 Dec report listed 24 items as missing features (separate scope/estimate from the bug fixes above). **All of them are now built at code level** — implementation details, endpoints, review follow-up and verification are in `docs/status/FEATURES-27-DEC-2026.md`. Summary of scope:

| Group | Items |
|---|---|
| Bookings (6) | D11 whole-programme booking (booking builds all legs, statuses draft→confirmed→in progress→completed, links trip both ways); D12 check vehicle/driver availability for the programme before confirming (shortage warning, alternatives, override with permission + reason); D13 temporary holds on vehicles (default 2 h, countdown/extend/release, counts in availability); D14 programme templates (full programme/arrival only/departure only, save as template); D15 per-leg details (pax, luggage, special requests, stops, pickup point/map link, mixed vehicle types per leg, flight terminal, several flights per group); D16 save checks (duplicate group/agent/Nusuk/flight warnings, leg-order validation, concurrent-edit conflict, import a full programme from one row/PDF) |
| Assignment / dispatch (7) | D17 propose-and-approve step (two permissions, approvals list, conflict recheck, notify after approval, optional direct assign); D18 change assignment with reason + history (replace bus/driver with reason, change requests for approved legs, cancel one leg with reason, history per leg); D19 24-hour timeline board with drag & drop (per-bus/driver rows, drag to assign/propose, checks on drop with explanation, maintenance/leave/conflicts); D20 optional second driver per slot (checks, default pair per bus, allowance rule); D21 driver turn order (city/last-leg/fewest-legs ordering, skip recording, cancelled-leg turn return); D22 dispatch filters + day counters (unassigned/partly assigned/waiting approval/conflicts/in progress/completed; type/city/agent filters; group/driver/plate search; free counts; empty-day nearest-day buttons); D23 work order + programme confirmation PDFs (versioned, per leg/agent), automatic messages on approval/time/bus-driver change/cancel with PDF attached, message log per leg |
| Screens (3) | D24 passenger screen inside the bus (vehicle account tied to one bus, full-screen AR+EN, auto-picks running/next leg, 10 s refresh + GPS, offline notice, no prices/phones); D25 live operations screen by leg (running now / late / next 2 h / unassigned, call button, last position, not-closed mark, 30 s refresh); D26 bus position from the bus screen/driver phone GPS (ignore inaccurate points, age of last position, fallback to schedule after 5 min) |
| Driver (3) | D27 driver confirms receipt of leg (Received button, re-request on change, Dispatch shows received/not received, reminder + office alert); D28 daily vehicle check by driver (editable checklist, failed item note+photo+maintenance request, critical item takes bus out of assignment, updates Readiness); D29 driver page offline (readable legs, queued status/pax/expenses with real times, conflict instead of overwrite) |
| D9 | Agent portal — code exists since 17 Dec (agent role, `/api/v1/agent`, `/dashboard/agent`, portal-login provisioning on Customers page), but the Users role picker only offers `company_admin` + `operations_manager` (`ASSIGNABLE_ROLES`), so the client sees **no agent account in the role list**. Needs a product decision on exposing/provisioning agent logins. |

Client's suggested priority if building: **D11, D12, D17, D24, D27** first.

## 3. Carried-over untested items (please re-verify on the updated build)

- **B23** (partial day-plan proposal) — needs a future-dated trip (all test legs were past on 27 Dec).
- **B20 completion / D2 close trip** — blocked by B25 (now fixed).
- **B19** VAT on trip estimate; **bus/driver conflict checks**; **driving hours & rest**; **driver page with a driver login (D1)**; **flight-clash warning**; **Super Admin C1/C2**; **D10 report figures**; **D3 payments**; **D4 driving hours**.

Note: test data changed by the client on 27 Dec — TR-2026-0035-S5 assigned STU 9012 + Mohammed Ali (override "TEST - one vehicle override") and started; leg and trip En Route.

## 4. Final verification at `33c296f`

- **Backend:** 92 suites, **1058/1058** tests passed.
- **Web:** 46 files, **336/336** tests passed.
- Both `tsc --noEmit` pass; `i18n:check` passes (4,760 calls, all keys EN+AR); web production build passes.
- Configured-DB read-only smoke for the B31 alert SQL passed (5 overdue unassigned legs, 2 recipients, 0 notified so far).
- `graphify update .` run.
- **Live deployment + UAT on `test.seumerp.com` still pending** (not deployed yet; nothing above is claimed live).

## 5. Final verification after 27 Dec features + review fixes (`41926d3`)

- **Backend:** 112 suites, **1445/1445** tests passed.
- **Web:** 56 files, **477/477** tests passed.
- Both `tsc --noEmit` pass; `i18n:check` passes (176 files, 5,486 calls, all keys EN+AR); web production build passes.
- Phase 25 migration (`migrate:phase25`) applied idempotently to the configured DB (10 new tables + additive columns/indexes + `vehicle` role).
- Fresh-context review of the feature diff found 15 issues (double-confirm race, stale change-request merge, role-scoped document access, dual-driver receipts, vehicle-check photo ownership, agent-request approval race, programStatus bypass, multi-critical clear, programme availability overlay, assignment removal reason/history, offline expense idempotency, second-driver revalidation at approval, explicit leg-field clearing, cancelled-trip board filter, import numbering lock) — all fixed in `41926d3` with tests.
- Real-browser smoke on local production build (Company Admin): New Booking programme toggle, New Trip template picker, Dispatch free stats + Timeline board link, Timeline board grid + empty-day nearest-day button, Live Operations counts, Daily Vehicle Check, Users Agent role, Fleet Vehicles + new nav items; no page network errors beyond favicon 404.
- **Live deployment:** completed 29 December 2026 — `test.seumerp.com` updated from `8ab47b7` to `0484111`, build succeeded, migrations `phase22`–`phase25` applied successfully, PM2 restarted, live smoke passed (see `DEPLOY-2026-12-29.md`). Client UAT and real-device checks remain to be confirmed on the live build.
