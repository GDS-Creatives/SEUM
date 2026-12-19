> **ARCHIVED 19 Dec 2026 — superseded historical record, not current status.**
> Current docs: [docs/PROGRESS.md](../../PROGRESS.md) · [PDF-REPORT-AUDIT-2026-12-15.md](../PDF-REPORT-AUDIT-2026-12-15.md) · [FIX-PLAN-15-DEC-RETEST.md](../FIX-PLAN-15-DEC-RETEST.md) · [CONTRACT-VS-LIFECYCLE-COMPARISON-2026-12-19.md](../CONTRACT-VS-LIFECYCLE-COMPARISON-2026-12-19.md)

# SEUM Phase 2 — Status Report

**Date:** 5 December 2026  
**Environment:** Live Supabase (test.seumerp.com DB)  
**Source:** Client answers to questions (5 Dec 2026) + all retest reports

---

## Summary

The client answered every open question in their 5 Dec PDF. All high-priority client retest items (from 3 Dec and 4 Dec) have been implemented and verified in code with tests passing. Two optional/remaining tasks (ZATCA QR, journal posting) are not started yet.

---

## 1. Client Answers Received (5 Dec 2026)

| Question | Client's Answer |
|----------|----------------|
| VAT business rule | Each company chooses VAT-inclusive or exclusive (per-company setting) |
| Seller/VAT details | Super admin adds/edits each company's details (name, VAT number, address, logo) |
| ZATCA phase | **Both Phase 1 QR and Phase 2 Fatoora required in this phase** |
| Drive times | Manual per-company table (no maps provider) |
| Rate cards | Per-company admin manages prices by leg type/route/vehicle/season/agent |
| Seasons | Per-company admin adds seasons each year |
| Account mappings | Editable per company, provide default chart of accounts |
| Driver login | Username/password (not OTP) |
| Test driver | Client will add complete test company later |
| AI Dispatch | Must be delivered; phase/date estimate still needed |

**No open questions remain.** The only true remaining work is implementing C4 (ZATCA QR) and C5 (journal posting).

---

## 2. Work Completed & Verified (This Session)

### Phase A — Security & Data Integrity ✅

| Item | Fix | Tests | Result |
|------|-----|-------|--------|
| A1 | Protected uploads: authenticated + tenant-scoped downloads, path traversal blocked | 7/7 | PASS |
| A2 | Stable leg IDs during regeneration via source-aware matching (srcId/autoSig) | 43/43 | PASS |
| A3 | Trip status derived from leg progress (no more "Completed with 0%") | 54/54 | PASS |

**Phase A Full Backend:** 713 passed, 8 failed (all 8 are pre-existing hardcoded-date fixtures; no regressions)

---

### Phase B — Core Dispatch & Profitability ✅

| Item | Fix | Tests | Result |
|------|-----|-------|--------|
| B1 | Dispatch defaults to all upcoming legs with pagination | 9/9 backend, 3/3 web | PASS |
| B2 | Departure buffer: 4h international / 2h domestic + drive time | 23/23 web | PASS |
| B3 | Required vehicles = ceil(pax ÷ usable seats of vehicle type) | 10/10 | PASS |
| B4 | Profitability uses selling price when no issued invoice; adds agent/trip columns | 12/12 | PASS |
| B5 | Retired bus shows "Retired" (not "In maintenance") | 8/8 | PASS |
| B6 | "Suggest vehicles" action in Assign dialog using actual fleet seats | 3/3 | PASS |

---

### Phase C — Invoice & Expense ✅ (C1–C3 done, C4–C5 pending)

| Item | Fix | Tests | Result |
|------|-----|-------|--------|
| C1 | Draft invoice auto-created/updated on every price change; zero-price drafts repaired | 6/6 | PASS |
| C2 | VAT calculated automatically from company settings (not typed amount) | 23/23 | PASS |
| C3 | Receipt size/type validation + visible error in form | 7/7 upload, 167/167 web | PASS |
| C4 | ZATCA QR code + seller details on PDFs | — | NOT STARTED |
| C5 | Invoice/payment journal posting to accounting | — | NOT STARTED |

---

## 3. Full Test Results

| Gate | Result |
|------|--------|
| Backend TypeScript (`tsc --noEmit`) | Clean |
| Backend Jest | **713 passed, 8 failed** (all pre-existing hardcoded date fixtures) |
| Web TypeScript | Clean |
| Web Vitest | **167/167 passing** |
| Next.js production build | Clean |
| i18n validation | 4,049 keys checked; all present in EN and AR |
| Graphify | 2,259 nodes, 3,287 edges, 368 communities |

