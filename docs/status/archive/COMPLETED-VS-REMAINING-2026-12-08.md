> **ARCHIVED 19 Dec 2026 — superseded historical record, not current status.**
> Current docs: [docs/PROGRESS.md](../../PROGRESS.md) · [PDF-REPORT-AUDIT-2026-12-15.md](../PDF-REPORT-AUDIT-2026-12-15.md) · [FIX-PLAN-15-DEC-RETEST.md](../FIX-PLAN-15-DEC-RETEST.md) · [CONTRACT-VS-LIFECYCLE-COMPARISON-2026-12-19.md](../CONTRACT-VS-LIFECYCLE-COMPARISON-2026-12-19.md)

# SEUM Phase 2 — Completed vs Remaining

**Date:** 8 December 2026  
**Purpose:** Single canonical status report for what our side has completed and what is still left to build.  
**Verification level:** Code changes, focused unit tests, TypeScript checks, web production build, and direct Supabase data verification are complete. Full browser acceptance on `test.seumerp.com` is still pending.

---

## 1. Executive summary

- All **19 issues from the 3 Dec retest** are fixed in code or resolved by client decisions.
- The 4 Dec follow-up's high-priority items are addressed: upload security, dispatch rows, VAT consistency, invoice synchronization, required vehicles, and profitability.
- The client answered all open questions on 5 Dec. **No unanswered business questions remain.**
- Still to build: **ZATCA PDF/QR + Fatoora integration**, **invoice/payment journal posting**, **day/week/month dispatch timeline**, **complete Trip Settings UI**, **driver mobile experience**, **remaining execution features**, **AI Dispatch**, and **live deployment/browser verification**.

---

## 2. Completed work and test evidence

### Phase A — Security and data integrity

| Item | What is complete | Verification |
|------|------------------|--------------|
| Upload security | Removed public `/uploads`; added authenticated, tenant-authorized downloads and safe-filename checks | **7/7** upload-security tests |
| Stable leg regeneration | Matching by ID/srcId/autoSig preserves IDs, assignments, statuses, expenses, and history | **43/43** trip tests |
| Trip status from legs | Scheduled only when no leg started; In progress after a leg starts; Completed only when all active legs are done; manual cancellation preserved | **54/54** workflow tests; TR-2026-0033 corrected live |
| Phase A full verification | TypeScript and targeted suites passed | **91/91 targeted tests**; full suite has only pre-existing date failures |

### Phase B — Dispatch, vehicles, buffers, and profitability

| Item | What is complete | Verification |
|------|------------------|--------------|
| Upcoming dispatch list | Defaults to all legs from today onward with pagination; explicit ranges and Today/Today+2 remain | **9/9 backend**, **3/3 web** |
| Departure timing | 4 h international / 2 h domestic based on flight route; optional configured drive time | **23/23 web tests**; existing trips corrected live |
| Required vehicles | `ceil(pax ÷ usable seats)`; actual fleet types/seats backfilled; new/edited legs receive pax and required counts | **10/10 formula tests**; live fleet and trip data verified |
| Profitability | Uses selling/estimated revenue when no issued invoice exists; posted revenue takes precedence; includes allowances and agent/trip columns | **12/12 backend tests**; TR-2026-0034 profit **4,500 / 100%** live |
| Retired bus status | Retired is distinct from maintenance and remains disabled | **8/8 availability tests** |
| Suggest vehicles | Route, schema, API, and Assign-dialog action using actual fleet seats and conflict exclusion | **3/3 tests** |

### Phase C — Invoice and expense work (C1–C3)

| Item | What is complete | Verification |
|------|------------------|--------------|
| Draft invoice synchronization | Creates a missing draft on price set/change and updates auto-generated drafts; manual drafts and issued/paid invoices are protected | **6/6 pricing tests** |
| Priced SAR 0 repairs | Auto-generated drafts are repaired from current selling prices; new zero-price auto invoices are prevented | INV-2026-0020 corrected to **4,500 + 675 = 5,175** |
| Automatic VAT | VAT is calculated from per-company settings, including VAT-inclusive/exclusive behavior, instead of a free typed amount | **23/23 invoice tests** |
| Receipt validation and errors | 5 MB maximum, image/PDF only, clear server errors; upload failure keeps the form open with a visible message | Web **167/167** tests |

---

## 3. Full verification totals

