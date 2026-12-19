> **ARCHIVED 19 Dec 2026 — superseded historical record, not current status.**
> Current docs: [docs/PROGRESS.md](../../PROGRESS.md) · [PDF-REPORT-AUDIT-2026-12-15.md](../PDF-REPORT-AUDIT-2026-12-15.md) · [FIX-PLAN-15-DEC-RETEST.md](../FIX-PLAN-15-DEC-RETEST.md) · [CONTRACT-VS-LIFECYCLE-COMPARISON-2026-12-19.md](../CONTRACT-VS-LIFECYCLE-COMPARISON-2026-12-19.md)

# SEUM Phase 2.1 & 2.2 — Verification Gate Checklist

**Rule:** Nothing moves to Phase 2.3 or 2.4 until every item below passes on `test.seumerp.com` (Company Admin, Demo Transport Co), tested end-to-end with screenshots.

**Test account:** `admin@demotransport.com` (Company Admin, Demo Transport Co)

---

## Phase 2.1 — Dispatch & assignment (fixes from 28 Nov retest)

### P-2.1-1 Assign button opens dialog, not trip page
**Client issue #1 (CRITICAL)** — In Daily Dispatch, clicking Assign on any leg previously navigated to the trip page.

| Step | Action | Expected |
|------|--------|----------|
| 1 | Open Daily Dispatch; confirm at least one unassigned leg row | Leg row visible with Assign button |
| 2 | Click the **Assign** button on a leg row | Assign dialog opens and **stays open**; no navigation to trip page |
| 3 | Click a status button (Scheduled/En route/Completed) on the same row | Status dialog/action works; page does not navigate |

**Pass:** Dialog opens and stays; no trip-page navigation.

### P-2.1-2 Assign dialog is styled, not plain text
**Client issue #2 (CRITICAL)** — Dialog previously rendered as unstyled plain text at bottom of page.

| Step | Action | Expected |
|------|--------|----------|
| 1 | Open the Assign dialog from a leg row | Dialog is a centered modal with backdrop, not text at page bottom |
| 2 | Bulk assign from trip page | Bulk dialog is a styled modal |

**Pass:** Both dialogs render with layout (fixed inset-0 z-50 flex equivalent), readable text, working select dropdowns.

### P-2.1-3 Assign-slots API works (no 404)
**Client issue #3 (CRITICAL)** — `POST /api/v1/trip-legs/{id}/assign-slots` returned 404.

| Step | Action | Expected |
|------|--------|----------|
| 1 | In Assign dialog, pick a bus + driver for the leg | Save succeeds (2xx), dialog closes, row refreshes showing assigned bus/driver |
| 2 | Browser network tab | Call goes to `/api/v1/operations/trip-legs/{id}/assign-slots` (NOT `/api/v1/trip-legs/...`) |

**Pass:** Save returns success; correct `/operations/` URL used.

### P-2.1-4 Bulk assign uses correct driver ID
**Client issue #4 (CRITICAL)** — Bulk dialog loaded drivers from `/drivers` (ID `c950d0cd…`) but API expected `/operations/drivers/availability` ID (`ed996d53…`) → "Driver not found".

| Step | Action | Expected |
|------|--------|----------|
| 1 | Open Bulk assign on a trip with multiple legs | Driver list populated from availability endpoint |
| 2 | Select a driver shown as Available; bulk assign | Save succeeds — no "Driver not found" error |
| 3 | Select a driver shown as Busy / On Leave / Expired license | Driver option is disabled, cannot be selected |

**Pass:** Bulk assign saves with availability-endpoint driver IDs; blocked drivers disabled.

### P-2.1-5 Server rejects maintenance / retired / expired-document buses
**Client rule #5 (HIGH)**

| Step | Action | Expected |
|------|--------|----------|
| 1 | Find a bus with status maintenance / out_of_service / document_expired | Bus appears in availability list as blocked |
| 2 | Try to assign that bus to a leg | API rejects with clear message ("Bus X cannot be assigned — in maintenance" etc.) |

**Pass:** Blocked buses cannot be assigned; clear error message.

### P-2.1-6 Server rejects extra vehicles and past legs
**Client rule #6 (HIGH)**

| Step | Action | Expected |
|------|--------|----------|
| 1 | Leg requires 1 vehicle; try to fill 2 slots | Rejected unless override reason given |
| 2 | Leg dated in the past; try to assign | Rejected unless override reason given |
| 3 | Provide override reason | Assignment allowed, reason audited |

**Pass:** Extra vehicles blocked without override; past legs blocked without override.

### P-2.1-7 Driver availability status correct
| Step | Action | Expected |
|------|--------|----------|
| 1 | Driver with conflicting leg on same date/time | Shows "Busy: TR-…-S3" with conflicting leg serial |
| 2 | Driver on approved leave | Shows "On Leave", cannot be selected |
| 3 | Driver with expired license | Shows "License expired", cannot be selected |

**Pass:** Status badges correct; blocked drivers disabled in dropdown.

---

## Phase 2.2 — Program, pricing & invoicing (backend built, NOT screen-verified)

### P-2.2-1 Program status flow: Draft → Quoted → Confirmed
**Spec Module A4 / B gates**

| Step | Action | Expected |
|------|--------|----------|
| 1 | Create a trip program with legs | Status = Draft |
| 2 | Move to Quoted without price | Rejected (needs vehicle type/count + price) |
| 3 | Enter price; move to Quoted | Status = Quoted; draft invoice created |
| 4 | Move to Confirmed without agent link | Rejected ("Linked agent required") |
| 5 | Link agent; move to Confirmed | Status = Confirmed; invoice draft shows per-leg lines + 15% VAT; legs appear in Daily Dispatch |

**Pass:** Gates enforced on server; Confirmed legs visible in Dispatch.

### P-2.2-2 Invoice is never SAR 0
**Client rule — "invoices stay at SAR 0" was a core complaint**

| Step | Action | Expected |
|------|--------|----------|
| 1 | Trip with unpriced leg (no rate card) | Leg flagged "Unpriced"; Confirmed blocked |
| 2 | Try to issue invoice with total 0 | Issue disabled |
| 3 | Price all legs; issue invoice | Total > 0; invoice locked; e-invoice generated (QR per client ZATCA phase) |

**Pass:** Cannot confirm with unpriced leg; cannot issue SAR 0 invoice.

### P-2.2-3 Per-leg invoice lines with 15% VAT
| Step | Action | Expected |
|------|--------|----------|
| 1 | View draft invoice for a confirmed trip | One line per leg: leg serial, route, date, qty=vehicles, unit price, VAT 15% |
| 2 | Change a leg (add vehicle) before issue | Draft refreshes automatically |

**Pass:** Per-leg lines correct; VAT 15%; draft updates on trip change.

### P-2.2-4 Payment recording
| Step | Action | Expected |
|------|--------|----------|
| 1 | Record partial payment against issued invoice | Status → Partially paid |
| 2 | Record full payment (>= total) | Status → Paid; agent balance updated |

**Pass:** Invoice status transitions correctly.

---

## Gate decision

| Check | Result |
|-------|--------|
| All P-2.1-1 through P-2.1-7 pass on test.seumerp.com | ☐ |
| All P-2.2-1 through P-2.2-4 pass on test.seumerp.com | ☐ |
| Screenshots saved for each passing item | ☐ |

**If all pass → Phase 2.3 (execution, driver mobile, expenses) can begin.**
**If any fail → fix that item first; do not proceed.**

Phase 2.4 (trip page buttons, closing checklist, profitability, reports) must NOT start until Phase 2.2 is gate-passed, because profitability/closing figures depend on real invoicing.