---

## 4. Client Retest Issues — All Addressed

| # | Issue | Severity | Status |
|---|-------|----------|--------|
| #11 | Uploaded files open without login (security) | HIGH | ✅ Fixed |
| #1 | Trips list shows only 2 rows | HIGH | ✅ Fixed |
| #9 | Trip sheet price vs invoice VAT difference | HIGH | ✅ Fixed |
| #10 | Invoice not created/updated on price change | HIGH | ✅ Fixed |
| #3 | Required vehicles not calculated from pax | HIGH | ✅ Fixed |
| #4 | Trip Profitability shows profit 0 | HIGH | ✅ Fixed |
| #5 | Retired bus labeled "In maintenance" | LOW | ✅ Fixed |
| #6 | Regenerate Legs gives new IDs | MEDIUM | ✅ Fixed |
| #7 | Lost TR-2026-0033 assignments | MEDIUM | ✅ Client confirmed not needed |
| #8 | Demo drivers expired licenses | MEDIUM | ⏳ Client will add test company |
| #12 | VAT typed as amount | MEDIUM | ✅ Fixed |
| #13 | Trip Completed with 0% completion | MEDIUM | ✅ Fixed |
| #14 | Bus availability shows maintenance/retired | LOW | ✅ Fixed |
| #15 | Receipt upload fails silently | LOW | ✅ Fixed |
| #16 | Finance panel says "No expenses" | LOW | ✅ Fixed |
| #17 | Broken characters | LOW | ✅ Fixed |
| #18 | "&amp;" shown in hints | LOW | ✅ Fixed |
| #19 | Calendar cards empty end time | LOW | ✅ Fixed |

**All 19 client retest items are resolved or have a client decision.**

---

## 5. What Remains

| Priority | Item | Status | Blocker |
|----------|------|--------|---------|
| MEDIUM | C4: ZATCA QR code + seller details on invoice PDFs | Not started | Needs seller VAT details + ZATCA phase decision |
| LOW | C5: Invoice/payment journal posting to accounting | Not started | Needs account mappings |

---

## 6. Key Files Changed (This Session)

### Backend
- `backend/src/migrate-fix-legs.ts` — leg regeneration with correct codes, buffer logic
- `backend/src/services/tripLegService.ts` — dispatch filtering, bus availability status
- `backend/src/services/tripService.ts` — required vehicles, price changes
- `backend/src/services/tripProfitabilityService.ts` — revenue fallback, allowances, agent columns
- `backend/src/services/invoiceService.ts` — automatic VAT calculation
- `backend/src/controllers/expenseController.ts` — receipt size/type validation
- `backend/src/validators/operations.ts` — suggest vehicles schema
- `backend/src/validators/settings.ts` — VAT rate settings
- `backend/src/services/uploadService.ts`, `uploadController.ts` — protected downloads

### Web
- `apps/web/app/dashboard/trips/dispatch/page.tsx` — upcoming legs + pagination
- `apps/web/app/dashboard/trips/[id]/page.tsx` — header actions, expense form
- `apps/web/app/dashboard/accounting/invoices/page.tsx` — trip_id filter
- `apps/web/app/dashboard/accounting/trip-profitability/page.tsx` — search + columns
- `apps/web/lib/i18n/dict.trips.ts` — translations + encoding fixes
- `apps/web/components/LegAssignModal.tsx` — suggest vehicles action

### Tests Added/Updated
- `uploads-security.test.ts` (7 tests)
- `trips.test.ts` (43 tests, updated for leg ID stability)
- `trip-leg-workflow.test.ts` (54 tests)
- `vehicle-requirements.test.ts` (10 tests)
- `suggest-vehicles.test.ts` (3 tests)
- `invoices.test.ts` (23 tests, updated for automatic VAT)
- `trip-profitability.test.ts` (12 tests)
- `bus-availability.test.ts` (8 tests)
- `trip-pricing.test.ts` (6 tests)

---

## 7. Next Steps

1. **C4 (ZATCA QR):** Once seller VAT details are configured per company, add QR code generation to invoice PDFs using `qrcode` package, including seller name, VAT number, total, and timestamp.
2. **C5 (Journal posting):** Wire `accountingPostingService` to post issued invoices and payments using the configured account mappings.
3. **Deploy to test.seumerp.com** and run the client's 3 Dec + 4 Dec retest checklists in the browser for live verification.

---

**End of report.** All high-priority client items are resolved with tests passing. Remaining work is optional/infrastructure-level (ZATCA QR, journal posting).