| Gate | Latest result |
|------|---------------|
| Backend TypeScript | **PASS** |
| Backend full Jest suite | **713 passed, 8 failed (721 total)** |
| Backend failure analysis | All 8 are pre-existing hardcoded `2026-12-01` fixtures; no new regressions |
| Web TypeScript | **PASS** |
| Web Vitest | **167/167 passed** |
| Next.js production build | **PASS** |
| i18n validation | **4,049 keys checked; all present in EN and AR** |
| Graph knowledge graph | **2,259 nodes, 3,287 edges, 368 communities** |

---

## 4. Remaining work from our side

### R1 — ZATCA invoice PDF and integration (high)
- Add seller legal name, VAT number, address, and logo settings to invoice PDF generation.
- Generate ZATCA-compatible QR content and render it on tax invoices.
- Implement **both Phase 1 QR and Phase 2 Fatoora integration/clearance**, as the client explicitly required.
- Add configuration, error handling, XML/response storage, and tests for issued/paid invoices.

### R2 — Accounting journal posting (high/medium)
- Post revenue when an invoice is issued.
- Post receipts/payments when received.
- Use editable per-company account mappings with sensible defaults.
- Add idempotency so retries cannot duplicate journals and prepare backfill for existing invoices/payments.

### R3 — Day/week/month dispatch timeline (new client requirement)
- Add day, week, and month views to Daily Dispatch.
- Day view must be an hourly vehicle-availability timeline because a vehicle can serve several legs on the same day.
- Preserve existing filters, assignment actions, and upcoming pagination.

### R4 — Complete per-company Trip Settings UI
Build the admin screens for:
- Drive times between hotels/cities/airports and international/domestic airport buffers
- Rate cards by leg type, route, vehicle type, season, and agent
- Seasons and yearly dates
- Vehicle types, usable seats, and per-bus type/seat configuration
- Driver allowances, overnight rules, driving/rest limits, and block-vs-override policy
- Additional trip-form fields and company/invoice details
- Editable chart-of-account mappings with defaults

### R5 — Driver mobile experience
- Username/password login for drivers.
- Driver sees only their own legs.
- Leg status updates, pax actual, delay reporting, and expense/receipt submission.
- Mobile-responsive flow with EN/AR text.

### R6 — Remaining execution features
- Complete server-enforced leg status gates and variance handling.
- Finish expense approval/reject workflow and driver-submitted expense handling.
- Complete closing checklist/locking and full profitability/reporting views.
- Ensure live refresh works consistently on dispatch and trip pages.

### R7 — AI Dispatch  (new)
- Client confirmed AI Dispatch must be delivered; our side must choose Phase 2 or Phase 3 and provide an estimated delivery date.
- Scope: solver/proposed plan, WHY reasons, accept/replan, and audit.

### R8 — Verification hardening and deployment
- Replace hardcoded `2026-12-01` test fixtures so the full backend suite is green.
- Deploy backend and web to `test.seumerp.com`.
- Run the 3 Dec and 4 Dec retest checklists in the browser, including anonymous upload denial and oversized receipt rejection.
- Update the progress log only after real live results.

---

## 5. What the client will provide/configure (not open questions)

All decisions are answered. These are normal configuration/data tasks, not blockers for design:
- Company admin enters seller legal/VAT/address/logo details.
- Company admin maintains rate cards, seasons, drive times, seat tables, allowances, and account mappings.
- Client will add a complete test company later with valid drivers and vehicles.
- TR-2026-0033 assignments do **not** need restoration.
- External WhatsApp/SMS/email integrations are deferred; ZATCA is the exception and is required in this phase.

---

## 6. Documentation cleanup performed

The new canonical status references are:
- `docs/status/PROGRESS.md` — detailed implementation/test log
- `docs/status/archive/COMPLETED-VS-REMAINING-2026-12-08.md` — this report
- `docs/status/archive/SESSION-REPORT-2026-12-05.md` — latest full session report
- `docs/status/archive/PHASE-A-VERIFICATION-2026-12-05.md` — Phase A verification evidence
- `docs/status/archive/INDEPENDENT-FIX-PLAN-2026-12-05.md` — implementation plan for independent work

Removed as duplicated or superseded:
- `docs/PROGRESS.md` — two-line duplicate of the structured progress log
- `docs/status/WHATS_DONE.md` — outdated 2 Dec status
- `docs/status/WHATS_LEFT.md` — outdated 2 Dec remaining-work list
- `docs/status/PHASE2-DONE-VS-LEFT.md` — outdated 25 Nov done/left analysis
- `docs/operations/SESSION-SUMMARY.md` — superseded 28–30 Nov work summary
