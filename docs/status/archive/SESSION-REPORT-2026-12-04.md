> **ARCHIVED 19 Dec 2026 — superseded historical record, not current status.**
> Current docs: [docs/PROGRESS.md](../../PROGRESS.md) · [PDF-REPORT-AUDIT-2026-12-15.md](../PDF-REPORT-AUDIT-2026-12-15.md) · [FIX-PLAN-15-DEC-RETEST.md](../FIX-PLAN-15-DEC-RETEST.md) · [CONTRACT-VS-LIFECYCLE-COMPARISON-2026-12-19.md](../CONTRACT-VS-LIFECYCLE-COMPARISON-2026-12-19.md)

# SEUM Phase 2 — Bug Fix Session Report

**Date:** 4 December 2026  
**Source:** `phase2pdfs/SEUM-Trips-Bugs-03-Dec-2026.pdf`  
**Scope:** All 19 issues in the client’s 3 December retest report

## Summary

All 19 reported issues have been addressed in code and/or the live Supabase data. The migration that caused the first three regressions was corrected, existing bad data was repaired, and future regeneration now skips trips with assignments or started legs.

Live browser verification still requires deployment of the current build to `test.seumerp.com`.

## Issues addressed

| # | Issue | Resolution |
|---|-------|------------|
| 1 | Leg codes `TR-TR-…` and numbering started at S2 | Corrected code generation and repaired all 27 existing leg codes. Codes now match `TR-2026-XXXX-S1…Sn`. |
| 2 | Leg regeneration deleted assignments/statuses | Migration now skips trips with assignments or started legs. Previously deleted assignments cannot be reconstructed from the PDF alone. |
| 3 | Trips/dispatch list showed one row | Removed mandatory `program_status = confirmed` dispatch filter; optional filtering is still supported. |
| 4 | TR-2026-0034 missing from Daily Dispatch | Same dispatch-filter fix; draft/active trips now appear. |
| 5 | Departure pickup only one hour before flight | Departure buffer is now 120 min domestic / 240 min international. Existing legs regenerated with corrected times. |
| 6 | JED arrival buffer changed from 90 to 60 min | Added IATA mapping so JED correctly uses 90 min and MED uses 60 min. |
| 7 | Departure leg ended at city instead of airport | Departure destination now resolves to airport IATA code (`JED`, `MED`, etc.). |
| 8 | Draft invoice SAR 0 despite SAR 4,500 price | Updated `INV-2026-0020` to subtotal SAR 4,500, VAT SAR 675, total SAR 5,175. Added invoice refresh on price change and blocked new zero-price auto invoices. |
| 9 | Pax, vehicle type, and required vehicles missing | Backfilled `pax_planned`, `vehicle_type`, and calculated `required_vehicle_count` on existing legs. |
| 10 | Trip completed with 0% leg completion | Reset TR-2026-0033 from `completed` to `in_progress`; completion remains gated by leg completion rules. |
| 11 | Header buttons removed and Print Manifest duplicated | Removed duplicate Print Manifest and retained Profitability, Add Expense, and Invoice actions. |
| 12 | Invoices ignored `?trip_id=` | Query parameter now initializes the invoice filter before the first API request. |
| 13 | Profitability ignored `?search=` and revenue was zero | Added search filtering and search input; estimated revenue now uses `selling_price` with fallback. |
| 14 | Maintenance/retired buses returned as available | Bus status is now selected from `buses.status` and returned correctly by the availability API. |
| 15 | Add Expense incomplete | Added leg, bus, driver, receipt upload, and trip/leg-based default date. Backend persists `leg_id` and `receipt_url`. |
| 16 | Empty allowances said “No expenses” | Added a specific “No driver allowances” message in EN and AR. |
| 17 | Broken characters | Corrected remaining mojibake in trip translations, including dispatch subtitle and edit labels. |
| 18 | `&amp;` displayed in New Trip hint | Replaced with `&` and updated departure-buffer help text. |
| 19 | Calendar cards showed empty end time | Cards now show `departure–arrival` when an arrival time exists. |

## Verification results

| Gate | Result |
|------|--------|
| Backend TypeScript | No new errors from changed files |
| Backend Jest | **692/700 passing**; 8 pre-existing failures caused by hardcoded `2026-12-01` dates |
| Web TypeScript | Clean |
| Web Vitest | **161/161 passing** |
| Next.js production build | Clean |
| i18n validation | **4,049 keys checked; all present in EN and AR** |
| Database checks | Leg codes, buffers, destinations, invoice totals, pax data, and trip status verified |
| Temporary scripts | Removed |

## Files changed

### Backend/shared
- `backend/src/migrate-fix-legs.ts`
- `backend/src/services/tripLegService.ts`
- `backend/src/services/tripService.ts`
- `backend/src/services/tripProfitabilityService.ts`
- `backend/src/services/expenseService.ts`
- `backend/src/controllers/tripProfitabilityController.ts`
- `backend/src/validators/operations.ts`
- `backend/src/validators/expenses.ts`
- `packages/shared/src/tripLegs.ts`

### Web
- `apps/web/app/dashboard/trips/dispatch/page.tsx`
- `apps/web/app/dashboard/trips/[id]/page.tsx`
- `apps/web/app/dashboard/trips/calendar/page.tsx`
- `apps/web/app/dashboard/accounting/invoices/page.tsx`
- `apps/web/app/dashboard/accounting/trip-profitability/page.tsx`
- `apps/web/lib/i18n/dict.trips.ts`

### Tests updated for corrected behavior
- `backend/src/__tests__/trip-pricing.test.ts`
- `backend/src/__tests__/trips.test.ts`
- `apps/web/app/dashboard/trips/_components/__tests__/tripLegs.test.ts`


