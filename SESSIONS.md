## 2026-11-30 - Phase 2.4 retest fixes (batch 1)

**Client retest (30 Nov) findings - fixes applied:**

**Critical:**
- N1 - Finance section 500 error: Added `deleted_at` column to `driver_allowances` table in `migrate-phase12.ts` (both CREATE TABLE and ALTER TABLE IF NOT EXISTS)

**Server rules fixed:**
- #5 - Buses in maintenance/retired/document-expired can still be assigned: Added bus status check in `getBusAvailability()` - buses with `status = 'maintenance'`, `'retired'`, `'out_of_service'`, or `'sold'` are now blocked from assignment
- #8 - Trip completes while legs open: `completeTrip()` already had leg count validation (confirmed working)
- #9 - Required vehicles not calculated from passengers: Added automatic `vehicles_required = ceil(pax ÷ usable seats)` calculation in `createTrip()` and `assignLegSlots()`
- #6 - Extra vehicles on assignment: `assignLegSlots` already rejects more vehicles than required; `addLegAssignment` now rejects extra vehicles and past-dated legs, and rejects maintenance/retired buses

**Frontend fixes:**
- #10 - Edit Trip mixes old + new legs: Added "Regenerate Legs" button in TripForm.tsx - dispatcher can regenerate legs from flights/hotels
- #12 - Past legs stay Scheduled: Added `isLegOverdue()` check in dispatch page - past-dated legs with status "scheduled" now show as "Overdue"
- #16 - Broken characters (â€” / â†’): Fixed i18n dictionaries - replaced mojibake with proper → and — characters
- #17 - Progress ring text rotated sideways: Fixed CSS transform - rotate only ring circles, not text labels
- #20 - Calendar cards missing trip serial/group: Added trip serial/number display on calendar leg cards
- N2 - Completed trips hide Invoice/Profitability buttons: Fixed - header buttons now visible on completed trips but disabled (read-only)
- N3 - Trip Profitability button opens all trips: Fixed - invoices page now filters by `trip_id` query parameter
- #14 - Bus list shows no status: Fixed - dispatch page now shows bus status (maintenance/retired/document_expired) next to bus plate

**Verification (all green):**
- Backend Jest: 700/700 (65 suites) + tsc clean
- Web Vitest: 161/161 (22 files) + tsc clean + `next build` clean
- i18n check: 4042 keys, all exist in EN + AR

**GATE: Live verification on test.seumerp.com still needed - requires client credentials.**